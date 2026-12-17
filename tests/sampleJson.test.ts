import { describe, expect, it } from 'vitest';
import { SampleJsonService, sampleValue, writableColumns } from '../src/shared/services/SampleJsonService';
import { createRng } from '../src/shared/services/DataGeneratorService';
import { MetadataService } from '../src/shared/services/MetadataService';
import { MockTransport, json, makeClient, makeEnv } from './helpers';

const A = (LogicalName: string, AttributeType: string, extra: Record<string, unknown> = {}) => ({ MetadataId: LogicalName, LogicalName, SchemaName: LogicalName, AttributeType, IsValidForCreate: true, ...extra });

describe('sample JSON', () => {
  it('leaves out columns the API rejects and respects required-only', () => {
    const cols = [A('accountid', 'Uniqueidentifier', { IsPrimaryId: true }), A('name', 'String', { RequiredLevel: { Value: 'ApplicationRequired' } }), A('revenue', 'Money'), A('statecode', 'State'), A('createdon', 'DateTime'), A('calc', 'Money', { SourceType: 1 }), A('doc', 'File')] as never[];
    expect(writableColumns(cols).map((c) => c.LogicalName)).toEqual(['name', 'revenue']);
    expect(writableColumns(cols, { requiredOnly: true }).map((c) => c.LogicalName)).toEqual(['name']);
  });

  it('draws choices and multi-select values only from the real options', () => {
    const r = createRng(7);
    const opts = [{ value: 100000000 }, { value: 100000001 }, { value: 100000002 }];
    for (let i = 0; i < 30; i++) {
      expect(opts.map((o) => o.value)).toContain(sampleValue(A('c', 'Picklist') as never, r, opts));
      const multi = String(sampleValue(A('m', 'MultiSelectPicklist') as never, r, opts)).split(',').map(Number);
      expect(multi.length).toBeGreaterThan(0);
      for (const v of multi) expect(opts.map((o) => o.value)).toContain(v);
    }
    expect(sampleValue(A('c', 'Picklist') as never, r, [])).toBeUndefined();
  });

  it('builds a body with real option values and a lookup bound to a real record', async () => {
    MetadataService.clearCache();
    const GUID = '11111111-2222-3333-4444-555555555555';
    const t = new MockTransport((r) => {
      const u = decodeURIComponent(r.url);
      if (/PicklistAttributeMetadata/.test(u) && !/MultiSelect/.test(u)) return json({ value: [{ LogicalName: 'industrycode', DisplayName: {}, OptionSet: { Options: [{ Value: 1 }, { Value: 2 }] } }] });
      if (/MultiSelectPicklistAttributeMetadata/.test(u)) return json({ value: [{ LogicalName: 'tags', DisplayName: {}, OptionSet: { Options: [{ Value: 10 }, { Value: 20 }] } }] });
      if (/StateAttributeMetadata|StatusAttributeMetadata|BooleanAttributeMetadata/.test(u)) return json({ value: [] });
      if (u.includes('/Attributes?')) return json({ value: [A('name', 'String'), A('industrycode', 'Picklist'), A('tags', 'MultiSelectPicklist'), A('primarycontactid', 'Lookup', { Targets: ['contact'] })] });
      if (u.includes('/Attributes/')) return json({ value: [] });
      if (u.includes('ManyToOneRelationships')) return json({ value: [{ ReferencingAttribute: 'primarycontactid', ReferencedEntity: 'contact', ReferencingEntityNavigationPropertyName: 'primarycontactid' }] });
      if (/EntityDefinitions\?\$select/.test(u)) return json({ value: [{ LogicalName: 'contact', EntitySetName: 'contacts', PrimaryIdAttribute: 'contactid', PrimaryNameAttribute: 'fullname' }] });
      if (u.startsWith(`${makeEnv().url}/api/data/v9.2/contacts?`)) return json({ value: [{ contactid: GUID }] });
      return json({ value: [] });
    });
    const out = await SampleJsonService.generate(makeClient(makeEnv(), t), 'account', { seed: 3 });
    const b = out.body as Record<string, unknown>;
    expect([1, 2]).toContain(b.industrycode);
    expect(String(b.tags).split(',').every((v) => ['10', '20'].includes(v))).toBe(true);
    expect(b['primarycontactid@odata.bind']).toBe(`/contacts(${GUID})`);
    expect(typeof b.name).toBe('string');
    const many = (await SampleJsonService.generate(makeClient(makeEnv(), t), 'account', { count: 3 })).body;
    expect(Array.isArray(many) && many.length === 3).toBe(true);
  });
});
