import type { DataverseClient } from '../../dataverse/DataverseClient';
import { DataverseError } from '../../dataverse/errors';
import type { DataverseUpdateExecutionOptions } from '../../types/dataverse';
import { normalizeGuid } from '../../utils/guid';
import { resolveNavigation } from '../CloneService';
import { MetadataService } from '../MetadataService';
import type { RunController } from '../migration/MigrationEngine';
import type { LookupIssue, RecordLog, TableRunSummary } from '../migration/types';
import { componentsByIds, isEmptyComponent } from './PortalShellRepair';

/**
 * Web pages of an `mspp_` site, written to `powerpagecomponent` instead of the `mspp_webpage` virtual table.
 *
 * Creating a root page through `mspp_webpage` makes Power Pages generate a language page with a new id, which would
 * duplicate the source's own one; the component table does not. Pages go parents first, each with its parent and root page
 * in the same request: a page without a parent is taken for the Home page of the site. Everything is matched by id.
 *
 * Earlier versions sent pages without those links, so a language page of Home could be stored as the root page, with a
 * generated page under it. `assess` finds that and `move` repairs it, but only for the ids the user approved.
 */

const SET = 'powerpagecomponents';
const TABLE = 'mspp_webpage';
const PAGE = 2;
/** Web file, web link, page access rule and site marker: the components that can point to a page. */
const POINTS_TO_PAGE = [3, 5, 10, 13];
const OPTIONAL_LINK = /^(navigation|entityform|entitylist|webform|image|masterwebpageid)(id)?$/;
type Row = Record<string, any>;

interface PageRow { id: string; name: string; content: Row; parent: string; root: string; lang: string; url: string; row: Row }

export interface PageRepair {
  /** Language pages stored without their root page: the link is restored. */
  relink: { id: string; name: string; rootId: string }[];
  /** Pages that Power Pages generated under those, not in the source: deleted. */
  remove: { id: string; name: string }[];
  /** Generated pages that something else points to: never deleted. */
  keep: { id: string; name: string }[];
}

export interface PageMoveOptions {
  existing: 'update' | 'skip';
  applyState: boolean;
  fillEmpty: boolean;
  execution?: DataverseUpdateExecutionOptions;
}

function parse(r: Row): PageRow {
  let content: Row = {};
  try { content = JSON.parse(r.content || '{}') ?? {}; } catch { /* reported when the page is written */ }
  return {
    id: normalizeGuid(String(r.powerpagecomponentid)),
    name: String(r.name ?? ''),
    content,
    parent: normalizeGuid(content.parentpageid),
    root: normalizeGuid(content.rootwebpageid),
    lang: normalizeGuid(r._powerpagesitelanguageid_value),
    url: String(content.partialurl ?? '').trim().toLowerCase(),
    row: r,
  };
}

async function sitePages(client: DataverseClient, websiteId: string, signal?: AbortSignal): Promise<Map<string, PageRow>> {
  const rows = await client.getAll<Row>(`${SET}?$filter=${encodeURIComponent(`_powerpagesiteid_value eq ${normalizeGuid(websiteId)} and powerpagecomponenttype eq ${PAGE}`)}`, { pageSize: 500, signal });
  return new Map(rows.map(parse).map((p) => [p.id, p]));
}

function findRepair(source: Map<string, PageRow>, target: Map<string, PageRow>, selected: Set<string>) {
  const relink = [...target.values()].filter((t) => {
    const root = source.get(t.id)?.root;
    return !!root && !t.root && (selected.has(root) || target.has(root));
  });
  const wrong = new Set(relink.map((t) => t.id));
  const generated = [...target.values()].filter((t) => !source.has(t.id) && wrong.has(t.root));
  return { relink, generated };
}

export const PortalPageMover = {
  /** Read only: what has to be repaired in the target before the selected pages can be moved. */
  async assess(source: DataverseClient, target: DataverseClient, websiteId: string, selected: Set<string>, signal?: AbortSignal): Promise<PageRepair> {
    const [src, tgt] = await Promise.all([sitePages(source, websiteId, signal), sitePages(target, websiteId, signal)]);
    const { relink, generated } = findRepair(src, tgt, selected);
    let pointing: string[] = [];
    if (generated.length) {
      const types = POINTS_TO_PAGE.map((t) => `powerpagecomponenttype eq ${t}`).join(' or ');
      const rows = await target.getAll<Row>(`${SET}?$select=content&$filter=${encodeURIComponent(`_powerpagesiteid_value eq ${normalizeGuid(websiteId)} and (${types})`)}`, { pageSize: 500, signal });
      pointing = [...rows.map((r) => String(r.content ?? '').toLowerCase()), ...[...tgt.values()].map((p) => `${p.parent} ${p.root}`)];
    }
    const used = (p: PageRow) => pointing.some((c) => c.includes(p.id));
    const brief = (p: PageRow) => ({ id: p.id, name: p.name });
    return {
      relink: relink.map((p) => ({ ...brief(p), rootId: src.get(p.id)!.root })),
      remove: generated.filter((p) => !used(p)).map(brief),
      keep: generated.filter(used).map(brief),
    };
  },

  async move(
    source: DataverseClient, target: DataverseClient, websiteId: string, selected: Set<string>, approved: PageRepair | null | undefined,
    options: PageMoveOptions, controller: RunController, onProgress: (s: TableRunSummary) => void,
  ): Promise<{ summary: TableRunSummary; logs: RecordLog[]; moved: Set<string> }> {
    const now = () => new Date().toISOString();
    const s: TableRunSummary = { table: TABLE, status: 'running', retrieved: 0, created: 0, updated: 0, skipped: 0, failed: 0, unresolvedLookups: 0, startedAt: now() };
    const logs: RecordLog[] = [];
    const moved = new Set<string>();
    const log = (p: { id: string; name: string }, l: Pick<RecordLog, 'operation' | 'status'> & Partial<RecordLog>) => {
      if (l.status === 'failed') s.failed++;
      else if (l.status === 'skipped') s.skipped++;
      logs.push({ at: now(), table: TABLE, sourceId: p.id, targetId: p.id, name: p.name, ...l });
    };
    const signal = controller.signal;
    onProgress({ ...s });
    try {
      const [src, tgt, languages, rels] = await Promise.all([
        sitePages(source, websiteId, signal),
        sitePages(target, websiteId, signal),
        target.getAll<Row>(`powerpagesitelanguages?$select=powerpagesitelanguageid&$filter=${encodeURIComponent(`_powerpagesiteid_value eq ${normalizeGuid(websiteId)}`)}`, { pageSize: 500, signal }),
        MetadataService.getManyToOne(target, 'powerpagecomponent'),
      ]);
      const langs = new Set(languages.map((l) => normalizeGuid(String(l.powerpagesitelanguageid))));
      const siteNav = resolveNavigation('powerpagesiteid', 'powerpagesite', rels) ?? 'powerpagesiteid';
      const langNav = resolveNavigation('powerpagesitelanguageid', 'powerpagesitelanguage', rels) ?? 'powerpagesitelanguageid';

      // Only what the user saw and approved, and only if it still looks the same.
      const found = findRepair(src, tgt, selected);
      const okRelink = new Set(approved?.relink.map((p) => p.id));
      const okRemove = new Set(approved?.remove.map((p) => p.id));
      const relink = new Map(found.relink.filter((p) => okRelink.has(p.id)).map((p) => [p.id, p]));
      const remove = found.generated.filter((p) => okRemove.has(p.id) && relink.has(p.root));

      const work = new Map([...src.values()].filter((p) => selected.has(p.id) || relink.has(p.id)).map((p) => [p.id, p]));
      s.retrieved = work.size;
      const absent = [...work.keys()].filter((id) => !tgt.has(id));
      const hidden = await componentsByIds(target, absent, signal);
      const needed = new Set([...work.values()].flatMap((p) => [normalizeGuid(p.content.pagetemplateid), normalizeGuid(p.content.publishingstateid)]).filter(Boolean));
      const available = await componentsByIds(target, [...needed], signal);
      const present = new Set(tgt.keys());

      const patch = (id: string, body: Row, headers: Record<string, string>, what: string) =>
        target.request({ method: 'PATCH', path: `${SET}(${id})`, body, headers, execution: options.execution, operation: `Move web page (${what})`, signal });
      const bodyOf = (p: PageRow, content: Row = p.content): Row => ({
        name: p.name,
        content: JSON.stringify(content),
        powerpagecomponenttype: PAGE,
        [`${siteNav}@odata.bind`]: `/powerpagesites(${normalizeGuid(websiteId)})`,
        ...(p.lang ? { [`${langNav}@odata.bind`]: `/powerpagesitelanguages(${p.lang})` } : {}),
      });
      /** An unticked page is only given its links back; the rest of it stays as it is in the target. */
      const contentFor = (p: PageRow): Row => {
        if (selected.has(p.id)) return p.content;
        const content: Row = { ...tgt.get(p.id)!.content, rootwebpageid: p.root, isroot: false };
        if (p.parent) content.parentpageid = p.parent;
        return content;
      };

      /** Another page of the target that takes this page's place. */
      const conflictOf = (p: PageRow): PageRow | undefined => [...tgt.values()].find((t) => {
        if (t.id === p.id || relink.has(t.id) || remove.some((r) => r.id === t.id)) return false;
        const twin = src.get(t.id);
        if (twin && twin.root === t.root) return false;
        return p.root ? t.root === p.root && t.lang === p.lang : !t.root && t.parent === p.parent && t.url === p.url;
      });

      const writePage = async (p: PageRow) => {
        const isRelink = relink.has(p.id);
        const exists = tgt.has(p.id);
        const fail = (errorCode: string | undefined, errorMessage: string) => log(p, { operation: exists ? 'update' : 'create', status: 'failed', errorCode, errorMessage });
        const link = [['parent page', p.parent], ['root page', p.root]].find(([, id]) => id && !present.has(id));
        if (link) return log(p, { operation: 'skip', status: 'skipped', errorCode: 'ParentMissing', errorMessage: `Its ${link[0]} “${src.get(link[1])?.name ?? link[1]}” (${link[1]}) is not in the target.` });
        if (exists && options.existing === 'skip' && !isRelink) {
          moved.add(p.id);
          return log(p, { operation: 'skip', status: 'skipped', errorMessage: 'Target record exists — skipped.' });
        }
        if (!Object.keys(p.content).length) return fail('NoContent', 'The content of this page could not be read from the source.');
        const conflict = conflictOf(p);
        if (conflict) return fail('PageConflict', `The target already has the page “${conflict.name}” (${conflict.id}) in its place. That page was left untouched.`);
        const lost = [['page template', p.content.pagetemplateid], ['publishing state', p.content.publishingstateid]].find(([, id]) => normalizeGuid(id) && !available.has(normalizeGuid(id)));
        if (lost) return fail('LookupUnresolved', `Its ${lost[0]} (${lost[1]}) is not in the target.`);
        if (p.lang && !langs.has(p.lang)) return fail('LookupUnresolved', `Its website language (${p.lang}) is not in the target.`);
        const shell = hidden.get(p.id);
        if (shell && !isEmptyComponent(shell)) return fail('IdInUse', `This id is already used in the target by another Power Pages component${shell.name ? ` (“${shell.name}”)` : ''}. It was left untouched.`);
        if (shell && !options.fillEmpty) return fail('EmptyRecord', 'The target holds an empty record with this id, and filling empty records is switched off.');

        const send = () => patch(p.id, bodyOf(p, contentFor(p)), exists ? { 'If-Match': '*' } : shell ? { 'If-Match': shell['@odata.etag'] ?? '*' } : { 'If-None-Match': '*' }, exists ? 'update' : 'create');
        try {
          await send();
        } catch (e) {
          // The language page stored as root can stand in the way of its own root page: restore its link first, and undo that if it does not help.
          const blockers = p.root || signal.aborted ? [] : [...relink.values()].filter((t) => src.get(t.id)!.root === p.id);
          if (!blockers.length) throw e;
          const undo: PageRow[] = [];
          try {
            for (const b of blockers) {
              await patch(b.id, bodyOf(src.get(b.id)!, contentFor(src.get(b.id)!)), { 'If-Match': '*' }, 'restore root page');
              undo.push(b);
            }
            await send();
          } catch (e2) {
            for (const b of undo) {
              await target.request({ method: 'PATCH', path: `${SET}(${b.id})`, body: { name: b.name, content: b.row.content }, headers: { 'If-Match': '*' }, operation: 'Move web page (undo)' })
                .catch((x) => log(b, { operation: 'repair', status: 'failed', errorCode: 'RepairFailed', errorMessage: `This page was changed and could not be set back: ${(x as Error).message}` }));
            }
            throw e2;
          }
        }
        present.add(p.id);
        moved.add(p.id);
        if (exists || shell) s.updated++;
        else s.created++;
        log(p, { operation: isRelink || shell ? 'repair' : exists ? 'update' : 'create', status: 'success', errorMessage: isRelink ? 'Its link to the root page was restored.' : shell ? 'Filled an empty record that an earlier import had left in the target.' : undefined });

        const state = p.row.statecode;
        if (options.applyState && selected.has(p.id) && state !== undefined && state !== null && state !== (tgt.get(p.id)?.row.statecode ?? 0)) {
          await patch(p.id, { statecode: state, statuscode: p.row.statuscode }, { 'If-Match': '*' }, 'status')
            .catch((e) => log(p, { operation: 'state', status: 'failed', errorMessage: `Record written, status not applied: ${(e as Error).message}` }));
        }
      };

      // Parents and root pages first; pages of one level do not depend on each other.
      const left = new Map(work);
      while (left.size && !controller.cancelled) {
        let level = [...left.values()].filter((p) => !left.has(p.parent) && !left.has(p.root));
        // Pages that point at each other: nothing can go first, so each one is reported as missing its parent.
        if (!level.length) level = [...left.values()];
        for (let i = 0; i < level.length && !controller.cancelled; i += 4) {
          await controller.checkpoint();
          if (controller.cancelled) break;
          await Promise.all(level.slice(i, i + 4).map((p) => writePage(p).catch((e) => {
            if (controller.cancelled && !(e instanceof DataverseError)) return;
            log(p, { operation: tgt.has(p.id) ? 'update' : 'create', status: 'failed', errorCode: e instanceof DataverseError ? e.code ?? `HTTP ${e.status}` : undefined, errorMessage: (e as Error).message });
          })));
          onProgress({ ...s });
        }
        level.forEach((p) => left.delete(p.id));
      }

      // Last, and only when the page it belongs to has its own root page again.
      for (const p of remove) {
        if (controller.cancelled || !moved.has(p.root)) continue;
        try {
          await target.request({ method: 'DELETE', path: `${SET}(${p.id})`, headers: { 'If-Match': p.row['@odata.etag'] ?? '*' }, operation: 'Remove generated web page', signal });
          log(p, { operation: 'repair', status: 'success', errorMessage: 'Removed: Power Pages had generated this page for an earlier, incomplete move. It is not in the source.' });
        } catch (e) {
          log(p, { operation: 'repair', status: 'failed', errorCode: 'RepairFailed', errorMessage: `The generated page could not be removed: ${(e as Error).message}` });
        }
      }
      s.status = controller.cancelled ? 'cancelled' : s.failed ? 'completed-with-errors' : 'completed';
    } catch (e) {
      s.status = controller.cancelled ? 'cancelled' : 'failed';
      if (!controller.cancelled) s.error = (e as Error).message;
    }
    s.finishedAt = now();
    onProgress({ ...s });
    return { summary: s, logs, moved };
  },

  /** After everything moved: links of the pages to forms, lists and web link sets that are not in the target. */
  async missingLinks(source: DataverseClient, target: DataverseClient, moved: Set<string>, signal?: AbortSignal): Promise<RecordLog[]> {
    const pages = [...(await componentsByIds(source, [...moved], signal)).values()].map(parse);
    const linksOf = (p: PageRow) => Object.entries(p.content).filter(([k, v]) => OPTIONAL_LINK.test(k) && normalizeGuid(typeof v === 'string' ? v : '')).map(([k, v]) => ({ key: k, id: normalizeGuid(v) }));
    const have = await componentsByIds(target, [...new Set(pages.flatMap((p) => linksOf(p).map((l) => l.id)))], signal);
    return pages.flatMap((p) => {
      const issues = linksOf(p).filter((l) => !have.has(l.id)).map((l): LookupIssue => ({ attribute: `mspp_${l.key}`, entity: 'mspp_component', sourceId: l.id, reason: 'missing', detail: `No record with id ${l.id} in the target.`, action: 'omit' }));
      return issues.length ? [{ at: new Date().toISOString(), table: TABLE, sourceId: p.id, targetId: p.id, name: p.name, operation: 'relink' as const, status: 'success' as const, lookupIssues: issues }] : [];
    });
  },
};
