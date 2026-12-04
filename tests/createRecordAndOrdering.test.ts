import { describe, expect, it } from 'vitest';
import { MockTransport, json, makeClient, makeEnv } from './helpers';
import { buildEditorAttribute } from '../src/shared/services/recordEditor/AttributeMetadataResolver';
import { RecordEditorService, buildUpdatePayload, forCreate, missingRequired, setProposed } from '../src/shared/services/recordEditor/RecordEditorService';
import type { AttributeMetadata } from '../src/shared/types/dataverse';
import type { ChoiceSet } from '../src/shared/services/ChoiceService';
import { choiceColumns, choiceToHtml, choiceToText } from '../src/ui/features/optionSets/choiceTableCopy';
import { CATEGORIES, FEATURES } from '../src/ui/features/registry';

const lbl = (s: string) => ({ LocalizedLabels: [{ Label: s, LanguageCode: 1033 }], UserLocalizedLabel: { Label: s, LanguageCode: 1033 } });
function meta(logical: string, type: string, extra: Partial<AttributeMetadata> = {}): AttributeMetadata {
  return { MetadataId: logical, LogicalName: logical, SchemaName: logical, AttributeType: type, AttributeTypeName: { Value: `${type}Type` }, DisplayName: lbl(logical), IsValidForUpdate: true, IsValidForCreate: true, IsValidForRead: true, RequiredLevel: { Value: 'None' }, ...extra };
}

describe('create record', () => {
  const name = buildEditorAttribute(meta('name', 'String', { RequiredLevel: { Value: 'ApplicationRequired' } }), { LogicalName: 'name', MaxLength: 100 }, undefined, []);
  // set on create only (e.g. a code assigned once)
  const code = buildEditorAttribute(meta('code', 'String', { IsValidForUpdate: false }), { LogicalName: 'code', MaxLength: 20 }, undefined, []);
  // update only
  const flag = buildEditorAttribute(meta('flag', 'String', { IsValidForCreate: false }), { LogicalName: 'flag', MaxLength: 20 }, undefined, []);

  it('uses IsValidForCreate (not IsValidForUpdate) for create-time editability', () => {
    expect(code.editable).toBe(false);
    expect(code.createEditable).toBe(true);
    expect(flag.editable).toBe(true);
    expect(flag.createEditable).toBe(false);
    const [n, c, f] = forCreate([name, code, flag]);
    expect([n.editable, c.editable, f.editable]).toEqual([true, true, false]);
    expect(c.kind).toBe('text');
    expect(f.kind).toBe('readonly');
    expect(f.readOnlyReason).toBe('Not valid for create');
  });

  it('builds a create payload from the change set and reports empty required fields', () => {
    const attrs = forCreate([name, code, flag]);
    let cs = setProposed({}, attrs[1], null, 'C-1');
    expect(missingRequired(cs, attrs).map((a) => a.logicalName)).toEqual(['name']);
    cs = setProposed(cs, attrs[0], null, 'Contoso');
    expect(missingRequired(cs, attrs)).toEqual([]);
    expect(buildUpdatePayload(cs, attrs, {}).payload).toEqual({ name: 'Contoso', code: 'C-1' });
  });

  it('POSTs the record and returns the new id', async () => {
    const t = new MockTransport((r) => {
      expect(r.method).toBe('POST');
      expect(JSON.parse(r.bodyText!)).toEqual({ name: 'Contoso' });
      return { status: 204, headers: { 'odata-entityid': `${makeEnv().url}/api/data/v9.2/accounts(11111111-2222-3333-4444-555555555555)` } };
    });
    const client = makeClient(makeEnv(), t);
    const schema = { entity: 'account', entitySet: 'accounts', id: '', primaryName: '', record: {}, attributes: [], entitySets: {} };
    const r = await RecordEditorService.create(client, schema, { payload: { name: 'Contoso' }, fileUploads: [], fileDeletes: [] });
    expect(r.id).toBe('11111111-2222-3333-4444-555555555555');
    expect(json).toBeDefined();
  });
});

describe('option set copy', () => {
  const status: ChoiceSet = {
    key: 'statuscode', name: 'statuscode', displayName: 'Status Reason', isGlobal: false, kind: 'Status', entity: 'account', attribute: 'statuscode',
    options: [
      { value: 1, label: 'Active', labels: { 1033: 'Active' }, state: 0 },
      { value: 2, label: 'Inactive <old>', labels: { 1033: 'Inactive <old>' }, state: 1 },
    ],
  };

  it('adds a State column only when the choice has states', () => {
    expect(choiceColumns(status).map((c) => c.key)).toEqual(['label', 'value', 'state']);
    expect(choiceColumns({ ...status, options: status.options.map((o) => ({ ...o, state: undefined })) }).map((c) => c.key)).toEqual(['label', 'value']);
  });

  it('copies as an escaped HTML table and as tab-separated text', () => {
    const html = choiceToHtml(status, '');
    expect(html).toContain('<table');
    expect(html).toContain('Inactive &lt;old&gt;');
    expect(html).toContain('Status Reason (account.statuscode)');
    expect(choiceToText(status, '').split('\r\n')).toEqual(['Status Reason (account.statuscode)', 'Label\tValue\tState', 'Active\t1\t0', 'Inactive <old>\t2\t1']);
  });
});

describe('tool ordering', () => {
  it('lists tools alphabetically and keeps the section order', () => {
    const titles = FEATURES.map((f) => f.title);
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })));
    expect(CATEGORIES[0]).toBe('Environment & Identity');
    expect(CATEGORIES[CATEGORIES.length - 1]).toBe('System');
    expect(FEATURES.some((f) => f.id === 'record-editor')).toBe(true);
  });
});
