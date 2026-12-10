import { beforeEach, describe, expect, it } from 'vitest';
import { MockTransport, dvError, header, json, makeClient, makeEnv } from './helpers';
import { MetadataService } from '../src/shared/services/MetadataService';
import { applyFormXmlLabels, exportTranslationsCsv, mergeLabel, parseFormXmlLabels, stripAnnotations, TranslationService, validateTranslationImport, verifyFormXmlLabels, type TranslationItem } from '../src/shared/services/TranslationService';
import { EnvironmentVariableService, mapDefinition, validateEnvVarValue } from '../src/shared/services/EnvironmentVariableService';
import { buildClonePayload, classifyField, resolveNavigation, type CloneField } from '../src/shared/services/CloneService';
import { AuditService, buildAuditFilter, diffAuditValues, parseChangeData } from '../src/shared/services/AuditService';
import { WebResourceService } from '../src/shared/services/WebResourceService';
import { base64ToUtf8, utf8ToBase64 } from '../src/shared/utils/encoding';
import { buildTraceFilter, mapTrace } from '../src/shared/services/PluginTraceService';
import { ChoiceService } from '../src/shared/services/ChoiceService';
import type { AttributeMetadata } from '../src/shared/types/dataverse';

const env = makeEnv();
const ENTITIES = { value: [{ LogicalName: 'account', EntitySetName: 'accounts', PrimaryIdAttribute: 'accountid', PrimaryNameAttribute: 'name', ObjectTypeCode: 1 }, { LogicalName: 'contact', EntitySetName: 'contacts', PrimaryIdAttribute: 'contactid', PrimaryNameAttribute: 'fullname', ObjectTypeCode: 2 }] };
beforeEach(() => MetadataService.clearCache());

describe('MetadataService (mocked)', () => {
  it('lists and caches entity definitions', async () => {
    const t = new MockTransport(() => json(ENTITIES));
    const c = makeClient(env, t);
    expect(await MetadataService.entitySetName(c, 'contact')).toBe('contacts');
    await MetadataService.listEntities(c);
    expect(t.calls).toHaveLength(1);
    await expect(MetadataService.getEntity(c, 'nope')).rejects.toThrow(/not found/);
  });

  it('merges typed attribute casts (lookup targets, max length, file size)', async () => {
    const t = new MockTransport((r) => {
      if (r.url.includes('LookupAttributeMetadata')) return json({ value: [{ LogicalName: 'parentaccountid', Targets: ['account'] }] });
      if (r.url.includes('StringAttributeMetadata')) return json({ value: [{ LogicalName: 'name', MaxLength: 160, Format: 'Text' }] });
      if (r.url.includes('FileAttributeMetadata')) return json({ value: [{ LogicalName: 'doc', MaxSizeInKB: 32768 }] });
      if (r.url.includes('ImageAttributeMetadata')) return dvErrorLike();
      return json({ value: [{ LogicalName: 'name', AttributeType: 'String' }, { LogicalName: 'parentaccountid', AttributeType: 'Lookup' }, { LogicalName: 'doc', AttributeType: 'Virtual' }] });
    });
    const attrs = await MetadataService.getAttributes(makeClient(env, t), 'account');
    expect(attrs.find((a) => a.LogicalName === 'name')?.MaxLength).toBe(160);
    expect(attrs.find((a) => a.LogicalName === 'parentaccountid')?.Targets).toEqual(['account']);
    expect(attrs.find((a) => a.LogicalName === 'doc')?.MaxSizeInKB).toBe(32768);
  });

  it('builds PublishXml for entities, web resources and option sets', async () => {
    const t = new MockTransport(() => ({ status: 204 }));
    await MetadataService.publish(makeClient(env, t), { entities: ['account'], webResourceIds: ['A0000000-0000-0000-0000-000000000000'], optionSets: ['new_tier'] });
    expect(t.last.url).toContain('/PublishXml');
    expect(JSON.parse(t.last.bodyText!).ParameterXml).toBe('<importexportxml><entities><entity>account</entity></entities><webresources><webresource>{a0000000-0000-0000-0000-000000000000}</webresource></webresources><optionsets><optionset>new_tier</optionset></optionsets></importexportxml>');
  });

  it('retrieves provisioned languages with the base language first', async () => {
    const t = new MockTransport((r) => (r.url.includes('RetrieveProvisionedLanguages') ? json({ RetrieveProvisionedLanguages: [1036, 1033, 1025] }) : json({ value: [{ languagecode: 1033 }] })));
    expect(await MetadataService.languages(makeClient(env, t))).toEqual({ base: 1033, provisioned: [1033, 1025, 1036] });
  });
});

function dvErrorLike() {
  return json({ error: { message: 'Not supported' } }, 400);
}

const FORM_XML = `<form><tabs><tab name="general" id="{t1}"><labels><label description="General" languagecode="1033"/><label description="Général" languagecode="1036"/></labels><columns><column><sections><section name="s1" id="{s1}"><labels><label description="Summary" languagecode="1033"/></labels><rows><row><cell id="{c1}"><labels><label description="Account Name" languagecode="1033"/></labels><control id="name" datafieldname="name"/></cell></row></rows></section></sections></column></columns></tab></tabs><header><rows><row><cell id="{h1}"><labels><label description="Owner" languagecode="1033"/></labels><control id="header_ownerid" datafieldname="ownerid"/></cell></row></rows></header></form>`;

describe('Translation handling', () => {
  it('parses tab/section/field/header labels from form XML', () => {
    const items = parseFormXmlLabels(FORM_XML, 'account', 'f1', 'Main');
    expect(items.map((i) => [i.kind, i.key, i.labels[1033]])).toEqual([
      ['form-tab', '{t1}', 'General'],
      ['form-section', '{s1}', 'Summary'],
      ['form-field', '{c1}', 'Account Name'],
      ['form-header', '{h1}', 'Owner'],
    ]);
    expect(items[0].labels[1036]).toBe('Général');
  });

  it('writes label changes back into form XML (update + insert)', () => {
    const xml = applyFormXmlLabels(FORM_XML, [{ elementId: '{s1}', languageCode: 1036, label: 'Résumé' }, { elementId: '{t1}', languageCode: 1033, label: 'Main' }]);
    const items = parseFormXmlLabels(xml, 'account', 'f1', 'Main');
    expect(items.find((i) => i.key === '{s1}')!.labels).toEqual({ 1033: 'Summary', 1036: 'Résumé' });
    expect(items.find((i) => i.key === '{t1}')!.labels[1033]).toBe('Main');
    expect(() => applyFormXmlLabels(FORM_XML, [{ elementId: '{zz}', languageCode: 1033, label: 'x' }])).toThrow(/not found/);
  });

  it('exports CSV and validates imports (changes, base-language rule, non-editable, unknown rows)', () => {
    const items: TranslationItem[] = [
      { id: 'attribute-display|account|name', kind: 'attribute-display', entity: 'account', key: 'name', context: 'name', labels: { 1033: 'Account Name', 1036: '' }, editable: true },
      { id: 'grid-column|account|*', kind: 'grid-column', entity: 'account', key: '*', context: 'grid', labels: {}, editable: false, reason: 'not stored' },
    ];
    const csv = exportTranslationsCsv(items, [1033, 1036]);
    expect(csv.split('\r\n')[0]).toBe('Id,Kind,Entity,Key,Context,Editable,1033,1036');
    const edited = 'Id,1033,1036,1041\r\nattribute-display|account|name,Account Name,Nom du compte,x\r\ngrid-column|account|*,Changed,\r\nunknown|x,a,b';
    const v = validateTranslationImport(edited, items, [1033, 1036], 1033);
    expect(v.changes).toEqual([{ item: items[0], languageCode: 1036, before: '', after: 'Nom du compte' }]);
    expect(v.errors[0]).toMatch(/not editable/);
    expect(v.warnings.join(' ')).toMatch(/1041 is not provisioned/);
    expect(v.warnings.join(' ')).toMatch(/not loaded/);
    const emptyBase = validateTranslationImport('Id,1033\r\nattribute-display|account|name,', items, [1033], 1033);
    expect(emptyBase.errors[0]).toMatch(/cannot be empty/);
    expect(validateTranslationImport('foo,bar\r\n1,2', items, [1033], 1033).errors[0]).toMatch(/Missing required "Id"/);
  });

  it('merges labels and strips annotations for metadata PUT', () => {
    const m = mergeLabel({ LocalizedLabels: [{ Label: 'A', LanguageCode: 1033 }] }, 1036, 'B');
    expect(m.LocalizedLabels).toEqual([{ Label: 'A', LanguageCode: 1033 }, { Label: 'B', LanguageCode: 1036 }]);
    expect(stripAnnotations({ '@odata.context': 'x', '@odata.type': '#T', LogicalName: 'n', 'x@OData.Community': 1 })).toEqual({ '@odata.type': '#T', LogicalName: 'n' });
  });

  it('applies changes with the correct API per label type and publishes', async () => {
    const t = new MockTransport((r) => {
      if (r.method === 'GET' && r.url.includes('Attributes(')) return json({ '@odata.context': 'c', '@odata.type': '#Microsoft.Dynamics.CRM.StringAttributeMetadata', LogicalName: 'name', DisplayName: { LocalizedLabels: [{ Label: 'Account Name', LanguageCode: 1033 }] } });
      if (r.method === 'GET' && r.url.includes('systemforms')) return json({ formxml: FORM_XML });
      return { status: 204 };
    });
    const c = makeClient(env, t);
    const attrItem: TranslationItem = { id: 'a', kind: 'attribute-display', entity: 'account', key: 'name', context: 'name', labels: {}, editable: true };
    const formItem: TranslationItem = { id: 'f', kind: 'form-tab', entity: 'account', key: '{t1}', formId: 'f1', context: 'tab', labels: {}, editable: true };
    const optItem: TranslationItem = { id: 'o', kind: 'option', entity: 'account', key: 'industrycode:1', context: 'opt', labels: {}, editable: true, optionTarget: { attribute: 'industrycode', value: 1, kind: 'Picklist' } };
    const res = await TranslationService.applyChanges(c, [
      { item: attrItem, languageCode: 1036, before: '', after: 'Nom' },
      { item: formItem, languageCode: 1036, before: 'Général', after: 'Général 2' },
      { item: optItem, languageCode: 1036, before: '', after: 'Comptabilité' },
    ]);
    expect(res.failed).toEqual([]);
    const put = t.calls.find((r) => r.method === 'PUT')!;
    expect(header(put, 'MSCRM.MergeLabels')).toBe('true');
    expect(JSON.parse(put.bodyText!).DisplayName.LocalizedLabels).toContainEqual({ Label: 'Nom', LanguageCode: 1036 });
    expect(JSON.parse(put.bodyText!)['@odata.context']).toBeUndefined();
    const patch = t.calls.find((r) => r.method === 'PATCH')!;
    expect(JSON.parse(patch.bodyText!).formxml).toContain('Général 2');
    const opt = t.calls.find((r) => r.url.endsWith('/UpdateOptionValue'))!;
    expect(JSON.parse(opt.bodyText!)).toMatchObject({ EntityLogicalName: 'account', AttributeLogicalName: 'industrycode', Value: 1, MergeLabels: true });
    const pubIdx = t.calls.findIndex((r) => r.url.includes('PublishXml'));
    expect(pubIdx).toBeGreaterThan(-1);
    // the published form is re-read after publishing to verify the result
    expect(t.calls.slice(pubIdx + 1).some((r) => r.method === 'GET' && r.url.includes('systemforms'))).toBe(true);
  });
});

describe('Environment variables', () => {
  const row = { environmentvariabledefinitionid: 'd1', schemaname: 'new_ApiUrl', displayname: 'API URL', type: 100000000, defaultvalue: 'https://default', environmentvariabledefinition_environmentvariablevalue: [{ environmentvariablevalueid: 'v1', value: 'https://current' }] };
  it('distinguishes definition default from current value', () => {
    const v = mapDefinition(row);
    expect(v).toMatchObject({ defaultValue: 'https://default', currentValue: 'https://current', effectiveValue: 'https://current', valueId: 'v1', typeLabel: 'String' });
    expect(mapDefinition({ ...row, environmentvariabledefinition_environmentvariablevalue: [] }).effectiveValue).toBe('https://default');
  });
  it('validates values per type', () => {
    expect(validateEnvVarValue(100000001, 'abc')).toMatch(/number/);
    expect(validateEnvVarValue(100000002, 'maybe')).toMatch(/yes/);
    expect(validateEnvVarValue(100000003, '{bad')).toMatch(/Invalid JSON/);
    expect(validateEnvVarValue(100000005, 'x')).toMatch(/Key Vault/);
    expect(validateEnvVarValue(100000003, '{"a":1}')).toBeNull();
  });
  it('updates an existing value, creates a missing one, deletes', async () => {
    const t = new MockTransport(() => ({ status: 204, headers: { 'odata-entityid': `${env.url}/api/data/v9.2/environmentvariablevalues(11111111-1111-1111-1111-111111111111)` } }));
    const c = makeClient(env, t);
    await EnvironmentVariableService.setValue(c, mapDefinition(row), 'https://new');
    expect(t.last).toMatchObject({ method: 'PATCH' });
    expect(t.last.url).toContain('environmentvariablevalues(');
    await EnvironmentVariableService.setValue(c, mapDefinition({ ...row, environmentvariabledefinitionid: '22222222-2222-2222-2222-222222222222', environmentvariabledefinition_environmentvariablevalue: [] }), 'https://new');
    expect(t.last.method).toBe('POST');
    expect(JSON.parse(t.last.bodyText!)).toMatchObject({ value: 'https://new', 'EnvironmentVariableDefinitionId@odata.bind': '/environmentvariabledefinitions(22222222-2222-2222-2222-222222222222)' });
    await EnvironmentVariableService.deleteValue(c, mapDefinition(row));
    expect(t.last.method).toBe('DELETE');
    await expect(EnvironmentVariableService.setValue(c, mapDefinition({ ...row, type: 100000001 }), 'x')).rejects.toThrow(/number/);
  });
});

describe('Record cloning', () => {
  const am = (n: string, type: string, extra: Partial<AttributeMetadata> = {}): AttributeMetadata => ({ MetadataId: n, LogicalName: n, SchemaName: n, AttributeType: type, IsValidForCreate: true, ...extra });
  const record = { accountid: 'A', name: 'Contoso', createdon: '2020', _primarycontactid_value: '11111111-1111-1111-1111-111111111111', '_primarycontactid_value@Microsoft.Dynamics.CRM.lookuplogicalname': 'contact', revenue: 5, statecode: 0, entityimage: 'xx', calc: 1 };
  it('excludes primary keys, system-managed, derived, not-createable and file/image columns', () => {
    expect(classifyField(am('accountid', 'Uniqueidentifier', { IsPrimaryId: true }), record, 'accountid').locked).toMatch(/Primary key/);
    expect(classifyField(am('createdon', 'DateTime'), record, 'accountid').locked).toMatch(/System-managed/);
    expect(classifyField(am('statecode', 'State'), record, 'accountid').locked).toMatch(/System-managed/);
    expect(classifyField(am('revenue_base', 'Money', { AttributeOf: 'revenue' }), record, 'accountid').locked).toMatch(/Derived/);
    expect(classifyField(am('calc', 'Decimal', { IsValidForCreate: false }), record, 'accountid').locked).toMatch(/Not valid for create/);
    expect(classifyField(am('doc', 'Virtual', { AttributeTypeName: { Value: 'FileType' } }), record, 'accountid').locked).toMatch(/File\/image/);
    expect(classifyField(am('name', 'String'), record, 'accountid')).toMatchObject({ include: true, value: 'Contoso' });
  });
  it('binds lookups via navigation properties and applies overrides', () => {
    expect(resolveNavigation('primarycontactid', 'contact', [{ MetadataId: '1', SchemaName: 's', ReferencingAttribute: 'primarycontactid', ReferencedEntity: 'contact', ReferencingEntityNavigationPropertyName: 'primarycontactid' }])).toBe('primarycontactid');
    const fields: CloneField[] = [
      { logicalName: 'name', displayName: 'Name', type: 'String', value: 'Contoso', include: true },
      { logicalName: 'revenue', displayName: 'Revenue', type: 'Money', value: 5, include: false },
      { logicalName: 'primarycontactid', displayName: 'PC', type: 'Lookup', value: 'x', include: true, lookup: { entity: 'contact', id: '11111111-1111-1111-1111-111111111111', navigationProperty: 'primarycontactid', entitySet: 'contacts' } },
      { logicalName: 'accountid', displayName: 'Id', type: 'Uniqueidentifier', value: 'A', include: true, locked: 'Primary key' },
    ];
    expect(buildClonePayload(fields, { name: 'Contoso (clone)' })).toEqual({ name: 'Contoso (clone)', 'primarycontactid@odata.bind': '/contacts(11111111-1111-1111-1111-111111111111)' });
  });
});

describe('Audit rendering', () => {
  it('diffs AttributeAuditDetail old/new values with formatted values and lookups', () => {
    const changes = diffAuditValues(
      { name: 'Old', '_parentaccountid_value': 'p1', '_parentaccountid_value@OData.Community.Display.V1.FormattedValue': 'Parent A', revenue: 1 },
      { name: 'New', '_parentaccountid_value': 'p2', '_parentaccountid_value@OData.Community.Display.V1.FormattedValue': 'Parent B', '_parentaccountid_value@Microsoft.Dynamics.CRM.lookuplogicalname': 'account', revenue: 1 },
    );
    expect(changes.find((c) => c.attribute === 'name')).toMatchObject({ oldValue: 'Old', newValue: 'New' });
    expect(changes.find((c) => c.attribute === 'parentaccountid')).toMatchObject({ oldFormatted: 'Parent A', newFormatted: 'Parent B', lookupEntity: 'account' });
  });
  it('parses changedata JSON and tolerates legacy text', () => {
    expect(parseChangeData('{"changedAttributes":[{"logicalName":"name","oldValue":"a","newValue":"b"}]}')).toEqual([{ attribute: 'name', oldValue: 'a', newValue: 'b' }]);
    expect(parseChangeData('legacy~format')[0].attribute).toBe('(raw)');
    expect(parseChangeData(null)).toEqual([]);
  });
  it('builds audit filters', () => {
    expect(buildAuditFilter({ entity: 'account', operation: 2, userId: '{A0000000-0000-0000-0000-000000000000}' })).toBe("objecttypecode eq 'account' and _userid_value eq a0000000-0000-0000-0000-000000000000 and operation eq 2");
  });
  it('retrieves record history via RetrieveRecordChangeHistory and sorts newest first', async () => {
    const t = new MockTransport((r) => {
      if (r.url.includes('EntityDefinitions')) return json(ENTITIES);
      return json({ AuditDetailCollection: { AuditDetails: [
        { '@odata.type': '#Microsoft.Dynamics.CRM.AttributeAuditDetail', AuditRecord: { auditid: '1', createdon: '2024-01-01T00:00:00Z', operation: 2, action: 2, '_userid_value@OData.Community.Display.V1.FormattedValue': 'John' }, OldValue: { name: 'a' }, NewValue: { name: 'b' } },
        { '@odata.type': '#Microsoft.Dynamics.CRM.AttributeAuditDetail', AuditRecord: { auditid: '2', createdon: '2024-02-01T00:00:00Z', operation: 1, action: 1 }, OldValue: null, NewValue: { name: 'a' } },
      ] } });
    });
    const entries = await AuditService.recordHistory(makeClient(env, t), 'account', 'A0000000-0000-0000-0000-000000000000');
    expect(decodeURIComponent(t.last.url)).toContain('RetrieveRecordChangeHistory(Target=@t)?@t={"@odata.id":"accounts(a0000000-0000-0000-0000-000000000000)"}');
    expect(entries.map((e) => e.auditId)).toEqual(['2', '1']);
    expect(entries[1]).toMatchObject({ operationLabel: 'Update', userName: 'John', changes: [{ attribute: 'name', oldValue: 'a', newValue: 'b' }] });
  });
  it('deletes record change history only through the documented action', async () => {
    const t = new MockTransport((r) => (r.url.includes('EntityDefinitions') ? json(ENTITIES) : json({ DeletedEntriesCount: 3 })));
    expect(await AuditService.deleteRecordHistory(makeClient(env, t), 'account', 'A0000000-0000-0000-0000-000000000000')).toBe(3);
    expect(t.last.url).toContain('/DeleteRecordChangeHistory');
    expect(JSON.parse(t.last.bodyText!)).toEqual({ Target: { '@odata.type': 'Microsoft.Dynamics.CRM.account', accountid: 'a0000000-0000-0000-0000-000000000000' } });
  });
});

describe('Web resources', () => {
  it('decodes content, snapshots the server version, then saves base64 UTF-8', async () => {
    const original = 'function a(){ return "é"; }';
    const t = new MockTransport((r) => (r.method === 'GET' ? json({ webresourceid: 'w1', name: 'new_/a.js', webresourcetype: 3, content: utf8ToBase64(original) }) : { status: 204 }));
    const c = makeClient(env, t);
    const { content } = await WebResourceService.getContent(c, 'A0000000-0000-0000-0000-000000000000');
    expect(content).toBe(original);
    await WebResourceService.save(c, 'A0000000-0000-0000-0000-000000000000', 'function b(){}');
    const patch = t.calls.find((r) => r.method === 'PATCH')!;
    expect(base64ToUtf8(JSON.parse(patch.bodyText!).content)).toBe('function b(){}');
    const snaps = await WebResourceService.snapshots(env.id, 'A0000000-0000-0000-0000-000000000000');
    expect(snaps[0].content).toBe(original);
  });
  it('stores and clears local drafts per environment', async () => {
    await WebResourceService.saveDraft({ webResourceId: 'X', name: 'n', environmentId: env.id, content: 'draft', baseHash: 'h', savedAt: '' });
    expect((await WebResourceService.getDraft(env.id, 'X'))?.content).toBe('draft');
    expect(await WebResourceService.getDraft('https://other.crm.dynamics.com', 'X')).toBeNull();
    await WebResourceService.deleteDraft(env.id, 'X');
    expect(await WebResourceService.getDraft(env.id, 'X')).toBeNull();
  });
});

describe('Plugin traces & choices', () => {
  it('builds trace filters and maps rows', () => {
    expect(buildTraceFilter({ typeName: 'Contoso', messageName: 'Update', onlyExceptions: true })).toBe("contains(typename,'Contoso') and messagename eq 'Update' and exceptiondetails ne null and exceptiondetails ne ''");
    expect(mapTrace({ plugintracelogid: '1', typename: 'T', exceptiondetails: 'boom', performanceexecutionduration: 12, mode: 1 })).toMatchObject({ hasException: true, durationMs: 12, mode: 'Asynchronous' });
  });
  it('pages plugin trace logs with $count and maxpagesize', async () => {
    const { PluginTraceService } = await import('../src/shared/services/PluginTraceService');
    const t = new MockTransport(() => json({ value: [{ plugintracelogid: '1' }], '@odata.count': 99, '@odata.nextLink': 'n' }));
    const r = await PluginTraceService.page(makeClient(env, t), { entity: 'account' }, 25);
    expect(header(t.last, 'Prefer')).toContain('odata.maxpagesize=25');
    expect(r).toMatchObject({ count: 99, nextLink: 'n' });
  });
  it('lists table choices from typed attribute casts', async () => {
    const t = new MockTransport((r) =>
      r.url.includes('PicklistAttributeMetadata') && !r.url.includes('MultiSelect')
        ? json({ value: [{ LogicalName: 'industrycode', DisplayName: { UserLocalizedLabel: { Label: 'Industry' } }, OptionSet: { MetadataId: 'm', Name: 'account_industrycode', IsGlobal: false, Options: [{ Value: 1, Label: { LocalizedLabels: [{ Label: 'Accounting', LanguageCode: 1033 }, { Label: 'Comptabilité', LanguageCode: 1036 }], UserLocalizedLabel: { Label: 'Accounting', LanguageCode: 1033 } } }] }, GlobalOptionSet: null }] })
        : json({ value: [] }),
    );
    const sets = await ChoiceService.listForEntity(makeClient(env, t), 'account');
    expect(sets[0]).toMatchObject({ name: 'industrycode', isGlobal: false, entity: 'account', options: [{ value: 1, label: 'Accounting', labels: { 1033: 'Accounting', 1036: 'Comptabilité' } }] });
  });
});

describe('Translation reliability (unpublished base, form name, verification)', () => {
  const PUB_XML = FORM_XML; // published layer still shows the old label
  const WORKING_XML = FORM_XML.replace('Summary', 'Summary (unpublished edit)');

  it('bases form edits on the unpublished working copy, not the published layer', async () => {
    let wrote = '';
    const t = new MockTransport((r) => {
      if (r.method === 'GET' && r.url.includes('RetrieveUnpublished')) return json({ formxml: WORKING_XML, name: 'Main' });
      if (r.method === 'GET' && r.url.includes('systemforms')) return json({ formxml: PUB_XML, name: 'Main' });
      if (r.method === 'PATCH') wrote = JSON.parse(r.bodyText!).formxml;
      return { status: 204 };
    });
    const c = makeClient(env, t);
    const tab: TranslationItem = { id: 'f', kind: 'form-tab', entity: 'account', key: '{t1}', formId: 'f1', context: 'tab', labels: {}, editable: true };
    await TranslationService.applyChanges(c, [{ item: tab, languageCode: 1036, before: '', after: 'Nouveau' }]);
    expect(wrote).toContain('Summary (unpublished edit)'); // earlier unpublished work preserved
    expect(wrote).toContain('Nouveau');
  });

  it('reports labels that are saved but not visible in the published form', async () => {
    const t = new MockTransport((r) => {
      if (r.method === 'GET' && r.url.includes('systemforms')) return json({ formxml: PUB_XML, name: 'Main' });
      return { status: 204 };
    });
    const c = makeClient(env, t);
    const tab: TranslationItem = { id: 'f', kind: 'form-tab', entity: 'account', key: '{t1}', formId: 'f1', context: 'tab', labels: {}, editable: true };
    const r = await TranslationService.applyChanges(c, [{ item: tab, languageCode: 1036, before: '', after: 'Nouveau' }]);
    expect(r.published).toBe(true);
    expect(r.verified).toBe(0);
    expect(r.unverified[0]).toMatchObject({ expected: 'Nouveau', actual: 'Général' });
  });

  it('confirms labels once the published form carries them', () => {
    const r = verifyFormXmlLabels(FORM_XML, [{ elementId: '{t1}', languageCode: 1036, label: 'Général', context: 'tab' }, { elementId: '{s1}', languageCode: 1036, label: 'Résumé', context: 'sec' }]);
    expect(r.verified).toBe(1);
    expect(r.unverified).toHaveLength(1);
  });

  it('a failed publish is surfaced, not swallowed, and does not discard item results', async () => {
    const t = new MockTransport((r) => {
      if (r.url.includes('PublishXml')) return dvError(500, 'publish exploded');
      if (r.method === 'GET') return json({ formxml: FORM_XML, name: 'Main' });
      return { status: 204 };
    });
    const c = makeClient(env, t);
    const tab: TranslationItem = { id: 'f', kind: 'form-tab', entity: 'account', key: '{t1}', formId: 'f1', context: 'tab', labels: {}, editable: true };
    const r = await TranslationService.applyChanges(c, [{ item: tab, languageCode: 1036, before: '', after: 'X' }]);
    expect(r.published).toBe(false);
    expect(r.ok).toHaveLength(1);
    expect(r.failed.some((f) => /NOT visible/.test(f.error))).toBe(true);
  });

  it('writes the form display name with SetLocLabels, merging existing languages', async () => {
    const t = new MockTransport((r) => {
      if (r.url.includes('RetrieveLocLabels')) return json({ Label: { LocalizedLabels: [{ Label: 'Main', LanguageCode: 1033 }] } });
      return { status: 204 };
    });
    const c = makeClient(env, t);
    const nm: TranslationItem = { id: 'n', kind: 'form-name', entity: 'account', key: 'f1', formId: 'f1', context: 'Main › form display name', labels: { 1033: 'Main' }, editable: true };
    await TranslationService.applyChanges(c, [{ item: nm, languageCode: 1036, before: '', after: 'Principal' }]);
    const set = t.calls.find((r) => r.url.endsWith('/SetLocLabels'))!;
    const body = JSON.parse(set.bodyText!);
    expect(body.AttributeName).toBe('name');
    expect(body.Labels.map((l: any) => [l.LanguageCode, l.Label])).toEqual([[1033, 'Main'], [1036, 'Principal']]);
  });
});
