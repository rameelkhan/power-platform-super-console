import * as React from 'react';
import { Download, Loader2, Pencil, Play, Star, Trash2, Zap } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import {
  GOD_OPERATIONS, GodModeConfigService, GodModeService, DEFAULT_GOD_CONFIG, OPERATION_MAP,
  type GodLogEntry, type GodModeConfig, type GodOperation, type OpContext, type OpResult,
} from '../../../shared/services/godMode/GodModeService';
import { downloadBlob, downloadText } from '../../../shared/utils/browser';
import { Badge, Button, Card, Checkbox, Input, Tabs, tabPanel } from '../../components/ui/primitives';
import { EmptyState, Notice, PanelHeader } from '../../components/common';
import { EntityPicker } from '../../components/EnvironmentWidgets';
import { useConfirm } from '../../components/Dialog';
import { cn } from '../../lib/cn';

type Tab = 'form' | 'one-click' | 'quick' | 'advanced' | 'log';
interface RunState { op: GodOperation; result?: OpResult; running?: boolean }

function download(d: NonNullable<OpResult['download']>) {
  if (typeof d.content === 'string') downloadText(d.name, d.content, d.mime);
  else downloadBlob(d.name, new Blob([d.content as BlobPart], { type: d.mime }));
}

export default function GodModeHub({ unlockPanel }: FeatureProps & { unlockPanel: React.ReactNode }) {
  const client = useClient();
  const env = useActiveEnv();
  const ctxPage = useAppStore((s) => s.pageContext);
  const notify = useAppStore((s) => s.notify);
  const { confirm, dialog } = useConfirm();
  const [config, setConfig] = React.useState<GodModeConfig>(DEFAULT_GOD_CONFIG);
  const [tab, setTab] = React.useState<Tab>('form');
  const [table, setTable] = React.useState('');
  const [recordId, setRecordId] = React.useState('');
  const [runs, setRuns] = React.useState<Record<string, RunState>>({});
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [renaming, setRenaming] = React.useState<{ id: string; text: string } | null>(null);
  const [log, setLog] = React.useState<GodLogEntry[]>([]);
  const [batch, setBatch] = React.useState('');

  React.useEffect(() => { void GodModeConfigService.load().then((c) => { setConfig(c); setTab((t) => (t === 'form' ? c.defaultMode : t)); if (c.defaultTable) setTable((v) => v || c.defaultTable!); }); }, []);
  React.useEffect(() => { if (ctxPage?.isCrmPage && ctxPage.entityName && env && ctxPage.origin === env.id) { setTable((v) => v || ctxPage.entityName!); setRecordId((v) => v || ctxPage.recordId || ''); } }, [ctxPage, env]);
  const refreshLog = React.useCallback(() => void GodModeService.log().then(setLog), []);
  React.useEffect(refreshLog, [refreshLog]);

  if (!client || !env) return <EmptyState title="No environment selected" />;

  const save = (c: GodModeConfig) => { setConfig(c); void GodModeConfigService.save(c); };
  const label = (id: string) => GodModeConfigService.label(config, id);
  const ctx = (): OpContext => ({ client, table: table || undefined, recordId: recordId || undefined, page: { tabId: ctxPage?.isCrmPage ? ctxPage.tabId : undefined, envUrl: env.url } });

  /** Runs one operation. Write operations show what will change and need an explicit confirmation. */
  const run = async (op: GodOperation): Promise<OpResult | null> => {
    const c = ctx();
    let confirmed = false;
    if (op.access === 'write') {
      let lines: string[] = [];
      try { lines = (await op.preview?.(c)) ?? []; } catch (e) { notify({ tone: 'error', title: `${label(op.id)}: cannot prepare`, message: (e as Error).message }); return null; }
      confirmed = await confirm({
        title: `${label(op.id)}?`, destructive: !!op.destructive, confirmLabel: op.destructive ? 'Delete' : 'Run',
        message: <span>{op.description}</span>,
        details: <div className="space-y-1">
          <Badge variant={op.destructive ? 'destructive' : 'warning'}>{op.destructive ? 'Destructive — cannot be undone' : 'Changes data'}</Badge>
          <div className="text-xs text-muted-foreground">Environment: {env.name}</div>
          <ul className="list-disc pl-4 text-[13px]">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
        </div>,
      });
      if (!confirmed) return null;
    }
    setRuns((r) => ({ ...r, [op.id]: { op, running: true } }));
    const result = await GodModeService.execute(op, c, { confirmed, label: label(op.id) });
    setRuns((r) => ({ ...r, [op.id]: { op, result } }));
    refreshLog();
    notify({ tone: result.ok ? 'success' : 'error', title: `${label(op.id)} ${result.ok ? 'done' : 'failed'}`, message: result.summary });
    return result;
  };

  const runBatch = async (ids: string[]) => {
    for (const id of ids) {
      const op = OPERATION_MAP.get(id)!;
      setBatch(`Running ${label(id)} (${ids.indexOf(id) + 1}/${ids.length})…`);
      const r = await run(op);
      if (op.access === 'write' && r === null) break; // user declined: stop the batch, never skip a confirmation
    }
    setBatch('');
  };

  const opButton = (id: string) => {
    const op = OPERATION_MAP.get(id)!;
    const st = runs[id];
    const missing = (op.needs.includes('table') && !table) || (op.needs.includes('record') && !recordId) || (op.needs.includes('page') && !ctxPage?.isCrmPage);
    return (
      <Card key={id} className={cn('flex flex-col gap-1.5 p-3', st?.result && !st.result.ok && 'border-destructive/50')}>
        <div className="flex items-center gap-1.5">
          {renaming?.id === id ? (
            <Input value={renaming.text} autoFocus aria-label="Action label" onChange={(e) => setRenaming({ id, text: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { save(GodModeConfigService.rename(config, id, renaming.text)); setRenaming(null); } if (e.key === 'Escape') setRenaming(null); }} onBlur={() => { save(GodModeConfigService.rename(config, id, renaming.text)); setRenaming(null); }} className="h-7" />
          ) : <span className="text-[13px] font-semibold">{label(id)}</span>}
          <Badge variant={op.access === 'read' ? 'success' : op.destructive ? 'destructive' : 'warning'}>{op.access === 'read' ? 'read-only' : op.destructive ? 'destructive' : 'write'}</Badge>
          <span className="ml-auto flex">
            <Button size="iconSm" variant="ghost" title="Rename (internal id stays the same)" aria-label={`Rename ${label(id)}`} onClick={() => setRenaming({ id, text: label(id) })}><Pencil /></Button>
            <Button size="iconSm" variant="ghost" title="Favourite" aria-label={`Favourite ${label(id)}`} onClick={() => save(GodModeConfigService.toggleFavourite(config, id))}><Star className={cn(config.favourites.includes(id) && 'fill-warning text-warning')} /></Button>
          </span>
        </div>
        <p className="text-xs text-muted-foreground">{op.description}</p>
        <div className="flex items-center gap-2">
          <Button size="sm" variant={op.access === 'read' ? 'default' : 'outline'} disabled={missing || !!st?.running} onClick={() => void run(op)} title={missing ? `Needs ${op.needs.join(' + ')}` : undefined}>{st?.running ? <Loader2 className="animate-spin" /> : <Play />} Run</Button>
          {st?.result?.download && <Button size="sm" variant="outline" onClick={() => download(st.result!.download!)}><Download /> {st.result.download.name}</Button>}
        </div>
        {st?.result && <div className={cn('text-xs', st.result.ok ? 'text-success' : 'text-destructive')}>{st.result.summary}</div>}
      </Card>
    );
  };

  const target = (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
      <div className="w-60"><EntityPicker value={table} onChange={setTable} placeholder="Table (logical name)…" /></div>
      <Input value={recordId} onChange={(e) => setRecordId(e.target.value.trim())} placeholder="Record id (for record operations)" className="w-80 font-mono" aria-label="Record id" />
      <span className="text-xs text-muted-foreground">Environment: <b>{env.name}</b></span>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Zap className="size-5" />} title={config.toolName} subtitle="GOD Mode unlocks the open form (all fields shown, optional and enabled). Further one-click and configurable Dataverse operations are on the other tabs; anything that changes data is previewed and confirmed first." />
      <div className="flex items-center gap-2 border-b border-border px-4 py-1">
        <Tabs<Tab> panelId="god-mode" value={tab} onChange={setTab} className="border-0" items={[
          { value: 'form', label: 'GOD Mode (unlock form)' }, { value: 'one-click', label: 'One click' }, { value: 'quick', label: 'Quick actions', count: config.favourites.length }, { value: 'advanced', label: 'Advanced' }, { value: 'log', label: 'Log', count: log.length },
        ]} />
        <label className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">Tool name <Input value={config.toolName} onChange={(e) => save({ ...config, toolName: e.target.value.slice(0, 40) || DEFAULT_GOD_CONFIG.toolName })} className="h-7 w-36" aria-label="Tool display name" /></label>
      </div>
      {tab !== 'form' && tab !== 'log' && target}
      <div className="min-h-0 flex-1 overflow-auto p-4" {...tabPanel('god-mode', tab)}>
        {batch && <div className="mb-2 text-xs text-muted-foreground">{batch}</div>}
        {tab === 'one-click' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button disabled={!table || !!batch} onClick={() => void runBatch(config.oneClick)}><Play /> Run all {config.oneClick.length} read-only operations</Button>
              <span className="text-xs text-muted-foreground">Uses sensible defaults for “{table || 'the chosen table'}”; nothing here changes data.</span>
            </div>
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">{config.oneClick.map(opButton)}</div>
          </div>
        )}
        {tab === 'quick' && (
          config.favourites.length ? <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">{config.favourites.map(opButton)}</div> : <EmptyState title="No favourites yet" message="Star operations in Advanced to pin them here." />
        )}
        {tab === 'advanced' && (
          <div className="space-y-3">
            <Notice tone="info">Tick the operations to run, set the table and record above, then run them in order. Write operations ask for confirmation one by one.</Notice>
            <div className="flex items-center gap-2 text-xs">
              <Button size="sm" disabled={!picked.size || !!batch} onClick={() => void runBatch(GOD_OPERATIONS.filter((o) => picked.has(o.id)).map((o) => o.id))}><Play /> Run {picked.size} selected</Button>
              <label className="flex items-center gap-1">Default mode on open
                <select className="h-7 rounded border border-border bg-background px-1" aria-label="Default mode" value={config.defaultMode} onChange={(e) => save({ ...config, defaultMode: e.target.value as GodModeConfig['defaultMode'] })}><option value="form">GOD Mode (unlock form)</option><option value="one-click">One click</option><option value="quick">Quick actions</option><option value="advanced">Advanced</option></select>
              </label>
              <Button size="xs" variant="ghost" onClick={() => save({ ...config, defaultTable: table || undefined })}>Use “{table || '—'}” as default table</Button>
            </div>
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {GOD_OPERATIONS.map((o) => (
                <div key={o.id} className="space-y-1">
                  <Checkbox checked={picked.has(o.id)} onChange={(v) => { const n = new Set(picked); if (v) n.add(o.id); else n.delete(o.id); setPicked(n); }} label={<span className="text-xs">Select {label(o.id)}</span>} />
                  {opButton(o.id)}
                </div>
              ))}
            </div>
          </div>
        )}
        {tab === 'form' && unlockPanel}
        {tab === 'log' && (
          <div className="space-y-2">
            <div className="flex items-center gap-2"><span className="text-xs text-muted-foreground">Local log of the last {log.length} run(s). No data values are stored.</span><Button size="xs" variant="outline" className="ml-auto" disabled={!log.length} onClick={async () => { await GodModeService.clearLog(); refreshLog(); }}><Trash2 /> Clear</Button></div>
            {!log.length ? <EmptyState title="Nothing logged yet" /> : (
              <table className="w-full text-[12px]"><tbody>
                {log.map((l) => (
                  <tr key={l.id} className="border-b border-border/50 align-top">
                    <td className="whitespace-nowrap px-2 py-1 text-muted-foreground">{new Date(l.at).toLocaleString()}</td>
                    <td className="px-2 py-1"><b>{l.label}</b> <Badge variant={l.access === 'read' ? 'secondary' : 'warning'}>{l.access}</Badge></td>
                    <td className="px-2 py-1 font-mono">{l.table ?? ''}{l.recordId ? ` · ${l.recordId}` : ''}</td>
                    <td className={cn('px-2 py-1', l.ok ? 'text-success' : 'text-destructive')}>{l.ok ? '✓' : '✖'} {l.summary}</td>
                    <td className="px-2 py-1 text-muted-foreground">{l.durationMs} ms</td>
                  </tr>
                ))}
              </tbody></table>
            )}
          </div>
        )}
      </div>
      {dialog}
    </div>
  );
}
