import * as React from 'react';
import { ArrowRight, Boxes, RefreshCw } from 'lucide-react';
import type { FeatureProps } from '../types';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import type { DataverseEnvironment } from '../../../shared/types/environment';
import { BEHAVIOR, SolutionMoverService, TABLE_TYPE, canReceive, withParts, type MoverSolution, type SolutionComponent, type TransferResult, type TransferStatus } from '../../../shared/services/SolutionMoverService';
import { ExportService } from '../../../shared/services/ExportService';
import { Badge, Button, Checkbox, Field, Select } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { DataTable, type Column } from '../../components/DataTable';
import { useConfirm } from '../../components/Dialog';
import { useAction, useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';

const STATUS: Record<TransferStatus, [label: string, variant: 'success' | 'secondary' | 'warning' | 'destructive']> = {
  added: ['Copied', 'success'], moved: ['Moved', 'success'], already: ['Already in the target', 'secondary'], kept: ['Copied, still in the source', 'warning'], failed: ['Failed', 'destructive'], skipped: ['Not done', 'secondary'],
};
const label = (s: MoverSolution) => `${s.name} (${s.version})${s.managed ? ' · managed' : ''}`;

export default function SolutionComponentMover(_: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  if (!env || !client) return <EmptyState title="No environment" message="Select a Dataverse environment first." />;
  return <Mover key={env.id} env={env} client={client} />;
}

function Mover({ env, client }: { env: DataverseEnvironment; client: DataverseClient }) {
  const { confirm, dialog } = useConfirm();
  const [sourceId, setSourceId] = React.useState('');
  const [targetId, setTargetId] = React.useState('');
  const [move, setMove] = React.useState(false);
  const [required, setRequired] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const [type, setType] = React.useState('');
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [progress, setProgress] = React.useState('');
  const [results, setResults] = React.useState<TransferResult[] | null>(null);
  const abort = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => abort.current?.abort(), []);

  const solutions = useAsync(() => SolutionMoverService.solutions(client), [client]);
  const loaded = useAsync(sourceId ? () => SolutionMoverService.components(client, sourceId).then((rows) => ({ id: sourceId, rows })) : null, [client, sourceId]);
  const source = solutions.data?.find((s) => s.id === sourceId);
  const target = solutions.data?.find((s) => s.id === targetId);
  const all = React.useMemo(() => (loaded.data?.id === sourceId ? loaded.data.rows : []), [loaded.data, sourceId]);
  const canMove = !!source && canReceive(source);
  const moving = move && canMove;
  const text = search.trim().toLowerCase();
  const rows = all.filter((c) => (!type || c.typeName === type) && (!text || [c.name, c.schemaName, c.objectId].some((v) => (v ?? '').toLowerCase().includes(text))));
  const chosen = all.filter((c) => selected.has(c.id));
  const taken = moving ? withParts(chosen, all) : chosen;
  // “Select all” works on the rows shown; what a filter hides stays selected.
  const select = (next: Set<string>) => { const visible = new Set(rows.map((c) => c.id)); setSelected(new Set([...[...selected].filter((id) => !visible.has(id)), ...next])); };
  const typeNames = Array.from(new Set(all.map((c) => c.typeName))).sort();

  const run = useAction(async () => {
    if (!source || !target) return;
    const extra = taken.length - chosen.length;
    const ok = await confirm({
      title: `${moving ? 'Move' : 'Copy'} ${taken.length} component(s)?`, destructive: moving, confirmLabel: moving ? 'Move' : 'Copy',
      message: `${source.name} → ${target.name} in ${env.name}.${extra ? ` This includes ${extra} part(s) of the selected tables.` : ''} ${moving ? 'Each component is added to the target, checked there, and only then removed from the source. ' : ''}The components themselves are not changed or deleted.`,
    });
    if (!ok) return;
    const mine = new AbortController();
    abort.current = mine;
    setResults(null);
    try {
      setResults(await SolutionMoverService.transfer(client, { source, target, all, selected: chosen, move: moving, addRequired: required, signal: mine.signal, onProgress: (t, done, total) => setProgress(`${t} (${Math.min(done + 1, total)} of ${total})`) }));
      setSelected(new Set());
    } finally { setProgress(''); if (moving) loaded.reload(); }
  }, 'The components were not transferred');

  const columns: Column<SolutionComponent>[] = [
    { key: 'name', header: 'Name', value: (c) => c.name || c.objectId, render: (c) => <div><div className="font-medium">{c.name || <span className="font-mono text-xs">{c.objectId}</span>}</div>{c.schemaName && c.schemaName !== c.name && <div className="font-mono text-xs text-muted-foreground">{c.schemaName}</div>}</div> },
    { key: 'type', header: 'Type', value: (c) => c.typeName },
    { key: 'includes', header: 'Includes', value: (c) => (c.type === TABLE_TYPE ? BEHAVIOR[c.behavior] ?? '' : c.rootId ? `Part of ${all.find((x) => x.id === c.rootId)?.name ?? 'a table'}` : '') },
  ];
  const resultColumns: Column<TransferResult>[] = [
    { key: 'name', header: 'Name', value: (r) => r.component.name || r.component.objectId },
    { key: 'type', header: 'Type', value: (r) => r.component.typeName },
    { key: 'status', header: 'Result', value: (r) => STATUS[r.status][0], render: (r) => <Badge variant={STATUS[r.status][1]}>{STATUS[r.status][0]}</Badge> },
    { key: 'message', header: 'Details', value: (r) => r.message ?? '' },
  ];
  const count = (s: TransferStatus) => results?.filter((r) => r.status === s).length ?? 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Solution Component Mover" icon={<Boxes className="size-4" />} subtitle={`${env.name} · copy or move components between solutions of this environment`}
        actions={<><Button size="sm" variant="outline" disabled={solutions.loading || loaded.loading || run.busy} onClick={() => { solutions.reload(); loaded.reload(); }}><RefreshCw /> Refresh</Button>{run.busy && progress ? <Button size="sm" variant="outline" onClick={() => abort.current?.abort()}>Cancel</Button> : <Button size="sm" disabled={run.busy || !chosen.length || !target || target.id === sourceId} onClick={() => void run.run()}>{moving ? 'Move' : 'Copy'} {taken.length || ''}</Button>}</>} />
      {solutions.error ? <ErrorState error={solutions.error} onRetry={solutions.reload} /> : !solutions.data ? <LoadingState label="Reading solutions…" /> : (
        <>
          <div className="flex flex-wrap items-end gap-3 border-b border-border bg-panel/50 px-4 py-2 text-xs">
            <Field label="From"><Select className="w-72" value={sourceId} disabled={run.busy} aria-label="Source solution" onChange={(e) => { setSourceId(e.target.value); setSelected(new Set()); setResults(null); setType(''); if (e.target.value === targetId) setTargetId(''); }}><option value="">Choose a solution</option>{solutions.data.map((s) => <option key={s.id} value={s.id}>{label(s)}</option>)}</Select></Field>
            <ArrowRight className="mb-2 size-4" aria-hidden />
            <Field label="To"><Select className="w-72" value={targetId} disabled={run.busy} aria-label="Target solution" onChange={(e) => setTargetId(e.target.value)}><option value="">Choose an unmanaged solution</option>{solutions.data.filter((s) => canReceive(s) && s.id !== sourceId).map((s) => <option key={s.id} value={s.id}>{label(s)}</option>)}</Select></Field>
            <Field label="Action"><Select className="w-56" value={moving ? 'move' : 'copy'} disabled={run.busy} aria-label="Action" onChange={(e) => setMove(e.target.value === 'move')}><option value="copy">Copy (keep in the source)</option><option value="move" disabled={!canMove}>Move (remove from the source)</option></Select></Field>
            <div className="mb-1.5"><Checkbox checked={required} onChange={setRequired} disabled={run.busy} label="Also add required components" /></div>
          </div>
          {source && !canMove && <Notice className="mx-4 mt-2">Components of a managed or the default solution can be copied, not moved.</Notice>}
          {progress && <div className="px-4 py-2 text-xs text-muted-foreground" role="status">{progress}</div>}
          {results ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-xs" role="status">
                {(Object.keys(STATUS) as TransferStatus[]).filter(count).map((s) => <Badge key={s} variant={STATUS[s][1]}>{STATUS[s][0]}: {count(s)}</Badge>)}
                <Button size="xs" variant="outline" className="ml-auto" onClick={() => ExportService.csv('solution-components', results.map((r) => ({ Name: r.component.name, 'Schema name': r.component.schemaName ?? '', Type: r.component.typeName, Id: r.component.objectId, Result: STATUS[r.status][0], Details: r.message ?? '' })))}>CSV</Button>
                <Button size="xs" onClick={() => setResults(null)}>Back to components</Button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto"><DataTable rows={results} columns={resultColumns} rowKey={(r) => r.component.id} className="h-full" /></div>
            </div>
          ) : !sourceId ? <EmptyState title="Choose the source solution" message="Its components are listed here." /> : loaded.error ? <ErrorState error={loaded.error} onRetry={loaded.reload} /> : loaded.data?.id !== sourceId ? <LoadingState label="Reading components…" /> : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-xs">
                <SearchInput value={search} onChange={setSearch} placeholder="Search name or ID…" className="w-64" />
                <Select value={type} onChange={(e) => setType(e.target.value)} className="h-8 w-56" aria-label="Component type"><option value="">All types</option>{typeNames.map((t) => <option key={t} value={t}>{t} ({all.filter((c) => c.typeName === t).length})</option>)}</Select>
                <span className="ml-auto text-muted-foreground" role="status">{rows.length} of {all.length} shown · {chosen.length} selected</span>
                {!!chosen.length && <Button size="xs" variant="outline" onClick={() => setSelected(new Set())}>Clear selection</Button>}
              </div>
              <div className="min-h-0 flex-1 overflow-auto"><DataTable rows={rows} columns={columns} rowKey={(c) => c.id} selectable selected={selected} onSelectedChange={run.busy ? undefined : select} className="h-full" empty={<EmptyState title="No components" message={all.length ? 'Nothing matches the search and filters.' : 'This solution is empty.'} />} /></div>
            </div>
          )}
        </>
      )}
      {dialog}
    </div>
  );
}
