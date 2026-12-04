import { beforeEach, describe, expect, it } from 'vitest';
import { MetadataService } from '../src/shared/services/MetadataService';
import { applyAttributes, buildFetchXml, parsePagingCookie, toCountFetch, validateFetchXml, withPaging } from '../src/shared/services/migration/FetchXmlService';
import { analyzeDependencies, isDeferred } from '../src/shared/services/migration/DependencyService';
import { toMigrationRecord } from '../src/shared/services/migration/RecordMapper';
import { attributeCategory, MigrationMetadata } from '../src/shared/services/migration/MigrationMetadata';
import { validateMigrationFile } from '../src/shared/services/migration/MigrationSchema';
import { defaultLookupRule, IdMap, LookupResolver } from '../src/shared/services/migration/LookupResolutionService';
import { arrayRecords, failedRecords, MigrationEngine, RunController } from '../src/shared/services/migration/MigrationEngine';
import { applyOrder, createTableConfig, exportPlanTemplate, exportWithRecords, failedRecordsFile, newPlan, planFromFile, previewTable, reportCsv } from '../src/shared/services/migration/MigrationPlanService';
import type { AttributeInfo, LookupRule, MigrationPlan, MigrationRecord, TableConfig } from '../src/shared/services/migration/types';
import { DEFAULT_OPERATION, DEFAULT_OPTIONS } from '../src/shared/services/migration/types';
import type { AttributeMetadata } from '../src/shared/types/dataverse';
import { crmModel, FakeDataverse, guid, lookup } from './fakeDataverse';

beforeEach(() => {
  MetadataService.clearCache();
  MigrationMetadata.clearKeys();
});

const SRC = 'https://contoso-dev.crm.dynamics.com';
const TGT = 'https://contoso-uat.crm.dynamics.com';

function envs() {
  const source = new FakeDataverse(SRC, crmModel());
  const target = new FakeDataverse(TGT, crmModel());
  return { source, target, s: source.client(), t: target.client({ type: 'UAT' }) };
}

async function planWith(client: ReturnType<FakeDataverse['client']>, tables: string[], tweak: (t: TableConfig) => TableConfig = (t) => t): Promise<MigrationPlan> {
  const plan = newPlan('direct', 'Test');
  plan.tables = [];
  for (let i = 0; i < tables.length; i++) plan.tables.push(tweak(await createTableConfig(client, tables[i], i + 1)));
  return plan;
}

// ---------------------------------------------------------------- FetchXML

describe('FetchXML service', () => {
  const tbl = { logicalName: 'contact', primaryIdAttribute: 'contactid' };
  it('builds AND/OR filters including related-table conditions via outer link-entity', () => {
    const xml = buildFetchXml(tbl, ['lastname'], {
      type: 'or',
      conditions: [
        { id: '1', attribute: 'lastname', operator: 'contains', value: "O'Neil & co" },
        { id: '2', attribute: 'name', operator: 'begins-with', value: 'Con', via: { lookup: 'parentcustomerid', entity: 'account' } },
        { id: '3', attribute: 'emailaddress1', operator: 'null' },
        { id: '4', attribute: 'statecode', operator: 'in', value: '0, 1' },
        { id: '5', attribute: 'lastname', operator: 'eq', value: '' },
      ],
    });
    expect(xml).toContain('<filter type="or">');
    expect(xml).toContain('value="%O&apos;Neil &amp; co%"');
    expect(xml).toContain('<condition entityname="l1" attribute="name" operator="begins-with" value="Con" />');
    expect(xml).toContain('<link-entity name="account" from="accountid" to="parentcustomerid" link-type="outer" alias="l1" />');
    expect(xml).toContain('<condition attribute="emailaddress1" operator="null" />');
    expect(xml).toContain('<value>0</value><value>1</value>');
    expect(xml).not.toContain('operator="eq" value=""');
    expect(validateFetchXml(xml, 'contact').ok).toBe(true);
  });

  it('validates structure and rejects wrong tables, aggregates and broken XML', () => {
    expect(validateFetchXml('<fetch><entity name="account"/></fetch>', 'contact').errors[0]).toMatch(/does not match/);
    expect(validateFetchXml('<fetch aggregate="true"><entity name="contact"/></fetch>', 'contact').ok).toBe(false);
    expect(validateFetchXml('<fetch><entity name="contact">', 'contact').errors[0]).toMatch(/parse/i);
    const v = validateFetchXml('<fetch top="5" page="2"><entity name="contact"><all-attributes/></entity></fetch>', 'contact');
    expect(v.ok).toBe(true);
    expect(v.top).toBe(5);
    expect(v.warnings.length).toBe(3);
  });

  it('projects the selected columns, strips paging and keeps filters / link-entities', () => {
    const { xml, top } = applyAttributes('<fetch top="10" page="3"><entity name="contact"><all-attributes/><attribute name="x"/><filter><condition attribute="lastname" operator="not-null"/></filter><link-entity name="account" from="accountid" to="parentcustomerid"><attribute name="name"/><filter><condition attribute="name" operator="eq" value="A"/></filter></link-entity></entity></fetch>', ['lastname', 'parentcustomerid'], 'contactid');
    expect(top).toBe(10);
    expect(xml).not.toMatch(/all-attributes|name="x"|top=|page=/);
    expect(xml).toContain('<attribute name="contactid"/>');
    expect(xml).toContain('<attribute name="parentcustomerid"/>');
    expect(xml).toContain('<order attribute="contactid"/>');
    expect(xml).toContain('operator="not-null"');
    expect(xml).toMatch(/<link-entity[^>]*><filter>/);
    const paged = withPaging(xml, 2, 50, '<cookie page="1"/>');
    expect(paged).toContain('page="2"');
    expect(paged).toContain('count="50"');
    expect(toCountFetch(xml, 'contactid')).toContain('aggregate="countcolumn"');
  });

  it('decodes the double-encoded Web API paging cookie', () => {
    const inner = '<cookie page="1"><contactid last="{A}" /></cookie>';
    expect(parsePagingCookie(`<cookie pagenumber="2" pagingcookie="${encodeURIComponent(encodeURIComponent(inner))}" istracking="False" />`)).toBe(inner);
    expect(parsePagingCookie(undefined)).toBeUndefined();
  });
});

// ---------------------------------------------------------------- metadata & mapping

describe('Attribute classification and record mapping', () => {
  const a = (p: Partial<AttributeMetadata>): AttributeMetadata => ({ MetadataId: 'm', LogicalName: 'x', SchemaName: 'X', AttributeType: 'String', ...p });
  it('distinguishes writable, special, system, calculated, rollup, virtual and unsupported columns', () => {
    expect(attributeCategory(a({})).category).toBe('writable');
    expect(attributeCategory(a({ LogicalName: 'statecode' })).category).toBe('special');
    expect(attributeCategory(a({ LogicalName: 'createdon' })).category).toBe('special');
    expect(attributeCategory(a({ LogicalName: 'modifiedby' })).category).toBe('system');
    expect(attributeCategory(a({ SourceType: 1 })).category).toBe('calculated');
    expect(attributeCategory(a({ SourceType: 2 })).category).toBe('rollup');
    expect(attributeCategory(a({ AttributeOf: 'ownerid' })).category).toBe('virtual');
    expect(attributeCategory(a({ AttributeType: 'Virtual', AttributeTypeName: { Value: 'MultiSelectPicklistType' } })).category).toBe('writable');
    expect(attributeCategory(a({ AttributeType: 'Virtual', AttributeTypeName: { Value: 'FileType' } })).category).toBe('unsupported');
    expect(attributeCategory(a({ IsPrimaryId: true })).category).toBe('primary-key');
    expect(attributeCategory(a({ IsValidForCreate: false, IsValidForUpdate: false })).category).toBe('read-only');
  });

  it('maps rows to environment-neutral records with the real referenced table of polymorphic lookups', () => {
    const infos = new Map<string, AttributeInfo>([
      ['ownerid', { logicalName: 'ownerid', displayName: '', type: 'Owner', attributeType: 'Owner', targets: ['systemuser', 'team'], category: 'writable' }],
      ['parentcustomerid', { logicalName: 'parentcustomerid', displayName: '', type: 'Customer', attributeType: 'Customer', targets: ['account', 'contact'], category: 'writable' }],
      ['new_tags', { logicalName: 'new_tags', displayName: '', type: 'MultiSelectPicklist', attributeType: 'Virtual', category: 'writable' }],
    ]);
    const rec = toMigrationRecord(
      { contactid: '{AAAAAAAA-0000-0000-0000-000000000001}', new_tags: '1,2', statecode: 1, statuscode: 2, ...lookup('ownerid', 'team', guid(9), 'Sales Team'), ...lookup('parentcustomerid', 'contact', guid(8), 'Jane') },
      { primaryIdAttribute: 'contactid', attributes: ['new_tags', 'ownerid', 'parentcustomerid', 'statecode', 'statuscode'] },
      infos,
    );
    expect(rec.id).toBe('aaaaaaaa-0000-0000-0000-000000000001');
    expect(rec.values).toEqual({ new_tags: '1,2' });
    expect(rec.lookups.ownerid).toEqual({ id: guid(9), entity: 'team', name: 'Sales Team' });
    expect(rec.lookups.parentcustomerid?.entity).toBe('contact');
    expect(rec.state).toEqual({ statecode: 1, statuscode: 2 });
  });

  it('creates per-table configurations with writable defaults and one lookup rule per target', async () => {
    const { s } = envs();
    const t = await createTableConfig(s, 'account', 1);
    expect(t.attributes).toEqual(expect.arrayContaining(['name', 'accountnumber', 'parentaccountid', 'ownerid']));
    expect(t.attributes).not.toEqual(expect.arrayContaining(['createdon', 'statecode', 'revenue_calc', 'accountid']));
    const owner = t.lookupRules.filter((r) => r.attribute === 'ownerid');
    expect(owner.map((r) => r.targetEntity)).toEqual(['systemuser', 'team']);
    expect(owner[0]).toMatchObject({ strategy: 'attribute', matchAttribute: 'domainname', onUnresolved: 'fail' });
    expect(owner[1]).toMatchObject({ strategy: 'name' });
  });
});

// ---------------------------------------------------------------- dependencies

describe('Dependency analysis', () => {
  const t = (logicalName: string, sequence: number, lookups: [string, string][]): TableConfig => ({
    logicalName, displayName: logicalName, primaryIdAttribute: `${logicalName}id`, primaryNameAttribute: 'name', sequence, skip: false,
    attributes: lookups.map(([a]) => a), attributeInfo: lookups.map(([a, target]) => ({ logicalName: a, displayName: a, type: 'Lookup', attributeType: 'Lookup', targets: [target], category: 'writable' as const })),
    filter: { mode: 'builder', builder: { type: 'and', conditions: [] }, fetchXml: '' }, lookupRules: [], operation: { ...DEFAULT_OPERATION },
  });

  it('warns when a child runs before its parent and recommends an order without changing the plan', () => {
    const tables = [t('contact', 1, [['parentcustomerid', 'account']]), t('account', 2, []), t('opportunity', 3, [['customerid', 'account'], ['contactid', 'contact']])];
    const d = analyzeDependencies(tables);
    expect(d.orderOk).toBe(false);
    expect(d.warnings.some((w) => w.kind === 'order' && w.tables[0] === 'contact')).toBe(true);
    expect(d.recommendedOrder).toEqual(['account', 'contact', 'opportunity']);
    expect(tables[0].sequence).toBe(1);
    expect(applyOrder(tables, d.recommendedOrder).map((x) => `${x.sequence}:${x.logicalName}`)).toEqual(['1:account', '2:contact', '3:opportunity']);
  });

  it('detects circular and self references and defers forward lookups for staged migration', () => {
    const tables = [t('account', 1, [['primarycontactid', 'contact'], ['parentaccountid', 'account']]), t('contact', 2, [['parentcustomerid', 'account']])];
    const d = analyzeDependencies(tables);
    expect(d.cycles).toHaveLength(1);
    expect(d.warnings.map((w) => w.kind).sort()).toEqual(['cycle', 'self']);
    const plan = { tables, options: { ...DEFAULT_OPTIONS } };
    expect(isDeferred({ targetEntity: 'contact' }, tables[0], plan)).toBe(true);
    expect(isDeferred({ targetEntity: 'account' }, tables[0], plan)).toBe(true);
    expect(isDeferred({ targetEntity: 'account' }, tables[1], plan)).toBe(false);
    expect(isDeferred({ targetEntity: 'contact' }, tables[0], { tables, options: { ...DEFAULT_OPTIONS, stagedLookups: false } })).toBe(false);
  });
});

// ---------------------------------------------------------------- lookup resolution

describe('Lookup resolution engine (mocked target)', () => {
  const rule = (p: Partial<LookupRule> = {}): LookupRule => ({ attribute: 'parentaccountid', targetEntity: 'account', strategy: 'name', tryGuidFirst: false, onUnresolved: 'omit', onMultiple: 'fail', ...p });

  it('resolves by GUID, by name, by column, reports missing and multiple matches, and prefers the run map', async () => {
    const { target, t } = envs();
    target.insert('account', { accountid: guid(1), name: 'Contoso', accountnumber: 'A-1' });
    target.insert('account', { accountid: guid(2), name: 'Dup' });
    target.insert('account', { accountid: guid(3), name: 'Dup' });
    const map = new IdMap();
    const r = new LookupResolver(t, null, map);
    expect(await r.resolve({ id: guid(1), entity: 'account' }, rule({ strategy: 'guid' }))).toMatchObject({ status: 'resolved', via: 'guid', id: guid(1) });
    expect(await r.resolve({ id: guid(50), entity: 'account' }, rule({ strategy: 'guid' }))).toMatchObject({ status: 'missing' });
    expect(await r.resolve({ id: guid(51), entity: 'account', name: 'Contoso' }, rule())).toMatchObject({ status: 'resolved', via: 'name', id: guid(1) });
    expect(await r.resolve({ id: guid(52), entity: 'account', name: 'Dup' }, rule())).toMatchObject({ status: 'multiple', count: 2 });
    expect(await r.resolve({ id: guid(53), entity: 'account', match: { accountnumber: 'A-1' } }, rule({ strategy: 'attribute', matchAttribute: 'accountnumber' }))).toMatchObject({ status: 'resolved', id: guid(1) });
    expect(await r.resolve({ id: guid(54), entity: 'account', name: 'Nope' }, rule())).toMatchObject({ status: 'missing' });
    map.set('account', guid(60), guid(3));
    expect(await r.resolve({ id: guid(60), entity: 'account', name: 'Dup' }, rule())).toMatchObject({ status: 'resolved', via: 'map', id: guid(3) });
  });

  it('resolves system users by domain name (captured from the source) and owner teams only', async () => {
    const { source, target, s, t } = envs();
    source.insert('systemuser', { systemuserid: guid(10), fullname: 'Sam', domainname: 'sam@contoso.com' });
    target.insert('systemuser', { systemuserid: guid(11), fullname: 'Sam', domainname: 'sam@contoso.com' });
    target.insert('team', { teamid: guid(20), name: 'Sales', teamtype: 1 });
    target.insert('team', { teamid: guid(21), name: 'Sales', teamtype: 0 });
    const r = new LookupResolver(t, s, new IdMap());
    const userRule = defaultLookupRule('ownerid', 'systemuser', 'Owner');
    const recs: MigrationRecord[] = [{ id: guid(99), values: {}, lookups: { ownerid: { id: guid(10), entity: 'systemuser', name: 'Sam' } } }];
    await r.enrich(recs, [userRule]);
    expect(recs[0].lookups.ownerid?.match).toEqual({ domainname: 'sam@contoso.com' });
    expect(await r.resolve(recs[0].lookups.ownerid!, userRule, { ownerLookup: true })).toMatchObject({ status: 'resolved', id: guid(11), via: 'attribute' });
    const teamRule = defaultLookupRule('ownerid', 'team', 'Owner');
    // The access team (type 1) is ignored for ownership: exactly one owner team matches.
    expect(await r.resolve({ id: guid(30), entity: 'team', name: 'Sales' }, teamRule, { ownerLookup: true })).toMatchObject({ status: 'resolved', id: guid(21) });
    // Without the owner restriction both teams match → never pick one.
    expect(await r.resolve({ id: guid(31), entity: 'team', name: 'Sales' }, teamRule)).toMatchObject({ status: 'multiple' });
  });
});

// ---------------------------------------------------------------- engine

describe('Migration engine (mocked source + target)', () => {
  function seedSource(source: FakeDataverse) {
    source.insert('systemuser', { systemuserid: guid(100), fullname: 'Sam', domainname: 'sam@contoso.com' });
    for (let i = 1; i <= 5; i++) source.insert('account', { accountid: guid(200 + i), name: `Acc ${i}`, accountnumber: `A-${i}`, ...lookup('ownerid', 'systemuser', guid(100), 'Sam') });
    source.insert('contact', { contactid: guid(300), lastname: 'Smith', new_tags: '1,2', ...lookup('parentcustomerid', 'account', guid(201), 'Acc 1') });
  }
  function seedTarget(target: FakeDataverse) {
    target.insert('systemuser', { systemuserid: guid(110), fullname: 'Sam', domainname: 'sam@contoso.com' });
  }

  it('preserves GUIDs across pages, updates existing records, maps owners and resolves lookups between tables', async () => {
    const { source, target, s, t } = envs();
    seedSource(source);
    seedTarget(target);
    target.insert('account', { accountid: guid(203), name: 'Old name' });
    const plan = await planWith(s, ['account', 'contact'], (x) => ({ ...x, operation: { ...x.operation, pageSize: 2 } }));
    const report = await new MigrationEngine({ plan, source: s, target: t }).run();
    const acc = report.tables[0];
    expect(acc).toMatchObject({ retrieved: 5, created: 4, updated: 1, failed: 0, status: 'completed' });
    expect(target.rows('account').find((r) => r.accountid === guid(203))!.name).toBe('Acc 3');
    expect(target.rows('account').every((r) => r._ownerid_value === guid(110))).toBe(true);
    const createWrite = target.writes.find((w) => w.url.endsWith(`accounts(${guid(201)})`))!;
    expect(createWrite.method).toBe('PATCH');
    expect(createWrite.headers['If-None-Match']).toBe('*');
    expect(createWrite.body['ownerid@odata.bind']).toBe(`/systemusers(${guid(110)})`);
    const updateWrite = target.writes.find((w) => w.url.endsWith(`accounts(${guid(203)})`))!;
    expect(updateWrite.headers['If-Match']).toBe('*');
    const contact = target.rows('contact')[0];
    expect(contact.contactid).toBe(guid(300));
    expect(contact._parentcustomerid_value).toBe(guid(201));
    expect(contact.new_tags).toBe('1,2');
    expect(target.writes.find((w) => w.url.includes('contacts'))!.body).toHaveProperty('parentcustomerid_account@odata.bind');
    // FetchXML paging cookie was followed (5 records, page size 2 → 3 source pages)
    expect(source.transport.calls.filter((c) => c.url.includes('fetchXml') && c.url.includes('accounts')).length).toBe(3);
  });

  it('skips or reports conflicts for existing records according to the table setting', async () => {
    const { source, target, s, t } = envs();
    seedSource(source);
    seedTarget(target);
    target.insert('account', { accountid: guid(201), name: 'Keep' });
    let plan = await planWith(s, ['account'], (x) => ({ ...x, operation: { ...x.operation, onExisting: 'skip' } }));
    let report = await new MigrationEngine({ plan, source: s, target: t }).run();
    expect(report.tables[0]).toMatchObject({ skipped: 1, created: 4 });
    expect(target.rows('account').find((r) => r.accountid === guid(201))!.name).toBe('Keep');
    plan = await planWith(s, ['account'], (x) => ({ ...x, operation: { ...x.operation, onExisting: 'conflict' } }));
    report = await new MigrationEngine({ plan, source: s, target: t }).run();
    expect(report.tables[0].failed).toBe(5);
    expect(report.logs[0].errorCode).toBe('Conflict');
  });

  it('generates new GUIDs, keeps a source→target map and uses it for lookups of later tables', async () => {
    const { source, target, s, t } = envs();
    seedSource(source);
    seedTarget(target);
    const plan = await planWith(s, ['account', 'contact'], (x) => ({ ...x, operation: { ...x.operation, identity: 'new', matchAttributes: x.logicalName === 'account' ? ['accountnumber'] : [] } }));
    const engine = new MigrationEngine({ plan, source: s, target: t });
    const report = await engine.run();
    expect(report.tables[0].created).toBe(5);
    expect(target.writes.filter((w) => w.method === 'POST')).toHaveLength(6);
    const newAcc1 = engine.idMap.get('account', guid(201))!;
    expect(newAcc1).not.toBe(guid(201));
    expect(target.rows('contact')[0]._parentcustomerid_value).toBe(newAcc1);
    // Rerun: duplicate matching on accountnumber updates instead of creating again.
    const rerun = await new MigrationEngine({ plan: { ...plan, tables: [plan.tables[0]] }, source: s, target: t }).run();
    expect(rerun.tables[0]).toMatchObject({ created: 0, updated: 5 });
    expect(target.rows('account')).toHaveLength(5);
  });

  it('upserts by alternate key', async () => {
    const { source, target, s, t } = envs();
    seedSource(source);
    seedTarget(target);
    target.insert('account', { accountid: guid(900), name: 'Existing', accountnumber: 'A-1' });
    const plan = await planWith(s, ['account'], (x) => ({ ...x, operation: { ...x.operation, identity: 'upsert', upsertKey: 'ak_accountnumber' } }));
    const report = await new MigrationEngine({ plan, source: s, target: t }).run();
    expect(report.tables[0].failed).toBe(0);
    expect(target.rows('account')).toHaveLength(5);
    expect(target.rows('account').find((r) => r.accountnumber === 'A-1')!).toMatchObject({ accountid: guid(900), name: 'Acc 1' });
    expect(target.writes[0].url).toContain("accounts(accountnumber='A-1')");
  });

  it('applies unresolved-lookup behaviour, continues after failures and supports retry', async () => {
    const { source, target, s, t } = envs();
    seedSource(source); // the user does not exist in the target
    target.failOn = (_m, set, body) => (set === 'accounts' && body.name === 'Acc 2' ? 'Validation failed for Acc 2' : null);
    const plan = await planWith(s, ['account'], (x) => ({ ...x, lookupRules: x.lookupRules.map((r) => (r.attribute === 'ownerid' ? { ...r, onUnresolved: 'omit' as const } : r)) }));
    const engine = new MigrationEngine({ plan, source: s, target: t });
    const report = await engine.run();
    expect(report.tables[0]).toMatchObject({ created: 4, failed: 1, status: 'completed-with-errors' });
    expect(report.tables[0].unresolvedLookups).toBe(5);
    const fail = report.logs.find((l) => l.status === 'failed')!;
    expect(fail).toMatchObject({ table: 'account', sourceId: guid(202), errorMessage: 'Validation failed for Acc 2' });
    expect(fail.record?.values.name).toBe('Acc 2');
    expect(fail.lookupIssues?.[0]).toMatchObject({ attribute: 'ownerid', reason: 'missing', action: 'omit' });
    expect(target.writes[0].body).not.toHaveProperty('ownerid@odata.bind');
    // retry the failed record only
    target.failOn = undefined;
    const retry = await new MigrationEngine({ plan, source: s, target: t, records: arrayRecords(failedRecords(report)), onlyTables: ['account'], idMap: engine.idMap }).run();
    expect(retry.tables[0]).toMatchObject({ retrieved: 1, created: 1, failed: 0 });
    expect(target.rows('account')).toHaveLength(5);
    // failed records export is a valid, re-importable file
    expect(validateMigrationFile(failedRecordsFile(plan, report)).ok).toBe(true);
    expect(reportCsv(report).split('\n')[0]).toContain('sourceId');
  });

  it('fails a record when an owner cannot be resolved (never silently re-owned) and honours fail-fast', async () => {
    const { source, s, t } = envs();
    seedSource(source);
    const plan = await planWith(s, ['account', 'contact']);
    plan.options.failFast = true;
    const report = await new MigrationEngine({ plan, source: s, target: t }).run();
    expect(report.logs[0]).toMatchObject({ status: 'failed', errorCode: 'LookupUnresolved' });
    expect(report.tables.find((x) => x.table === 'contact')!.status).toBe('cancelled');
  });

  it('resolves self-references and circular lookups in the relink pass', async () => {
    const { source, target, s, t } = envs();
    seedTarget(target);
    source.insert('systemuser', { systemuserid: guid(100), fullname: 'Sam', domainname: 'sam@contoso.com' });
    source.insert('contact', { contactid: guid(400), lastname: 'Boss', ...lookup('parentcustomerid', 'account', guid(500), 'Parent') });
    source.insert('account', { accountid: guid(501), name: 'Child', ...lookup('parentaccountid', 'account', guid(500), 'Parent'), ...lookup('primarycontactid', 'contact', guid(400), 'Boss'), ...lookup('ownerid', 'systemuser', guid(100)) });
    source.insert('account', { accountid: guid(500), name: 'Parent', ...lookup('ownerid', 'systemuser', guid(100)) });
    const plan = await planWith(s, ['account', 'contact'], (x) => ({ ...x, lookupRules: x.lookupRules.map((r) => ({ ...r, strategy: 'guid' as const })) }));
    plan.tables[0].lookupRules = plan.tables[0].lookupRules.map((r) => (r.attribute === 'ownerid' ? { ...r, strategy: 'attribute' as const, matchAttribute: 'domainname' } : r));
    const report = await new MigrationEngine({ plan, source: s, target: t }).run();
    expect(report.tables.every((x) => x.failed === 0)).toBe(true);
    expect(report.relinkPass).toMatchObject({ succeeded: 1, failed: 0 });
    const child = target.rows('account').find((r) => r.accountid === guid(501))!;
    expect(child._parentaccountid_value).toBe(guid(500));
    expect(child._primarycontactid_value).toBe(guid(400));
    expect(target.rows('contact')[0]._parentcustomerid_value).toBe(guid(500));
  });

  it('dry run writes nothing and reports what would happen', async () => {
    const { source, target, s, t } = envs();
    seedSource(source);
    seedTarget(target);
    target.insert('account', { accountid: guid(201), name: 'x' });
    const plan = await planWith(s, ['account', 'contact']);
    const report = await new MigrationEngine({ plan, source: s, target: t, dryRun: true, dryRunLimit: 3 }).run();
    expect(target.writes).toHaveLength(0);
    expect(report.tables[0]).toMatchObject({ retrieved: 3, created: 2, updated: 1 });
    expect(report.tables[1].failed).toBe(0); // parent account is "planned" in the same run
  });

  it('pauses, resumes and cancels', async () => {
    const { source, target, s, t } = envs();
    seedSource(source);
    seedTarget(target);
    const plan = await planWith(s, ['account', 'contact'], (x) => ({ ...x, operation: { ...x.operation, parallelism: 1 } }));
    const controller = new RunController();
    controller.pause();
    const p = new MigrationEngine({ plan, source: s, target: t, controller }).run();
    await new Promise((r) => setTimeout(r, 30));
    expect(target.writes).toHaveLength(0);
    controller.cancel();
    const report = await p;
    expect(report.tables.map((x) => x.status)).toEqual(['cancelled', 'cancelled']);
  });

  it('applies status and preserves created on when configured', async () => {
    const { source, target, s, t } = envs();
    seedTarget(target);
    source.insert('account', { accountid: guid(600), name: 'Inactive', statecode: 1, statuscode: 2, createdon: '2020-01-01T00:00:00Z', ...lookup('ownerid', 'systemuser', guid(100)) });
    source.insert('systemuser', { systemuserid: guid(100), domainname: 'sam@contoso.com' });
    const plan = await planWith(s, ['account'], (x) => ({ ...x, attributes: [...x.attributes, 'statecode', 'statuscode', 'createdon'], operation: { ...x.operation, applyState: true, preserveCreatedOn: true } }));
    await new MigrationEngine({ plan, source: s, target: t }).run();
    const writes = target.writes.filter((w) => w.url.includes(guid(600)));
    expect(writes[0].body).toMatchObject({ name: 'Inactive', overriddencreatedon: '2020-01-01T00:00:00Z' });
    expect(writes[0].body).not.toHaveProperty('statecode');
    expect(writes[1].body).toEqual({ statecode: 1, statuscode: 2 });
  });

  it('refuses writes when the target is read-only', async () => {
    const { source, target, s } = envs();
    seedSource(source);
    const ro = target.client({ readOnly: true });
    const plan = await planWith(s, ['account'], (x) => ({ ...x, lookupRules: x.lookupRules.map((r) => ({ ...r, onUnresolved: 'omit' as const })) }));
    const report = await new MigrationEngine({ plan, source: s, target: ro }).run();
    expect(report.tables[0].failed).toBe(5);
    expect(report.logs[0].errorMessage).toMatch(/read-only/);
    expect(target.writes).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- JSON

describe('JSON export / import', () => {
  it('exports per-table records with lookup match data, validates, and imports without the source', async () => {
    const { source, s } = envs();
    source.insert('systemuser', { systemuserid: guid(100), fullname: 'Sam', domainname: 'sam@contoso.com' });
    for (let i = 1; i <= 3; i++) source.insert('account', { accountid: guid(700 + i), name: `J${i}`, accountnumber: `J-${i}`, ...lookup('ownerid', 'systemuser', guid(100), 'Sam') });
    source.insert('contact', { contactid: guid(710), lastname: 'Only', ...lookup('parentcustomerid', 'account', guid(701), 'J1') });
    const plan = await planWith(s, ['account', 'contact'], (x) => (x.logicalName === 'account'
      ? { ...x, attributes: ['name', 'accountnumber', 'ownerid'], filter: { ...x.filter, builder: { type: 'and', conditions: [{ id: '1', attribute: 'name', operator: 'ne', value: 'zzz' }] } }, operation: { ...x.operation, pageSize: 2 } }
      : { ...x, attributes: ['lastname', 'parentcustomerid'] }));
    const { parts, counts } = await exportWithRecords(s, plan);
    expect(counts).toEqual({ account: 3, contact: 1 });
    const text = parts.join('');
    expect(text).not.toMatch(/token|password/i);
    const v = validateMigrationFile(text);
    expect(v.ok).toBe(true);
    expect(v.stats).toMatchObject({ tables: 2, records: 4 });
    const acc = v.file!.tables[0];
    expect(acc.attributes).toEqual(['name', 'accountnumber', 'ownerid']);
    expect(acc.records![0].lookups.ownerid).toMatchObject({ entity: 'systemuser', match: { domainname: 'sam@contoso.com' } });
    expect(v.file!.tables[1].attributes).toEqual(['lastname', 'parentcustomerid']);

    // import into a fresh target; the source is NOT connected
    const target = new FakeDataverse(TGT, crmModel());
    target.insert('systemuser', { systemuserid: guid(120), fullname: 'Sam', domainname: 'sam@contoso.com' });
    const { plan: imported, records } = planFromFile(v.file!);
    expect(imported.mode).toBe('import');
    const report = await new MigrationEngine({ plan: imported, target: target.client(), source: null, records: arrayRecords(records) }).run();
    expect(report.tables.map((x) => x.created)).toEqual([3, 1]);
    expect(target.rows('account').every((r) => r._ownerid_value === guid(120))).toBe(true);
    expect(target.rows('contact')[0]._parentcustomerid_value).toBe(guid(701));
    expect(source.transport.calls.length).toBeGreaterThan(0);
  });

  it('round-trips a plan template (configuration only)', async () => {
    const { s } = envs();
    const plan = await planWith(s, ['account', 'contact']);
    const v = validateMigrationFile(exportPlanTemplate(plan, s));
    expect(v.ok).toBe(true);
    expect(v.stats?.hasRecords).toBe(false);
    expect(v.file!.sourceEnvironment?.url).toBe(SRC);
    expect(planFromFile(v.file!).plan.tables.map((x) => x.logicalName)).toEqual(['account', 'contact']);
  });

  it('rejects invalid, newer, credential-bearing and inconsistent files with a report', () => {
    expect(validateMigrationFile('nope').issues[0].message).toMatch(/Not valid JSON/);
    expect(validateMigrationFile('{"format":"x"}').ok).toBe(false);
    expect(validateMigrationFile('{"format":"ppsc.datamigration","schemaVersion":"2.0"}').issues[0].message).toMatch(/newer/);
    const base = { format: 'ppsc.datamigration', schemaVersion: '1.0', migrationName: 'x', exportedOn: 'now', tables: [{ logicalName: 'account', primaryIdAttribute: 'accountid', sequence: 1, attributes: ['name'], filter: {}, records: [{ id: guid(1), values: {} }, { id: guid(1), values: {} }] }] };
    const dup = validateMigrationFile(JSON.stringify(base));
    expect(dup.ok).toBe(false);
    expect(dup.issues.some((i) => /duplicate record id/.test(i.message))).toBe(true);
    const secret = validateMigrationFile(JSON.stringify({ ...base, access_token: 'abc' }));
    expect(secret.issues[0].message).toMatch(/Credential/);
    const minor = validateMigrationFile(JSON.stringify({ ...base, schemaVersion: '1.1', tables: [{ ...base.tables[0], records: [] }] }));
    expect(minor.ok).toBe(true);
    expect(minor.issues[0].severity).toBe('warning');
  });
});

// ---------------------------------------------------------------- preview

describe('Preview & validation', () => {
  it('reports counts, missing target columns, required columns and invalid alternate keys', async () => {
    const { source, s } = envs();
    for (let i = 0; i < 4; i++) source.insert('account', { accountid: guid(800 + i), name: `P${i}` });
    const tgtModel = crmModel();
    tgtModel[0].attributes = tgtModel[0].attributes.filter((a) => a.LogicalName !== 'accountnumber');
    tgtModel[0].attributes.push({ LogicalName: 'new_required', AttributeType: 'String', RequiredLevel: { Value: 'ApplicationRequired' } });
    const target = new FakeDataverse(TGT, tgtModel);
    const plan = await planWith(s, ['account'], (x) => ({ ...x, operation: { ...x.operation, identity: 'upsert', upsertKey: 'missing_key' } }));
    const p = await previewTable(plan.tables[0], s, target.client());
    expect(p.count).toEqual({ count: 4, capped: false });
    expect(p.missingInTarget).toContain('accountnumber');
    expect(p.requiredMissing).toContain('new_required');
    expect(p.blocking.some((b) => /missing_key/.test(b))).toBe(true);
  });
});
