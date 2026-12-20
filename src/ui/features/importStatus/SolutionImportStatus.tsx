import * as React from 'react';
import { PackageOpen, RefreshCw, RotateCw } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { describeError } from '../../../shared/dataverse/errors';
import {
  ImportStatusService, MAX_JOBS, STATUS_LABEL, isOpen, latestPerSolution, statusOf,
  type ImportJob, type ImportResult, type ImportStatus,
} from '../../../shared/services/ImportStatusService';
import { Badge, Button, Select } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { DataTable, type Column } from '../../components/DataTable';
import { cn } from '../../lib/cn';

/** Import logs read automatically per load; more on request. */
const CHECK_BATCH = 50;
const CONCURRENCY = 3;

const VARIANT: Record<ImportStatus, 'secondary' | 'default' | 'success' | 'destructive' | 'warning'> = {
  pending: 'secondary', 'in-progress': 'default', stalled: 'warning', finished: 'secondary', completed: 'success', warnings: 'warning', failed: 'destructive',
};

async function inParallel<T>(items: T[], run: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
  }));
}

const time = (v?: string | null) => (v ? new Date(v).toLocaleString() : '—');

function duration(job: ImportJob, now: number): string {
  if (!job.startedon) return '—';
  const s = Math.max(0, Math.round(((job.completedon ? Date.parse(job.completedon) : now) - Date.parse(job.startedon)) / 1000));
  return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}

interface State {
  jobs: ImportJob[];
  results: Record<string, ImportResult>;
  loading: boolean;
  error: unknown;
  loadedAt?: number;
}

const EMPTY: State = { jobs: [], results: {}, loading: false, error: null };

export default function SolutionImportStatus(_: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  const [state, setState] = React.useState<State>(EMPTY);
  const [search, setSearch] = React.useState('');
  const [show, setShow] = React.useState<'latest' | 'all'>('latest');
  const [filter, setFilter] = React.useState<'any' | 'open' | 'failed'>('any');
  const [busy, setBusy] = React.useState<Set<string>>(new Set());
  const [problem, setProblem] = React.useState('');
  const [allowed, setAllowed] = React.useState(CHECK_BATCH);
  /** Bumped on every reload or environment change; older answers are ignored. */
  const generation = React.useRef(0);
  const checking = React.useRef(new Set<string>());

  const load = React.useCallback(async () => {
    const mine = ++generation.current;
    checking.current = new Set();
    setBusy(new Set());
    setProblem('');
    setAllowed(CHECK_BATCH);
    setState({ ...EMPTY, loading: true });
    if (!client) return;
    try {
      const jobs = await ImportStatusService.list(client);
      if (mine === generation.current) setState({ jobs, results: {}, loading: false, error: null, loadedAt: Date.now() });
    } catch (error) {
      if (mine === generation.current) setState({ ...EMPTY, error });
    }
  }, [client]);

  React.useEffect(() => { void load(); }, [load]);

  const checkResult = React.useCallback(async (id: string) => {
    if (!client || checking.current.has(id)) return;
    const mine = generation.current;
    checking.current.add(id);
    try {
      const result = await ImportStatusService.result(client, id);
      if (mine === generation.current) setState((s) => ({ ...s, results: { ...s.results, [id]: result } }));
    } catch (e) {
      // Allow a later attempt.
      checking.current.delete(id);
      if (mine === generation.current) setProblem(`Could not read an import result: ${describeError(e).message}`);
    }
  }, [client]);

  const latest = React.useMemo(() => latestPerSolution(state.jobs), [state.jobs]);
  const now = Date.now();
  const status = (j: ImportJob) => statusOf(j, state.results[j.importjobid], now);
  const rows = (show === 'latest' ? latest : state.jobs).filter((j) => {
    const s = status(j);
    return (j.solutionname ?? '').toLowerCase().includes(search.toLowerCase())
      && (filter === 'any' || (filter === 'open' ? isOpen(s) : s === 'failed'));
  });

  // Read the logs of finished jobs in view, so success and failure can be told apart.
  const finished = rows.filter((j) => j.completedon && !state.results[j.importjobid]);
  const toCheck = finished.slice(0, Math.max(0, allowed - Object.keys(state.results).length)).map((j) => j.importjobid);
  const queueKey = toCheck.join();
  React.useEffect(() => {
    if (toCheck.length) void inParallel(toCheck, checkResult);
  }, [queueKey, checkResult]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Read these jobs again, and the log of any that has finished meanwhile. */
  const refresh = async (ids: string[]) => {
    if (!client || !ids.length) return;
    const mine = generation.current;
    setProblem('');
    setBusy((b) => new Set([...b, ...ids]));
    await inParallel(ids, async (id) => {
      try {
        const job = await ImportStatusService.get(client, id);
        if (mine !== generation.current) return;
        setState((s) => ({ ...s, jobs: s.jobs.map((j) => (j.importjobid === id ? job : j)) }));
        if (job.completedon) await checkResult(id);
      } catch (e) {
        if (mine === generation.current) setProblem(`Could not refresh an import: ${describeError(e).message}`);
      }
      if (mine === generation.current) setBusy((b) => new Set([...b].filter((x) => x !== id)));
    });
  };

  const openIds = state.jobs.filter((j) => isOpen(status(j))).map((j) => j.importjobid);

  const columns: Column<ImportJob>[] = [
    { key: 'solutionname', header: 'Solution', value: (j) => j.solutionname ?? '', render: (j) => <span className="font-medium">{j.solutionname ?? '(unnamed)'}</span> },
    { key: 'status', header: 'Status', width: '200px', value: (j) => STATUS_LABEL[status(j)], render: (j) => <Badge variant={VARIANT[status(j)]}>{STATUS_LABEL[status(j)]}</Badge> },
    {
      key: 'progress', header: 'Progress', width: '170px', value: (j) => j.progress ?? 0,
      render: (j) => {
        const percent = Math.max(0, Math.min(100, Math.round(j.progress ?? 0)));
        const s = status(j);
        return (
          <div className="flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-label={`${j.solutionname} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
              <div className={cn('h-full rounded-full', s === 'failed' ? 'bg-destructive' : s === 'completed' ? 'bg-success' : 'bg-primary')} style={{ width: `${percent}%` }} />
            </div>
            <span className="w-9 text-right font-mono text-xs">{percent}%</span>
          </div>
        );
      },
    },
    { key: 'startedon', header: 'Started', value: (j) => j.startedon ?? '', render: (j) => time(j.startedon) },
    { key: 'completedon', header: 'Completed', value: (j) => j.completedon ?? '', render: (j) => time(j.completedon) },
    { key: 'duration', header: 'Duration', sortable: false, render: (j) => duration(j, now) },
    { key: 'by', header: 'Imported by', value: (j) => j['_createdby_value@OData.Community.Display.V1.FormattedValue'] ?? '' },
    {
      key: 'actions', header: '', sortable: false, width: '110px',
      render: (j) => isOpen(status(j))
        ? <Button size="xs" variant="outline" disabled={busy.has(j.importjobid)} onClick={(e) => { e.stopPropagation(); void refresh([j.importjobid]); }} aria-label={`Refresh ${j.solutionname}`}><RotateCw className={cn(busy.has(j.importjobid) && 'animate-spin')} /> Refresh</Button>
        : null,
    },
  ];

  const details = (j: ImportJob) => {
    const r = state.results[j.importjobid];
    const s = status(j);
    return (
      <div className="space-y-1 text-xs">
        <div className="font-mono text-muted-foreground">Import job {j.importjobid}</div>
        {r?.errors.map((e, i) => <div key={i} className="whitespace-pre-wrap break-words text-destructive">{e}</div>)}
        {r?.warnings.map((w, i) => <div key={i} className="whitespace-pre-wrap break-words text-warning">{w}</div>)}
        {s === 'stalled' && <div>No completion was recorded for more than 24 hours. The import probably stopped; check Solution History in the maker portal.</div>}
        {s === 'finished' && <div>{r ? 'The import log does not record a clear result.' : 'The result has not been read yet.'}</div>}
        {s === 'completed' && <div className="text-muted-foreground">No errors or warnings recorded.</div>}
      </div>
    );
  };

  if (!env) return <EmptyState title="No environment" message="Select a Dataverse environment first." />;

  const failed = latest.filter((j) => status(j) === 'failed').length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title="Solution Import Status"
        icon={<PackageOpen className="size-4" />}
        subtitle={`${env.name} · ${env.url}`}
        actions={
          <>
            <Button size="sm" disabled={!openIds.length || busy.size > 0} onClick={() => void refresh(openIds)}><RotateCw className={cn(busy.size > 0 && 'animate-spin')} /> Refresh pending / in progress ({openIds.length})</Button>
            <Button size="sm" variant="outline" disabled={state.loading} onClick={() => void load()}><RefreshCw /> Reload list</Button>
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-panel/50 px-4 py-2 text-xs">
        <SearchInput value={search} onChange={setSearch} placeholder="Search solutions…" className="w-64" />
        <Select value={show} onChange={(e) => setShow(e.target.value as typeof show)} className="h-8 w-52" aria-label="Show">
          <option value="latest">Latest import per solution</option>
          <option value="all">All imports</option>
        </Select>
        <Select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="h-8 w-48" aria-label="Status filter">
          <option value="any">Any status</option>
          <option value="open">Pending / in progress</option>
          <option value="failed">Failed</option>
        </Select>
        <span className="ml-auto text-muted-foreground" role="status">
          {latest.length} solution(s) · {state.jobs.length} import(s){failed ? ` · ${failed} latest failed` : ''}{state.loadedAt ? ` · loaded ${new Date(state.loadedAt).toLocaleTimeString()}` : ''}
        </span>
      </div>
      {problem && <Notice tone="warning" className="mx-4 mt-2">{problem}</Notice>}
      {state.jobs.length >= MAX_JOBS && <Notice className="mx-4 mt-2">Showing the {MAX_JOBS} most recent import jobs.</Notice>}
      {finished.length > toCheck.length && Object.keys(state.results).length >= allowed && (
        <Notice className="mx-4 mt-2">
          {finished.length} finished import(s) in this view have not had their result read. <Button size="xs" variant="outline" onClick={() => setAllowed((a) => a + CHECK_BATCH)}>Check next {Math.min(CHECK_BATCH, finished.length)}</Button>
          {filter === 'failed' && ' Older failures may not be listed yet.'}
        </Notice>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {state.error
          ? <ErrorState error={state.error} onRetry={() => void load()} />
          : state.loading
            ? <LoadingState label="Loading import jobs…" />
            : <DataTable rows={rows} columns={columns} rowKey={(j) => j.importjobid} renderExpanded={details} className="h-full" empty={<EmptyState title="No imports" message={state.jobs.length ? 'Nothing matches the search and filters.' : 'This environment has no solution import jobs you can read.'} />} />}
      </div>
    </div>
  );
}
