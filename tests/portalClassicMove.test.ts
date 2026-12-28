import { beforeEach, describe, expect, it } from 'vitest';
import { MetadataService } from '../src/shared/services/MetadataService';
import { RunController } from '../src/shared/services/migration/MigrationEngine';
import { moveProblems } from '../src/shared/services/portal/MoveProblems';
import { PortalClassicMover } from '../src/shared/services/portal/PortalClassicMover';
import { DEFAULT_MOVER_OPTIONS, MOVER_TABLES, PortalMover } from '../src/shared/services/portal/PortalMoverService';
import { FakeDataverse, guid, lookup, type FakeEntity, type Row } from './fakeDataverse';

/** Behaviour of the fake target (refusal, generated page, bypass) as seen in a real `adx_` environment. */
const SITE = guid(1), EN = guid(2), HOME = guid(0x50), HOME_EN = guid(0x20), CONTACTS = guid(0x11), CONTACTS_EN = guid(0x10), FILE = guid(0x70), OTHER = guid(0x99);
const P = 'adx_webpage';
const REFUSAL = 'Value of Partial URL field of the Home Page of your website can only be /.';
const L = (n: string, t: string) => ({ LogicalName: n, AttributeType: 'Lookup', Targets: [t] });
const S = (n: string, t = 'String') => ({ LogicalName: n, AttributeType: t });
const R = (n: string, t: string) => ({ ReferencingAttribute: n, ReferencedEntity: t, ReferencingEntityNavigationPropertyName: n });
const table = (n: string, attributes: FakeEntity['attributes'], m1: FakeEntity['m1'] = []): FakeEntity => ({ logicalName: n, set: `${n}s`, pk: `${n}id`, name: 'adx_name', attributes: [S(`${n}id`, 'Uniqueidentifier'), S('adx_name'), ...attributes], m1 });
const model = (): FakeEntity[] => [
  table('adx_website', []),
  table('adx_websitelanguage', []),
  table(P, [S('adx_partialurl'), S('adx_isroot', 'Boolean'), L('adx_websiteid', 'adx_website'), L('adx_parentpageid', P), L('adx_rootwebpageid', P), L('adx_webpagelanguageid', 'adx_websitelanguage')],
    [R('adx_websiteid', 'adx_website'), R('adx_parentpageid', P), R('adx_rootwebpageid', P), R('adx_webpagelanguageid', 'adx_websitelanguage')]),
  table('adx_webfile', [L('adx_websiteid', 'adx_website'), L('adx_parentpageid', P)], [R('adx_websiteid', 'adx_website'), R('adx_parentpageid', P)]),
  { ...table('annotation', [], [{ ReferencingAttribute: 'objectid', ReferencedEntity: 'adx_webfile', ReferencingEntityNavigationPropertyName: 'objectid_adx_webfile' }]), name: 'subject' },
];
const page = (id: string, name: string, url: string, o: { parent?: string; root?: string; isroot?: boolean } = {}): Row => ({
  adx_webpageid: id, adx_name: name, adx_partialurl: url, adx_isroot: o.isroot ?? !o.root, ...lookup('adx_websiteid', 'adx_website', SITE),
  ...(o.parent ? lookup('adx_parentpageid', P, o.parent) : {}), ...(o.root ? { ...lookup('adx_rootwebpageid', P, o.root), ...lookup('adx_webpagelanguageid', 'adx_websitelanguage', EN) } : {}),
});
const isCreate = (x: { url: string; headers: Record<string, string> }) => x.url.includes(`/${P}s(`) && x.headers['If-None-Match'] === '*';
const bypassed = (h: Record<string, string>) => Object.entries(h).some(([k, v]) => /BypassBusinessLogicExecution/i.test(k) && /CustomSync/.test(v));

function world(targetPages: Row[] = [], extra: Row[] = []) {
  const src = new FakeDataverse('https://src.crm.dynamics.com', model());
  const tgt = new FakeDataverse('https://tgt.crm.dynamics.com', model());
  for (const dv of [src, tgt]) { dv.insert('adx_website', { adx_websiteid: SITE, adx_name: 'Site' }); dv.insert('adx_websitelanguage', { adx_websitelanguageid: EN, adx_name: 'English' }); }
  [page(HOME, 'Home', '/'), page(HOME_EN, 'Home', '/', { root: HOME }), page(CONTACTS, 'Contacts', 'contacts', { parent: HOME }), page(CONTACTS_EN, 'Contacts', 'contacts', { parent: HOME, root: CONTACTS }), ...extra].forEach((p) => src.insert(P, p));
  src.insert('adx_webfile', { adx_webfileid: FILE, adx_name: 'site.css', ...lookup('adx_websiteid', 'adx_website', SITE), ...lookup('adx_parentpageid', P, CONTACTS) });
  targetPages.forEach((p) => tgt.insert(P, p));
  tgt.failOn = (m, set, body) => {
    const w = tgt.writes.at(-1)!;
    if (m !== 'PATCH' || set !== `${P}s` || !isCreate(w)) return null;
    if (!body['adx_parentpageid@odata.bind'] && !body['adx_rootwebpageid@odata.bind'] && body.adx_partialurl !== '/') return REFUSAL;
    const id = w.url.match(/\((.+)\)/)![1];
    if (!body['adx_rootwebpageid@odata.bind'] && !bypassed(w.headers)) tgt.insert(P, page(guid(), body.adx_name, body.adx_partialurl, { root: id }));
    return null;
  };
  return { src, tgt };
}
async function move(w: ReturnType<typeof world>) {
  const s = w.src.client(), t = w.tgt.client();
  const defs = MOVER_TABLES.filter((d) => ['webpage', 'webfile'].includes(d.suffix));
  const plan = await PortalMover.buildPlan(s, 'adx', SITE, 'Site', defs, DEFAULT_MOVER_OPTIONS, undefined);
  return PortalMover.move({ plan, source: s, target: t, model: 'adx', websiteId: SITE, defs, options: DEFAULT_MOVER_OPTIONS, controller: new RunController() });
}
const ids = (dv: FakeDataverse) => dv.rows(P).map((r) => r.adx_webpageid).sort();
const ALL = [HOME, HOME_EN, CONTACTS, CONTACTS_EN].sort();
beforeEach(() => MetadataService.clearCache());

describe('classic site transfer: web pages', () => {
  it('creates parents first with their links, keeps the ids and lets nothing be generated', async () => {
    const w = world();
    const report = await move(w);
    expect(moveProblems(report)).toEqual([]);
    expect(ids(w.tgt)).toEqual(ALL);
    expect(w.tgt.rows(P).find((r) => r.adx_webpageid === CONTACTS_EN)).toMatchObject({ _adx_parentpageid_value: HOME, _adx_rootwebpageid_value: CONTACTS });
    const creates = w.tgt.writes.filter(isCreate);
    const order = creates.map((x) => x.url.match(/\((.+)\)/)![1]);
    expect(order.indexOf(HOME)).toBeLessThan(order.indexOf(CONTACTS));
    expect(order.indexOf(CONTACTS)).toBeLessThan(order.indexOf(CONTACTS_EN));
    expect(creates.every((x) => bypassed(x.headers))).toBe(true);
    expect(w.tgt.rows('adx_webfile')[0]._adx_parentpageid_value).toBe(CONTACTS);
  });

  it('updates existing pages without the bypass, and creates nothing the second time', async () => {
    const w = world();
    await move(w);
    w.tgt.writes = [];
    expect(moveProblems(await move(w))).toEqual([]);
    expect(ids(w.tgt)).toEqual(ALL);
    expect(w.tgt.writes.some(isCreate)).toBe(false);
    expect(w.tgt.writes.some((x) => bypassed(x.headers))).toBe(false);
  });

  it('reports a page that already takes the place, and does not add a duplicate', async () => {
    const w = world([page(HOME, 'Home', '/'), page(OTHER, 'Home', '/', { root: HOME })]);
    const report = await move(w);
    expect(moveProblems(report).map((p) => [p.key, p.logs.length])).toEqual([['pageconflict', 1]]);
    expect(ids(w.tgt)).toEqual([HOME, OTHER, CONTACTS, CONTACTS_EN].sort());
  });

  it('does not create language pages without a root page, nor pages whose parent did not arrive', async () => {
    const w = world([], [page(guid(0x61), 'bi-icons', 'bi-icons', { isroot: false }), page(guid(0x62), 'Lost', 'lost', { parent: guid(0x63) })]);
    const report = await move(w);
    expect(moveProblems(report).map((p) => p.key).sort()).toEqual(['noroot', 'parent']);
    expect(ids(w.tgt)).toEqual(ALL);
    expect(report.tables.find((t) => t.table === P)).toMatchObject({ retrieved: 6, created: 4, failed: 1, skipped: 1 });
  });
});

describe('classic site transfer: web file contents', () => {
  const NEW = guid(0x71), OLD = guid(0x72);
  const note = (id: string, day: string, body: string): Row => ({ annotationid: id, filename: 'site.css', isdocument: true, documentbody: body, createdon: `2025-${day}T00:00:00Z`, modifiedon: `2025-${day}T00:00:00Z`, ...lookup('objectid', 'adx_webfile', FILE) });
  const setup = () => {
    const w = world();
    w.src.insert('annotation', note(NEW, '02-01', 'bmV3'));
    w.src.insert('annotation', note(OLD, '01-01', 'b2xk'));
    return w;
  };
  // Dataverse shows the overridden date as the created-on date.
  const applyDates = (dv: FakeDataverse) => dv.rows('annotation').forEach((r) => { r.createdon = r.overriddencreatedon ?? r.createdon ?? '2026-01-01T00:00:00Z'; });
  const copy = (w: ReturnType<typeof world>) => PortalMover.copyFileContents(w.src.client(), w.tgt.client(), 'adx', SITE, new RunController(), () => undefined);

  it('copies every attachment oldest first, with its id and date', async () => {
    const w = setup();
    expect(await copy(w)).toMatchObject({ copied: 2, storage: 'attachment' });
    expect(w.tgt.writes.map((x) => [x.url.match(/\((.+)\)/)![1], x.body.overriddencreatedon, x.body.documentbody])).toEqual([[OLD, '2025-01-01T00:00:00Z', 'b2xk'], [NEW, '2025-02-01T00:00:00Z', 'bmV3']]);
    applyDates(w.tgt);
    expect((await copy(w)).failed).toEqual([]);
    expect(w.tgt.rows('annotation')).toHaveLength(2);
  });

  it('still copies when the date may not be set, and tells when another attachment is newer in the target', async () => {
    const w = setup();
    w.tgt.failOn = (_m, _s, b) => (b.overriddencreatedon ? 'missing prvOverrideCreatedOnCreatedBy privilege' : null);
    expect((await copy(w)).copied).toBe(2);
    w.tgt.failOn = undefined;
    w.tgt.rows('annotation').forEach((r) => { r.createdon = r.annotationid === OLD ? '2026-01-02T00:00:00Z' : '2026-01-01T00:00:00Z'; });
    const r = await PortalClassicMover.copyNotes(w.src.client(), w.tgt.client(), FILE);
    expect(r).toMatchObject({ copied: 2, warning: expect.stringContaining(OLD) });
  });

  it('reports a web file without an attachment', async () => {
    expect((await copy(world())).failed).toMatchObject([{ errorCode: 'NoFileContent', sourceId: FILE }]);
  });
});
