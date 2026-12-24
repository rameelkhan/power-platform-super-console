/**
 * Read-only view of solution operations, from two sources that each miss something:
 *  - import jobs (importjobs): progress, who imported and the detailed log, but no result column and no queued imports;
 *  - Solution History (msdyn_solutionhistory, what the maker portal shows): the real result, error message, version, queued
 *    operations, and also uninstall / publish / export, but no progress.
 * They are joined into one row per operation. Without history, the status is derived from the job and its log.
 */
import type { DataverseClient } from '../dataverse/DataverseClient';
import { normalizeGuid } from '../utils/guid';

export interface ImportJob {
  importjobid: string;
  solutionname?: string | null;
  progress?: number | null;
  startedon?: string | null;
  completedon?: string | null;
  createdon?: string | null;
  _createdby_value?: string | null;
  '_createdby_value@OData.Community.Display.V1.FormattedValue'?: string;
}

export interface ImportResult { outcome?: 'success' | 'failure'; errors: string[]; warnings: string[] }

export type ImportStatus = 'pending' | 'in-progress' | 'stalled' | 'finished' | 'completed' | 'warnings' | 'failed';

export const STATUS_LABEL: Record<ImportStatus, string> = {
  pending: 'Pending', 'in-progress': 'In progress', stalled: 'Not finished', finished: 'Finished, result not checked',
  completed: 'Completed', warnings: 'Completed with warnings', failed: 'Failed',
};

/** A job still unfinished after this long is shown as "Not finished", not as running. */
export const STALLED_AFTER_MS = 24 * 60 * 60 * 1000;
export const MAX_JOBS = 2000;

const SELECT = '$select=importjobid,solutionname,progress,startedon,completedon,createdon,_createdby_value';
const sortKey = (j: ImportJob) => j.startedon ?? j.createdon ?? '';

export function statusOf(job: ImportJob, result: ImportResult | undefined, now = Date.now()): ImportStatus {
  if (job.completedon) {
    if (result?.outcome === 'failure') return 'failed';
    if (result?.outcome === 'success') return result.warnings.length ? 'warnings' : 'completed';
    return 'finished';
  }
  const since = Date.parse(sortKey(job));
  if (Number.isFinite(since) && now - since > STALLED_AFTER_MS) return 'stalled';
  return job.startedon ? 'in-progress' : 'pending';
}

/** Statuses that can still change, so they can be refreshed. */
export const isOpen = (s: ImportStatus) => s === 'pending' || s === 'in-progress' || s === 'stalled';

/** Keep only the most recent entry of each solution (must be newest first). */
export function latestPerSolution<T extends { solutionname?: string | null }>(jobs: T[]): T[] {
  const seen = new Set<string>();
  return jobs.filter((j) => {
    if (!j.solutionname) return true;
    const key = j.solutionname.toLowerCase();
    return seen.has(key) ? false : (seen.add(key), true);
  });
}

export function parseImportResults(data: string | null | undefined): ImportResult {
  const out: ImportResult = { errors: [], warnings: [] };
  if (!data) return out;
  const doc = new DOMParser().parseFromString(data, 'text/xml');
  if (doc.getElementsByTagName('parsererror').length) return out;
  for (const r of Array.from(doc.getElementsByTagName('result'))) {
    const result = r.getAttribute('result');
    const text = [r.getAttribute('errortext'), r.getAttribute('errorcode')].filter((x) => x && x !== '0').join(' · ');
    const list = result === 'failure' ? out.errors : result === 'warning' ? out.warnings : null;
    if (list && text && !list.includes(text) && list.length < 20) list.push(text);
  }
  const manifest = doc.getElementsByTagName('solutionManifest')[0];
  const overall = Array.from(manifest?.children ?? []).find((c) => c.tagName === 'result')?.getAttribute('result');
  if (overall === 'failure' || out.errors.length) out.outcome = 'failure';
  else if (overall === 'success' || overall === 'warning') out.outcome = 'success';
  return out;
}

// ---------------- solution history ----------------

export interface HistoryEntry {
  id: string; name: string; version?: string; managed?: boolean; operation: number; suboperation?: number;
  /** 0 started, 1 completed, 2 queued. */
  status?: number;
  success?: boolean;
  start?: string; end?: string; errorCode?: string; error?: string; publisher?: string; packageName?: string;
  activityId?: string; correlationId?: string;
}

const OPERATIONS = ['Import', 'Uninstall', 'Export', 'Publish', 'Publish all', 'Language provisioning', 'Import translation', 'Ribbon metadata generation', 'Workflow state change', 'None', 'Export (lite)', 'Updating missing packages'];
const SUBOPERATIONS = ['', 'New', 'Upgrade', 'Update', 'Delete', 'Inline upgrade', 'Waiting for missing packages', 'Installed missing packages', 'Failed installing missing packages'];
export const operationLabel = (op: number, sub?: number) => [OPERATIONS[op] ?? 'Other', sub !== undefined ? SUBOPERATIONS[sub] : ''].filter(Boolean).join(' · ');

export function mapHistory(r: Record<string, any>): HistoryEntry {
  const s = (k: string) => (r[`msdyn_${k}`] === null || r[`msdyn_${k}`] === undefined || r[`msdyn_${k}`] === '' ? undefined : String(r[`msdyn_${k}`]));
  const n = (k: string) => (s(k) === undefined ? undefined : Number(s(k)));
  const b = (k: string) => (s(k) === undefined ? undefined : /^(true|1)$/i.test(s(k)!));
  return {
    id: String(r.msdyn_solutionhistoryid).toLowerCase(), name: s('name') ?? '(unnamed)', version: s('solutionversion'), managed: b('ismanaged'),
    operation: n('operation') ?? 9, suboperation: n('suboperation'), status: n('status'), success: b('result'), start: s('starttime'), end: s('endtime'),
    errorCode: s('errorcode'), error: s('exceptionmessage'), publisher: s('publishername'), packageName: s('packagename'),
    activityId: s('activityid')?.toLowerCase(), correlationId: s('correlationid')?.toLowerCase(),
  };
}

/** One solution operation, from an import job, a history entry, or both. */
export interface OperationRow { key: string; solutionname?: string | null; operation: number; start?: string | null; end?: string | null; job?: ImportJob; history?: HistoryEntry }

/** A job and a history entry of the same solution are one import when they started within this time of each other. */
export const MATCH_WINDOW_MS = 10 * 60 * 1000;

/** Joins jobs and history one to one: by a shared id when there is one, else same solution and closest start. Newest first. Pure. */
export function mergeOperations(jobs: ImportJob[], history: HistoryEntry[]): OperationRow[] {
  const free = new Set(history.filter((h) => h.operation === 0));
  const matched = new Map<string, HistoryEntry>();
  const take = (j: ImportJob, h: HistoryEntry) => { matched.set(j.importjobid, h); free.delete(h); };
  for (const j of jobs) {
    const id = j.importjobid.toLowerCase();
    const h = [...free].find((x) => x.id === id || x.activityId === id || x.correlationId === id);
    if (h) take(j, h);
  }
  const byName = new Map<string, HistoryEntry[]>();
  for (const h of free) byName.set(h.name.toLowerCase(), [...(byName.get(h.name.toLowerCase()) ?? []), h]);
  const pairs = jobs.filter((j) => !matched.has(j.importjobid) && j.solutionname).flatMap((j) => (byName.get(j.solutionname!.toLowerCase()) ?? [])
    .map((h) => ({ j, h, gap: Math.abs(Date.parse(sortKey(j)) - Date.parse(h.start ?? '')) })).filter((p) => p.gap <= MATCH_WINDOW_MS));
  for (const { j, h } of pairs.sort((a, b) => a.gap - b.gap)) if (free.has(h) && !matched.has(j.importjobid)) take(j, h);

  const rows: OperationRow[] = jobs.map((job) => {
    const h = matched.get(job.importjobid);
    return { key: job.importjobid, solutionname: job.solutionname ?? h?.name, operation: 0, start: job.startedon ?? h?.start ?? job.createdon, end: job.completedon ?? h?.end, job, history: h };
  });
  const used = new Set(matched.values());
  for (const h of history) if (!used.has(h)) rows.push({ key: h.id, solutionname: h.name, operation: h.operation, start: h.start, end: h.end, history: h });
  const at = (r: OperationRow) => Date.parse(r.start ?? '') || 0;
  return rows.sort((a, b) => at(b) - at(a));
}

/** History knows the outcome; the job and its log fill in when history has none. */
export function rowStatus(row: OperationRow, result: ImportResult | undefined, now = Date.now()): ImportStatus {
  const { job, history: h } = row;
  if (h?.status === 1 && h.success !== undefined) return h.success ? (result?.warnings.length ? 'warnings' : 'completed') : 'failed';
  if (job?.completedon || !h) return job ? statusOf(job, result, now) : 'finished';
  if (h.status === 1) return 'finished';
  const since = Date.parse(row.start ?? '');
  if (Number.isFinite(since) && now - since > STALLED_AFTER_MS) return 'stalled';
  return h.status === 2 ? 'pending' : 'in-progress';
}

/** The import log is only needed when history does not give the result. */
export const needsLog = (row: OperationRow): boolean => !!row.job?.completedon && !(row.history?.status === 1 && row.history.success !== undefined);

export interface OperationList { rows: OperationRow[]; jobCount: number; historyCount: number; /** Set when one of the two sources could not be read. */ jobsError?: string; historyError?: string }

export const ImportStatusService = {
  /** Solution History, newest first. The table is virtual and does not support every query option everywhere, so sorting is retried without. */
  async history(client: DataverseClient): Promise<HistoryEntry[]> {
    const read = (q: string) => client.getAll<Record<string, any>>(`msdyn_solutionhistories${q}`, { maxRecords: MAX_JOBS });
    const rows = await read('?$orderby=msdyn_starttime desc').catch(() => read(''));
    return rows.map(mapHistory);
  },

  /** Both sources joined. Works with one of them; fails only when neither can be read. */
  async operations(client: DataverseClient): Promise<OperationList> {
    const [jobs, history] = await Promise.allSettled([ImportStatusService.list(client), ImportStatusService.history(client)]);
    if (jobs.status === 'rejected' && history.status === 'rejected') throw jobs.reason;
    const j = jobs.status === 'fulfilled' ? jobs.value : [];
    const h = history.status === 'fulfilled' ? history.value : [];
    const why = (r: PromiseSettledResult<unknown>) => (r.status === 'rejected' ? String((r.reason as Error)?.message ?? r.reason) : undefined);
    return { rows: mergeOperations(j, h), jobCount: j.length, historyCount: h.length, jobsError: why(jobs), historyError: why(history) };
  },

  /** Every import job the user can read, newest first. */
  async list(client: DataverseClient): Promise<ImportJob[]> {
    const jobs = await client.getAll<ImportJob>(`importjobs?${SELECT}&$orderby=startedon desc`, { maxRecords: MAX_JOBS });
    // Jobs that have not started have no startedon; place them by creation time.
    return jobs.sort((a, b) => sortKey(b).localeCompare(sortKey(a)));
  },

  /** The log can be large, so it is read for one job at a time. */
  async result(client: DataverseClient, id: string): Promise<ImportResult> {
    const r = await client.get<{ data?: string }>(`importjobs(${normalizeGuid(id)})?$select=data`, { noLog: true });
    return parseImportResults(r.data);
  },
};
