import { describe, expect, it } from 'vitest';
import { CodeGenerationService, type GenTable } from '../src/shared/services/codegen/CodeGenerationService';
import { NameScope, styleName, toIdentifier } from '../src/shared/services/codegen/naming';
import { createZip, readZip } from '../src/shared/services/codegen/zip';

const account: GenTable = {
  logicalName: 'account', schemaName: 'Account', displayName: 'Account', primaryId: 'accountid', primaryName: 'name',
  attributes: [
    { logicalName: 'name', schemaName: 'Name', typeName: 'String', displayName: 'Account Name', isSystem: false },
    { logicalName: 'accountnumber', schemaName: 'AccountNumber', typeName: 'String', isSystem: false },
    { logicalName: 'primarycontactid', schemaName: 'PrimaryContactId', typeName: 'Lookup', isSystem: false },
    { logicalName: 'createdon', schemaName: 'CreatedOn', typeName: 'DateTime', isSystem: true },
    { logicalName: 'accountid', schemaName: 'AccountId', typeName: 'Uniqueidentifier', isSystem: false },
    { logicalName: 'class', schemaName: 'Class', typeName: 'String', isSystem: false },
  ],
  choices: [
    { attribute: 'adv_category', name: 'adv_accountcategory', isGlobal: false, kind: 'Picklist', options: [{ value: 100000000, label: 'Preferred' }, { value: 100000001, label: 'Standard', labels: { 1036: 'Standard FR' } }, { value: 100000002, label: 'Preferred' }] },
    { attribute: 'statecode', name: 'account_statecode', isGlobal: false, kind: 'State', options: [{ value: 0, label: 'Active' }, { value: 1, label: 'Inactive' }] },
    { attribute: 'industrycode', name: 'industrycode', isGlobal: true, kind: 'Picklist', options: [{ value: 1, label: 'Accounting' }] },
  ],
  relationships: [
    { kind: '1:N', schemaName: 'contact_customer_accounts', referencingEntity: 'contact', referencingAttribute: 'parentcustomerid', referencedEntity: 'account', referencedAttribute: 'accountid' },
    { kind: 'N:1', schemaName: 'account_primary_contact', referencingEntity: 'account', referencingAttribute: 'primarycontactid', referencedEntity: 'contact', referencedAttribute: 'contactid' },
    { kind: 'N:N', schemaName: 'adv_account_tag', entity1: 'account', entity2: 'adv_tag', intersectEntity: 'adv_account_tag' },
  ],
};
const custom: GenTable = { logicalName: 'adv_approval', schemaName: 'adv_Approval', displayName: 'Approval', primaryId: 'adv_approvalid', primaryName: 'adv_name', attributes: [{ logicalName: 'adv_name', schemaName: 'adv_Name', typeName: 'String', isSystem: false }], choices: [], relationships: [] };
const at = '2026-01-01T00:00:00.000Z';
const file = (r: ReturnType<typeof CodeGenerationService.generate>, p: string) => r.files.find((f) => f.path === p)!.content;

describe('naming', () => {
  it('styles names and keeps them valid identifiers', () => {
    expect(styleName('adv_approval', 'pascal')).toBe('AdvApproval');
    expect(styleName('adv_approval', 'camel')).toBe('advApproval');
    expect(styleName('accountnumber', 'pascal', { schema: 'AccountNumber' })).toBe('AccountNumber');
    expect(styleName('adv_approval', 'upper-snake')).toBe('ADV_APPROVAL');
    expect(styleName('adv_approval', 'preserve-schema', { schema: 'adv_Approval' })).toBe('adv_Approval');
    expect(styleName('adv_approval', 'preserve-logical', { logical: 'adv_approval' })).toBe('adv_approval');
    expect(toIdentifier('1abc', 'csharp')).toBe('_1abc');
    expect(toIdentifier('class', 'csharp')).toBe('@class');
    expect(toIdentifier('class', 'js')).toBe('class_');
    expect(toIdentifier('a-b c', 'js')).toBe('a_b_c');
  });
  it('detects collisions case-insensitively', () => {
    const s = new NameScope('x', 'csharp');
    expect(s.take('Name', 'name')).toBe('Name');
    expect(s.take('NAME', 'NAME')).toBe('NAME2');
    expect(s.warnings[0]).toMatch(/collides/);
  });
});

describe('CodeGenerationService', () => {
  it('generates JavaScript object constants in the documented shape', () => {
    const r = CodeGenerationService.generate([account], { targets: ['javascript'], timestamp: at });
    const js = file(r, 'JavaScript/accountConstant.js');
    expect(js).toContain('const Account = {');
    expect(js).toContain('EntityName: "account"');
    expect(js).toContain('Id: "accountid"');
    expect(js).toContain('AccountNumber: "accountnumber"');
    expect(js).toContain('PrimaryContactId: "primarycontactid"');
    expect(() => new Function(js.replace(/^\/\/.*$/gm, ''))).not.toThrow();
  });

  it('supports ES6 and CommonJS output that actually evaluates', () => {
    const es = CodeGenerationService.generate([account], { targets: ['javascript'], jsStyle: 'es6', timestamp: at });
    expect(file(es, 'JavaScript/accountConstant.js')).toContain('export const Account =');
    const cj = CodeGenerationService.generate([account], { targets: ['javascript'], jsStyle: 'commonjs', freezeJs: true, timestamp: at });
    const src = file(cj, 'JavaScript/accountConstant.js');
    const mod: { exports: Record<string, any> } = { exports: {} };
    new Function('module', src)(mod);
    expect(Object.keys(mod.exports)).toEqual(['Account']);
    expect(Object.keys(mod.exports.Account.Choices).sort()).toEqual(['AdvCategory', 'Industrycode', 'Statecode']);
    expect(mod.exports.Account.Choices.AdvCategory.Preferred).toBe(100000000);
    expect(mod.exports.Account.Relationships.ManyToOne.AccountPrimaryContact.ReferencedEntity).toBe('contact');
    expect(Object.isFrozen(mod.exports.Account)).toBe(true);
  });

  it('generates C# plug-in constants with real option values, labels and reserved words handled', () => {
    const r = CodeGenerationService.generate([account], { targets: ['csharp-plugin'], timestamp: at, namespace: 'Contoso.Dv' });
    const cs = file(r, 'CSharp/accountConstant.cs');
    expect(cs).toContain('namespace Contoso.Dv\n{');
    expect(cs).toContain('public static class Account');
    expect(cs).toContain('public const string EntityName = "account";');
    expect(cs).toContain('public const string AccountNumber = "accountnumber";');
    expect(cs).toContain('public const string @Class = "class";'.replace('@Class', 'Class')); // PascalCase 'Class' is legal
    expect(cs).toContain('/// <summary>Account Name (String)</summary>');
    const ch = cs;
    expect(ch).toContain('public static class AdvCategory');
    expect(ch).toContain('public const int Preferred = 100000000;');
    expect(ch).toContain('public const int Preferred2 = 100000002;'); // duplicate label disambiguated
    expect(ch).toContain('public static class Statecode');
    expect(r.warnings.join('\n')).toMatch(/Preferred.*collides/);
    expect(ch).toContain('public static class Industrycode'); // global choice is inlined like a local one
    expect(r.files.some((f) => /GlobalChoices/.test(f.path))).toBe(false);
  });

  it('plug-ins and workflow activities share ONE C# file per table (block namespace, no usings)', () => {
    const r = CodeGenerationService.generate([account], { targets: ['csharp-plugin', 'csharp-workflow'], timestamp: at });
    expect(r.files.filter((f) => f.path.endsWith('.cs') && f.path.includes('accountConstant'))).toHaveLength(1);
    expect(r.files.some((f) => f.path.startsWith('CSharpWorkflow'))).toBe(false);
    const w = CodeGenerationService.generate([account], { targets: ['csharp-workflow'], timestamp: at });
    const cs = file(w, 'CSharp/accountConstant.cs');
    expect(cs).toContain('namespace Generated.Dataverse\n{');
    expect(cs).not.toMatch(/^using /m);
  });

  it('emits exactly one constant file per table and language, nothing split per section', () => {
    const r = CodeGenerationService.generate([account, custom], { targets: ['javascript', 'csharp-plugin'], timestamp: at });
    const paths = r.files.map((f) => f.path).filter((p) => !p.startsWith('Metadata/')).sort();
    expect(paths).toEqual(['CSharp/accountConstant.cs', 'CSharp/adv_approvalConstant.cs', 'JavaScript/accountConstant.js', 'JavaScript/adv_approvalConstant.js'].sort());
  });

  it('generates relationships of all three kinds including intersect tables', () => {
    const r = CodeGenerationService.generate([account], { targets: ['csharp-plugin', 'javascript'], timestamp: at });
    const cs = file(r, 'CSharp/accountConstant.cs');
    expect(cs).toContain('public static class OneToMany');
    expect(cs).toContain('public const string ReferencingAttribute = "parentcustomerid";');
    expect(cs).toContain('public static class ManyToMany');
    expect(cs).toContain('public const string IntersectEntity = "adv_account_tag";');
    expect(file(r, 'JavaScript/accountConstant.js')).toContain('ManyToOne');
  });

  it('keeps original logical/schema names, honours naming + prefix and the spec example', () => {
    const r = CodeGenerationService.generate([custom], { targets: ['csharp-plugin'], timestamp: at });
    const cs = file(r, 'CSharp/adv_approvalConstant.cs');
    expect(cs).toContain('public static class AdvApproval');
    expect(cs).toContain('public const string EntityName = "adv_approval";');
    expect(cs).toContain('public const string SchemaName = "adv_Approval";');
    const up = CodeGenerationService.generate([custom], { targets: ['javascript'], timestamp: at, naming: { entity: 'upper-snake', attribute: 'camel', choice: 'pascal', option: 'pascal', prefix: 'Dv' } });
    expect(file(up, 'JavaScript/adv_approvalConstant.js')).toContain('advName: "adv_name"');
  });

  it('can exclude system attributes but always keeps the primary id and name', () => {
    const r = CodeGenerationService.generate([account], { targets: ['csharp-plugin'], includeSystemAttributes: false, timestamp: at });
    const cs = file(r, 'CSharp/accountConstant.cs');
    expect(cs).not.toContain('"createdon"');
    expect(cs).toContain('"accountid"');
  });

  it('detects duplicate class names across tables and emits no environment GUIDs', () => {
    const dup: GenTable = { ...custom, logicalName: 'adv_Approval2', schemaName: 'x' };
    const r = CodeGenerationService.generate([custom, { ...dup, logicalName: 'advapproval', schemaName: 'advApproval' }], { targets: ['csharp-plugin'], timestamp: at });
    expect(r.warnings.join('\n')).toMatch(/collides with another generated name "AdvApproval"/);
    expect(r.files.map((f) => f.content).join('\n')).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });

  it('records source solution, timestamp and file list in GenerationSummary.json', () => {
    const r = CodeGenerationService.generate([account, custom], { targets: ['javascript'], timestamp: at, source: { kind: 'solution', solutionUniqueName: 'AdvSol', solutionVersion: '1.2.0.0' } });
    const summary = JSON.parse(file(r, 'Metadata/GenerationSummary.json'));
    expect(summary.generatedAt).toBe(at);
    expect(summary.source.solutionUniqueName).toBe('AdvSol');
    expect(summary.counts).toMatchObject({ tables: 2, choices: 3 });
    expect(file(r, 'JavaScript/accountConstant.js')).toContain('from solution AdvSol v1.2.0.0');
  });

  it('warns about tables whose attributes were not retrieved', () => {
    const r = CodeGenerationService.generate([{ ...custom, attributes: [] }], { targets: ['javascript'], timestamp: at });
    expect(r.warnings.join()).toMatch(/no attributes were retrieved/);
  });

  it('always uses English option labels, even when a user language label exists', () => {
    const fr: GenTable = { ...account, choices: [{ attribute: 'adv_category', name: 'x', isGlobal: false, kind: 'Picklist', options: [{ value: 1, label: 'Standard FR', labels: { 1036: 'Standard FR', 1033: 'Standard' } }] }] };
    const r = CodeGenerationService.generate([fr], { targets: ['csharp-plugin'], timestamp: at });
    const cs = file(r, 'CSharp/accountConstant.cs');
    expect(cs).toContain('public const int Standard = 1;');
    expect(cs).not.toContain('StandardFr');
  });
});

describe('ZIP output', () => {
  it('produces a valid archive with the Generated/ layout and intact content', () => {
    const r = CodeGenerationService.generate([account, custom], { targets: ['javascript', 'csharp-plugin'], timestamp: at });
    const entries = readZip(CodeGenerationService.toZip(r.files));
    expect(entries).toHaveLength(r.files.length);
    expect(entries.every((e) => e.crcOk)).toBe(true);
    expect(entries.map((e) => e.path)).toContain('Generated/Metadata/GenerationSummary.json');
    expect(entries.map((e) => e.path)).toContain('Generated/CSharp/adv_approvalConstant.cs');
    const first = entries.find((e) => e.path === 'Generated/JavaScript/accountConstant.js')!;
    expect(new TextDecoder().decode(first.content)).toBe(file(r, 'JavaScript/accountConstant.js'));
  });
  it('handles unicode names and rejects non-zip input', () => {
    const z = readZip(createZip([{ path: 'a/é.txt', content: 'héllo' }]));
    expect(z[0].path).toBe('a/é.txt');
    expect(() => readZip(new Uint8Array(30))).toThrow(/Not a ZIP/);
  });
});

import { MockTransport, json, makeClient, makeEnv } from './helpers';
import { SolutionMetadataService } from '../src/shared/services/codegen/GenMetadataLoader';
import { MetadataService } from '../src/shared/services/MetadataService';

describe('SolutionMetadataService', () => {
  it('lists only unmanaged solutions and maps publisher', async () => {
    const t = new MockTransport(() => json({ value: [{ solutionid: 's1', uniquename: 'AdvSol', friendlyname: 'Adv', version: '1.0.0.0', ismanaged: false, publisherid: { friendlyname: 'Advancya' } }] }));
    const c = makeClient(makeEnv(), t);
    const list = await SolutionMetadataService.listUnmanaged(c);
    expect(t.last.url).toContain('ismanaged%20eq%20false'.replace(/%20/g, ' ')) ;
    expect(list[0]).toMatchObject({ uniqueName: 'AdvSol', publisher: 'Advancya', managed: false });
  });

  it('resolves table components through metadata ids and flags shells/partial, never guessing unknown components', async () => {
    MetadataService.clearCache();
    const t = new MockTransport((r) => {
      if (r.url.includes('solutioncomponents')) return json({ value: [{ objectid: 'AAA', rootcomponentbehavior: 0 }, { objectid: 'BBB', rootcomponentbehavior: 2 }, { objectid: 'CCC', rootcomponentbehavior: 1 }, { objectid: 'ZZZ' }] });
      if (r.url.includes('EntityDefinitions')) return json({ value: [
        { MetadataId: 'aaa', LogicalName: 'adv_approval', EntitySetName: 'adv_approvals', PrimaryIdAttribute: 'x', PrimaryNameAttribute: 'y', ObjectTypeCode: 1 },
        { MetadataId: 'bbb', LogicalName: 'account', EntitySetName: 'accounts', PrimaryIdAttribute: 'x', PrimaryNameAttribute: 'y', ObjectTypeCode: 2 },
        { MetadataId: 'ccc', LogicalName: 'contact', EntitySetName: 'contacts', PrimaryIdAttribute: 'x', PrimaryNameAttribute: 'y', ObjectTypeCode: 3 },
      ] });
      return json({ value: [] });
    });
    const c = makeClient(makeEnv(), t);
    const tables = await SolutionMetadataService.tables(c, '{S1}');
    expect(tables.map((x) => [x.logicalName, x.membership])).toEqual([['account', 'shell'], ['adv_approval', 'owned'], ['contact', 'partial']]);
    expect(t.calls.find((r) => r.url.includes('solutioncomponents'))!.url).toContain('componenttype eq 1');
  });
});
