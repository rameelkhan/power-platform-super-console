import * as React from 'react';
import { Download, PackageOpen, RefreshCw } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { describeError } from '../../../shared/dataverse/errors';
import {
  ImportStatusService, MAX_JOBS, STATUS_LABEL, isOpen, latestPerSolution, needsLog, operationLabel, rowStatus,
  type ImportResult, type ImportStatus, type OperationList, type OperationRow,
} from '../../../shared/services/ImportStatusService';
import { ExportService } from '../../../shared/services/ExportService';
import { Badge, Button, Checkbox, Select } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { DataTable, type Column } from '../../components/DataTable';
import { cn } from '../../lib/cn';

/** Import logs read automatically per load, only for imports whose result Solution History does not give. */
const CHECK_BATCH = 50;
const CONCURRENCY = 3;
const AUTO_REFRESH_MS = 15_000;

const VARIANT: Record<ImportStatus, 'secondary' | 'default' | 'success' | 'destructive' | 'warning'> = {
  pending: 'secondary', 'in-progress': 'default', stalled: 'warning', finished: 'secondary', completed: 'success', warnings: 'warning', failed: 'destructive',
};

const time = (v?: string | null) => (v ? new Date(v).toLocaleString() : '—');

function duration(r: OperationRow, open: boolean, now: number): string {
  const from = Date.parse(r.start ?? '');
  const to = r.end ? Date.parse(r.end) : open ? now : NaN;
  if (!Number.isFinite(from) || !Number.isFinite(to)) return '—';
  const s = Math.max(0, Math.round((to - from) / 1000));
  return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}

const importedBy = (r: OperationRow) => r.job?.['_createdby_value@OData.Community.Display.V1.FormattedValue'] ?? '';

/** The import log is large, so it is read when a row is opened. */
function Details({ row, status, result, logError, read }: { row: OperationRow; status: ImportStatus; result?: ImportResult; logError?: string; read: (id: string) => void }) {
  const id = row.job?.importjobid;
  React.useEffect(() => { if (id && !result) read(id); }, [id, result, read]);
  const h = row.history;
  return (
    <div className="space-y-1 text-xs">
      <div className="text-muted-foreground">{[h?.publisher && `Publisher ${h.publisher}`, h?.packageName && `Package ${h.packageName}`].filter(Boolean).join(' · ')}</div>
      {h?.error && <div className="whitespace-pre-wrap break-words text-destructive">{h.error}{h.errorCode ? ` (${h.errorCode})` : ''}</div>}
      {result?.errors.filter((e) => e !== h?.error).map((e, i) => <div key={i} className="whitespace-pre-wrap break-words text-destructive">{e}</div>)}
      {result?.warnings.map((w, i) => <div key={i} className="whitespace-pre-wrap break-words text-warning">{w}</div>)}
      {id && !result && <div className="text-muted-foreground">{logError ? `The import log could not be read: ${logError}` : 'Reading the import log…'}</div>}
      {status === 'stalled' && <div>No completion was recorded for more than 24 hours. The operation probably stopped.</div>}
      {status === 'finished' && result && <div>Neither Solution History nor the import log records a clear result.</div>}
      {status === 'failed' && !h?.error && (result || !id) && !result?.errors.length && <div>It failed, but no error message was recorded.</div>}
      {status === 'completed' && (result || !id) && <div className="text-muted-foreground">No errors or warnings recorded.</div>}
      <div className="font-mono text-muted-foreground">{id ? `Import job ${id}` : 'No import job'} · {h ? `Solution history ${h.id}` : 'not in Solution History'}</div>
    </div>
  );
}

export default function SolutionImportStatus(_: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  const [list, setList] = React.useState<OperationList | null>(null);
  const [error, setError] = React.useState<unknown>(null);
  const [loading, setLoading] = React.useState(false);
  const [loadedAt, setLoadedAt] = React.useState<number>();
  const [results, setResults] = React.useState<Record<string, ImportResult>>({});
  const [logErrors, setLogErrors] = React.useState<Record<string, string>>({});
  const [search, setSearch] = React.useState('');
  const [show, setShow] = React.useState<'latest' | 'all'>('latest');
  const [ops, setOps] = React.useState<'import' | 'all'>('import');
  const [filter, setFilter] = React.useState<'any' | 'open' | 'failed'>('any');
  const [auto, setAuto] = React.useState(true);
  const [problem, setProblem] = React.useState('');
  const [allowed, setAllowed] = React.useState(CHECK_BATCH);
  /** Bumped when the environment changes; answers for an older one are ignored. */
  const generation = React.useRef(0);
  const inFlight = React.useRef(false);
  const requested = React.useRef(new Set<string>());

  /** Reads both sources again. What is on screen stays until the new list is there, and when the refresh fails. */
  const refresh = React.useCallback(async () => {
    if (!client || inFlight.current) return;
    const mine = generation.current;
    inFlight.current = true;
    setLoading(true);
    try {
      const next = await ImportStatusService.operations(client);
      if (mine !== generation.current) return;
      setList(next); setError(null); setProblem(''); setLoadedAt(Date.now());
    } catch (e) {
      if (mine !== generation.current) return;
      setError(e); setProblem(`Could not refresh: ${describeError(e).message}`);
    } finally {
      if (mine === generation.current) { inFlight.current = false; setLoading(false); }
    }
  }, [client]);

  React.useEffect(() => {
    generation.current++;
    inFlight.current = false;
    requested.current = new Set();
    setList(null); setError(null); setResults({}); setLogErrors({}); setProblem(''); setAllowed(CHECK_BATCH); setLoadedAt(undefined);
    void refresh();
    const g = generation;
    return () => { g.current++; };
  }, [refresh]);

  const readLog = React.useCallback((id: string): Promise<void> => {
    if (!client || requested.current.has(id)) return Promise.resolve();
    const mine = generation.current;
    requested.current.add(id);
    return ImportStatusService.result(client, id).then(
      (r) => { if (mine === generation.current) setResults((s) => ({ ...s, [id]: r })); },
      (e) => { if (mine === generation.current) setLogErrors((s) => ({ ...s, [id]: describeError(e).message })); },
    );
  }, [client]);

  const now = Date.now();
  const all = list?.rows ?? [];
  const status = (r: OperationRow) => rowStatus(r, r.job ? results[r.job.importjobid] : undefined, now);
  const imports = all.filter((r) => r.operation === 0);
  const latest = latestPerSolution(imports);
  const inScope = ops === 'import' ? (show === 'latest' ? latest : imports) : show === 'latest' ? latestPerSolution(all) : all;
  const text = search.trim().toLowerCase();
  const rows = inScope.filter((r) => {
    const s = status(r);
    return (!text || [r.solutionname, r.history?.version, importedBy(r), r.history?.publisher, r.history?.error].some((v) => (v ?? '').toLowerCase().includes(text)))
      && (filter === 'any' || (filter === 'open' ? isOpen(s) : s === 'failed'));
  });

  // Logs of finished imports whose result is not in Solution History, so success and failure can be told apart.
  const unknown = rows.filter((r) => needsLog(r) && !results[r.job!.importjobid] && !logErrors[r.job!.importjobid]).map((r) => r.job!.importjobid);
  const toCheck = unknown.slice(0, Math.max(0, allowed - Object.keys(results).length));
  const queueKey = toCheck.join();
  React.useEffect(() => {
    const queue = queueKey ? queueKey.split(',') : [];
    void Promise.all(Array.from({ length: CONCURRENCY }, async () => { for (let id = queue.shift(); id; id = queue.shift()) await readLog(id); }));
  }, [queueKey, readLog]);

  // Running operations are followed while the page is visible.
  const running = all.filter((r) => ['pending', 'in-progress'].includes(status(r))).length;
  React.useEffect(() => {
    if (!auto || !running) return;
    const t = setInterval(() => { if (!document.hidden) void refresh(); }, AUTO_REFRESH_MS);
    return () => clearInterval(t);
  }, [auto, running, refresh]);

  const columns: Column<OperationRow>[] = [
    { key: 'solutionname', header: 'Solution', value: (r) => r.solutionname ?? '', render: (r) => <span className="font-medium">{r.solutionname ?? '(unnamed)'}</span> },
    { key: 'version', header: 'Version', value: (r) => r.history?.version ?? '', render: (r) => <span className="whitespace-nowrap">{r.history?.version ?? '—'}{r.history?.managed !== undefined && <span className="text-muted-foreground"> · {r.history.managed ? 'managed' : 'unmanaged'}</span>}</span> },
    { key: 'operation', header: 'Operation', value: (r) => operationLabel(r.operation, r.history?.suboperation) },
    { key: 'status', header: 'Status', width: '190px', value: (r) => STATUS_LABEL[status(r)], render: (r) => <Badge variant={VARIANT[status(r)]}>{STATUS_LABEL[status(r)]}</Badge> },
    {
      key: 'progress', header: 'Progress', width: '150px', value: (r) => r.job?.progress ?? -1,
      render: (r) => {
        if (!r.job) return '—';
        const s = status(r);
        const percent = s === 'completed' || s === 'warnings' ? 100 : Math.max(0, Math.min(100, Math.round(r.job.progress ?? 0)));
        return (
          <div className="flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-label={`${r.solutionname} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
              <div className={cn('h-full rounded-full', s === 'failed' ? 'bg-destructive' : s === 'completed' ? 'bg-success' : 'bg-primary')} style={{ width: `${percent}%` }} />
            </div>
            <span className="w-9 text-right font-mono text-xs">{percent}%</span>
          </div>
        );
      },
    },
    { key: 'startedon', header: 'Started', value: (r) => Date.parse(r.start ?? '') || 0, render: (r) => time(r.start) },
    { key: 'completedon', header: 'Completed', value: (r) => Date.parse(r.end ?? '') || 0, render: (r) => time(r.end) },
    { key: 'duration', header: 'Duration', sortable: false, render: (r) => duration(r, ['pending', 'in-progress'].includes(status(r)), now) },
    { key: 'by', header: 'Imported by', value: importedBy },
  ];

  if (!env) return <EmptyState title="No environment" message="Select a Dataverse environment first." />;

  const failed = latest.filter((r) => status(r) === 'failed').length;
  const records = () => rows.map((r) => ({
    Solution: r.solutionname ?? '', Version: r.history?.version ?? '', Managed: r.history?.managed === undefined ? '' : r.history.managed ? 'yes' : 'no', Operation: operationLabel(r.operation, r.history?.suboperation),
    Status: STATUS_LABEL[status(r)], Started: r.start ?? '', Completed: r.end ?? '', 'Imported by': importedBy(r),
    Error: r.history?.error ?? (r.job ? results[r.job.importjobid]?.errors.join('; ') : '') ?? '', 'Import job': r.job?.importjobid ?? '', 'Solution history': r.history?.id ?? '',
  }));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title="Solution Import Status"
        icon={<PackageOpen className="size-4" />}
        subtitle={`${env.name} · import jobs and Solution History in one list`}
        actions={
          <>
            <Button size="sm" variant="outline" disabled={!rows.length} onClick={() => ExportService.csv('solution-operations', records())}><Download /> CSV</Button>
            <Button size="sm" disabled={loading} onClick={() => void refresh()}><RefreshCw className={cn(loading && 'animate-spin')} /> Refresh</Button>
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-panel/50 px-4 py-2 text-xs">
        <SearchInput value={search} onChange={setSearch} placeholder="Search solution, version, person, error…" className="w-72" />
        <Select value={show} onChange={(e) => setShow(e.target.value as typeof show)} className="h-8 w-44" aria-label="Show">
          <option value="latest">Latest per solution</option>
          <option value="all">Full history</option>
        </Select>
        <Select value={ops} onChange={(e) => setOps(e.target.value as typeof ops)} className="h-8 w-52" aria-label="Operations">
          <option value="import">Imports only</option>
          <option value="all">All operations (uninstall, publish…)</option>
        </Select>
        <Select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="h-8 w-48" aria-label="Status filter">
          <option value="any">Any status</option>
          <option value="open">Pending / in progress</option>
          <option value="failed">Failed</option>
        </Select>
        <Checkbox checked={auto} onChange={setAuto} label="Follow running imports" />
        <span className="ml-auto text-muted-foreground" role="status">
          {latest.length} solution(s) · {imports.length} import(s){running ? ` · ${running} running` : ''}{failed ? ` · ${failed} latest failed` : ''}{loadedAt ? ` · read ${new Date(loadedAt).toLocaleTimeString()}` : ''}
        </span>
      </div>
      {problem && list && <Notice tone="warning" className="mx-4 mt-2">{problem}</Notice>}
      {list?.historyError && <Notice tone="warning" className="mx-4 mt-2" title="Solution History could not be read">Only import jobs are shown, without versions, queued imports and other operations. {list.historyError}</Notice>}
      {list?.jobsError && <Notice tone="warning" className="mx-4 mt-2" title="Import jobs could not be read">Only Solution History is shown, without progress, who imported and the import log. {list.jobsError}</Notice>}
      {list && Math.max(list.jobCount, list.historyCount) >= MAX_JOBS && <Notice className="mx-4 mt-2">At most {MAX_JOBS.toLocaleString()} entries are read from each source, so older operations may be missing.</Notice>}
      {unknown.length > toCheck.length && (
        <Notice className="mx-4 mt-2">
          {unknown.length - toCheck.length} finished import(s) have no result in Solution History and their log has not been read. <Button size="xs" variant="outline" onClick={() => setAllowed((a) => a + CHECK_BATCH)}>Read the next {Math.min(CHECK_BATCH, unknown.length)}</Button>
          {filter === 'failed' && ' Older failures may not be listed yet.'}
        </Notice>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {!list
          ? error ? <ErrorState error={error} onRetry={() => void refresh()} /> : <LoadingState label="Reading import jobs and Solution History…" />
          : <DataTable rows={rows} columns={columns} rowKey={(r) => r.key} renderExpanded={(r) => <Details row={r} status={status(r)} result={r.job && results[r.job.importjobid]} logError={r.job && logErrors[r.job.importjobid]} read={(id) => void readLog(id)} />} className="h-full" empty={<EmptyState title="No operations" message={all.length ? 'Nothing matches the search and filters.' : 'This environment has no solution imports you can read.'} />} />}
      </div>
    </div>
  );
}
