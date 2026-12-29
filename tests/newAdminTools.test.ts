import { describe, expect, it } from 'vitest';
import { fetchXmlToOData, oDataToFetchXml, parseODataFilter, stripApiPrefix, type ODataContext } from '../src/shared/services/fetchxml/FetchXmlODataConverter';
import { parseFetchXml } from '../src/shared/services/fetchxml/FetchXmlModel';
import {
  groupRolePrivileges, groupTablePermissions, normalizeDepth, parsePrivilegeName, planForTarget, countPlan,
  type Principal, type RoleInfo,
} from '../src/shared/services/security/SecurityRoleService';
import { cleanBody, parseJsonBody, planWrites } from '../src/shared/services/RecordJsonService';
import { COMPONENTS, languageForFile, isTextMime, parsePurgeForm, portalOrigin, looksLikeSignIn, PortalCacheService } from '../src/shared/services/portal/PortalService';
import { classicFormEditorUrl, componentLinks, environmentLinks } from '../src/shared/services/automation/ComponentLinks';

const ENV_ID = '11111111-2222-3333-4444-555555555555';

const ctx: ODataContext = {
  entitySetOf: (l) => ({ account: 'accounts', contact: 'contacts', task: 'tasks' } as Record<string, string>)[l],
  logicalOfSet: (s) => ({ accounts: 'account', contacts: 'contact', tasks: 'task' } as Record<string, string>)[s],
  primaryId: (l) => `${l}id`,
  attrType: (e, a) => ({ 'account.parentaccountid': 'Lookup', 'account.name': 'String', 'account.revenue': 'Money', 'account.donotemail': 'Boolean', 'account.accountnumber': 'String', 'contact.parentcustomerid': 'Customer' } as Record<string, string>)[`${e}.${a}`],
  manyToOne: (e) => (e === 'contact' ? [{ MetadataId: '1', SchemaName: 'contact_customer_accounts', ReferencedEntity: 'account', ReferencedAttribute: 'accountid', ReferencingEntity: 'contact', ReferencingAttribute: 'parentcustomerid', ReferencingEntityNavigationPropertyName: 'parentcustomerid_account', ReferencedEntityNavigationPropertyName: 'contact_customer_accounts' }] : []),
  oneToMany: (e) => (e === 'account' ? [{ MetadataId: '2', SchemaName: 'contact_customer_accounts', ReferencedEntity: 'account', ReferencedAttribute: 'accountid', ReferencingEntity: 'contact', ReferencingAttribute: 'parentcustomerid', ReferencingEntityNavigationPropertyName: 'parentcustomerid_account', ReferencedEntityNavigationPropertyName: 'contact_customer_accounts' }] : []),
};

describe('FetchXML → OData', () => {
  it('converts select, filter, order and top; lookups use _x_value and strings are quoted', () => {
    const xml = `<fetch top="10"><entity name="account"><attribute name="name"/><attribute name="parentaccountid"/>
      <order attribute="name" descending="true"/>
      <filter type="and"><condition attribute="name" operator="like" value="%Contoso%"/><condition attribute="parentaccountid" operator="eq" value="{AAAAAAAA-0000-0000-0000-000000000001}"/><condition attribute="donotemail" operator="eq" value="0"/>
      <filter type="or"><condition attribute="revenue" operator="ge" value="1000"/><condition attribute="accountnumber" operator="null"/></filter></filter></entity></fetch>`;
    const r = fetchXmlToOData(xml, ctx);
    expect(r.error).toBeUndefined();
    expect(r.output).toBe(
      "accounts?$select=name,_parentaccountid_value&$filter=(contains(name,'Contoso') and _parentaccountid_value eq aaaaaaaa-0000-0000-0000-000000000001 and donotemail eq false and (revenue ge 1000 or accountnumber eq null))&$orderby=name desc&$top=10",
    );
  });

  it('maps in / between / date operators to Microsoft.Dynamics.CRM functions', () => {
    const xml = `<fetch><entity name="account"><all-attributes/><filter><condition attribute="name" operator="in"><value>A</value><value>B</value></condition><condition attribute="createdon" operator="last-x-days" value="7"/><condition attribute="modifiedon" operator="this-month"/></filter></entity></fetch>`;
    const out = fetchXmlToOData(xml, ctx).output;
    expect(out).toContain('Microsoft.Dynamics.CRM.In(PropertyName=\'name\',PropertyValues=["A","B"])');
    expect(out).toContain("Microsoft.Dynamics.CRM.LastXDays(PropertyName='createdon',PropertyValue=7)");
    expect(out).toContain("Microsoft.Dynamics.CRM.ThisMonth(PropertyName='modifiedon')");
    expect(out).not.toContain('$select');
  });

  it('turns link-entity into $expand using the relationship navigation property and warns about inner joins', () => {
    const xml = `<fetch><entity name="contact"><attribute name="fullname"/><link-entity name="account" from="accountid" to="parentcustomerid" link-type="inner" alias="a"><attribute name="name"/></link-entity></entity></fetch>`;
    const r = fetchXmlToOData(xml, ctx);
    expect(r.output).toBe('contacts?$select=fullname&$expand=parentcustomerid_account($select=name)');
    expect(r.warnings.join(' ')).toMatch(/inner join/);
  });

  it('converts aggregates to $apply', () => {
    const xml = `<fetch aggregate="true"><entity name="account"><attribute name="name" groupby="true" alias="name"/><attribute name="revenue" aggregate="sum" alias="total"/><attribute name="accountid" aggregate="count" alias="n"/></entity></fetch>`;
    expect(fetchXmlToOData(xml, ctx).output).toBe('accounts?$apply=groupby((name),aggregate(revenue with sum as total,$count as n))');
  });

  it('reports unknown tables and invalid XML instead of throwing', () => {
    expect(fetchXmlToOData('<fetch><entity name="nope"/></fetch>', ctx).error).toMatch(/not found/);
    expect(fetchXmlToOData('<fetch>', ctx).error).toBeTruthy();
  });
});

describe('OData → FetchXML', () => {
  it('converts a typical query and round-trips through the FetchXML parser', () => {
    const r = oDataToFetchXml("https://org.crm.dynamics.com/api/data/v9.2/accounts?$select=name,_parentaccountid_value&$filter=contains(name,'Con') and revenue gt 5 and statecode eq 0&$orderby=name desc&$top=5&$count=true", ctx);
    expect(r.error).toBeUndefined();
    const m = parseFetchXml(r.output).model!;
    expect(m.entity).toBe('account');
    expect(m.attributes.map((a) => a.name)).toEqual(['name', 'parentaccountid']);
    expect(m.top).toBe(5);
    expect(m.returnTotal).toBe(true);
    expect(m.orders).toEqual([{ attribute: 'name', descending: true }]);
    expect(m.filter.conditions).toEqual([
      { attribute: 'name', operator: 'like', value: '%Con%' },
      { attribute: 'revenue', operator: 'gt', value: '5' },
      { attribute: 'statecode', operator: 'eq', value: '0' },
    ]);
  });

  it('handles or-groups, not, null, In and date functions', () => {
    const w: string[] = [];
    const f = parseODataFilter("(name eq 'A' or name eq 'B') and not contains(name,'x') and accountnumber ne null and Microsoft.Dynamics.CRM.In(PropertyName='statuscode',PropertyValues=[\"1\",\"2\"]) and Microsoft.Dynamics.CRM.LastXDays(PropertyName='createdon',PropertyValue=3)", w);
    expect(f.type).toBe('and');
    expect(f.filters[0]).toMatchObject({ type: 'or', conditions: [{ attribute: 'name', operator: 'eq', value: 'A' }, { attribute: 'name', operator: 'eq', value: 'B' }] });
    expect(f.conditions).toContainEqual({ attribute: 'name', operator: 'not-like', value: '%x%' });
    expect(f.conditions).toContainEqual({ attribute: 'accountnumber', operator: 'not-null' });
    expect(f.conditions).toContainEqual({ attribute: 'statuscode', operator: 'in', values: ['1', '2'] });
    expect(f.conditions).toContainEqual({ attribute: 'createdon', operator: 'last-x-days', value: '3' });
    expect(w).toEqual([]);
  });

  it('keeps escaped quotes and applies De Morgan to negated groups', () => {
    const f = parseODataFilter("not (name eq 'O''Brien' or revenue lt 3)", []);
    expect(f.type).toBe('and');
    expect(f.conditions).toEqual([{ attribute: 'name', operator: 'ne', value: "O'Brien" }, { attribute: 'revenue', operator: 'ge', value: '3' }]);
  });

  it('turns $expand into link-entity and $apply into an aggregate fetch', () => {
    const r = oDataToFetchXml('contacts?$select=fullname&$expand=parentcustomerid_account($select=name)', ctx);
    const m = parseFetchXml(r.output).model!;
    expect(m.links[0]).toMatchObject({ name: 'account', from: 'accountid', to: 'parentcustomerid', linkType: 'outer', attributes: [{ name: 'name' }] });
    const a = parseFetchXml(oDataToFetchXml('accounts?$apply=filter(revenue gt 1)/groupby((name),aggregate(revenue with sum as total,$count as n))', ctx).output).model!;
    expect(a.aggregate).toBe(true);
    expect(a.attributes).toEqual([{ name: 'name', alias: 'name', groupby: true }, { name: 'revenue', alias: 'total', aggregate: 'sum' }, { name: 'accountid', alias: 'n', aggregate: 'count' }]);
    expect(a.filter.conditions[0]).toMatchObject({ attribute: 'revenue', operator: 'gt' });
  });

  it('single-record URLs filter on the primary id; unknown sets and bad filters are errors', () => {
    const r = parseFetchXml(oDataToFetchXml('accounts(aaaaaaaa-0000-0000-0000-000000000001)?$select=name', ctx).output).model!;
    expect(r.filter.conditions[0]).toEqual({ attribute: 'accountid', operator: 'eq', value: 'aaaaaaaa-0000-0000-0000-000000000001' });
    expect(oDataToFetchXml('widgets?$top=1', ctx).error).toMatch(/not found/);
    expect(oDataToFetchXml("accounts?$filter=name eq", ctx).error).toBeTruthy();
    expect(oDataToFetchXml("accounts?$filter=parentaccountid/name eq 'x'", ctx).error).toMatch(/related table/);
    expect(stripApiPrefix('GET https://x.crm.dynamics.com/api/data/v9.2/accounts?$top=1')).toBe('accounts?$top=1');
  });
});

describe('security role privileges', () => {
  const tables = ['account', 'contact', 'new_toproject'];
  it('parses table privileges, including AppendTo vs Append and tables that begin with "to"', () => {
    const set = new Set(tables);
    expect(parsePrivilegeName('prvAppendToaccount', set)).toEqual({ verb: 'AppendTo', table: 'account' });
    expect(parsePrivilegeName('prvAppendnew_toproject', set)).toEqual({ verb: 'Append', table: 'new_toproject' });
    expect(parsePrivilegeName('prvReadContact', set)).toEqual({ verb: 'Read', table: 'contact' });
    expect(parsePrivilegeName('prvWriteSolution', set)).toBeNull();
    expect(parsePrivilegeName('NotAPrivilege', set)).toBeNull();
  });

  it('normalises depth from Web API names and masks', () => {
    expect([normalizeDepth('Basic'), normalizeDepth('Local'), normalizeDepth('Deep'), normalizeDepth('Global'), normalizeDepth(8), normalizeDepth(1), normalizeDepth(0), normalizeDepth(undefined)]).toEqual(['Basic', 'Local', 'Deep', 'Global', 'Global', 'Basic', 'None', 'None']);
  });

  const role: RoleInfo = { roleid: 'r1', name: 'Sales', businessUnitId: 'bu1', rootId: 'r1', managed: false };
  it('groups a role’s privileges by table and keeps non-table privileges separately', () => {
    const m = groupRolePrivileges(role, [
      { privilegeId: '1', name: 'prvReadaccount', depth: 'Global' },
      { privilegeId: '2', name: 'prvWriteaccount', depth: 'Local' },
      { privilegeId: '3', name: 'prvReadcontact', depth: 'Basic' },
      { privilegeId: '4', name: 'prvBulkDelete', depth: 'Global' },
    ], tables.map((t) => ({ logicalName: t, displayName: t.toUpperCase(), custom: t.startsWith('new_') })));
    expect(m.tables.map((t) => t.table)).toEqual(['account', 'contact']);
    expect(m.tables[0].perms).toEqual({ Read: 'Global', Write: 'Local' });
    expect(m.others.map((o) => o.name)).toEqual(['prvBulkDelete']);
  });

  it('groups table privileges across roles and ignores other tables', () => {
    const roles = new Map<string, RoleInfo>([['r1', role], ['r2', { ...role, roleid: 'r2', name: 'Admin', rootId: 'r2' }]]);
    const rows = groupTablePermissions('account', [
      { roleId: 'R1', privilegeName: 'prvReadaccount', depth: 'Deep' },
      { roleId: 'r2', privilegeName: 'prvCreateaccount', depth: 'Global' },
      { roleId: 'r2', privilegeName: 'prvReadcontact', depth: 'Global' },
      { roleId: 'unknown', privilegeName: 'prvReadaccount', depth: 'Global' },
    ], roles);
    expect(rows.map((r) => [r.role.name, r.perms])).toEqual([['Admin', { Create: 'Global' }], ['Sales', { Read: 'Deep' }]]);
  });
});

describe('role assignment planning', () => {
  const target: Principal = { kind: 'user', id: 'u1', name: 'Sam', businessUnitId: 'bu2', businessUnitName: 'Child BU' };
  const mk = (id: string, name: string, bu: string, root = id): RoleInfo => ({ roleid: id, name, businessUnitId: bu, rootId: root, managed: false });
  const wanted = [mk('a1', 'Sales', 'bu1', 'root-sales'), mk('b1', 'Marketing', 'bu1', 'root-mkt'), mk('c1', 'Support', 'bu1', 'root-sup')];
  const resolve = (r: RoleInfo) => (r.name === 'Support' ? undefined : mk(`${r.roleid}-bu2`, r.name, 'bu2', r.rootId));

  it('adds missing roles, skips ones already held (matched on the root role) and flags roles missing in the target BU', () => {
    const existing = [mk('a9', 'Sales', 'bu2', 'root-sales'), mk('z9', 'Old role', 'bu2', 'root-old')];
    const items = planForTarget(target, wanted, existing, resolve, false);
    expect(items.map((i) => [i.role.name, i.action])).toEqual([['Sales', 'has'], ['Marketing', 'add'], ['Support', 'unmapped']]);
    expect(countPlan(items)).toEqual({ add: 1, has: 1, remove: 0, unmapped: 1 });
  });

  it('replace mode also removes roles that are not in the source set', () => {
    const existing = [mk('a9', 'Sales', 'bu2', 'root-sales'), mk('z9', 'Old role', 'bu2', 'root-old')];
    const items = planForTarget(target, wanted, existing, resolve, true);
    expect(items.filter((i) => i.action === 'remove').map((i) => i.role.name)).toEqual(['Old role']);
  });
});

describe('JSON record writer', () => {
  it('accepts an object, an array or an OData envelope; rejects bad JSON', () => {
    expect(parseJsonBody('{"name":"A"}').records).toHaveLength(1);
    expect(parseJsonBody('[{"name":"A"},{"name":"B"}]').records).toHaveLength(2);
    expect(parseJsonBody('{"value":[{"name":"A"}]}').records).toHaveLength(1);
    expect(parseJsonBody('{').error).toMatch(/Invalid JSON/);
    expect(parseJsonBody('[1]').error).toMatch(/object/);
    expect(parseJsonBody('').error).toBeTruthy();
  });

  it('removes read annotations but keeps @odata.bind', () => {
    const { body, removed } = cleanBody({ name: 'A', '@odata.etag': 'W/"1"', 'name@OData.Community.Display.V1.FormattedValue': 'A', _ownerid_value: 'x', 'parentaccountid@odata.bind': '/accounts(1)', accountid: 'id' }, 'accountid', false);
    expect(body).toEqual({ name: 'A', 'parentaccountid@odata.bind': '/accounts(1)' });
    expect(removed).toHaveLength(3);
  });

  const o = { entitySet: 'accounts', primaryId: 'accountid' };
  const id = 'aaaaaaaa-0000-0000-0000-000000000001';
  it('no id → POST; id + upsert → PATCH; create → POST with id in body; update → PATCH If-Match *', () => {
    expect(planWrites([{ name: 'A' }], { ...o, mode: 'upsert' })[0]).toMatchObject({ method: 'POST', path: 'accounts', body: { name: 'A' } });
    expect(planWrites([{ name: 'A' }], { ...o, id, mode: 'upsert' })[0]).toMatchObject({ method: 'PATCH', path: `accounts(${id})`, headers: {} });
    expect(planWrites([{ name: 'A' }], { ...o, id: `{${id.toUpperCase()}}`, mode: 'create' })[0]).toMatchObject({ method: 'POST', path: 'accounts', body: { name: 'A', accountid: id } });
    expect(planWrites([{ name: 'A' }], { ...o, id, mode: 'update' })[0]).toMatchObject({ method: 'PATCH', headers: { 'If-Match': '*' } });
  });

  it('takes ids from the body per record and flags invalid GUIDs', () => {
    const plan = planWrites([{ accountid: id, name: 'A' }, { name: 'B' }, { accountid: 'nope' }], { ...o, mode: 'upsert' });
    expect(plan.map((p) => p.method)).toEqual(['PATCH', 'POST', 'POST']);
    expect(plan[0].body).toEqual({ name: 'A' });
    expect(plan[2].error).toMatch(/valid GUID/);
    expect(planWrites([{ name: 'A' }], { ...o, id: 'bad', mode: 'upsert' })[0].error).toMatch(/valid GUID/);
  });
});

describe('portal editor', () => {
  it('describes both data models with the same component set', () => {
    expect(COMPONENTS.map((c) => c.key)).toEqual(expect.arrayContaining(['webtemplate', 'webpage', 'webfile', 'contentsnippet', 'sitesetting']));
    expect(languageForFile('site.css')).toBe('css');
    expect(languageForFile('app.js')).toBe('javascript');
    expect(languageForFile('x.bin', 'application/json')).toBe('json');
    expect(isTextMime('text/plain')).toBe(true);
    expect(isTextMime('image/png', 'logo.png')).toBe(false);
  });

  const ABOUT = `<html><body><form method="post" action="/_services/about"><input name="__RequestVerificationToken" type="hidden" value="tok123"/><input name="other" value="x"/>
    <button type="submit" name="cmd" value="clearcache">Clear cache</button></form><form action="/other"><input type="submit" value="Restart"/></form></body></html>`;
  it('finds the Clear cache form and carries the anti-forgery token', () => {
    const f = parsePurgeForm(ABOUT, 'https://contoso.powerappsportals.com/_services/about')!;
    expect(f.action).toBe('https://contoso.powerappsportals.com/_services/about');
    expect(f.fields).toEqual({ __RequestVerificationToken: 'tok123', other: 'x', cmd: 'clearcache' });
    expect(parsePurgeForm('<form><input type="submit" value="Save"/></form>', 'https://x/')).toBeNull();
    expect(portalOrigin('contoso.powerappsportals.com/path')).toBe('https://contoso.powerappsportals.com');
    expect(() => portalOrigin('')).toThrow();
    expect(looksLikeSignIn('<input type="password">', 'https://x/signin')).toBe(true);
  });

  it('posts the form it found and reports sign-in problems', async () => {
    const calls: { url: string; method?: string; body?: string }[] = [];
    const ok = (async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method, body: init?.body as string });
      return init?.method === 'POST' ? { status: 200, url, text: async () => '' } : { status: 200, url, text: async () => ABOUT };
    }) as unknown as typeof fetch;
    const r = await PortalCacheService.purge('https://contoso.powerappsportals.com', ok);
    expect(r.ok).toBe(true);
    expect(calls[1].method).toBe('POST');
    expect(calls[1].body).toContain('__RequestVerificationToken=tok123');
    const login = (async () => ({ status: 200, url: 'https://contoso.powerappsportals.com/Account/Login', text: async () => '<input type="password">' })) as unknown as typeof fetch;
    expect((await PortalCacheService.purge('https://contoso.powerappsportals.com', login)).ok).toBe(false);
    const blocked = (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
    expect((await PortalCacheService.purge('https://contoso.powerappsportals.com', blocked)).needsManual).toBe(true);
  });
});

describe('component links (Table Automation Explorer)', () => {
  const full = { origin: 'https://contoso.crm.dynamics.com', envId: ENV_ID };
  const id = 'aaaaaaaa-0000-0000-0000-000000000001';

  it('offers CRM, Power Automate and classic editor links for the right component types', () => {
    const flow = componentLinks(full, { kind: 'flow', id });
    expect(flow.map((l) => l.target)).toEqual(['flow', 'flow']); // Power Automate only
    expect(flow[0].url).toBe(`https://make.powerautomate.com/environments/${ENV_ID}/flows/${id}/details`);
    const wf = componentLinks(full, { kind: 'process', id, category: 0 });
    expect(wf.map((l) => l.target)).toEqual(['classic']);
    expect(wf[0].url).toBe(`https://contoso.crm.dynamics.com/sfa/workflow/edit.aspx?id=%7B${id}%7D`);
    expect(componentLinks(full, { kind: 'process', id, category: 5 }).map((l) => l.target)).toEqual(['flow']);
    expect(componentLinks(full, { kind: 'process', id, category: 4 })[0].url).toContain('etn=workflow');
    const js = componentLinks(full, { kind: 'handler', id, entity: 'account', name: 'new_/a.js' });
    expect(js).toHaveLength(1);
    expect(js[0]).toMatchObject({ target: 'editor', tool: { id: 'javascript', params: { name: 'new_/a.js' } } });
    expect(componentLinks(full, { kind: 'webresource', id, name: 'new_/a.js' }).map((l) => l.target)).toEqual(['editor']);
    expect(componentLinks(full, { kind: 'step', id })[0].url).toContain('etn=sdkmessageprocessingstep');
    expect(componentLinks(full, { kind: 'customapi', id }).map((l) => l.target)).toEqual(['crm', 'maker']);
  });

  it('builds maker table links and the form editor URL; without the environment id only CRM links remain', () => {
    expect(componentLinks(full, { kind: 'table', entity: 'account' }).find((l) => l.target === 'maker')!.url).toBe(`https://make.powerapps.com/environments/${ENV_ID}/entities/entity/account`);
    expect(classicFormEditorUrl(full, 'account', id)).toContain('pagetype=formeditor');
    expect(classicFormEditorUrl(full, 'account', id)).toContain(encodeURIComponent(`formId={${id}}`));
    const noEnv = { origin: 'https://contoso.crm.dynamics.com' };
    expect(componentLinks(noEnv, { kind: 'flow', id })).toEqual([]);
    expect(environmentLinks(noEnv)).toHaveLength(1);
    expect(environmentLinks(full).map((l) => l.target)).toEqual(['crm', 'maker', 'flow', 'admin']);
    expect(componentLinks(full, { kind: 'step' })).toEqual([]);
  });
});

// ---------------- translation reliability ----------------
import { MockTransport, json, makeClient, makeEnv } from './helpers';
import { MetadataService } from '../src/shared/services/MetadataService';
import { uiLanguageTiming } from '../src/shared/services/UiLanguageService';
import { applyFormXmlLabels, parseFormXmlLabels, TranslationService, type TranslationItem } from '../src/shared/services/TranslationService';

describe('form tab / section translations', () => {
  const XML = (ar = '') => `<form><tabs><tab id="{T1}" name="general"><labels><label description="General" languagecode="1033"/>${ar}</labels><columns><column><sections><section id="{S1}" name="summary"><labels><label description="Summary" languagecode="1033"/></labels><rows/></section><section name="noid"><labels><label description="No id" languagecode="1033"/></labels><rows/></section></sections></column></columns></tab></tabs></form>`;

  it('matches ids regardless of braces and case, and falls back to the element name', () => {
    const items = parseFormXmlLabels(XML(), 'account', 'f1', 'Main');
    expect(items.map((i) => i.key)).toEqual(['{T1}', '{S1}', 'noid']);
    const xml = applyFormXmlLabels(XML(), [{ elementId: 't1', languageCode: 1025, label: 'عام' }, { elementId: '{s1}', languageCode: 1025, label: 'ملخص' }, { elementId: 'noid', languageCode: 1025, label: 'بدون' }]);
    const after = parseFormXmlLabels(xml, 'account', 'f1', 'Main');
    expect(after.map((i) => i.labels[1025])).toEqual(['عام', 'ملخص', 'بدون']);
  });

  it('keeps Arabic text intact through the save and verifies it in the published form', async () => {
    MetadataService.clearCache();
    let written = '';
    const t = new MockTransport((r) => {
      if (r.method === 'PATCH') { written = JSON.parse(r.bodyText!).formxml; return { status: 204 }; }
      if (r.method === 'GET' && r.url.includes('systemforms')) return json({ formxml: written || XML(), name: 'Main' });
      return { status: 204 };
    });
    const c = makeClient(makeEnv(), t);
    const tab: TranslationItem = { id: 'f', kind: 'form-tab', entity: 'account', key: '{T1}', formId: 'f1', context: 'tab', labels: {}, editable: true };
    const sec: TranslationItem = { id: 's', kind: 'form-section', entity: 'account', key: '{S1}', formId: 'f1', context: 'section', labels: {}, editable: true };
    const r = await TranslationService.applyChanges(c, [{ item: tab, languageCode: 1025, before: '', after: 'عام' }, { item: sec, languageCode: 1025, before: '', after: 'ملخص' }]);
    expect(r.failed).toEqual([]);
    expect(r.published).toBe(true);
    expect(r.verified).toBe(2);
    expect(r.unverified).toEqual([]);
    expect(JSON.parse(t.calls.find((x) => x.method === 'PATCH')!.bodyText!).formxml).toContain('description="ملخص"');
  });

  it('publishes everything once when the table publish did not make the labels visible, then confirms', async () => {
    MetadataService.clearCache();
    let working = '';
    let published = XML();
    uiLanguageTiming.settleMs = 0;
    const t = new MockTransport((r) => {
      if (r.url.endsWith('/WhoAmI')) return json({ UserId: '11111111-1111-1111-1111-111111111111' });
      if (r.url.includes('usersettingscollection')) return r.method === 'GET' ? json({ uilanguageid: 1033 }) : { status: 204 };
      if (r.method === 'PATCH') { working = JSON.parse(r.bodyText!).formxml; return { status: 204 }; }
      if (r.url.includes('PublishAllXml')) { published = working; return { status: 204 }; }
      if (r.method === 'GET' && r.url.includes('RetrieveUnpublished')) return json({ formxml: working || XML(), name: 'Main' });
      if (r.method === 'GET' && r.url.includes('systemforms')) return json({ formxml: published, name: 'Main' });
      return { status: 204 };
    });
    const c = makeClient(makeEnv(), t);
    const tab: TranslationItem = { id: 'f', kind: 'form-tab', entity: 'account', key: '{T1}', formId: 'f1', context: 'tab', labels: {}, editable: true };
    const r = await TranslationService.applyChanges(c, [{ item: tab, languageCode: 1025, before: '', after: 'عام' }]);
    expect(r.republishedAll).toBe(true);
    expect(r.verified).toBe(1);
    expect(r.unverified).toEqual([]);
    expect(t.calls.some((x) => x.url.includes('PublishAllXml'))).toBe(true);
  });
});
