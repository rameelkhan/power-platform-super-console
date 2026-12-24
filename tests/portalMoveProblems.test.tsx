import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { MetadataService } from '../src/shared/services/MetadataService';
import { MigrationEngine, RunController } from '../src/shared/services/migration/MigrationEngine';
import { createTableConfig, newPlan } from '../src/shared/services/migration/MigrationPlanService';
import { DEFAULT_MOVER_OPTIONS, MOVER_TABLES, PortalMover, type MoverOptions } from '../src/shared/services/portal/PortalMoverService';
import { moveCsv, moveProblems } from '../src/shared/services/portal/MoveProblems';
import { MoveProblemList } from '../src/ui/features/portal/PortalRecordsMover';
import type { MigrationReport, RecordLog } from '../src/shared/services/migration/types';
import { dvError, json, makeClient, makeEnv, MockTransport } from './helpers';
import { FakeDataverse, guid, type FakeEntity } from './fakeDataverse';

const SITE = guid(1);
const FORM = guid(11);
const META = guid(21);

function model(): FakeEntity[] {
  return [
    { logicalName: 'mspp_entityform', set: 'mspp_entityforms', pk: 'mspp_entityformid', name: 'mspp_name', attributes: [{ LogicalName: 'mspp_entityformid', AttributeType: 'Uniqueidentifier' }, { LogicalName: 'mspp_name', AttributeType: 'String', MaxLength: 100 } as any] },
    {
      logicalName: 'mspp_entityformmetadata', set: 'mspp_entityformmetadatas', pk: 'mspp_entityformmetadataid', name: 'mspp_name',
      attributes: [{ LogicalName: 'mspp_entityformmetadataid', AttributeType: 'Uniqueidentifier' }, { LogicalName: 'mspp_name', AttributeType: 'String', MaxLength: 100 } as any, { LogicalName: 'mspp_entityform', AttributeType: 'Lookup', Targets: ['mspp_entityform'] }],
      m1: [{ ReferencingAttribute: 'mspp_entityform', ReferencedEntity: 'mspp_entityform', ReferencingEntityNavigationPropertyName: 'mspp_entityform' }],
    },
    {
      logicalName: 'powerpagecomponent', set: 'powerpagecomponents', pk: 'powerpagecomponentid', name: 'name', attributes: [{ LogicalName: 'name', AttributeType: 'String' }],
      m1: [{ ReferencingAttribute: 'powerpagesiteid', ReferencedEntity: 'powerpagesite', ReferencingEntityNavigationPropertyName: 'powerpagesiteid' }],
    },
    { logicalName: 'powerpagesite', set: 'powerpagesites', pk: 'powerpagesiteid', name: 'name', attributes: [] },
  ];
}

async function setup(shell: Record<string, unknown> | null, options: Partial<MoverOptions> = {}, metaName = 'field') {
  const src = new FakeDataverse('https://src.crm.dynamics.com', model());
  const tgt = new FakeDataverse('https://tgt.crm.dynamics.com', model());
  src.insert('mspp_entityform', { mspp_entityformid: FORM, mspp_name: 'Form A' });
  src.insert('mspp_entityformmetadata', { mspp_entityformmetadataid: META, mspp_name: metaName, _mspp_entityform_value: FORM, '_mspp_entityform_value@Microsoft.Dynamics.CRM.lookuplogicalname': 'mspp_entityform' });
  src.insert('powerpagecomponent', { powerpagecomponentid: FORM, name: 'Form A', content: '{"a":1}', powerpagecomponenttype: 15, _powerpagesiteid_value: SITE, statecode: 0 });
  if (shell) {
    tgt.insert('powerpagecomponent', { powerpagecomponentid: FORM, name: null, content: null, powerpagecomponenttype: null, _powerpagesiteid_value: null, ...shell });
  }
  // The view refuses a create when the id is taken underneath, as Dataverse does.
  tgt.failOn = (_m, set) => (shell && set === 'mspp_entityforms' ? 'A record with matching key values already exists.' : null);
  const s = src.client();
  const t = tgt.client();
  const defs = MOVER_TABLES.filter((d) => ['entityform', 'entityformmetadata'].includes(d.suffix));
  const plan = newPlan('direct', 'x');
  plan.tables = [];
  for (const d of defs) plan.tables.push(await createTableConfig(s, `mspp_${d.suffix}`, plan.tables.length + 1));
  const report = await new MigrationEngine({ plan, source: s, target: t, ...PortalMover.engineOptions(s, t, 'mspp', defs, { ...DEFAULT_MOVER_OPTIONS, ...options }) }).run();
  return { report, tgt, t, defs };
}

beforeEach(() => MetadataService.clearCache());

describe('site transfer: empty records in the target', () => {
  it('fills an empty record from the source and then moves its children', async () => {
    const { report, tgt } = await setup({});
    expect(tgt.rows('powerpagecomponent')[0]).toMatchObject({ name: 'Form A', content: '{"a":1}', powerpagecomponenttype: 15, _powerpagesiteid_value: SITE });
    expect(report.logs.map((l) => [l.table, l.operation, l.status])).toEqual([['mspp_entityform', 'repair', 'success'], ['mspp_entityformmetadata', 'create', 'success']]);
    expect(tgt.rows('mspp_entityformmetadata')[0]._mspp_entityform_value).toBe(FORM);
    expect(moveProblems(report)).toEqual([]);
  });

  it('never writes to a record that holds anything', async () => {
    const { report, tgt } = await setup({ name: 'Somebody else' });
    expect(tgt.writes).toEqual([]);
    expect(report.logs[0]).toMatchObject({ status: 'failed', errorCode: 'IdInUse', errorMessage: expect.stringContaining('Somebody else') });
  });

  it('writes nothing when the option is off, and reports the child as a consequence', async () => {
    const { report, tgt } = await setup({}, { fillEmpty: false });
    expect(tgt.writes).toEqual([]);
    expect(moveProblems(report).map((p) => [p.key, p.logs.length, !!p.followUp])).toEqual([['empty', 1, false], ['parent', 1, true]]);
    const csv = moveCsv(report).split('\n');
    expect(csv[0]).toContain('whatToDo');
    expect(csv[1]).toContain('Form A');
    render(<MoveProblemList report={report} />);
    expect(screen.getByText('2 problem(s), 2 cause(s)')).toBeInTheDocument();
  });

  it('stops text that is too long before sending it, and finds it in the check before the move', async () => {
    const long = 'x'.repeat(107);
    MetadataService.clearCache();
    const { report, t, defs } = await setup(null, {}, long);
    // The fake server has no string metadata request, so MaxLength comes with the plain attribute list.
    expect(report.logs.find((l) => l.table === 'mspp_entityformmetadata')).toMatchObject({ errorCode: 'TooLong', errorMessage: 'mspp_name has 107 characters; the target allows 100.' });
    const pre = await PortalMover.preflight(t, 'mspp', [{ def: defs[1], rows: [{ id: META, name: long }] }]);
    expect(pre.tooLong).toEqual([{ table: 'Basic form metadata', name: long, max: 100 }]);
  });
});

describe('site transfer: links, files and whole tables in the problem list', () => {
  const log = (o: Partial<RecordLog>): RecordLog => ({ at: '', table: 'mspp_webrole', sourceId: guid(90), operation: 'link', status: 'failed', ...o });
  const base = { planName: '', mode: 'direct', dryRun: false, startedAt: '', tables: [], logs: [] } as unknown as MigrationReport;

  it('lists them by cause, and marks a link whose record did not move as a consequence', () => {
    const report: MigrationReport = {
      ...base,
      tables: [{ table: 'mspp_webpage', status: 'failed', error: 'Timed out', retrieved: 0, created: 0, updated: 0, skipped: 0, failed: 0, unresolvedLookups: 0 }],
      logs: [
        log({ table: 'mspp_entitypermission', sourceId: guid(91), operation: 'create', errorCode: 'IdInUse' }),
        log({ name: 'Role ↔ Blocked permission', targetId: guid(91), errorMessage: 'x' }),
        log({ name: 'Role ↔ Other permission', targetId: guid(92), errorMessage: 'Refused' }),
        log({ table: 'mspp_webfile', name: 'site.css', operation: 'file', errorMessage: 'Too big' }),
      ],
    };
    expect(moveProblems(report).map((p) => p.key).sort()).toEqual(['file', 'inuse', 'link', 'parent', 'table']);
    expect(moveProblems(report).at(-1)).toMatchObject({ key: 'parent', logs: [{ name: 'Role ↔ Blocked permission' }] });
    const csv = moveCsv(report);
    for (const x of ['Timed out', 'site.css', 'Role ↔ Other permission']) expect(csv).toContain(x);
  });

  it('groups the same unknown error about different records', () => {
    const logs = [1, 2].map((n) => log({ operation: 'create', sourceId: guid(n), errorMessage: `Bad record ${guid(n)}` }));
    expect(moveProblems({ ...base, logs })).toHaveLength(1);
  });

  it('returns the names and the server reason of links that could not be created', async () => {
    const ROLE = guid(31);
    const PERM = guid(32);
    const handler = (r: { url: string; method: string }) => {
      const u = decodeURIComponent(r.url);
      if (r.method === 'POST') return dvError(400, 'Link refused', '0x80040265');
      if (u.includes('ManyToManyRelationships')) return json({ value: [{ SchemaName: 'perm_role', Entity1LogicalName: 'mspp_entitypermission', Entity2LogicalName: 'mspp_webrole', IntersectEntityName: 'perm_role', Entity1NavigationPropertyName: 'perm_role' }] });
      if (u.includes('/Attributes') || u.includes('ManyToOneRelationships')) return json({ value: [] });
      if (u.includes('EntityDefinitions')) return json({ value: ['mspp_entitypermission', 'mspp_webrole', 'perm_role'].map((n) => ({ LogicalName: n, EntitySetName: `${n}s`, PrimaryIdAttribute: `${n}id`, PrimaryNameAttribute: 'mspp_name' })) });
      if (u.includes('/perm_roles')) return json({ value: [{ mspp_entitypermissionid: PERM, mspp_webroleid: ROLE }] });
      if (u.includes('/mspp_webroles')) return json({ value: [{ mspp_webroleid: ROLE, mspp_name: 'Lawyers' }] });
      return json({ value: [{ mspp_entitypermissionid: PERM, mspp_name: 'Read cases' }] });
    };
    const c = makeClient(makeEnv(), new MockTransport(handler as any));
    const defs = MOVER_TABLES.filter((d) => ['webrole', 'entitypermission'].includes(d.suffix));
    const r = await PortalMover.copyAssociations(c, c, 'mspp', SITE, defs, new RunController(), () => undefined);
    expect(r.failed).toMatchObject([{ name: 'Read cases ↔ Lawyers', operation: 'link', errorCode: '0x80040265', errorMessage: 'Link refused' }]);
  });
});
