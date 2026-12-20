/**
 * Read-only view of Dataverse solution import jobs (importjobs). The table has
 * no status column, so the status is derived: from startedon / completedon, and
 * for finished jobs from the result recorded in the import log (`data`).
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

/** Keep only the most recent job of each solution (jobs must be newest first). */
export function latestPerSolution(jobs: ImportJob[]): ImportJob[] {
  const seen = new Set<string>();
  return jobs.filter((j) => {
    const key = (j.solutionname ?? j.importjobid).toLowerCase();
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

export const ImportStatusService = {
  /** Every import job the user can read, newest first. */
  async list(client: DataverseClient): Promise<ImportJob[]> {
    const jobs = await client.getAll<ImportJob>(`importjobs?${SELECT}&$orderby=startedon desc`, { maxRecords: MAX_JOBS });
    // Jobs that have not started have no startedon; place them by creation time.
    return jobs.sort((a, b) => sortKey(b).localeCompare(sortKey(a)));
  },

  get(client: DataverseClient, id: string): Promise<ImportJob> {
    return client.get<ImportJob>(`importjobs(${normalizeGuid(id)})?${SELECT}`);
  },

  /** The log can be large, so it is read for one job at a time. */
  async result(client: DataverseClient, id: string): Promise<ImportResult> {
    const r = await client.get<{ data?: string }>(`importjobs(${normalizeGuid(id)})?$select=data`, { noLog: true });
    return parseImportResults(r.data);
  },
};
