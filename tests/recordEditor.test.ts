import { describe, expect, it } from 'vitest';
import { MockTransport, header, json, makeClient, makeEnv } from './helpers';
import { buildEditorAttribute, editorKindFor } from '../src/shared/services/recordEditor/AttributeMetadataResolver';
import { AttributeValidationService } from '../src/shared/services/recordEditor/AttributeValidationService';
import { LookupResolverService } from '../src/shared/services/recordEditor/LookupResolverService';
import { buildUpdatePayload, displayValue, resetAttribute, setProposed, toEditorValue, validateChangeSet } from '../src/shared/services/recordEditor/RecordEditorService';
import { ChangeEntrySchema, type EditorAttribute } from '../src/shared/services/recordEditor/types';
import type { AttributeMetadata, RelationshipMetadata } from '../src/shared/types/dataverse';
import type { ChoiceSet } from '../src/shared/services/ChoiceService';
import { MetadataService } from '../src/shared/services/MetadataService';

const lbl = (s: string) => ({ LocalizedLabels: [{ Label: s, LanguageCode: 1033 }], UserLocalizedLabel: { Label: s, LanguageCode: 1033 } });
function meta(logical: string, type: string, extra: Partial<AttributeMetadata> = {}): AttributeMetadata {
  return { MetadataId: logical, LogicalName: logical, SchemaName: logical, AttributeType: type, AttributeTypeName: { Value: `${type}Type` }, DisplayName: lbl(logical), IsValidForUpdate: true, IsValidForRead: true, RequiredLevel: { Value: 'None' }, ...extra };
}
const rel = (attr: string, target: string, nav: string): RelationshipMetadata => ({ MetadataId: nav, SchemaName: nav, ReferencingAttribute: attr, ReferencedEntity: target, ReferencingEntityNavigationPropertyName: nav });
const RELS = [
  rel('parentaccountid', 'account', 'parentaccountid'),
  rel('parentcustomerid', 'account', 'parentcustomerid_account'),
  rel('parentcustomerid', 'contact', 'parentcustomerid_contact'),
  rel('ownerid', 'systemuser', 'ownerid'),
  rel('ownerid', 'team', 'ownerid'),
  rel('regardingobjectid', 'account', 'regardingobjectid_account'),
  rel('regardingobjectid', 'contact', 'regardingobjectid_contact'),
];
const choice = (attr: string, opts: [number, string, number?][], global?: string): ChoiceSet => ({ key: attr, name: attr, displayName: attr, isGlobal: !!global, globalName: global, kind: 'Picklist', attribute: attr, options: opts.map(([value, label, state]) => ({ value, label, labels: { 1033: label }, state })) });

const A = {
  name: buildEditorAttribute(meta('name', 'String', { RequiredLevel: { Value: 'SystemRequired' }, MaxLength: 10 }), { LogicalName: 'name', MaxLength: 10 }, undefined, []),
  description: buildEditorAttribute(meta('description', 'Memo'), { LogicalName: 'description', MaxLength: 2000 }, undefined, []),
  emailaddress1: buildEditorAttribute(meta('emailaddress1', 'String'), { LogicalName: 'emailaddress1', Format: 'Email', MaxLength: 100 }, undefined, []),
  numberofemployees: buildEditorAttribute(meta('numberofemployees', 'Integer'), { LogicalName: 'numberofemployees', MinValue: 0, MaxValue: 1000 }, undefined, []),
  rate: buildEditorAttribute(meta('rate', 'Decimal'), { LogicalName: 'rate', Precision: 2, MinValue: 0, MaxValue: 100 }, undefined, []),
  score: buildEditorAttribute(meta('score', 'Double'), { LogicalName: 'score', Precision: 3 }, undefined, []),
  revenue: buildEditorAttribute(meta('revenue', 'Money'), { LogicalName: 'revenue', Precision: 2, MinValue: 0, MaxValue: 1e9 }, undefined, []),
  birthdate: buildEditorAttribute(meta('birthdate', 'DateTime'), { LogicalName: 'birthdate', Format: 'DateOnly', DateTimeBehavior: { Value: 'DateOnly' } }, undefined, []),
  localdate: buildEditorAttribute(meta('localdate', 'DateTime'), { LogicalName: 'localdate', Format: 'DateOnly', DateTimeBehavior: { Value: 'UserLocal' } }, undefined, []),
  followup: buildEditorAttribute(meta('followup', 'DateTime'), { LogicalName: 'followup', Format: 'DateAndTime', DateTimeBehavior: { Value: 'UserLocal' } }, undefined, []),
  tzi: buildEditorAttribute(meta('tzi', 'DateTime'), { LogicalName: 'tzi', Format: 'DateAndTime', DateTimeBehavior: { Value: 'TimeZoneIndependent' } }, undefined, []),
  donotemail: buildEditorAttribute(meta('donotemail', 'Boolean'), undefined, choice('donotemail', [[0, 'Allow'], [1, 'Do Not Allow']]), []),
  industrycode: buildEditorAttribute(meta('industrycode', 'Picklist'), undefined, choice('industrycode', [[1, 'Accounting'], [2, 'Agriculture']]), []),
  globalpick: buildEditorAttribute(meta('globalpick', 'Picklist'), undefined, choice('globalpick', [[100000000, 'Gold'], [100000001, 'Silver']], 'new_tier'), []),
  multi: buildEditorAttribute(meta('multi', 'Virtual', { AttributeTypeName: { Value: 'MultiSelectPicklistType' } }), undefined, choice('multi', [[1, 'A'], [2, 'B'], [3, 'C']]), []),
  parentaccountid: buildEditorAttribute(meta('parentaccountid', 'Lookup', { Targets: ['account'] }), undefined, undefined, RELS),
  parentcustomerid: buildEditorAttribute(meta('parentcustomerid', 'Customer', { Targets: ['account', 'contact'] }), undefined, undefined, RELS),
  ownerid: buildEditorAttribute(meta('ownerid', 'Owner', { Targets: ['systemuser', 'team'], RequiredLevel: { Value: 'SystemRequired' } }), undefined, undefined, RELS),
  regardingobjectid: buildEditorAttribute(meta('regardingobjectid', 'Lookup', { Targets: ['account', 'contact'] }), undefined, undefined, RELS),
  statecode: buildEditorAttribute(meta('statecode', 'State'), undefined, { ...choice('statecode', [[0, 'Active'], [1, 'Inactive']]), kind: 'State' }, []),
  statuscode: buildEditorAttribute(meta('statuscode', 'Status'), undefined, { ...choice('statuscode', [[1, 'Active', 0], [2, 'Inactive', 1]]), kind: 'Status' }, []),
  entityimage: buildEditorAttribute(meta('entityimage', 'Virtual', { AttributeTypeName: { Value: 'ImageType' }, MaxSizeInKB: 10 }), undefined, undefined, []),
  contract: buildEditorAttribute(meta('contract', 'Virtual', { AttributeTypeName: { Value: 'FileType' }, MaxSizeInKB: 1 }), undefined, undefined, []),
  accountid: buildEditorAttribute(meta('accountid', 'Uniqueidentifier', { IsPrimaryId: true, IsValidForUpdate: false }), undefined, undefined, []),
  calc: buildEditorAttribute(meta('calc', 'Decimal'), { LogicalName: 'calc', SourceType: 1 }, undefined, []),
  rollup: buildEditorAttribute(meta('rollup', 'Money'), { LogicalName: 'rollup', SourceType: 2 }, undefined, []),
  createdon: buildEditorAttribute(meta('createdon', 'DateTime', { IsValidForUpdate: false }), undefined, undefined, []),
  modifiedby: buildEditorAttribute(meta('modifiedby', 'Lookup', { Targets: ['systemuser'] }), undefined, undefined, []),
  virt: buildEditorAttribute(meta('virt', 'Virtual'), undefined, undefined, []),
  name_derived: buildEditorAttribute(meta('parentaccountidname', 'String', { AttributeOf: 'parentaccountid' }), undefined, undefined, []),
};
const ALL: EditorAttribute[] = Object.values(A);
const SETS = { account: 'accounts', contact: 'contacts', systemuser: 'systemusers', team: 'teams' };
const G = '11111111-1111-1111-1111-111111111111';

describe('Metadata-driven editor selection', () => {
  it.each([
    ['name', 'text'], ['description', 'memo'], ['numberofemployees', 'integer'], ['rate', 'decimal'], ['score', 'double'], ['revenue', 'money'],
    ['birthdate', 'date'], ['followup', 'datetime'], ['donotemail', 'boolean'], ['industrycode', 'choice'], ['globalpick', 'choice'], ['multi', 'multichoice'],
    ['parentaccountid', 'lookup'], ['parentcustomerid', 'customer'], ['ownerid', 'owner'], ['statecode', 'state'], ['statuscode', 'status'],
    ['entityimage', 'image'], ['contract', 'file'],
  ])('%s → %s', (n, kind) => {
    expect(A[n as keyof typeof A].kind).toBe(kind);
    expect(A[n as keyof typeof A].editable).toBe(true);
  });

  it.each([
    ['accountid', 'Primary key'], ['calc', 'Calculated column'], ['rollup', 'Rollup column'], ['createdon', 'System-managed column'],
    ['modifiedby', 'System-managed column'], ['virt', 'Virtual columns cannot be updated'], ['name_derived', 'Derived from parentaccountid'],
  ])('%s is read-only (%s)', (n, reason) => {
    const a = A[n as keyof typeof A];
    expect(a.editable).toBe(false);
    expect(a.kind).toBe('readonly');
    expect(a.readOnlyReason).toBe(reason);
  });

  it('derives boolean labels and global choice info from metadata', () => {
    expect(A.donotemail.trueLabel).toBe('Do Not Allow');
    expect(A.globalpick.isGlobalChoice).toBe(true);
    expect(A.globalpick.globalChoiceName).toBe('new_tier');
  });

  it('lookup targets/nav properties come from relationship metadata (not the attribute name)', () => {
    expect(A.parentcustomerid.navigationProperties).toEqual({ account: 'parentcustomerid_account', contact: 'parentcustomerid_contact' });
    expect(LookupResolverService.targets(A.regardingobjectid)).toEqual(['account', 'contact']);
    const orphan = buildEditorAttribute(meta('x_lookup', 'Lookup', { Targets: ['account'] }), undefined, undefined, []);
    expect(orphan.editable).toBe(false);
    expect(orphan.readOnlyReason).toMatch(/navigation property/);
    expect(editorKindFor({ AttributeType: 'Lookup', LogicalName: 'x' } as AttributeMetadata)).toBe('lookup');
  });
});

describe('Client-side validation', () => {
  const v = (a: EditorAttribute, x: any) => AttributeValidationService.validate(a, x);
  it('text: required, max length, email format', () => {
    expect(v(A.name, null).error).toMatch(/Required/);
    expect(v(A.name, 'x'.repeat(11)).error).toMatch(/Maximum length is 10/);
    expect(v(A.name, 'ok').error).toBeUndefined();
    expect(v(A.emailaddress1, 'bad').error).toMatch(/e-mail/);
    expect(v(A.description, 'long text').error).toBeUndefined();
  });
  it('numbers: integer, range, precision, currency', () => {
    expect(v(A.numberofemployees, 1.5).error).toMatch(/whole number/);
    expect(v(A.numberofemployees, 5000).error).toMatch(/Maximum value/);
    expect(v(A.numberofemployees, NaN).error).toBeDefined();
    expect(v(A.rate, 12.345).error).toMatch(/2 decimal/);
    expect(v(A.rate, 12.34).error).toBeUndefined();
    expect(v(A.revenue, -1).error).toMatch(/Minimum/);
    expect(v(A.score, 1.123).error).toBeUndefined();
  });
  it('dates: date only vs date/time behaviours', () => {
    expect(v(A.birthdate, '2024-02-30x').error).toBeDefined();
    expect(v(A.birthdate, '2024-02-10').error).toBeUndefined();
    expect(v(A.followup, '2024-02-10T10:00:00.000Z').error).toBeUndefined();
    expect(v(A.tzi, '2024-02-10T10:00').error).toMatch(/Z/);
    expect(v(A.tzi, '2024-02-10T10:00:00Z').error).toBeUndefined();
  });
  it('boolean, choices, multi-select, read-only', () => {
    expect(v(A.donotemail, null).error).toMatch(/cannot be null/);
    expect(v(A.donotemail, true).error).toBeUndefined();
    expect(v(A.industrycode, 99).error).toMatch(/not a valid option/);
    expect(v(A.industrycode, null).error).toBeUndefined();
    expect(v(A.multi, [1, 9]).error).toMatch(/9/);
    expect(v(A.calc, 1).error).toMatch(/Read-only/);
  });
  it('lookups: eligible targets and GUIDs only', () => {
    expect(v(A.parentaccountid, { entity: 'contact', id: G }).error).toMatch(/not a valid target/);
    expect(v(A.parentaccountid, { entity: 'account', id: 'nope' }).error).toMatch(/GUID/);
    expect(v(A.parentcustomerid, { entity: 'contact', id: G }).error).toBeUndefined();
    expect(v(A.ownerid, null).error).toMatch(/Required/);
    expect(LookupResolverService.validate(A.ownerid, { entity: 'account', id: G })).toMatch(/not an eligible target/);
  });
  it('files/images: size and type', () => {
    expect(v(A.contract, { fileName: 'a.pdf', base64: '', size: 5000 }).error).toMatch(/maximum is 1 KB/);
    expect(v(A.entityimage, { fileName: 'a.txt', base64: '', size: 10, mimeType: 'text/plain' }).error).toMatch(/PNG/);
    expect(v(A.entityimage, { fileName: 'a.png', base64: '', size: 10, mimeType: 'image/png' }).error).toBeUndefined();
  });
});

describe('Change tracking and payload building', () => {
  const record = {
    name: 'Contoso', _parentcustomerid_value: G, '_parentcustomerid_value@Microsoft.Dynamics.CRM.lookuplogicalname': 'account', '_parentcustomerid_value@OData.Community.Display.V1.FormattedValue': 'Contoso Ltd',
    multi: '1,3', birthdate: '1990-05-01', statecode: 0, statuscode: 1,
  };

  it('maps server values to editor values', () => {
    expect(toEditorValue(A.parentcustomerid, record)).toEqual({ entity: 'account', id: G, name: 'Contoso Ltd' });
    expect(toEditorValue(A.multi, record)).toEqual([1, 3]);
    expect(toEditorValue(A.birthdate, record)).toBe('1990-05-01');
    expect(toEditorValue(A.contract, { contract: 'file-guid' })).toBeNull();
    expect(displayValue(A.donotemail, true)).toBe('Do Not Allow');
    expect(displayValue(A.multi, [1, 3])).toBe('A, C');
  });

  it('tracks original vs proposed without touching the original record, supports reset', () => {
    let cs = setProposed({}, A.name, 'Contoso', 'Fabrikam');
    expect(cs.name).toMatchObject({ original: 'Contoso', proposed: 'Fabrikam', modified: true });
    expect(ChangeEntrySchema.safeParse(cs.name).success).toBe(true);
    expect(record.name).toBe('Contoso');
    cs = setProposed(cs, A.name, 'Contoso', 'Contoso'); // back to original → not modified
    expect(cs.name).toBeUndefined();
    cs = setProposed(cs, A.description, null, 'x');
    cs = resetAttribute(cs, 'description');
    expect(Object.keys(cs)).toHaveLength(0);
  });

  it('builds one PATCH payload for multiple attributes including lookup bindings and nulls', () => {
    let cs = {};
    cs = setProposed(cs, A.name, 'Contoso', 'Fabrikam');
    cs = setProposed(cs, A.parentaccountid, null, { entity: 'account', id: G });
    cs = setProposed(cs, A.parentcustomerid, { entity: 'account', id: G }, { entity: 'contact', id: G });
    cs = setProposed(cs, A.ownerid, { entity: 'systemuser', id: G }, { entity: 'team', id: G });
    cs = setProposed(cs, A.regardingobjectid, { entity: 'contact', id: G }, null);
    cs = setProposed(cs, A.multi, [1, 3], [2]);
    cs = setProposed(cs, A.industrycode, 1, null);
    cs = setProposed(cs, A.birthdate, '1990-05-01', '1991-06-02');
    cs = setProposed(cs, A.donotemail, false, true);
    cs = setProposed(cs, A.revenue, 10, 20.5);
    cs = setProposed(cs, A.entityimage, null, { fileName: 'a.png', base64: 'AAAA', size: 3, mimeType: 'image/png' });
    cs = setProposed(cs, A.contract, null, { fileName: 'c.txt', base64: 'QQ==', size: 1 });
    const built = buildUpdatePayload(cs, ALL, SETS);
    expect(built.payload).toEqual({
      name: 'Fabrikam',
      'parentaccountid@odata.bind': `/accounts(${G})`,
      'parentcustomerid_contact@odata.bind': `/contacts(${G})`,
      'ownerid@odata.bind': `/teams(${G})`,
      'regardingobjectid_contact@odata.bind': null,
      multi: '2',
      industrycode: null,
      birthdate: '1991-06-02',
      donotemail: true,
      revenue: 20.5,
      entityimage: 'AAAA',
    });
    expect(built.fileUploads).toEqual([{ column: 'contract', file: { fileName: 'c.txt', base64: 'QQ==', size: 1 } }]);
  });

  it('serialises user-local date-only values as local midnight ISO', () => {
    const built = buildUpdatePayload(setProposed({}, A.localdate, null, '2024-03-05'), ALL, SETS);
    expect(built.payload.localdate).toBe(new Date(2024, 2, 5).toISOString());
  });

  it('enforces state/status dependency', () => {
    const cs = setProposed({}, A.statecode, 0, 1);
    expect(validateChangeSet(cs, ALL, record).statecode).toMatch(/Status Reason/);
    const cs2 = setProposed(cs, A.statuscode, 1, 1 /* Active belongs to state 0 */);
    expect(validateChangeSet(cs2, ALL, record).statecode).toMatch(/Status Reason/); // unchanged status → still missing
    const cs3 = setProposed(cs, A.statuscode, 1, 2);
    expect(validateChangeSet(cs3, ALL, record)).toEqual({});
    const bad = setProposed({}, A.statuscode, 1, 2);
    expect(validateChangeSet(bad, ALL, record).statuscode).toMatch(/belongs to state 1/);
  });

  it('reports validation failures in the change set', () => {
    const cs = setProposed({}, A.name, 'Contoso', '');
    expect(validateChangeSet(cs, ALL, record).name).toMatch(/Required/);
  });
});

describe('Lookup search (mocked)', () => {
  it('searches eligible target tables server-side with paging', async () => {
    const env = makeEnv();
    const t = new MockTransport((r) => {
      if (r.url.includes('EntityDefinitions')) return json({ value: [{ LogicalName: 'contact', EntitySetName: 'contacts', PrimaryIdAttribute: 'contactid', PrimaryNameAttribute: 'fullname', ObjectTypeCode: 2, DisplayName: lbl('Contact') }] });
      return json({ value: [{ contactid: G, fullname: 'Sarah' }], '@odata.nextLink': 'next' });
    });
    const c = makeClient(env, t);
    MetadataService.clearCache();
    const page = await LookupResolverService.search(c, 'contact', 'sar', 10);
    expect(decodeURIComponent(t.last.url)).toContain("contains(fullname,'sar')");
    expect(header(t.last, 'Prefer')).toContain('odata.maxpagesize=10');
    expect(page.candidates[0]).toEqual({ entity: 'contact', entityDisplayName: 'Contact', id: G, name: 'Sarah' });
    expect(page.nextLink).toBe('next');
  });
});
