import * as React from 'react';
import { DatePicker } from '../../components/DatePicker';
import { ArrowRight, Download, Loader2, Pause, Play, RefreshCw, Square, Truck } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv } from '../../hooks/useEnv';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import type { DataverseEnvironment } from '../../../shared/types/environment';
import { createClient } from '../../../shared/services/clientFactory';
import { TargetConnectionService, type ConnectionInfo } from '../../../shared/services/migration/TargetConnectionService';
import { MigrationEngine, RunController, sourceRecords } from '../../../shared/services/migration/MigrationEngine';
import { MigrationMetadata } from '../../../shared/services/migration/MigrationMetadata';
import { problemLogs, moveCsv, moveProblems } from '../../../shared/services/portal/MoveProblems';
import type { AttributeInfo, MigrationRecord, MigrationReport, TableConfig, TableRunSummary } from '../../../shared/services/migration/types';
import { DEFAULT_MOVER_OPTIONS, GROUP_LABEL, filterRecords, parentLabels, PortalMover, hasDateFilter, type AvailableTable, type DateFilter, type FetchedRecord, type MoveScope, type MoverGroup, type MoverOptions, type RecordFilter } from '../../../shared/services/portal/PortalMoverService';
import { MODEL_LABEL, PortalService, type PortalModel, type PortalWebsite } from '../../../shared/services/portal/PortalService';
import { TempConnectionClient } from '../../../shared/services/connection/TempConnectionClient';
import { downloadText, timestampForFile } from '../../../shared/utils/browser';
import { Badge, Button, Card, Checkbox, Field, Input, Select } from '../../components/ui/primitives';
import { EmptyState, LoadingState, Notice, PanelHeader } from '../../components/common';
import { EnvTypeBadge } from '../../components/EnvironmentWidgets';
import { TempConnectionPanel, type TempConnectionHandle } from '../../components/TempConnectionPanel';
import { useConfirm } from '../../components/Dialog';
import { cn } from '../../lib/cn';

type StepId = 'connect' | 'select' | 'run';
const STEPS: { id: StepId; label: string }[] = [
  { id: 'connect', label: '1 · Connect' },
  { id: 'select', label: '2 · Choose what to move' },
  { id: 'run', label: '3 · Move & results' },
];

/** One side of the move: a saved environment, or a temporary connection-string connection. */
interface Side { info: ConnectionInfo; temp?: TempConnectionHandle }

const fmt = (n: number, capped?: boolean) => `${n.toLocaleString()}${capped ? '+' : ''}`;

function ConnectionSide({ role, side, onSide, environments, allowActive, activeEnv, onChange }: {
  role: 'Source' | 'Target';
  side: Side | null;
  onSide: (s: Side | null) => void;
  environments: DataverseEnvironment[];
  allowActive?: boolean;
  activeEnv?: DataverseEnvironment;
  onChange?: () => void;
}) {
  const [mode, setMode] = React.useState<'saved' | 'string'>('saved');
  const [busy, setBusy] = React.useState(false);
  const validate = async (env: DataverseEnvironment, temp?: TempConnectionHandle) => {
    setBusy(true);
    try {
      const info = await TargetConnectionService.validate(env, !!temp || !environments.some((e) => e.id === env.id));
      onSide({ info, temp });
      onChange?.();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="space-y-2 p-3">
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">{role}</span>
        {side && <EnvTypeBadge type={side.info.env.type} color={side.info.env.color} />}
        {side?.info.status === 'connected' && <Badge variant="success">Connected</Badge>}
        {side?.info.status === 'error' && <Badge variant="destructive">Error</Badge>}
        {side?.temp && <Badge variant="outline">Temporary</Badge>}
        {busy && <Loader2 className="size-3.5 animate-spin" />}
        {side && !side.temp && <Button size="xs" variant="ghost" className="ml-auto" onClick={() => onSide(null)}>Change</Button>}
      </div>
      {side && (
        <div className="text-[13px]">
          <div className="font-medium">{side.info.organizationName ?? side.info.env.name}</div>
          <code className="text-xs text-muted-foreground">{side.info.env.url}</code>
          {side.info.userName && <div className="text-xs text-muted-foreground">Signed in as {side.info.userName}</div>}
          {side.info.error && <div className="mt-1 text-xs text-destructive">{side.info.error}</div>}
        </div>
      )}
      {!side && (
        <div className="space-y-2">
          <div className="flex rounded-md bg-secondary p-0.5 text-xs">
            <Button size="xs" variant={mode === 'saved' ? 'default' : 'ghost'} onClick={() => setMode('saved')}>Saved environment</Button>
            <Button size="xs" variant={mode === 'string' ? 'default' : 'ghost'} onClick={() => setMode('string')}>Connection string</Button>
          </div>
          {mode === 'saved' ? (
            <Select value="" aria-label={`${role} environment`} onChange={(e) => { const env = e.target.value === '__active' ? activeEnv : environments.find((x) => x.id === e.target.value); if (env) void validate(env); }}>
              <option value="">— choose an environment —</option>
              {allowActive && activeEnv && <option value="__active">Current: {activeEnv.name}</option>}
              {environments.filter((e) => !(allowActive && e.id === activeEnv?.id)).map((e) => <option key={e.id} value={e.id}>[{e.type}] {e.name} — {e.url.replace('https://', '')}</option>)}
            </Select>
          ) : null}
        </div>
      )}
      {(side?.temp || (!side && mode === 'string')) && (
        <TempConnectionPanel label={role} connected={side?.temp ?? null} onConnected={(h) => void validate(h.env, h)} onDisconnected={() => { onSide(null); onChange?.(); }} />
      )}
    </Card>
  );
}

export default function PortalRecordsMover(_: FeatureProps) {
  const activeEnv = useActiveEnv();
  const environments = useAppStore((s) => s.environments);
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const { confirm, dialog } = useConfirm();

  const [step, setStep] = React.useState<StepId>('connect');
  const [source, setSource] = React.useState<Side | null>(null);
  const [target, setTarget] = React.useState<Side | null>(null);
  const sourceClient = React.useMemo<DataverseClient | null>(() => (source?.info.status === 'connected' ? createClient(source.info.env) : null), [source]);
  const targetClient = React.useMemo<DataverseClient | null>(() => (target?.info.status === 'connected' ? createClient(target.info.env) : null), [target]);

  // selection
  const [models, setModels] = React.useState<PortalModel[] | null>(null);
  const [model, setModel] = React.useState<PortalModel>('mspp');
  const [websites, setWebsites] = React.useState<PortalWebsite[]>([]);
  const [websiteId, setWebsiteId] = React.useState('');
  const [tables, setTables] = React.useState<AvailableTable[] | null>(null);
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [counts, setCounts] = React.useState<Record<string, { count: number; capped: boolean } | 'error' | undefined>>({});
  const [loadingSel, setLoadingSel] = React.useState(false);
  const [options, setOptions] = React.useState<MoverOptions>(DEFAULT_MOVER_OPTIONS);
  const [disconnectAfter, setDisconnectAfter] = React.useState(true);
  const [selError, setSelError] = React.useState('');
  // date range + fetched records (the user can untick individual records after fetching)
  const [dates, setDates] = React.useState<DateFilter>({ field: 'modifiedon' });
  const [fetched, setFetched] = React.useState<Record<string, { rows: FetchedRecord[]; truncated: boolean; note?: string } | 'error'>>({});
  const [fetchErrors, setFetchErrors] = React.useState<Record<string, string>>({});
  const [excluded, setExcluded] = React.useState<Record<string, Set<string>>>({});
  const [fetching, setFetching] = React.useState(false);
  const [active, setActive] = React.useState<string>('');
  const [recFilter, setRecFilter] = React.useState<RecordFilter>({});
  const activeDates = hasDateFilter(dates) ? dates : undefined;

  // run state
  const [running, setRunning] = React.useState(false);
  const [checking, setChecking] = React.useState(false);
  const [paused, setPaused] = React.useState(false);
  const [phase, setPhase] = React.useState('');
  const [live, setLive] = React.useState<TableRunSummary[]>([]);
  const [report, setReport] = React.useState<MigrationReport | null>(null);
  const [extra, setExtra] = React.useState<string[]>([]);
  const controllerRef = React.useRef<RunController | null>(null);
  const liveRef = React.useRef<Map<string, TableRunSummary>>(new Map());
  const flushTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Temporary connections never outlive this tab: drop them when it unloads (the worker also drops them when the tab closes).
  React.useEffect(() => {
    const drop = () => { for (const s of [source, target]) if (s?.temp) void TempConnectionClient.clear(s.temp.state.id); };
    window.addEventListener('pagehide', drop);
    return () => window.removeEventListener('pagehide', drop);
  }, [source, target]);

  const connected = !!sourceClient && !!targetClient;
  const sameEnv = !!source && !!target && source.info.env.url === target.info.env.url && !source.temp && !target.temp;

  // ---- after both are connected: which models / websites exist
  const loadSelection = React.useCallback(async () => {
    if (!sourceClient || !targetClient) return;
    setLoadingSel(true); setSelError(''); setTables(null); setCounts({}); setPicked(new Set());
    try {
      const [src, tgt] = await Promise.all([PortalService.detectModels(sourceClient), PortalService.detectModels(targetClient)]);
      const shared = src.filter((s) => s.model !== 'enhanced' && tgt.some((t) => t.model === s.model)).map((s) => s.model as PortalModel);
      setModels(shared);
      if (!shared.length) {
        setSelError(src.length ? `The source uses ${src.map((s) => MODEL_LABEL[s.model]).join(' / ')} but the target has no matching portal tables. Records can only be moved between environments that use the same data model.` : 'No portal tables were found in the source environment.');
        return;
      }
      setModel((m) => (shared.includes(m) ? m : shared[0]));
    } catch (e) {
      setSelError((e as Error).message);
    } finally {
      setLoadingSel(false);
    }
  }, [sourceClient, targetClient]);

  React.useEffect(() => { if (connected && step === 'select') void loadSelection(); }, [connected, step, loadSelection]);

  React.useEffect(() => {
    if (!sourceClient || !models?.includes(model)) return;
    let live = true;
    setWebsites([]); setWebsiteId(''); setTables(null);
    PortalService.websites(sourceClient, model).then((w) => { if (live) { setWebsites(w); setWebsiteId(w[0]?.id ?? ''); } }, (e) => live && setSelError((e as Error).message));
    return () => { live = false; };
  }, [sourceClient, model, models]);

  // Tables + counts load in the background, one request at a time, so the screen stays responsive.
  React.useEffect(() => {
    if (!sourceClient || !targetClient || !websiteId || !models?.includes(model)) return;
    let alive = true;
    setTables(null); setCounts({}); setFetched({}); setExcluded({}); setActive('');
    (async () => {
      try {
        const t = await PortalMover.availableTables(sourceClient, targetClient, model);
        if (!alive) return;
        setTables(t);
        const queue = t.filter((x) => !x.reason);
        const one = async (x: AvailableTable) => {
          if (!alive) return;
          try {
            const c = await PortalMover.count(sourceClient, model, x.def, websiteId);
            if (!alive) return;
            setCounts((m) => ({ ...m, [x.def.suffix]: c }));
            setPicked((p) => (c.count > 0 ? new Set(p).add(x.def.suffix) : p));
          } catch (e) {
            if (!alive) return;
            const msg = (e as Error).message;
            // A table that cannot be tied to the website cannot be moved: mark it and untick it.
            if (/Cannot tell which website/i.test(msg)) {
              setTables((cur) => cur?.map((t) => (t.def.suffix === x.def.suffix ? { ...t, reason: 'Cannot tell which website it belongs to' } : t)) ?? cur);
              setPicked((p) => { const n = new Set(p); n.delete(x.def.suffix); return n; });
            }
            setCounts((m) => ({ ...m, [x.def.suffix]: 'error' })); setFetchErrors((m) => ({ ...m, [x.def.suffix]: msg }));
          }
        };
        // Three at a time: quick without flooding the environment.
        await Promise.all(Array.from({ length: 3 }, async () => { while (queue.length && alive) await one(queue.shift()!); }));
      } catch (e) {
        if (alive) { setSelError((e as Error).message); setTables([]); }
      }
    })();
    return () => { alive = false; };
  }, [sourceClient, targetClient, websiteId, model, models]);

  const keptCount = (suffix: string) => { const f = fetched[suffix]; return typeof f === 'object' ? f.rows.length - (excluded[suffix]?.size ?? 0) : undefined; };
  const available = (tables ?? []).filter((t) => !t.reason);
  const pickedDefs = available.filter((t) => picked.has(t.def.suffix)).map((t) => t.def);
  const total = pickedDefs.reduce((n, d) => { const k = keptCount(d.suffix); if (k !== undefined) return n + k; const c = counts[d.suffix]; return n + (typeof c === 'object' ? c.count : 0); }, 0);
  const website = websites.find((w) => w.id === websiteId);

  const setGroup = (g: MoverGroup | 'all', on: boolean) => setPicked((p) => {
    const n = new Set(p);
    for (const t of available) if (g === 'all' || t.def.group === g) { if (on) n.add(t.def.suffix); else n.delete(t.def.suffix); }
    return n;
  });

  // Show the first ticked table's records as soon as the list is ready.
  React.useEffect(() => {
    if (active || !tables) return;
    const first = tables.find((t) => !t.reason && picked.has(t.def.suffix));
    if (first) setActive(first.def.suffix);
  }, [active, tables, picked]);
  React.useEffect(() => {
    if (active && sourceClient && websiteId && !fetched[active] && !fetching && tables) void fetchOne(active);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, tables, websiteId]);
  /** Always loads the records (everything when no date is set), so they can be reviewed and selected. */
  const [fetchProgress, setFetchProgress] = React.useState<{ done: number; total: number; label: string } | null>(null);
  const fetchOne = async (suffix: string) => {
    const t = available.find((x) => x.def.suffix === suffix);
    if (!t || !sourceClient || !websiteId) return;
    setFetching(true);
    try {
      const r = await PortalMover.listRecords(sourceClient, model as PortalModel, t.def, websiteId, activeDates);
      // The parent names are extra information: without them the records are still listed.
      try { r.rows = await PortalMover.addParents(sourceClient, model as PortalModel, t.def, websiteId, r.rows); } catch (e) { r.note = [r.note, `parent names could not be read: ${(e as Error).message}`].filter(Boolean).join('; '); }
      setFetched((m) => ({ ...m, [suffix]: r }));
      setCounts((m) => ({ ...m, [suffix]: { count: r.rows.length, capped: r.truncated } }));
      setFetchErrors((m) => { const n = { ...m }; delete n[suffix]; return n; });
    } catch (e) {
      setFetched((m) => ({ ...m, [suffix]: 'error' }));
      setFetchErrors((m) => ({ ...m, [suffix]: (e as Error).message }));
    } finally {
      setFetching(false);
    }
  };
  /** Always loads the records (everything when no date is set), so they can be reviewed and selected. */
  const fetchRecords = async () => {
    if (!sourceClient || !websiteId) return;
    const todo = available.filter((x) => picked.has(x.def.suffix));
    setExcluded({}); setFetched({}); setFetchErrors({});
    for (let i = 0; i < todo.length; i++) {
      setFetchProgress({ done: i, total: todo.length, label: todo[i].def.label });
      await fetchOne(todo[i].def.suffix);
      await new Promise((r) => setTimeout(r, 0));
    }
    setFetchProgress(null);
  };
  const toggleRecord = (suffix: string, id: string, on: boolean) => setExcluded((m) => { const n = new Set(m[suffix] ?? []); if (on) n.delete(id); else n.add(id); return { ...m, [suffix]: n }; });

  const scheduleFlush = () => {
    if (flushTimer.current) return;
    flushTimer.current = setTimeout(() => { flushTimer.current = null; setLive(Array.from(liveRef.current.values())); }, 250);
  };

  const run = async () => {
    if (!sourceClient || !targetClient || !website || !pickedDefs.length) return;
    const isProd = target?.info.env.type === 'PROD';
    // Look for known problems first, so they are seen before anything is written.
    let pre: Awaited<ReturnType<typeof PortalMover.preflight>> | null = null;
    let preError = '';
    setChecking(true);
    try {
      const lists: { def: (typeof pickedDefs)[number]; rows: FetchedRecord[] }[] = [];
      for (const def of pickedDefs) {
        const f = fetched[def.suffix];
        const r = typeof f === 'object' ? f : await PortalMover.listRecords(sourceClient, model, def, websiteId, activeDates);
        lists.push({ def, rows: r.rows.filter((x) => !excluded[def.suffix]?.has(x.id)) });
      }
      pre = await PortalMover.preflight(targetClient, model, lists);
    } catch (e) {
      preError = (e as Error).message;
    } finally {
      setChecking(false);
    }
    const ok = await confirm({
      title: `Move “${website.name}” into ${target!.info.env.name}?`,
      confirmLabel: 'Start moving',
      typeToConfirm: isProd ? target!.info.env.name : undefined,
      message: (
        <div className="space-y-2 text-[13px]">
          {isProd && <Notice tone="danger" title="PRODUCTION target">{target!.info.env.url}. Existing records with the same ids {options.existing === 'update' ? 'will be updated' : 'will be left as they are'}.</Notice>}
          <p><b>{source!.info.env.name}</b> <ArrowRight className="inline size-3.5" /> <b>{target!.info.env.name}</b> · {MODEL_LABEL[model]} · about {total.toLocaleString()} records in {pickedDefs.length} tables{options.fileContents && pickedDefs.some((d) => d.hasFileContent) ? ', plus web file contents' : ''}.</p>
          {!!pre?.empty && <Notice tone={options.fillEmpty ? 'info' : 'warning'} title={`${pre.empty.toLocaleString()} empty records in the target`}>An earlier import left these ids in the target with no name, type or website. {options.fillEmpty ? 'They will be filled from the source.' : 'They cannot be moved while “Fill empty records left by an earlier import” is off in Options.'}</Notice>}
          {!!pre?.tooLong.length && <Notice tone="warning" title={`${pre.tooLong.length} name(s) are too long and will fail`}>{pre.tooLong.slice(0, 5).map((x, i) => <div key={i} className="break-words text-xs">{x.table}: {x.name} ({x.name.length} of {x.max})</div>)}{pre.tooLong.length > 5 && <div className="text-xs">…and {pre.tooLong.length - 5} more</div>}</Notice>}
          {preError && <Notice tone="warning" title="The check before the move did not finish">{preError}</Notice>}
          <p className="text-xs text-muted-foreground">Records keep their ids. Nothing is deleted from the target. You can pause or stop at any time; what has been moved stays moved.</p>
        </div>
      ),
    });
    if (!ok) return;

    const controller = new RunController();
    controllerRef.current = controller;
    liveRef.current = new Map();
    setLive([]); setReport(null); setExtra([]); setRunning(true); setPaused(false); setStep('run');
    const notes: string[] = [];
    let scope: MoveScope = {};
    try {
      setPhase('Preparing tables…');
      const plan = await PortalMover.buildPlan(sourceClient, model as PortalModel, websiteId, website.name, pickedDefs, options, activeDates, (d, t, l) => setPhase(l ? `Reading definition of ${l} (${d + 1}/${t})…` : 'Starting…'));
      // Records the user unticked after fetching are filtered out of what the engine reads.
      const allowed = new Map<string, Set<string>>();
      for (const d of pickedDefs) {
        const f = fetched[d.suffix];
        if (typeof f === 'object' && excluded[d.suffix]?.size) allowed.set(d.suffix, new Set(f.rows.filter((r) => !excluded[d.suffix].has(r.id)).map((r) => r.id)));
      }
      scope = { dates: activeDates, allowed };
      const infoCache = new Map<string, Map<string, AttributeInfo>>();
      const infosOf = async (t: TableConfig) => {
        if (!infoCache.has(t.logicalName)) infoCache.set(t.logicalName, new Map((await MigrationMetadata.attributes(sourceClient, t.logicalName)).map((a) => [a.logicalName, a])));
        return infoCache.get(t.logicalName)!;
      };
      const base = sourceRecords(sourceClient, infosOf);
      const records = async function* (t: TableConfig, ctx: { signal: AbortSignal }): AsyncIterable<MigrationRecord[]> {
        const keep = allowed.get(t.logicalName.slice(model.length + 1));
        for await (const page of base(t, ctx)) yield keep ? page.filter((r) => keep.has(r.id.toLowerCase())) : page;
      };
      const engine = new MigrationEngine({
        plan, target: targetClient, source: sourceClient, controller, records,
        ...PortalMover.engineOptions(sourceClient, targetClient, model, pickedDefs, options, controller.signal),
        events: { onTable: (s) => { liveRef.current.set(s.table, s); scheduleFlush(); }, onPhase: setPhase },
      });
      const r = await engine.run();
      setLive(Array.from(liveRef.current.values()));
      setReport(r);
      // These steps run after the records; one that stops is reported with the rest instead of hiding the results.
      const stopped = (name: string, e: unknown) => { if (!controller.cancelled) r.logs.push({ at: new Date().toISOString(), table: '', sourceId: '', name, operation: 'table', status: 'failed', errorMessage: (e as Error).message }); };

      if (!controller.cancelled && options.fileContents && pickedDefs.some((d) => d.hasFileContent)) {
        setPhase('Copying web file contents…');
        try {
          const f = await PortalMover.copyFileContents(sourceClient, targetClient, model as PortalModel, websiteId, controller, (d, t) => setPhase(`Copying web file contents ${d}/${t}…`), scope);
          r.logs.push(...f.failed);
          notes.push(`Web file contents: ${f.copied} copied (${f.storage === 'filecolumn' ? 'file column' : 'attachments'})${f.failed.length ? `, ${f.failed.length} failed (listed below)` : ''}.`);
        } catch (e) {
          stopped('Web file contents', e);
        }
      }
      if (!controller.cancelled && options.associations) {
        try {
          const a = await PortalMover.copyAssociations(sourceClient, targetClient, model as PortalModel, websiteId, pickedDefs, controller, (m) => setPhase(m), scope);
          r.logs.push(...a.failed);
          notes.push(`Links between records (${a.relationships} relationships): ${a.linked} created, ${a.alreadyLinked} already present${a.failed.length ? `, ${a.failed.length} failed (listed below)` : ''}.`);
        } catch (e) {
          stopped('Links between records', e);
        }
      }
      setExtra(notes);
      setReport({ ...r });
      const failed = problemLogs(r).length;
      notify({ tone: failed ? 'warning' : 'success', title: controller.cancelled ? 'Move stopped' : 'Move finished', message: `${r.tables.reduce((n, t) => n + t.created, 0)} created · ${r.tables.reduce((n, t) => n + t.updated, 0)} updated · ${failed} problem(s)` });
    } catch (e) {
      notifyError('The move failed', e);
    } finally {
      setRunning(false); setPhase(''); controllerRef.current = null;
      // The temporary connections existed only for this deployment.
      if (disconnectAfter) {
        for (const s of [source, target]) if (s?.temp) await TempConnectionClient.clear(s.temp.state.id);
        if (source?.temp) setSource(null);
        if (target?.temp) setTarget(null);
        if (source?.temp || target?.temp) notify({ tone: 'info', title: 'Temporary connection ended', message: 'Its sign-in was discarded after the deployment.' });
      }
    }
  };

  const clearConnections = () => { setSource(null); setTarget(null); setModels(null); setTables(null); };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Truck className="size-5" />} title="Power Pages Site Transfer" subtitle="Move a website’s templates, pages, files, snippets, settings, forms and security between environments. Works with both the classic (adx_) and enhanced (mspp_) data models." />
      <div className="flex gap-1 border-b border-border px-4 py-2">
        {STEPS.map((s) => (
          <Button key={s.id} size="sm" variant={step === s.id ? 'default' : 'outline'} disabled={running || (s.id !== 'connect' && !connected) || (s.id === 'run' && !live.length && !report)} onClick={() => setStep(s.id)}>{s.label}</Button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {step === 'connect' && (
          <div className="space-y-3">
            <div className="grid gap-3 lg:grid-cols-2">
              <ConnectionSide role="Source" side={source} onSide={setSource} environments={environments} allowActive activeEnv={activeEnv ?? undefined} />
              <ConnectionSide role="Target" side={target} onSide={setTarget} environments={environments} activeEnv={activeEnv ?? undefined} />
            </div>
            {sameEnv && <Notice tone="warning" title="Source and target are the same environment">Moving a website onto itself does nothing useful. Choose a different target.</Notice>}
            <Notice tone="info" title="Connection strings">
              A connection string (client id + secret, or user name + password) creates a temporary sign-in just for this tool. It does not use or change the browser’s own session, supports MFA through a code sign-in, and is discarded when you finish, close this tab or reload the extension.
            </Notice>
            <div className="flex items-center gap-2">
              <Button disabled={!connected || sameEnv} onClick={() => setStep('select')}>Continue <ArrowRight /></Button>
              {(source || target) && <Button variant="ghost" onClick={clearConnections}>Reset connections</Button>}
            </div>
          </div>
        )}

        {step === 'select' && (
          <div className="flex h-[calc(100vh-13rem)] min-h-[30rem] flex-col gap-3">
            {loadingSel && <LoadingState label="Checking both environments…" />}
            {selError && <Notice tone="danger" title="Cannot continue">{selError}</Notice>}
            {models?.length ? (
              <>
                {/* 1 · what site, and which dates */}
                <Card className="flex flex-wrap items-end gap-3 p-3">
                  <Field label="Website"><Select value={`${model}:${websiteId}`} onChange={(e) => { const [m, ...r] = e.target.value.split(':'); setModel(m as PortalModel); setWebsiteId(r.join(':')); }} className="w-64" aria-label="Website">{websites.map((w) => <option key={w.id} value={`${model}:${w.id}`}>{w.name}</option>)}{!websites.length && <option value="">No websites</option>}</Select></Field>
                  {models.length > 1 && <Field label="Data model"><Select value={model} onChange={(e) => setModel(e.target.value as PortalModel)} className="w-56" aria-label="Data model">{models.map((m) => <option key={m} value={m}>{MODEL_LABEL[m]}</option>)}</Select></Field>}
                  <div className="h-8 w-px bg-border" />
                  <Field label="Filter by"><Select value={dates.field} onChange={(e) => setDates({ ...dates, field: e.target.value as DateFilter['field'] })} className="w-36" aria-label="Date field"><option value="modifiedon">Modified on</option><option value="createdon">Created on</option></Select></Field>
                  <Field label="From"><DatePicker value={dates.from ?? ''} onChange={(v) => setDates({ ...dates, from: v || undefined })} ariaLabel="From date" className="w-44" /></Field>
                  <Field label="To"><DatePicker value={dates.to ?? ''} onChange={(v) => setDates({ ...dates, to: v || undefined })} ariaLabel="To date" className="w-44" /></Field>
                  <Button size="sm" disabled={fetching || !pickedDefs.length} onClick={() => void fetchRecords()}>{fetching ? <Loader2 className="animate-spin" /> : <RefreshCw />} Fetch records</Button>
                  {hasDateFilter(dates) && <Button size="sm" variant="ghost" onClick={() => setDates({ field: dates.field })}>Clear dates</Button>}
                  <span className="ml-auto flex gap-1"><Button size="xs" variant="outline" onClick={() => setGroup('all', true)}>Select all tables</Button><Button size="xs" variant="outline" onClick={() => setGroup('all', false)}>None</Button></span>
                  {fetchProgress && (
                    <div className="w-full" role="progressbar" aria-valuenow={fetchProgress.done} aria-valuemax={fetchProgress.total}>
                      <div className="mb-1 flex justify-between text-xs text-muted-foreground"><span>Fetching {fetchProgress.label}…</span><span>{fetchProgress.done + 1} of {fetchProgress.total}</span></div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-secondary"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${Math.round(((fetchProgress.done + 0.5) / fetchProgress.total) * 100)}%` }} /></div>
                    </div>
                  )}
                  {(() => { const n = Object.entries(fetched).filter(([, v]) => typeof v === 'object' && v.note).map(([k, v]) => `${k}: ${(v as { note?: string }).note}`); return n.length ? <Notice tone="warning" className="w-full" title="Some tables cannot be filtered by that date column">{n.slice(0, 4).map((x) => <div key={x} className="text-xs">{x}</div>)}{n.length > 4 && <div className="text-xs">…and {n.length - 4} more</div>}</Notice> : null; })()}
                </Card>

                {/* 2 · tables (left) and their records (right) */}
                {!tables ? <LoadingState label="Reading portal tables…" /> : (
                  <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[22rem_1fr]">
                    <Card className="flex min-h-0 flex-col overflow-hidden">
                      <div className="border-b border-border px-3 py-2 text-[13px] font-semibold">Tables <span className="font-normal text-muted-foreground">· tick what to move, click one to see its records</span></div>
                      <div className="min-h-0 flex-1 overflow-auto" data-testid="table-list">
                        {(Object.keys(GROUP_LABEL) as MoverGroup[]).map((g) => {
                          const list = tables.filter((t) => t.def.group === g);
                          if (!list.length) return null;
                          const usable = list.filter((t) => !t.reason);
                          const allOn = usable.length > 0 && usable.every((t) => picked.has(t.def.suffix));
                          return (
                            <div key={g}>
                              <div className="sticky top-0 z-10 flex items-center bg-panel px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                {GROUP_LABEL[g]}
                                <button className="ml-auto normal-case text-primary hover:underline" onClick={() => setGroup(g, !allOn)}>{allOn ? 'Clear' : 'Select all'}</button>
                              </div>
                              {list.map((t) => {
                                const c = counts[t.def.suffix];
                                const kept = keptCount(t.def.suffix);
                                const isActive = active === t.def.suffix;
                                return (
                                  <div key={t.def.suffix} className={cn('flex items-center gap-2 border-l-2 px-3 py-1.5 text-[13px]', isActive ? 'border-primary bg-secondary' : 'border-transparent hover:bg-secondary/60', t.reason && 'opacity-60')}>
                                    <input type="checkbox" aria-label={`Move ${t.def.label}`} className="accent-[hsl(var(--primary))]" disabled={!!t.reason} checked={picked.has(t.def.suffix)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(t.def.suffix); else n.delete(t.def.suffix); return n; })} />
                                    <button className="min-w-0 flex-1 truncate text-left disabled:cursor-not-allowed" disabled={!!t.reason} title={t.reason} onClick={() => { setActive(t.def.suffix); setRecFilter({}); if (!fetched[t.def.suffix] && !fetching) void fetchOne(t.def.suffix); }}>{t.def.label}</button>
                                    <span className="shrink-0 font-mono text-xs text-muted-foreground" title={t.reason ?? fetchErrors[t.def.suffix]}>
                                      {t.reason ? 'n/a' : fetched[t.def.suffix] === 'error' ? 'failed' : kept !== undefined ? `${kept}/${(fetched[t.def.suffix] as { rows: unknown[] }).rows.length}` : c === undefined ? <Loader2 className="size-3 animate-spin" /> : c === 'error' ? '—' : fmt(c.count, c.capped)}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    </Card>

                    <Card className="flex min-h-0 flex-col overflow-hidden" data-testid="record-list">
                      {(() => {
                        const def = available.find((t) => t.def.suffix === active)?.def;
                        const f = fetched[active];
                        if (!def) return <EmptyState title="Select a table" message="Its records appear here, so you can untick the ones you do not want to move." />;
                        if (f === 'error') return <div className="p-4"><Notice tone="danger" title={`Could not read ${def.label}`}>{fetchErrors[active]}<div className="mt-2"><Button size="xs" variant="outline" onClick={() => void fetchOne(active)}>Try again</Button></div></Notice></div>;
                        if (!f) return <LoadingState label={`Fetching ${def.label}…`} className="h-full" />;
                        const rows = filterRecords(f.rows, recFilter);
                        const filtered = rows.length !== f.rows.length;
                        const parents = parentLabels(def);
                        const span = 4 + parents.length;
                        const tick = (on: boolean) => { const n = new Set(excluded[active] ?? []); for (const r of rows) { if (on) n.delete(r.id); else n.add(r.id); } setExcluded({ ...excluded, [active]: n }); };
                        const filterCell = (label: string, value: string | undefined, set: (v: string) => void) => <th className="px-2 pb-1.5 font-normal"><Input value={value ?? ''} onChange={(e) => set(e.target.value)} placeholder="Filter" className="h-6 min-w-20 text-xs" aria-label={`Filter ${label}`} /></th>;
                        const ex = excluded[active] ?? new Set<string>();
                        return (
                          <>
                            <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
                              <span className="text-[13px] font-semibold">{def.label}</span>
                              <Badge variant="secondary">{f.rows.length - ex.size} of {f.rows.length} kept</Badge>
                              {f.truncated && <span className="text-xs text-warning">first 5,000 shown</span>}
                              {f.note && <span className="text-xs text-warning">{f.note}</span>}
                              {filtered && <span className="text-xs text-muted-foreground">{rows.length} shown</span>}
                              <Input value={recFilter.any ?? ''} onChange={(e) => setRecFilter({ ...recFilter, any: e.target.value })} placeholder="Search all columns" className="ml-auto h-7 w-44" aria-label="Search records" />
                              <Button size="xs" variant="outline" onClick={() => tick(true)}>{filtered ? 'Keep shown' : 'Keep all'}</Button>
                              <Button size="xs" variant="outline" onClick={() => tick(false)}>{filtered ? 'Untick shown' : 'Keep none'}</Button>
                            </div>
                            <div className="min-h-0 flex-1 overflow-auto">
                              <table className="w-full text-[12px]">
                                <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
                                  <tr><th className="w-8 px-3 py-1.5" /><th className="px-2">Name</th>{parents.map((p) => <th key={p} className="px-2">{p}</th>)}<th className="px-2">Created</th><th className="px-2">Modified</th></tr>
                                  <tr>
                                    <th />
                                    {filterCell('Name', recFilter.name, (v) => setRecFilter({ ...recFilter, name: v }))}
                                    {parents.map((p, i) => <React.Fragment key={p}>{filterCell(p, recFilter.parents?.[i], (v) => setRecFilter({ ...recFilter, parents: parents.map((_, k) => (k === i ? v : recFilter.parents?.[k] ?? '')) }))}</React.Fragment>)}
                                    {filterCell('Created', recFilter.createdon, (v) => setRecFilter({ ...recFilter, createdon: v }))}
                                    {filterCell('Modified', recFilter.modifiedon, (v) => setRecFilter({ ...recFilter, modifiedon: v }))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {rows.slice(0, 500).map((r) => (
                                    <tr key={r.id} className="border-t border-border/50 hover:bg-secondary/50">
                                      <td className="px-3 py-1"><input type="checkbox" aria-label={`Keep ${r.name}`} className="accent-[hsl(var(--primary))]" checked={!ex.has(r.id)} onChange={(e) => toggleRecord(active, r.id, e.target.checked)} /></td>
                                      <td className="px-2">{r.name}</td>
                                      {parents.map((p, i) => <td key={p} className="px-2">{r.parents?.[i] || <span className="text-muted-foreground">—</span>}</td>)}
                                      <td className="px-2 font-mono text-muted-foreground">{r.createdon?.slice(0, 10) ?? ''}</td>
                                      <td className="px-2 font-mono text-muted-foreground">{r.modifiedon?.slice(0, 10) ?? ''}</td>
                                    </tr>
                                  ))}
                                  {!rows.length && <tr><td colSpan={span} className="p-6 text-center text-xs text-muted-foreground">{f.rows.length ? 'Nothing matches the filters.' : `No records${hasDateFilter(dates) ? ' in this date range' : ''}.`}</td></tr>}
                                </tbody>
                              </table>
                              {rows.length > 500 && <div className="p-2 text-center text-xs text-muted-foreground">Showing 500 of {rows.length}. Search to narrow.</div>}
                            </div>
                          </>
                        );
                      })()}
                    </Card>
                  </div>
                )}

                {/* 3 · options and go */}
                <Card className="flex flex-wrap items-center gap-3 p-3">
                  <details className="relative">
                    <summary className="cursor-pointer rounded-md border border-border px-2.5 py-1.5 text-[13px]">Options</summary>
                    <div className="absolute bottom-full z-20 mb-1 w-[26rem] space-y-1.5 rounded-md border border-border bg-panel p-3 shadow-xl">
                      <Checkbox checked={options.existing === 'update'} onChange={(v) => setOptions({ ...options, existing: v ? 'update' : 'skip' })} label="Update records that already exist in the target" />
                      <Checkbox checked={options.fileContents} onChange={(v) => setOptions({ ...options, fileContents: v })} label="Move web file contents" />
                      <Checkbox checked={options.associations} onChange={(v) => setOptions({ ...options, associations: v })} label="Re-create links between records (web roles ↔ permissions ↔ rules)" />
                      <Checkbox checked={options.applyState} onChange={(v) => setOptions({ ...options, applyState: v })} label="Keep inactive records inactive" />
                      <Checkbox checked={options.bypassCustomLogic} onChange={(v) => setOptions({ ...options, bypassCustomLogic: v })} label="Bypass custom plug-ins and flows (needs the privilege)" />
                      {model === 'mspp' && <Checkbox checked={options.fillEmpty} onChange={(v) => setOptions({ ...options, fillEmpty: v })} label="Fill empty records left by an earlier import" />}
                      {(source?.temp || target?.temp) && <Checkbox checked={disconnectAfter} onChange={setDisconnectAfter} label="End the temporary connection(s) when finished" />}
                    </div>
                  </details>
                  <span className="text-[13px] text-muted-foreground"><b className="text-foreground">{pickedDefs.length}</b> tables · about <b className="text-foreground">{total.toLocaleString()}</b> records</span>
                  <Button className="ml-auto" disabled={!pickedDefs.length || !website || running || checking || sameEnv} onClick={() => void run()}>{checking ? <Loader2 className="animate-spin" /> : <Play />} {checking ? 'Checking…' : 'Move'} {total ? `~${total.toLocaleString()} records` : ''}</Button>
                </Card>
              </>
            ) : !loadingSel && !selError ? <EmptyState title="Connect both environments first" /> : null}
          </div>
        )}

        {step === 'run' && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              {running ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4 text-muted-foreground" />}
              <span className="text-[13px]">{running ? phase || 'Working…' : report ? 'Finished' : 'Not started'}</span>
              {running && (
                <span className="ml-auto flex gap-1">
                  {paused ? <Button size="sm" variant="outline" onClick={() => { controllerRef.current?.resume(); setPaused(false); }}><Play /> Resume</Button> : <Button size="sm" variant="outline" onClick={() => { controllerRef.current?.pause(); setPaused(true); }}><Pause /> Pause</Button>}
                  <Button size="sm" variant="destructive" onClick={() => controllerRef.current?.cancel()}><Square /> Stop</Button>
                </span>
              )}
              {!running && report && (
                <span className="ml-auto flex gap-1">
                  <Button size="sm" variant="outline" onClick={() => downloadText(`portal-move-${timestampForFile()}.csv`, moveCsv(report), 'text/csv;charset=utf-8', true)}><Download /> Log (CSV)</Button>
                  <Button size="sm" variant="outline" onClick={() => setStep('select')}>Back</Button>
                </span>
              )}
            </div>
            <Card className="overflow-auto">
              <table className="w-full text-[13px]">
                <thead className="bg-panel text-left text-xs text-muted-foreground"><tr><th className="px-3 py-1.5">Table</th><th className="px-2">Status</th><th className="px-2 text-right">Read</th><th className="px-2 text-right">Created</th><th className="px-2 text-right">Updated</th><th className="px-2 text-right">Skipped</th><th className="px-2 text-right">Failed</th></tr></thead>
                <tbody>
                  {live.sort((a, b) => pickedOrder(pickedDefs, a.table) - pickedOrder(pickedDefs, b.table)).map((t) => (
                    <tr key={t.table} className="border-t border-border/50">
                      <td className="px-3 py-1 font-mono text-xs">{t.table}</td>
                      <td className="px-2"><Badge variant={t.status === 'completed' ? 'success' : t.status === 'running' ? 'outline' : t.status.includes('error') || t.status === 'failed' ? 'destructive' : 'secondary'}>{t.status}</Badge></td>
                      <td className="px-2 text-right font-mono">{t.retrieved}</td><td className="px-2 text-right font-mono">{t.created}</td><td className="px-2 text-right font-mono">{t.updated}</td><td className="px-2 text-right font-mono">{t.skipped}</td><td className={cn('px-2 text-right font-mono', t.failed && 'text-destructive')}>{t.failed}</td>
                    </tr>
                  ))}
                  {!live.length && <tr><td colSpan={7} className="p-4 text-center text-xs text-muted-foreground">Waiting for the first table…</td></tr>}
                </tbody>
              </table>
            </Card>
            {extra.map((x) => <Notice key={x} tone="info">{x}</Notice>)}
            {report && <MoveProblemList report={report} />}
          </div>
        )}
      </div>
      {dialog}
    </div>
  );
}

const pickedOrder = (defs: { suffix: string }[], table: string) => {
  const i = defs.findIndex((d) => table.endsWith(`_${d.suffix}`));
  return i < 0 ? 999 : i;
};

/** Problems grouped by cause: what happened, what to do, and which records. */
export function MoveProblemList({ report }: { report: MigrationReport }) {
  const problems = moveProblems(report);
  if (!problems.length) return null;
  const n = problems.reduce((sum, p) => sum + p.logs.length, 0);
  return (
    <Card className="space-y-3 p-3" data-testid="move-problems">
      <div className="text-[13px] font-semibold">{n.toLocaleString()} problem(s), {problems.length} cause(s)</div>
      {problems.map((p) => (
        <Notice key={p.key} tone={p.followUp ? 'info' : 'warning'} title={`${p.title} (${p.logs.length})`}>
          <div className="text-xs">{p.fix}</div>
          <details className="mt-1 text-xs">
            <summary className="cursor-pointer">Show records</summary>
            {p.logs.slice(0, 50).map((l, i) => <div key={i} className="break-words">{l.table && <code>{l.table} </code>}{l.name ?? l.sourceId}: {l.errorMessage}</div>)}
            {p.logs.length > 50 && <div>…and {p.logs.length - 50} more in the log</div>}
          </details>
        </Notice>
      ))}
      <div className="text-xs text-muted-foreground">The log lists every record with its cause. Running the move again updates what already moved; it does not duplicate it.</div>
    </Card>
  );
}
