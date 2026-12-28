import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FetchXmlService } from '../src/shared/services/migration/FetchXmlService';
import { MetadataService } from '../src/shared/services/MetadataService';
import { RunController } from '../src/shared/services/migration/MigrationEngine';
import { DEFAULT_MOVER_OPTIONS, MOVER_TABLES, PortalMover, type MoverOptions, type MoveScope } from '../src/shared/services/portal/PortalMoverService';
import type { PageRepair } from '../src/shared/services/portal/PortalPageMover';
import { moveProblems } from '../src/shared/services/portal/MoveProblems';
import { dvError, json, makeClient, makeEnv, MockTransport } from './helpers';
import { FakeDataverse, guid, lookup, type FakeEntity, type Row } from './fakeDataverse';

const SITE = guid(1), EN = guid(2), TEMPLATE = guid(3), STATE = guid(4);
// Ids sort children and language pages before their parents, so the order in the source does not help.
const HOME = guid(0x50), HOME_EN = guid(0x20), CONTACTS = guid(0x11), CONTACTS_EN = guid(0x10), FILE = guid(0x70), GENERATED = guid(0x99);
const P = 'mspp_webpage', C = 'powerpagecomponent';

const L = (n: string, t: string, required = false) => ({ LogicalName: n, AttributeType: 'Lookup', Targets: [t], ...(required ? { RequiredLevel: { Value: 'ApplicationRequired' } } : {}) });
const S = (n: string) => ({ LogicalName: n, AttributeType: 'String' });
const R = (n: string, t: string) => ({ ReferencingAttribute: n, ReferencedEntity: t, ReferencingEntityNavigationPropertyName: n });
const table = (n: string, attributes: FakeEntity['attributes'], m1: FakeEntity['m1'] = []): FakeEntity => ({ logicalName: n, set: `${n}s`, pk: `${n}id`, name: 'mspp_name', attributes: [{ LogicalName: `${n}id`, AttributeType: 'Uniqueidentifier' }, S('mspp_name'), ...attributes], m1 });
const model = (): FakeEntity[] => [
  table(P, [S('mspp_partialurl'), L('mspp_parentpageid', P), L('mspp_rootwebpageid', P)], [R('mspp_parentpageid', P), R('mspp_rootwebpageid', P)]),
  table('mspp_webfile', [L('mspp_parentpageid', P)], [R('mspp_parentpageid', P)]),
  { ...table(C, [S('name'), S('content')], [R('powerpagesiteid', 'powerpagesite'), R('powerpagesitelanguageid', 'powerpagesitelanguage')]), name: 'name' },
  { ...table('powerpagesite', []), name: 'name' },
  { ...table('powerpagesitelanguage', []), name: 'name' },
];

/** The virtual table shows the component rows. */
class View extends Map<string, Row> {
  constructor(private dv: FakeDataverse) { super(); }
  private rows() {
    return new Map((this.dv?.rows(C) ?? []).filter((r) => r.powerpagecomponenttype === 2).map((r) => {
      const c = JSON.parse(r.content);
      return [r.powerpagecomponentid, { mspp_webpageid: r.powerpagecomponentid, mspp_name: r.name, mspp_partialurl: c.partialurl, ...(c.parentpageid ? lookup('mspp_parentpageid', P, c.parentpageid, 'Home') : {}) }] as [string, Row];
    }));
  }
  get(k: string) { return this.rows().get(k); }
  has(k: string) { return this.rows().has(k); }
  values() { return this.rows().values(); }
}

const page = (id: string, name: string, url: string, o: { parent?: string; root?: string; extra?: Row } = {}): Row => ({
  powerpagecomponentid: id, name, powerpagecomponenttype: 2, statecode: 0, _powerpagesiteid_value: SITE, _powerpagesitelanguageid_value: o.root ? EN : null,
  content: JSON.stringify({ partialurl: url, isroot: !o.root, pagetemplateid: TEMPLATE, publishingstateid: STATE, ...(o.parent ? { parentpageid: o.parent } : {}), ...(o.root ? { rootwebpageid: o.root } : {}), ...o.extra }),
});
const content = (dv: FakeDataverse, id: string) => JSON.parse(dv.rows(C).find((r) => r.powerpagecomponentid === id)?.content ?? 'null');

function world(targetPages: Row[] = []) {
  const src = new FakeDataverse('https://src.crm.dynamics.com', model());
  const tgt = new FakeDataverse('https://tgt.crm.dynamics.com', model());
  for (const dv of [src, tgt]) {
    dv.data.set(P, new View(dv));
    dv.insert('powerpagesite', { powerpagesiteid: SITE });
    dv.insert('powerpagesitelanguage', { powerpagesitelanguageid: EN, _powerpagesiteid_value: SITE });
    for (const [id, type] of [[TEMPLATE, 6], [STATE, 1]] as const) dv.insert(C, { powerpagecomponentid: id, name: 'x', powerpagecomponenttype: type, content: '{}', _powerpagesiteid_value: SITE });
  }
  for (const p of [page(HOME, 'Home', '/'), page(HOME_EN, 'Home', '/', { root: HOME }), page(CONTACTS, 'Contacts', 'contacts', { parent: HOME }), page(CONTACTS_EN, 'Contacts', 'contacts', { parent: HOME, root: CONTACTS })]) src.insert(C, p);
  src.insert('mspp_webfile', { mspp_webfileid: FILE, mspp_name: 'site.css', ...lookup('mspp_parentpageid', P, HOME, 'Home') });
  targetPages.forEach((p) => tgt.insert(C, p));
  return { src, tgt };
}
/** What the old move left behind: the language page of Home without its root, and a page generated under it. */
const broken = () => [{ ...page(HOME_EN, 'Home', '/'), _powerpagesitelanguageid_value: EN }, page(GENERATED, 'Home', '/', { root: HOME_EN })];

async function move(w: ReturnType<typeof world>, o: { approve?: boolean; options?: Partial<MoverOptions>; tables?: string[]; scope?: MoveScope } = {}) {
  const s = w.src.client(), t = w.tgt.client();
  const defs = MOVER_TABLES.filter((d) => (o.tables ?? ['webpage', 'webfile']).includes(d.suffix));
  const options = { ...DEFAULT_MOVER_OPTIONS, ...o.options };
  const selected = o.scope?.allowed?.get('webpage') ?? new Set([HOME, HOME_EN, CONTACTS, CONTACTS_EN]);
  const repair: PageRepair | null = defs.some((d) => d.suffix === 'webpage') ? await PortalMover.pageRepair(s, t, 'mspp', SITE, [...selected]) : null;
  expect(w.tgt.writes).toEqual([]);
  const plan = await PortalMover.buildPlan(s, 'mspp', SITE, 'Site', defs, options, undefined);
  const report = await PortalMover.move({ plan, source: s, target: t, model: 'mspp', websiteId: SITE, defs, options, controller: new RunController(), scope: o.scope, repair: o.approve === false ? null : repair });
  return { report, repair };
}
const pageIds = (dv: FakeDataverse) => dv.rows(C).filter((r) => r.powerpagecomponenttype === 2).map((r) => r.powerpagecomponentid).sort();
const ALL = [HOME, HOME_EN, CONTACTS, CONTACTS_EN].sort();

beforeEach(() => MetadataService.clearCache());

describe('site transfer: web pages', () => {
  it('writes parents and root pages first, with their links, and never through the virtual table', async () => {
    const w = world();
    const { report, repair } = await move(w);
    expect(repair).toBeNull();
    expect(moveProblems(report)).toEqual([]);
    expect(pageIds(w.tgt)).toEqual(ALL);
    expect(content(w.tgt, CONTACTS_EN)).toMatchObject({ parentpageid: HOME, rootwebpageid: CONTACTS });
    expect(w.tgt.writes.some((x) => x.url.includes('/mspp_webpages'))).toBe(false);
    const order = w.tgt.writes.map((x) => x.url.match(/powerpagecomponents\((.+)\)/)?.[1]).filter(Boolean);
    expect(order.indexOf(HOME)).toBeLessThan(order.indexOf(CONTACTS));
    expect(order.indexOf(CONTACTS)).toBeLessThan(order.indexOf(CONTACTS_EN));
    expect(w.tgt.rows('mspp_webfile')[0]._mspp_parentpageid_value).toBe(HOME);
    expect(report.tables.map((t) => [t.table, t.created])).toEqual([[P, 4], ['mspp_webfile', 1]]);
  });

  it.each([false, true])('repairs the Home page an earlier move stored wrongly (Dataverse refuses the real one at first: %s)', async (refuses) => {
    const w = world(broken());
    if (refuses) w.tgt.failOn = (_m, _s, b) => (b.name === 'Home' && JSON.parse(b.content).isroot && !content(w.tgt, HOME_EN).rootwebpageid ? 'Web page with same partial url and parent page already exists.' : null);
    const { report, repair } = await move(w);
    expect(repair).toEqual({ relink: [{ id: HOME_EN, name: 'Home', rootId: HOME }], remove: [{ id: GENERATED, name: 'Home' }], keep: [] });
    expect(moveProblems(report)).toEqual([]);
    expect(pageIds(w.tgt)).toEqual(ALL);
    expect(content(w.tgt, HOME_EN).rootwebpageid).toBe(HOME);
    expect(w.tgt.rows('mspp_webfile')[0]._mspp_parentpageid_value).toBe(HOME);
  });

  it('undoes the repair and deletes nothing when the real Home page is still refused', async () => {
    const w = world(broken());
    w.tgt.failOn = (_m, _s, b) => (b.content && b.name === 'Home' && JSON.parse(b.content).isroot && b.powerpagecomponenttype ? 'Refused.' : null);
    const { report } = await move(w);
    expect(pageIds(w.tgt)).toEqual([HOME_EN, GENERATED].sort());
    expect(content(w.tgt, HOME_EN).rootwebpageid).toBeUndefined();
    expect(report.logs.find((l) => l.sourceId === HOME)).toMatchObject({ status: 'failed', errorMessage: 'Refused.' });
  });

  it('changes neither wrong page without approval', async () => {
    const w = world(broken());
    const { report } = await move(w, { approve: false });
    expect(pageIds(w.tgt)).toEqual([HOME_EN, GENERATED].sort());
    expect(content(w.tgt, HOME_EN).rootwebpageid).toBeUndefined();
    expect(w.tgt.rows('mspp_webfile')).toEqual([]);
    expect(moveProblems(report).map((p) => p.key)).toContain('pageconflict');
  });

  it('keeps a generated page that something refers to', async () => {
    const w = world([...broken(), { powerpagecomponentid: guid(0x71), name: 'a.css', powerpagecomponenttype: 3, content: JSON.stringify({ parentpageid: GENERATED }), _powerpagesiteid_value: SITE }]);
    const { repair } = await move(w);
    expect(repair).toMatchObject({ remove: [], keep: [{ id: GENERATED }] });
    expect(pageIds(w.tgt)).toContain(GENERATED);
  });

  it('leaves a separately created Home page alone and says so', async () => {
    const OTHER = guid(0x98);
    const w = world([page(OTHER, 'Home', '/')]);
    const { report, repair } = await move(w);
    expect(repair).toBeNull();
    expect(pageIds(w.tgt)).toEqual([OTHER]);
    expect(report.logs.find((l) => l.errorCode === 'PageConflict')!.errorMessage).toContain(OTHER);
  });

  it('gives an unticked page only its links back', async () => {
    const w = world([{ ...page(HOME_EN, 'Home', '/', { extra: { title: 'Edited here' } }), _powerpagesitelanguageid_value: EN }]);
    await move(w, { scope: { allowed: new Map([['webpage', new Set([HOME])]]) } });
    expect(content(w.tgt, HOME_EN)).toMatchObject({ title: 'Edited here', rootwebpageid: HOME, isroot: false });
    expect(pageIds(w.tgt)).toEqual([HOME, HOME_EN].sort());
  });

  it('runs again without duplicates, and leaves existing pages alone when asked', async () => {
    const w = world();
    await move(w);
    w.tgt.writes = [];
    const again = await move(w);
    expect(again.report.tables[0]).toMatchObject({ created: 0, updated: 4, failed: 0 });
    w.tgt.writes = [];
    const skip = await move(w, { options: { existing: 'skip' } });
    expect(skip.report.tables[0]).toMatchObject({ skipped: 4, updated: 0 });
    expect(w.tgt.writes).toEqual([]);
  });

  it('reports a page link to a record that is not in the target', async () => {
    const w = world();
    w.src.insert(C, page(HOME, 'Home', '/', { extra: { navigation: guid(0x77) } }));
    const { report } = await move(w);
    expect(moveProblems(report)).toMatchObject([{ key: 'emptylink', logs: [{ name: 'Home', errorMessage: expect.stringContaining(guid(0x77)) }] }]);
  });
});

describe('site transfer: portal records are matched by id only', () => {
  it.each([1, 2])('does not attach a file to one of %i other pages called Home', async (n) => {
    const w = world(Array.from({ length: n }, (_, i) => page(guid(0x90 + i), 'Home', '/')));
    const { report } = await move(w, { tables: ['webfile'] });
    expect(w.tgt.rows('mspp_webfile')).toEqual([]);
    expect(report.logs[0]).toMatchObject({ status: 'failed', errorCode: 'LookupUnresolved', errorMessage: expect.stringContaining(HOME) });
  });
});

describe('site transfer: web file contents of an mspp_ site', () => {
  const run = async (files: { name?: string; note?: boolean }) => {
    const sent: { url: string; body?: string; name?: string }[] = [];
    const handler = (r: { url: string; method: string; bodyBase64?: string; headers: Record<string, string> }) => {
      const u = decodeURIComponent(r.url);
      if (r.method === 'PATCH') { sent.push({ url: u, body: r.bodyBase64, name: r.headers['x-ms-file-name'] }); return { status: 204, headers: {} }; }
      if (u.includes('/Attributes') || u.includes('Relationships')) return json({ value: [] });
      if (u.includes('EntityDefinitions')) return json({ value: ['mspp_webfile', C].map((n) => ({ LogicalName: n, EntitySetName: `${n}s`, PrimaryIdAttribute: `${n}id`, PrimaryNameAttribute: n === C ? 'name' : 'mspp_name' })) });
      if (u.includes('/filecontent/$value')) return { status: 200, headers: {}, bodyBase64: 'Ym9keXt9' };
      if (u.includes('filecontent_name')) return json({ filecontent_name: files.name ?? null });
      if (u.includes('/annotations')) return u.includes('annotations(') ? json({ documentbody: 'bm90ZQ==', filename: 'old.css' }) : json({ value: files.note ? [{ annotationid: guid(0x72), filename: 'old.css', mimetype: 'text/css', filesize: 4 }] : [] });
      if (u.includes('/mspp_webfiles')) return json({ value: [{ mspp_webfileid: FILE, mspp_name: 'site.css' }] });
      return dvError(404, `unexpected ${u}`);
    };
    const c = makeClient(makeEnv(), new MockTransport(handler as never));
    return { r: await PortalMover.copyFileContents(c, c, 'mspp', SITE, new RunController(), () => undefined), sent };
  };

  it('copies the file column of the component', async () => {
    const { r, sent } = await run({ name: 'site.css' });
    expect(r).toMatchObject({ copied: 1, failed: [], storage: 'filecolumn' });
    expect(sent).toEqual([{ url: expect.stringContaining(`/powerpagecomponents(${FILE})/filecontent`), body: 'Ym9keXt9', name: 'site.css' }]);
  });

  it('uses a note when the column is empty', async () => {
    const { r, sent } = await run({ note: true });
    expect(r).toMatchObject({ copied: 1, failed: [] });
    expect(sent[0].url).toContain('/annotations(');
  });

  it('reports a file that has no content instead of finishing silently', async () => {
    const { r, sent } = await run({});
    expect(sent).toEqual([]);
    expect(r).toMatchObject({ copied: 0, failed: [{ name: 'site.css', errorCode: 'NoFileContent' }] });
  });
});

describe('site transfer: two sites in one source environment', () => {
  it('leaves out child records of the other site when the server ignores the filter on the joined table', async () => {
    const OTHER = guid(0x200), SET1 = guid(0x201), SET2 = guid(0x202), OURS = guid(0x203), THEIRS = guid(0x204);
    const site = [L('mspp_websiteid', 'mspp_website')];
    const m = (): FakeEntity[] => [
      table('mspp_website', []),
      table('mspp_weblinkset', site, [R('mspp_websiteid', 'mspp_website')]),
      table('mspp_weblink', [L('mspp_weblinksetid', 'mspp_weblinkset')], [R('mspp_weblinksetid', 'mspp_weblinkset')]),
    ];
    const src = new FakeDataverse('https://src.crm.dynamics.com', m()), tgt = new FakeDataverse('https://tgt.crm.dynamics.com', m());
    tgt.insert('mspp_website', { mspp_websiteid: SITE });
    src.insert('mspp_weblinkset', { mspp_weblinksetid: SET1, mspp_name: 'Main', ...lookup('mspp_websiteid', 'mspp_website', SITE) });
    src.insert('mspp_weblinkset', { mspp_weblinksetid: SET2, mspp_name: 'Main', ...lookup('mspp_websiteid', 'mspp_website', OTHER) });
    src.insert('mspp_weblink', { mspp_weblinkid: OURS, mspp_name: 'Home', ...lookup('mspp_weblinksetid', 'mspp_weblinkset', SET1, 'Main') });
    src.insert('mspp_weblink', { mspp_weblinkid: THEIRS, mspp_name: 'Home', ...lookup('mspp_weblinksetid', 'mspp_weblinkset', SET2, 'Main') });
    // The mock ignores FetchXML filters altogether; the website column of the set itself is honoured, as on the real server.
    const s = src.client(), t = tgt.client();
    const fetchPage = FetchXmlService.page;
    const spy = vi.spyOn(FetchXmlService, 'page').mockImplementation(async (c, set, xml, ...rest) => {
      const r = await fetchPage(c, set, xml, ...rest);
      return set === 'mspp_weblinksets' ? { ...r, rows: r.rows.filter((x: any) => x.mspp_weblinksetid === SET1) } : r;
    });
    try {
      const defs = MOVER_TABLES.filter((d) => ['weblinkset', 'weblink'].includes(d.suffix));
      const link = defs.find((d) => d.suffix === 'weblink')!;
      expect((await PortalMover.listRecords(s, 'mspp', link, SITE, undefined)).rows.map((r) => r.id)).toEqual([OURS]);
      expect(await PortalMover.count(s, 'mspp', link, SITE)).toMatchObject({ count: 1 });
      const plan = await PortalMover.buildPlan(s, 'mspp', SITE, 'Site', [link], DEFAULT_MOVER_OPTIONS, undefined);
      tgt.insert('mspp_weblinkset', { mspp_weblinksetid: SET1, mspp_name: 'Main' });
      const report = await PortalMover.move({ plan, source: s, target: t, model: 'mspp', websiteId: SITE, defs: [link], options: DEFAULT_MOVER_OPTIONS, controller: new RunController() });
      expect(tgt.rows('mspp_weblink').map((r) => r.mspp_weblinkid)).toEqual([OURS]);
      expect(moveProblems(report)).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('site transfer: web roles of table permissions', () => {
  const PERM = guid(0x300), ROLE_A = guid(0x301), ROLE_B = guid(0x302), KEY = 'adx_entitypermission_webrole';
  const role = (id: string) => ({ powerpagecomponentid: id, name: 'Role', powerpagecomponenttype: 11, content: '{}' });
  const setup = (sourceRoles: string[], targetContent: Row | null, targetRoles = [ROLE_A, ROLE_B]) => {
    const w = world();
    w.src.insert(C, { powerpagecomponentid: PERM, name: 'Read cases', powerpagecomponenttype: 18, content: JSON.stringify({ scope: 1, [KEY]: sourceRoles }) });
    if (targetContent) w.tgt.insert(C, { powerpagecomponentid: PERM, name: 'Read cases', powerpagecomponenttype: 18, content: JSON.stringify(targetContent) });
    targetRoles.forEach((r) => w.tgt.insert(C, role(r)));
    return w;
  };
  const link = (w: ReturnType<typeof world>) => PortalMover.copyRoleLinks(w.src.client(), w.tgt.client(), 'entitypermission', new Map([[PERM, 'Read cases']]), new Map([[ROLE_B, 'Lawyers']]), new RunController());

  it('adds the roles from the content by id, keeps everything else, and does nothing the second time', async () => {
    const w = setup([ROLE_A, ROLE_B], { scope: 1, read: true, [KEY]: [ROLE_A] });
    expect(await link(w)).toEqual({ linked: 1, alreadyLinked: 1, failed: [] });
    expect(content(w.tgt, PERM)).toEqual({ scope: 1, read: true, [KEY]: [ROLE_A, ROLE_B] });
    w.tgt.writes = [];
    expect(await link(w)).toEqual({ linked: 0, alreadyLinked: 2, failed: [] });
    expect(w.tgt.writes).toEqual([]);
  });

  it('works when the target holds no roles yet, which is what the old version left', async () => {
    const w = setup([ROLE_A, ROLE_B], { scope: 1 });
    expect((await link(w)).linked).toBe(2);
    expect(content(w.tgt, PERM)[KEY]).toEqual([ROLE_A, ROLE_B]);
  });

  it('also reads roles stored as text or objects', async () => {
    for (const v of [`${ROLE_A},${ROLE_B}`, [{ id: ROLE_A }, { powerpagecomponentid: ROLE_B }]]) {
      const w = setup(v as never, { scope: 1 });
      expect((await link(w)).linked).toBe(2);
      expect(content(w.tgt, PERM)[KEY]).toEqual([ROLE_A, ROLE_B]);
    }
  });

  it('reports a role or a permission that is not in the target', async () => {
    const noRole = setup([ROLE_A, ROLE_B], { scope: 1 }, [ROLE_A]);
    expect(await link(noRole)).toMatchObject({ linked: 1, failed: [{ name: 'Read cases ↔ Lawyers', targetId: ROLE_B }] });
    expect(content(noRole.tgt, PERM)[KEY]).toEqual([ROLE_A]);
    expect(await link(setup([ROLE_A], null))).toMatchObject({ linked: 0, failed: [{ operation: 'link', errorMessage: expect.stringContaining('not in the target') }] });
  });
});
