import * as React from 'react';
import { HardDriveUpload, RefreshCw } from 'lucide-react';
import type { FeatureProps } from '../types';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import type { DataverseEnvironment } from '../../../shared/types/environment';
import { APP_LIMIT_KB, ColumnSizeService, formatKB, mbToKB, sizeProblem, type SizeResult, type SizedColumn } from '../../../shared/services/ColumnSizeService';
import { PolymorphicLookupService } from '../../../shared/services/PolymorphicLookupService';
import { Badge, Button, Checkbox, Input, Select } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { DataTable, type Column } from '../../components/DataTable';
import { EntityPicker } from '../../components/EnvironmentWidgets';
import { useConfirm } from '../../components/Dialog';
import { useAction, useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';

export default function ColumnSizeManager(_: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  if (!env || !client) return <EmptyState title="No environment" message="Select a Dataverse environment first." />;
  return <Manager key={env.id} env={env} client={client} />;
}

function Manager({ env, client }: { env: DataverseEnvironment; client: DataverseClient }) {
  const { confirm, dialog } = useConfirm();
  const [table, setTable] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [type, setType] = React.useState('');
  const [hideLocked, setHideLocked] = React.useState(true);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [solution, setSolution] = React.useState('');
  const [size, setSize] = React.useState('');
  const [storeFull, setStoreFull] = React.useState(false);
  const [progress, setProgress] = React.useState('');
  const [outcome, setOutcome] = React.useState<{ results: SizeResult[]; publishError?: string } | null>(null);
  const abort = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => abort.current?.abort(), []);

  const columns = useAsync(() => ColumnSizeService.columns(client), [client]);
  const solutions = useAsync(() => PolymorphicLookupService.solutions(client), [client]);
  const text = search.trim().toLowerCase();
  const tables = React.useMemo(() => [...new Map((columns.data ?? []).map((c) => [c.table, { logicalName: c.table, displayName: c.tableName }])).values()], [columns.data]);
  // A complete name shows that table only; while typing, every table whose name contains the text.
  const exact = tables.some((t) => t.logicalName === table);
  const inTable = (c: SizedColumn) => !table || (exact ? c.table === table : c.table.includes(table) || c.tableName.toLowerCase().includes(table));
  const rows = (columns.data ?? []).filter((c) => inTable(c) && (!type || c.type === type) && (!hideLocked || !c.locked) && (!text || [c.tableName, c.table, c.displayName, c.column].some((v) => v.toLowerCase().includes(text))));
  const chosen = (columns.data ?? []).filter((c) => selected.has(c.key) && !c.locked);
  // “Select all” works on the rows shown; what a filter hides stays selected, and locked columns cannot be selected.
  const select = (next: Set<string>) => {
    const visible = new Set(rows.map((c) => c.key));
    const locked = new Set(rows.filter((c) => c.locked).map((c) => c.key));
    setSelected(new Set([...[...selected].filter((k) => !visible.has(k)), ...[...next].filter((k) => !locked.has(k))]));
  };

  const kb = mbToKB(size);
  const problem = !size.trim() ? undefined : kb === undefined ? 'Enter the size in MB as a number, for example 128.' : sizeProblem(kb, chosen);
  const thumbnails = chosen.filter((c) => c.type === 'Image' && !c.fullImage);

  const apply = useAction(async () => {
    if (!kb) return;
    const smaller = chosen.filter((c) => c.sizeKB > kb).length;
    const ok = await confirm({
      title: `Set the maximum size of ${chosen.length} column(s) to ${formatKB(kb)}?`, confirmLabel: 'Change and publish',
      message: (
        <div className="space-y-2">
          <div>{env.name}:</div>
          <ul className="max-h-48 list-disc overflow-auto pl-5">{chosen.map((c) => <li key={c.key}><span className="font-mono">{c.key}</span>: {formatKB(c.sizeKB)} → <b>{formatKB(kb)}</b></li>)}</ul>
          {!!smaller && <Notice tone="warning">{smaller} of them get a smaller maximum than now. Larger uploads will be refused.</Notice>}
          {kb > APP_LIMIT_KB && <Notice tone="warning">Forms and apps handle files up to 128 MB only. Larger files must be sent in parts through the API.</Notice>}
          {storeFull && !!thumbnails.length && <div>{thumbnails.length} image column(s) will also store full images. This uses file storage.</div>}
          <div>The tables are published, including other unpublished changes made to them.</div>
        </div>
      ),
    });
    if (!ok) return;
    const mine = new AbortController();
    abort.current = mine;
    setOutcome(null);
    try {
      const out = await ColumnSizeService.setSize(client, chosen, kb, { solution: solution || undefined, storeFullImage: storeFull, signal: mine.signal, onItem: (n, name) => setProgress(`${n + 1} of ${chosen.length}: ${name}`) });
      setOutcome(out);
      // Columns that failed stay selected, for another try.
      setSelected(new Set(out.results.filter((r) => !r.ok).map((r) => r.column.key)));
      columns.reload();
    } finally { setProgress(''); }
  }, 'The size was not changed');

  const cols: Column<SizedColumn>[] = [
    { key: 'table', header: 'Table', value: (c) => c.tableName, render: (c) => <div><div className="font-medium">{c.tableName}</div><div className="font-mono text-xs text-muted-foreground">{c.table}</div></div> },
    { key: 'column', header: 'Column', value: (c) => c.displayName, render: (c) => <div><div className="font-medium">{c.displayName}</div><div className="font-mono text-xs text-muted-foreground">{c.column}</div></div> },
    { key: 'type', header: 'Type', value: (c) => c.type, render: (c) => <>{c.type}{c.type === 'Image' && !c.fullImage && <Badge variant="warning" className="ml-2">Thumbnail only</Badge>}</> },
    { key: 'size', header: 'Maximum size', value: (c) => c.sizeKB, render: (c) => <span title={`${c.sizeKB.toLocaleString('en-US')} KB`}>{c.sizeKB ? formatKB(c.sizeKB) : 'Not set'}</span> },
    { key: 'state', header: 'State', value: (c) => c.locked ?? (c.managed ? 'Managed' : 'Unmanaged'), render: (c) => (c.locked ? <span className="text-xs text-muted-foreground">{c.locked}</span> : c.managed ? 'Managed' : 'Unmanaged') },
  ];
  const failed = outcome?.results.filter((r) => !r.ok) ?? [];
  const done = (outcome?.results.length ?? 0) - failed.length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="File & Image Size Manager" icon={<HardDriveUpload className="size-4" />} subtitle={`${env.name} · maximum size of existing file and image columns`}
        actions={<>
          <Button size="sm" variant="outline" disabled={columns.loading || apply.busy} onClick={columns.reload}><RefreshCw /> Refresh</Button>
          {progress && <Button size="sm" variant="outline" onClick={() => abort.current?.abort()}>Cancel</Button>}
        </>} />
      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-panel/50 px-4 py-2 text-xs">
        {/* Another table starts a new selection, so no column of a table out of sight is changed. */}
        <div className="w-60"><EntityPicker value={table} onChange={(v) => { setTable(v); setSelected(new Set()); }} placeholder="Table (empty = all)" tables={tables} /></div>
        <SearchInput value={search} onChange={setSearch} placeholder="Search columns…" className="w-64" />
        <Select className="w-44" aria-label="Column type" value={type} onChange={(e) => setType(e.target.value)}><option value="">File and image columns</option><option value="File">File columns</option><option value="Image">Image columns</option></Select>
        <Checkbox checked={hideLocked} onChange={setHideLocked} label="Hide locked columns" />
        <span className="ml-auto text-muted-foreground" role="status">{progress}</span>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2 text-xs">
        <label className="flex items-center gap-2">New maximum (MB) <Input className="h-8 w-28" inputMode="decimal" aria-label="New maximum in MB" placeholder="128" value={size} disabled={apply.busy} onChange={(e) => setSize(e.target.value)} /></label>
        <Select className="w-64" aria-label="Solution" value={solution} disabled={apply.busy} onChange={(e) => setSolution(e.target.value)}><option value="">Do not add to a solution</option>{solutions.data?.map((s) => <option key={s.uniqueName} value={s.uniqueName}>{s.friendlyName}</option>)}</Select>
        {!!thumbnails.length && <Checkbox checked={storeFull} disabled={apply.busy} onChange={setStoreFull} label="Also store full images" />}
        <Button size="sm" disabled={apply.busy || !chosen.length || !kb || !!problem} onClick={() => void apply.run()}>Set size ({chosen.length})</Button>
        <span className="text-muted-foreground">File: up to 10,240 MB (128 MB in forms and apps). Image: up to 30 MB.</span>
        {problem && <span role="alert" className="w-full text-destructive">{problem}</span>}
        {!problem && !!thumbnails.length && !storeFull && <span className="w-full text-muted-foreground">{thumbnails.length} selected image column(s) store only a thumbnail. Tick “Also store full images” to keep the original image too.</span>}
      </div>
      {!!done && !outcome?.publishError && <Notice tone="success" className="mx-4 mt-2">{done} column(s) set and published. Reload open apps to use the new size.</Notice>}
      {outcome?.publishError && <Notice tone="warning" className="mx-4 mt-2" title={`${done} column(s) set, but not published`}>{outcome.publishError} Publish the tables in the maker portal.</Notice>}
      {!!failed.length && <Notice tone="danger" className="mx-4 mt-2" title={`${failed.length} column(s) not completed`}>{failed.map((r) => <div key={r.column.key}><span className="font-mono">{r.column.key}</span>: {r.message}</div>)}</Notice>}
      <div className="min-h-0 flex-1 overflow-auto">
        {columns.error ? <ErrorState error={columns.error} onRetry={columns.reload} /> : !columns.data ? <LoadingState label="Reading file and image columns…" /> : <DataTable rows={rows} columns={cols} rowKey={(c) => c.key} selectable selected={selected} onSelectedChange={select} className="h-full" empty={<EmptyState title="No columns" message="No file or image column matches the table, search and filters." />} />}
      </div>
      {dialog}
    </div>
  );
}
