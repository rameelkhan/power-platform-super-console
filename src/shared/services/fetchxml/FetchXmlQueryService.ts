import type { DataverseClient } from '../../dataverse/DataverseClient';
import { StorageService } from '../../storage/StorageService';
import { newId } from '../../utils/guid';
import { MetadataService } from '../MetadataService';
import { csvRecord } from '../sql/cells';
import { parsePagingCookie } from '../migration/FetchXmlService';
import { FORMATTED, LOOKUP_LOGICAL } from '../RecordService';
import { parseFetchXml, validateXml } from './FetchXmlModel';

export const MAX_PAGE_SIZE = 5000;

export interface FxCell { raw: unknown; text: string; lookup?: { id: string; entity: string; name?: string } }
export interface FxRow { cells: Record<string, FxCell>; raw: Record<string, unknown>; id?: string }
export interface FxPageResult {
  entity: string; entitySet: string; primaryId: string;
  rows: FxRow[]; columns: string[];
  more: boolean; cookie?: string; page: number;
  totalCount?: number; totalCapped?: boolean;
  durationMs: number; sentXml: string; aggregate: boolean;
}

/** Return the XML to send for one page. Paging attributes are managed here, never left from the editor. */
export function prepareFetch(xml: string, paging: { page: number; count: number; cookie?: string } | null): string {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const fetch = doc.documentElement;
  for (const a of ['page', 'count', 'paging-cookie']) fetch.removeAttribute(a);
  const isAggregate = fetch.getAttribute('aggregate') === 'true';
  if (paging && !isAggregate && !fetch.getAttribute('top')) {
    fetch.setAttribute('page', String(paging.page));
    fetch.setAttribute('count', String(Math.max(1, Math.min(MAX_PAGE_SIZE, paging.count))));
    if (paging.cookie) fetch.setAttribute('paging-cookie', paging.cookie);
  }
  return new XMLSerializer().serializeToString(doc);
}

export function flattenRow(raw: Record<string, unknown>, primaryId?: string): FxRow {
  const cells: Record<string, FxCell> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k.startsWith('@') || k.includes('@')) continue;
    const lm = k.match(/^_(.+)_value$/);
    if (lm) {
      const name = lm[1];
      const entity = raw[`${k}${LOOKUP_LOGICAL}`] as string | undefined;
      const label = raw[`${k}${FORMATTED}`] as string | undefined;
      cells[name] = { raw: v, text: v == null ? '' : `${label ?? v}`, lookup: v ? { id: String(v), entity: entity ?? '', name: label } : undefined };
    } else {
      const formatted = raw[`${k}${FORMATTED}`] as string | undefined;
      cells[k] = { raw: v, text: v == null ? '' : formatted ?? (typeof v === 'object' ? JSON.stringify(v) : String(v)) };
    }
  }
  const id = primaryId && typeof raw[primaryId] === 'string' ? (raw[primaryId] as string) : undefined;
  return { cells, raw, id };
}

export const FetchXmlQueryService = {
  async page(client: DataverseClient, xml: string, opts: { page: number; count: number; cookie?: string; signal?: AbortSignal }): Promise<FxPageResult> {
    const issues = validateXml(xml).filter((i) => i.level === 'error');
    if (issues.length) throw new Error(`Invalid FetchXML: ${issues.map((i) => i.message).join(' ')}`);
    const parsed = parseFetchXml(xml).model!;
    const entity = await MetadataService.getEntity(client, parsed.entity);
    const sent = prepareFetch(xml, { page: opts.page, count: opts.count, cookie: opts.cookie });
    const started = performance.now();
    const r = await client.request<Record<string, any>>({
      method: 'GET',
      path: `${entity.EntitySetName}?fetchXml=${encodeURIComponent(sent)}`,
      headers: { Prefer: 'odata.include-annotations="*"' },
      signal: opts.signal,
      operation: `FetchXML tester ${entity.LogicalName}`,
    });
    const d = r.data ?? { value: [] };
    const rows = ((d.value ?? []) as Record<string, unknown>[]).map((x) => flattenRow(x, entity.PrimaryIdAttribute));
    const columns: string[] = [];
    const seen = new Set<string>();
    for (const row of rows) for (const c of Object.keys(row.cells)) if (!seen.has(c)) { seen.add(c); columns.push(c); }
    const total = d['@Microsoft.Dynamics.CRM.totalrecordcount'];
    return {
      entity: entity.LogicalName, entitySet: entity.EntitySetName, primaryId: entity.PrimaryIdAttribute,
      rows, columns, page: opts.page,
      more: !!d['@Microsoft.Dynamics.CRM.morerecords'],
      cookie: parsePagingCookie(d['@Microsoft.Dynamics.CRM.fetchxmlpagingcookie']),
      totalCount: typeof total === 'number' && total >= 0 ? total : undefined,
      totalCapped: d['@Microsoft.Dynamics.CRM.totalrecordcountlimitexceeded'] === true,
      durationMs: Math.round(performance.now() - started),
      sentXml: sent,
      aggregate: parsed.aggregate,
    };
  },

  /** Follow the paging cookie until exhausted or `maxRecords` is reached. Never assumes one request returns everything. */
  async all(client: DataverseClient, xml: string, opts: { pageSize: number; maxRecords: number; signal?: AbortSignal; onProgress?: (loaded: number, page: number) => void }): Promise<{ rows: FxRow[]; columns: string[]; pages: number; truncated: boolean; durationMs: number; entity: string; primaryId: string }> {
    const started = performance.now();
    const rows: FxRow[] = [];
    const cols: string[] = [];
    const seen = new Set<string>();
    let page = 1;
    let cookie: string | undefined;
    let last: FxPageResult | undefined;
    for (;;) {
      if (opts.signal?.aborted) throw new Error('Cancelled.');
      last = await FetchXmlQueryService.page(client, xml, { page, count: opts.pageSize, cookie, signal: opts.signal });
      for (const r of last.rows) { rows.push(r); }
      for (const c of last.columns) if (!seen.has(c)) { seen.add(c); cols.push(c); }
      opts.onProgress?.(rows.length, page);
      if (!last.more || last.aggregate || !last.rows.length) break;
      if (rows.length >= opts.maxRecords) return { rows: rows.slice(0, opts.maxRecords), columns: cols, pages: page, truncated: true, durationMs: Math.round(performance.now() - started), entity: last.entity, primaryId: last.primaryId };
      page++;
      cookie = last.cookie;
    }
    return { rows, columns: cols, pages: page, truncated: false, durationMs: Math.round(performance.now() - started), entity: last.entity, primaryId: last.primaryId };
  },
};

/** Export helpers: plain values for JSON/CSV, with lookup targets preserved. */
export function rowsToRecords(rows: FxRow[], columns: string[], mode: 'json' | 'csv'): Record<string, unknown>[] {
  // CSV: label or name, then __value / __id, then __table (the same shape as the SQL Query export).
  if (mode === 'csv') return rows.map((r) => csvRecord(columns, r.cells, {}));
  return rows.map((r) => {
    const o: Record<string, unknown> = {};
    for (const c of columns) {
      const cell = r.cells[c];
      if (!cell) { o[c] = null; continue; }
      o[c] = cell.lookup ? { id: cell.lookup.id, entity: cell.lookup.entity, name: cell.lookup.name ?? null } : cell.raw;
    }
    return o;
  });
}

// ---------------- saved queries (chrome.storage.local) ----------------

export interface SavedFetchQuery { id: string; name: string; folder: string; xml: string; createdAt: string; updatedAt: string }
export const FETCH_QUERIES_KEY = 'ppsc.fetchxmlQueries';

export const SavedFetchQueries = {
  list: () => StorageService.get<SavedFetchQuery[]>(FETCH_QUERIES_KEY, []),
  async save(q: { id?: string; name: string; folder?: string; xml: string }): Promise<SavedFetchQuery> {
    const now = new Date().toISOString();
    let saved!: SavedFetchQuery;
    await StorageService.update<SavedFetchQuery[]>(FETCH_QUERIES_KEY, [], (all) => {
      const ex = q.id ? all.find((x) => x.id === q.id) : undefined;
      saved = ex ? { ...ex, name: q.name, folder: q.folder ?? ex.folder, xml: q.xml, updatedAt: now } : { id: newId(), name: q.name, folder: q.folder ?? '', xml: q.xml, createdAt: now, updatedAt: now };
      return ex ? all.map((x) => (x.id === saved.id ? saved : x)) : [saved, ...all];
    });
    return saved;
  },
  rename: (id: string, name: string) => StorageService.update<SavedFetchQuery[]>(FETCH_QUERIES_KEY, [], (all) => all.map((x) => (x.id === id ? { ...x, name, updatedAt: new Date().toISOString() } : x))),
  move: (id: string, folder: string) => StorageService.update<SavedFetchQuery[]>(FETCH_QUERIES_KEY, [], (all) => all.map((x) => (x.id === id ? { ...x, folder } : x))),
  remove: (id: string) => StorageService.update<SavedFetchQuery[]>(FETCH_QUERIES_KEY, [], (all) => all.filter((x) => x.id !== id)),
  async duplicate(id: string): Promise<SavedFetchQuery | undefined> {
    let copy: SavedFetchQuery | undefined;
    await StorageService.update<SavedFetchQuery[]>(FETCH_QUERIES_KEY, [], (all) => {
      const s = all.find((x) => x.id === id);
      if (!s) return all;
      const now = new Date().toISOString();
      copy = { ...s, id: newId(), name: `${s.name} (copy)`, createdAt: now, updatedAt: now };
      return [copy, ...all];
    });
    return copy;
  },
};
