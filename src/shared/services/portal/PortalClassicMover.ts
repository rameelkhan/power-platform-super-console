import type { DataverseClient } from '../../dataverse/DataverseClient';
import { DataverseError } from '../../dataverse/errors';
import type { DataverseRequest } from '../../types/dataverse';
import { normalizeGuid } from '../../utils/guid';
import { resolveNavigation } from '../CloneService';
import { MetadataService } from '../MetadataService';
import type { RecordSource, RunController } from '../migration/MigrationEngine';
import type { MigrationRecord, MigrationReport, RecordLog } from '../migration/types';

/**
 * Site Transfer, classic (`adx_`) sites only. `mspp_` sites never come here.
 *
 * Pages: Power Pages refuses a page without its parent (it is taken for the Home page), and generates a language page with
 * a new id for every root page that is created, which would duplicate the source's own one without any error. So new pages
 * go parents first, each with its parent and root page in the create itself, and are created with custom logic bypassed,
 * which stops the generation. The Data Migrator engine still does the writing; pages that exist are updated as before.
 *
 * Web files: the content is in notes, and one file can have several. The notes keep their ids and created-on dates and are
 * written in the order they were last changed, so the newest one in the source is also the newest in the target.
 */

const TABLE = 'adx_webpage';
const PARENT = 'adx_parentpageid';
const ROOT = 'adx_rootwebpageid';
type Row = Record<string, any>;
interface PageRow { id: string; name: string; parent: string; root: string; lang: string; url: string }

const guidOf = (v: unknown) => normalizeGuid(typeof v === 'string' ? v : '');

async function sitePages(client: DataverseClient, websiteId: string, signal?: AbortSignal): Promise<Map<string, PageRow>> {
  const set = await MetadataService.entitySetName(client, TABLE);
  const rows = await client.getAll<Row>(`${set}?$select=adx_webpageid,adx_name,adx_partialurl,_adx_parentpageid_value,_adx_rootwebpageid_value,_adx_webpagelanguageid_value&$filter=${encodeURIComponent(`_adx_websiteid_value eq ${normalizeGuid(websiteId)}`)}`, { pageSize: 500, signal });
  return new Map(rows.map((r) => [guidOf(r.adx_webpageid), {
    id: guidOf(r.adx_webpageid), name: String(r.adx_name ?? ''), parent: guidOf(r._adx_parentpageid_value), root: guidOf(r._adx_rootwebpageid_value),
    lang: guidOf(r._adx_webpagelanguageid_value), url: String(r.adx_partialurl ?? '').trim().toLowerCase(),
  }]));
}

export const PortalClassicMover = {
  async move(o: { source: DataverseClient; target: DataverseClient; websiteId: string; controller: RunController; records: RecordSource; run: (target: DataverseClient, records: RecordSource) => Promise<MigrationReport> }): Promise<MigrationReport> {
    const { source, target, websiteId, controller } = o;
    const refused: RecordLog[] = [];
    /** Links of the pages being created; they are added to the create request. */
    const links = new Map<string, Row>();
    let present = new Set<string>();

    const pages = async function* (all: AsyncIterable<MigrationRecord[]>): AsyncIterable<MigrationRecord[]> {
      const [src, tgt, rels] = await Promise.all([sitePages(source, websiteId, controller.signal), sitePages(target, websiteId, controller.signal), MetadataService.getManyToOne(target, TABLE)]);
      const set = await MetadataService.entitySetName(target, TABLE);
      const parentNav = resolveNavigation(PARENT, TABLE, rels) ?? PARENT;
      const rootNav = resolveNavigation(ROOT, TABLE, rels) ?? ROOT;
      present = new Set(tgt.keys());
      const left = new Map<string, MigrationRecord>();
      for await (const batch of all) for (const r of batch) left.set(guidOf(r.id), r);

      const refuse = (r: MigrationRecord, errorCode: string, errorMessage: string) => refused.push({
        at: new Date().toISOString(), table: TABLE, sourceId: r.id, name: src.get(guidOf(r.id))?.name, targetId: undefined,
        operation: errorCode === 'ParentMissing' ? 'skip' : 'create', status: errorCode === 'ParentMissing' ? 'skipped' : 'failed', errorCode, errorMessage,
      });
      /** Another page of the target that takes this page's place. */
      const conflictOf = (p: PageRow) => [...tgt.values()].find((t) => {
        const twin = src.get(t.id);
        if (twin && twin.root === t.root) return false;
        return p.root ? t.root === p.root && t.lang === p.lang : !t.root && t.parent === p.parent && t.url === p.url;
      });
      const ready = (r: MigrationRecord): boolean => {
        const p = src.get(guidOf(r.id));
        if (!p || tgt.has(p.id)) return true;
        if (!p.root && r.values.adx_isroot === false) { refuse(r, 'NoRootPage', 'This language page has no root page in the source, so the site cannot show it.'); return false; }
        const lost = [['parent page', p.parent], ['root page', p.root]].find(([, id]) => id && !present.has(id));
        if (lost) { refuse(r, 'ParentMissing', `Its ${lost[0]} “${src.get(lost[1])?.name ?? lost[1]}” (${lost[1]}) is not in the target.`); return false; }
        const c = conflictOf(p);
        if (c) { refuse(r, 'PageConflict', `The target already has the page “${c.name}” (${c.id}) in its place. That page was left untouched.`); return false; }
        links.set(p.id, {
          ...(p.parent ? { [`${parentNav}@odata.bind`]: `/${set}(${p.parent})` } : {}),
          ...(p.root ? { [`${rootNav}@odata.bind`]: `/${set}(${p.root})` } : {}),
        });
        // Sent with the create, so the engine has nothing left to link afterwards.
        delete r.lookups[PARENT];
        delete r.lookups[ROOT];
        return true;
      };

      while (left.size && !controller.cancelled) {
        const waits = (id?: string) => !!id && left.has(id);
        let level = [...left.values()].filter((r) => { const p = src.get(guidOf(r.id)); return !waits(p?.parent) && !waits(p?.root); });
        // Pages that point at each other: nothing can go first, so each one is reported as missing its parent.
        if (!level.length) level = [...left.values()];
        // The engine finishes a batch before it asks for the next, so `present` is up to date for every level.
        for (let i = 0; i < level.length; i += 100) {
          const batch = level.slice(i, i + 100).filter(ready);
          if (batch.length) yield batch;
        }
        level.forEach((r) => left.delete(guidOf(r.id)));
      }
    };

    const records: RecordSource = (t, ctx) => (t.logicalName === TABLE ? pages(o.records(t, ctx)) : o.records(t, ctx));
    const pagePath = new RegExp(`^${await MetadataService.entitySetName(target, TABLE)}\\(([0-9a-f-]{36})\\)$`, 'i');
    const request = async (req: DataverseRequest) => {
      const id = req.method === 'PATCH' && req.headers?.['If-None-Match'] === '*' ? guidOf(req.path.match(pagePath)?.[1]) : '';
      if (!id || !links.has(id)) return target.request(req);
      const res = await target.request({ ...req, body: { ...(req.body as Row), ...links.get(id) }, execution: { concurrencyBehavior: 'default', ...req.execution, bypassBusinessLogicExecution: { customSync: true, customAsync: true } } });
      present.add(id);
      return res;
    };
    const report = await o.run(Object.create(target, { request: { value: request } }) as DataverseClient, records);

    const summary = report.tables.find((t) => t.table === TABLE);
    if (summary && refused.length) {
      const failed = refused.filter((l) => l.status === 'failed').length;
      summary.retrieved += refused.length;
      summary.failed += failed;
      summary.skipped += refused.length - failed;
      if (failed && summary.status === 'completed') summary.status = 'completed-with-errors';
    }
    report.logs.push(...refused);
    return report;
  },

  /** Copies the notes of one web file. `warning` is set when another note would be the newest one in the target. */
  async copyNotes(source: DataverseClient, target: DataverseClient, webFileId: string, signal?: AbortSignal): Promise<{ copied: number; warning?: string }> {
    const id = normalizeGuid(webFileId);
    const filter = encodeURIComponent(`_objectid_value eq ${id} and isdocument eq true`);
    const time = (v: unknown) => Date.parse(String(v ?? '')) || 0;
    const notes = await source.getAll<Row>(`annotations?$select=annotationid,subject,filename,mimetype,filesize,notetext,createdon,modifiedon&$filter=${filter}`, { signal });
    notes.sort((a, b) => time(a.modifiedon) - time(b.modifiedon) || time(a.createdon) - time(b.createdon));
    const set = await MetadataService.entitySetName(target, 'adx_webfile');
    let copied = 0;
    for (const n of notes) {
      if (signal?.aborted) return { copied };
      const path = `annotations(${guidOf(n.annotationid)})`;
      const { documentbody } = await source.get<Row>(`${path}?$select=documentbody`);
      const common = { subject: n.subject, filename: n.filename, mimetype: n.mimetype, notetext: n.notetext, isdocument: true, documentbody: documentbody ?? '' };
      const create = (dates: Row) => target.request({ method: 'PATCH', path, body: { ...common, ...dates, 'objectid_adx_webfile@odata.bind': `/${set}(${id})` }, headers: { 'If-None-Match': '*' }, operation: 'Create web file attachment', timeoutMs: 300_000 });
      try {
        try {
          await create({ overriddencreatedon: n.createdon });
        } catch (e) {
          // A user who may not set the created-on date still gets the file; the check below tells when that matters.
          if (!/overrid/i.test((e as Error).message)) throw e;
          await create({});
        }
      } catch (e) {
        if (!(e instanceof DataverseError && e.status === 412)) throw e;
        await target.request({ method: 'PATCH', path, body: common, headers: { 'If-Match': '*' }, operation: 'Update web file attachment', timeoutMs: 300_000 });
      }
      copied++;
    }
    if (!notes.length) return { copied };
    const newest = (rows: Row[]) => rows.reduce((a, b) => (time(b.createdon) > time(a.createdon) ? b : a));
    const there = await target.getAll<Row>(`annotations?$select=annotationid,filename,createdon&$filter=${filter}`, { signal });
    const want = newest(notes);
    const top = there.length ? newest(there) : want;
    if (guidOf(top.annotationid) === guidOf(want.annotationid)) return { copied };
    return { copied, warning: `The newest attachment in the target is “${top.filename ?? ''}” (${top.annotationid}); in the source it is “${want.filename ?? ''}” (${want.annotationid}).` };
  },
};
