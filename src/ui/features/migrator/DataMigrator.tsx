import * as React from 'react';
import { matchesQuery } from '../../../shared/utils/search';
import {
  ArrowDown, ArrowRightLeft, ArrowUp, CheckCircle2, Download, FileJson, GripVertical, Loader2, Pause, Play, Plug, RefreshCw, RotateCcw, Square, Trash2, Unplug, XCircle,
} from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync } from '../../hooks/useEnv';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import { ExportService } from '../../../shared/services/ExportService';
import { MetadataService } from '../../../shared/services/MetadataService';
import { analyzeDependencies } from '../../../shared/services/migration/DependencyService';
import { arrayRecords, failedRecords, MigrationEngine, RunController } from '../../../shared/services/migration/MigrationEngine';
import {
  applyOrder, createTableConfig, DraftService, exportPlanTemplate, exportWithRecords, failedRecordsFile, moveTable, newPlan, planFromFile, previewTable,
  reportCsv, reportJson, resequence, summaryCsv, type TablePreview,
} from '../../../shared/services/migration/MigrationPlanService';
import { validateMigrationFile, type FileValidation } from '../../../shared/services/migration/MigrationSchema';
import { TargetConnectionService, temporaryEnvironment, type ConnectionInfo } from '../../../shared/services/migration/TargetConnectionService';
import type { MigrationPlan, MigrationRecord, MigrationReport, RecordLog, TableConfig, TableRunSummary } from '../../../shared/services/migration/types';
import type { DataverseEnvironment } from '../../../shared/types/environment';
import { downloadBlob, readFileAsText, timestampForFile } from '../../../shared/utils/browser';
import { labelText } from '../../../shared/utils/format';
import { Badge, Button, Card, Checkbox, Field, Input, Select } from '../../components/ui/primitives';
import { EmptyState, ErrorState, KeyValueGrid, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { EnvTypeBadge } from '../../components/EnvironmentWidgets';
import { DataTable } from '../../components/DataTable';
import { useConfirm } from '../../components/Dialog';
import { FileDrop } from '../../components/FileDrop';
import { cn } from '../../lib/cn';
import { TempConnectionPanel, type TempConnectionHandle } from '../../components/TempConnectionPanel';
import { TempConnectionClient } from '../../../shared/services/connection/TempConnectionClient';
import { AttributesStep, FiltersStep, IdentityStep, LookupsStep } from './TableSteps';

type StepId = 'connections' | 'mode' | 'tables' | 'attributes' | 'filters' | 'lookups' | 'identity' | 'sequence' | 'preview' | 'execute' | 'results';
const STEPS: { id: StepId; title: string; perTable?: boolean }[] = [
  { id: 'connections', title: 'Source & target' },
  { id: 'mode', title: 'Migration mode' },
  { id: 'tables', title: 'Tables' },
  { id: 'attributes', title: 'Attributes', perTable: true },
  { id: 'filters', title: 'Filters / FetchXML', perTable: true },
  { id: 'lookups', title: 'Lookup mapping', perTable: true },
  { id: 'identity', title: 'GUID strategy', perTable: true },
  { id: 'sequence', title: 'Sequence', },
  { id: 'preview', title: 'Preview & validation' },
  { id: 'execute', title: 'Execution' },
  { id: 'results', title: 'Results & reports' },
];

const MODE_INFO = {
  direct: { title: 'Direct migration', text: 'Read from the source environment and create/update records in the target environment.' },
  export: { title: 'Export to JSON', text: 'Export each table’s records (own columns + FetchXML) with source GUIDs and lookup references into a versioned JSON file.' },
  import: { title: 'Import from JSON', text: 'Load a previously exported file and import it into the target. The original source does not need to be connected.' },
} as const;

const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'destructive' | 'secondary' | 'cyan' | 'outline'> = {
  pending: 'secondary', running: 'cyan', paused: 'warning', completed: 'success', 'completed-with-errors': 'warning', failed: 'destructive', cancelled: 'outline', skipped: 'outline',
};

function ConnectionCard({ role, info, onValidate, onDisconnect, children }: { role: 'Source' | 'Target'; info: ConnectionInfo | null; onValidate?: () => void; onDisconnect?: () => void; children?: React.ReactNode }) {
  return (
    <Card className="space-y-2 p-3">
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">{role}</span>
        {info && <EnvTypeBadge type={info.env.type} color={info.env.color} />}
        {info?.status === 'connected' && <Badge variant="success">Connected</Badge>}
        {info?.status === 'error' && <Badge variant="destructive">Error</Badge>}
        {info?.status === 'checking' && <Loader2 className="size-3.5 animate-spin" />}
        {info?.temporary && <Badge variant="outline">Temporary</Badge>}
        <div className="ml-auto flex gap-1">
          {info && onValidate && <Button size="xs" variant="outline" onClick={onValidate}><RefreshCw /> Validate</Button>}
          {info && onDisconnect && <Button size="xs" variant="ghost" onClick={onDisconnect}><Unplug /> Disconnect</Button>}
        </div>
      </div>
      {info ? (
        <KeyValueGrid
          items={[
            ['Environment', info.organizationName ?? info.env.name],
            ['URL', <code key="u" className="text-xs">{info.env.url}</code>],
            ...(info.userName ? ([['Signed in as', info.userName]] as [React.ReactNode, React.ReactNode][]) : []),
            ...(info.version ? ([['Version', info.version]] as [React.ReactNode, React.ReactNode][]) : []),
            ...(info.error ? ([['Error', <span key="e" className="text-destructive">{info.error}</span>]] as [React.ReactNode, React.ReactNode][]) : []),
          ]}
        />
      ) : <div className="text-[13px] text-muted-foreground">Not connected.</div>}
      {info?.status === 'error' && info.hint && <div className="text-xs text-muted-foreground">{info.hint}</div>}
      {children}
    </Card>
  );
}

export default function DataMigrator(_: FeatureProps) {
  const activeEnv = useActiveEnv();
  const environments = useAppStore((s) => s.environments);
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const { confirm, dialog } = useConfirm();

  const [step, setStep] = React.useState<StepId>('connections');
  const [plan, setPlanState] = React.useState<MigrationPlan>(() => newPlan());
  const [draftLoaded, setDraftLoaded] = React.useState(false);
  const [source, setSource] = React.useState<ConnectionInfo | null>(null);
  const [target, setTarget] = React.useState<ConnectionInfo | null>(null);
  const [targetUrl, setTargetUrl] = React.useState('');
  // Temporary connection-string connections (memory only; see TempConnectionPanel).
  const [sourceTemp, setSourceTemp] = React.useState<TempConnectionHandle | null>(null);
  const [targetTemp, setTargetTemp] = React.useState<TempConnectionHandle | null>(null);
  const [endTempAfter, setEndTempAfter] = React.useState(true);
  const [current, setCurrent] = React.useState<string>('');
  const [fileInfo, setFileInfo] = React.useState<{ name: string; validation: FileValidation } | null>(null);
  const [fileRecords, setFileRecords] = React.useState<Map<string, MigrationRecord[]> | null>(null);

  React.useEffect(() => {
    const drop = () => { for (const h of [sourceTemp, targetTemp]) if (h) void TempConnectionClient.clear(h.state.id); };
    window.addEventListener('pagehide', drop);
    return () => window.removeEventListener('pagehide', drop);
  }, [sourceTemp, targetTemp]);

  const sourceClient = React.useMemo<DataverseClient | null>(() => (source ? TargetConnectionService.client(source.env) : null), [source]);
  const targetClient = React.useMemo<DataverseClient | null>(() => (target ? TargetConnectionService.client(target.env) : null), [target]);
  const metaClient = plan.mode === 'import' ? targetClient : sourceClient;

  // ---- draft persistence (configuration only)
  React.useEffect(() => {
    void DraftService.load().then((d) => {
      if (d && d.tables) setPlanState({ ...d, tables: d.tables.map((t) => ({ ...t, status: 'pending' })) });
      setDraftLoaded(true);
    });
  }, []);
  React.useEffect(() => {
    if (!draftLoaded) return;
    const h = setTimeout(() => void DraftService.save(plan), 600);
    return () => clearTimeout(h);
  }, [plan, draftLoaded]);
  const setPlan = React.useCallback((p: MigrationPlan | ((p: MigrationPlan) => MigrationPlan)) => setPlanState((prev) => ({ ...(typeof p === 'function' ? p(prev) : p), modifiedOn: new Date().toISOString() })), []);

  // ---- source = the currently connected environment
  const validateConn = React.useCallback(async (env: DataverseEnvironment, temporary: boolean, setter: (c: ConnectionInfo | null) => void) => {
    setter({ env, status: 'checking', temporary });
    setter(await TargetConnectionService.validate(env, temporary));
  }, []);
  React.useEffect(() => {
    if (sourceTemp) return; // a connection-string source replaces the active environment
    if (activeEnv && (!source || source.env.id !== activeEnv.id)) void validateConn(activeEnv, false, setSource);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEnv?.id]);

  const sorted = React.useMemo(() => [...plan.tables].sort((a, b) => a.sequence - b.sequence), [plan.tables]);
  const table = sorted.find((t) => t.logicalName === current) ?? sorted[0];
  const updateTable = (name: string, patch: Partial<TableConfig>) => setPlan((p) => ({ ...p, tables: p.tables.map((t) => (t.logicalName === name ? { ...t, ...patch } : t)) }));
  const deps = React.useMemo(() => analyzeDependencies(plan.tables), [plan.tables]);

  // ---- run state
  const [running, setRunning] = React.useState(false);
  const [paused, setPaused] = React.useState(false);
  const [phase, setPhase] = React.useState('');
  const [live, setLive] = React.useState<TableRunSummary[]>([]);
  const [report, setReport] = React.useState<MigrationReport | null>(null);
  const [exportProgress, setExportProgress] = React.useState<string>('');
  const controllerRef = React.useRef<RunController | null>(null);
  const engineRef = React.useRef<MigrationEngine | null>(null);

  if (!activeEnv) return <EmptyState title="No environment selected" message="The Data Migrator uses the active environment as the source. Select or detect one first." />;

  const needSource = plan.mode !== 'import';
  const needTarget = plan.mode !== 'export';
  const connectionsOk = (!needSource || source?.status === 'connected') && (!needTarget || target?.status === 'connected');

  // ---------------------------------------------------------------- actions
  const connectTarget = async (env: DataverseEnvironment, temporary: boolean) => {
    if (source && env.id === source.env.id && plan.mode === 'direct') notify({ tone: 'warning', title: 'Target equals source', message: 'Source and target are the same environment. Records would be written back into the source.' });
    await validateConn(env, temporary, setTarget);
  };

  const addTables = async (names: string[]) => {
    if (!metaClient) return;
    let seq = plan.tables.length;
    const added: TableConfig[] = [];
    for (const n of names) {
      if (plan.tables.some((t) => t.logicalName === n)) continue;
      try {
        added.push(await createTableConfig(metaClient, n, ++seq));
      } catch (e) {
        notifyError(`Could not add ${n}`, e);
      }
    }
    if (added.length) {
      setPlan((p) => ({ ...p, tables: resequence([...[...p.tables].sort((a, b) => a.sequence - b.sequence), ...added]) }));
      setCurrent((c) => c || added[0].logicalName);
    }
  };

  const loadFile = async (f: File) => {
    const validation = validateMigrationFile(await readFileAsText(f));
    setFileInfo({ name: f.name, validation });
    if (!validation.ok || !validation.file) {
      notify({ tone: 'error', title: 'Invalid migration file', message: validation.issues.filter((i) => i.severity === 'error').slice(0, 3).map((i) => `${i.path}: ${i.message}`).join('\n') });
      return;
    }
    const { plan: p, records } = planFromFile(validation.file, validation.stats?.hasRecords ? 'import' : plan.mode === 'import' ? 'direct' : plan.mode);
    setPlan(p);
    setFileRecords(validation.stats?.hasRecords ? records : null);
    setCurrent(p.tables[0]?.logicalName ?? '');
    notify({ tone: 'success', title: validation.stats?.hasRecords ? 'Migration file loaded' : 'Plan template loaded', message: `${validation.stats?.tables} table(s), ${validation.stats?.records} record(s).` });
  };

  const runEngine = async (opts: { dryRun?: boolean; onlyTables?: string[]; retry?: boolean; dryRunLimit?: number }) => {
    if (!targetClient && !opts.dryRun) return;
    const tgt = targetClient!;
    const controller = new RunController();
    controllerRef.current = controller;
    setRunning(true);
    setPaused(false);
    setPhase('Starting…');
    setLive([]);
    if (!opts.dryRun) setReport(null);
    let records = plan.mode === 'import' ? (fileRecords ? arrayRecords(fileRecords) : undefined) : undefined;
    if (opts.retry && report) records = arrayRecords(failedRecords(report));
    const engine = new MigrationEngine({
      plan,
      target: tgt,
      source: plan.mode === 'import' ? null : sourceClient,
      records,
      dryRun: opts.dryRun,
      dryRunLimit: opts.dryRunLimit,
      onlyTables: opts.retry && report ? Array.from(failedRecords(report).keys()) : opts.onlyTables,
      controller,
      idMap: opts.retry ? engineRef.current?.idMap : undefined,
      events: {
        onTable: (s) => setLive((prev) => [...prev.filter((x) => x.table !== s.table), s]),
        onPhase: setPhase,
      },
    });
    if (!opts.dryRun) engineRef.current = engine;
    try {
      const r = await engine.run();
      if (opts.dryRun) return r;
      setReport(r);
      setPlan((p) => ({ ...p, tables: p.tables.map((t) => ({ ...t, status: r.tables.find((x) => x.table === t.logicalName)?.status ?? t.status })) }));
      const failed = r.tables.reduce((n, t) => n + t.failed, 0);
      notify({ tone: failed ? 'warning' : 'success', title: controller.cancelled ? 'Migration cancelled' : 'Migration finished', message: `${r.tables.reduce((n, t) => n + t.created, 0)} created · ${r.tables.reduce((n, t) => n + t.updated, 0)} updated · ${failed} failed${controller.cancelReason ? ` — ${controller.cancelReason}` : ''}` });
      setStep('results');
      return r;
    } catch (e) {
      notifyError('Migration failed', e);
      return undefined;
    } finally {
      setRunning(false);
      setPhase('');
      controllerRef.current = null;
      if (!opts.dryRun && endTempAfter && (sourceTemp || targetTemp)) {
        for (const h of [sourceTemp, targetTemp]) if (h) await TempConnectionClient.clear(h.state.id);
        if (targetTemp) { setTargetTemp(null); setTarget(null); }
        if (sourceTemp) { setSourceTemp(null); setSource(null); }
        notify({ tone: 'info', title: 'Temporary connection ended', message: 'Its sign-in was discarded after the migration.' });
      }
    }
  };

  const execute = async (onlyTables?: string[]) => {
    if (!target || !targetClient) return;
    const tables = sorted.filter((t) => !t.skip && (!onlyTables || onlyTables.includes(t.logicalName)));
    const isProd = target.env.type === 'PROD';
    const ok = await confirm({
      title: onlyTables ? `Migrate ${onlyTables.join(', ')} into ${target.env.name}?` : `Run migration into ${target.env.name}?`,
      confirmLabel: 'Start migration',
      typeToConfirm: isProd ? target.env.name : undefined,
      message: (
        <div className="space-y-2">
          {isProd && <Notice tone="danger" title="PRODUCTION target">{target.env.url} — records will be created/updated in live data.</Notice>}
          <p>Source: <b>{plan.mode === 'import' ? fileInfo?.name ?? 'JSON file' : source?.env.name}</b> → Target: <b>{target.env.name}</b> <code className="text-xs">{target.env.url}</code></p>
          <ol className="ml-4 list-decimal text-xs">
            {tables.map((t) => <li key={t.logicalName}><code>{t.logicalName}</code> · {t.attributes.length} columns · {t.operation.identity}{t.operation.identity !== 'upsert' ? ` / existing: ${t.operation.onExisting}` : ''}</li>)}
          </ol>
          <p className="text-xs text-muted-foreground">{plan.options.failFast ? 'Fail-fast: the run stops at the first failure.' : 'Failures are logged and the run continues.'} {plan.options.stagedLookups ? 'Deferred lookups are set in a relink pass at the end.' : ''}</p>
        </div>
      ),
    });
    if (!ok) return;
    setStep('execute');
    await runEngine({ onlyTables });
  };

  const doExport = async (withRecords: boolean) => {
    if (!withRecords) {
      ExportService.text(`${plan.name.replace(/[^\w-]+/g, '_')}-plan-${timestampForFile()}.json`, exportPlanTemplate(plan, sourceClient), 'application/json');
      return;
    }
    if (!sourceClient) return;
    const controller = new AbortController();
    setRunning(true);
    try {
      const { parts, counts } = await exportWithRecords(sourceClient, plan, { signal: controller.signal, onProgress: (t, n) => setExportProgress(`${t}: ${n.toLocaleString()} record(s)…`) });
      downloadBlob(`${plan.name.replace(/[^\w-]+/g, '_')}-data-${timestampForFile()}.json`, new Blob(parts, { type: 'application/json' }));
      notify({ tone: 'success', title: 'Export complete', message: Object.entries(counts).map(([t, n]) => `${t}: ${n}`).join(' · ') });
    } catch (e) {
      notifyError('Export failed', e);
    } finally {
      setRunning(false);
      setExportProgress('');
    }
  };

  // ---------------------------------------------------------------- render helpers
  const tableTabs = (
    <div className="mb-3 flex flex-wrap gap-1">
      {sorted.map((t) => (
        <button key={t.logicalName} onClick={() => setCurrent(t.logicalName)} className={cn('rounded-md border px-2 py-1 text-xs', table?.logicalName === t.logicalName ? 'border-primary bg-primary/10' : 'border-border hover:bg-secondary', t.skip && 'opacity-50')}>
          {t.sequence}. {t.displayName} <code className="text-violet">{t.logicalName}</code>
        </button>
      ))}
    </div>
  );

  const stepBody = () => {
    switch (step) {
      case 'connections':
        return (
          <div className="grid gap-3 lg:grid-cols-2">
            <ConnectionCard role="Source" info={source} onValidate={() => source && void validateConn(source.env, source.temporary, setSource)}>
              {sourceTemp ? (
                <TempConnectionPanel label="Source" connected={sourceTemp} onConnected={() => undefined} onDisconnected={() => { setSourceTemp(null); if (activeEnv) void validateConn(activeEnv, false, setSource); }} />
              ) : (
                <div className="space-y-2">
                  <div className="text-xs text-muted-foreground">The source is the currently connected environment (change it with the environment selector in the header), or sign in to another one with a connection string.</div>
                  <details className="rounded-md border border-border p-2"><summary className="cursor-pointer text-xs font-medium">Use a connection string for the source</summary>
                    <div className="pt-2"><TempConnectionPanel label="Source" connected={null} onConnected={(h) => { setSourceTemp(h); void validateConn(h.env, true, setSource); }} /></div>
                  </details>
                </div>
              )}
            </ConnectionCard>
            <ConnectionCard role="Target" info={target} onValidate={() => target && void connectTarget(target.env, target.temporary)} onDisconnect={() => { if (targetTemp) void TempConnectionClient.clear(targetTemp.state.id); setTargetTemp(null); setTarget(null); }}>
              <div className="space-y-2 border-t border-border pt-2">
                {targetTemp ? (
                  <TempConnectionPanel label="Target" connected={targetTemp} onConnected={() => undefined} onDisconnected={() => { setTargetTemp(null); setTarget(null); }} />
                ) : (
                  <details className="rounded-md border border-border p-2"><summary className="cursor-pointer text-xs font-medium">Connect with a connection string (client id + secret, or user + password / MFA)</summary>
                    <div className="pt-2"><TempConnectionPanel label="Target" connected={null} onConnected={(h) => { setTargetTemp(h); void connectTarget(h.env, true); }} /></div>
                  </details>
                )}
                {(sourceTemp || targetTemp) && <Checkbox checked={endTempAfter} onChange={setEndTempAfter} label="End the temporary connection(s) when the migration finishes" />}
                <Field label="Saved environment">
                  <Select value="" onChange={(e) => { const env = environments.find((x) => x.id === e.target.value); if (env) void connectTarget(env, false); }}>
                    <option value="">— choose a saved environment —</option>
                    {environments.map((e) => <option key={e.id} value={e.id}>[{e.type}] {e.name} — {e.url.replace('https://', '')}</option>)}
                  </Select>
                </Field>
                <Field label="…or a temporary connection by URL" hint="Uses your browser session for that environment (open it in a tab and sign in). Nothing is saved; no token is stored.">
                  <div className="flex gap-2">
                    <Input value={targetUrl} onChange={(e) => setTargetUrl(e.target.value)} placeholder="https://contoso-uat.crm.dynamics.com" className="font-mono" />
                    <Button size="sm" variant="outline" disabled={!targetUrl} onClick={() => { try { TargetConnectionService.openSignInTab(temporaryEnvironment(targetUrl)); } catch (e) { notifyError('Invalid URL', e); } }}>Open & sign in</Button>
                    <Button size="sm" disabled={!targetUrl} onClick={() => { try { void connectTarget(temporaryEnvironment(targetUrl), true); } catch (e) { notifyError('Invalid URL', e); } }}><Plug /> Connect</Button>
                  </div>
                </Field>
              </div>
            </ConnectionCard>
            {!needTarget && <Notice tone="info" className="lg:col-span-2">Export mode only needs the source. A target is optional (used for validation).</Notice>}
            {!needSource && <Notice tone="info" className="lg:col-span-2">Import mode reads records from the JSON file; only the target is required.</Notice>}
          </div>
        );
      case 'mode':
        return (
          <div className="space-y-3">
            <Field label="Migration name"><Input value={plan.name} onChange={(e) => setPlan((p) => ({ ...p, name: e.target.value }))} className="max-w-md" /></Field>
            <div className="grid gap-2 lg:grid-cols-3">
              {(Object.keys(MODE_INFO) as (keyof typeof MODE_INFO)[]).map((m) => (
                <button key={m} onClick={() => setPlan((p) => ({ ...p, mode: m }))} className={cn('rounded-lg border p-3 text-left', plan.mode === m ? 'border-primary bg-primary/10' : 'border-border hover:bg-secondary')}>
                  <div className="font-semibold">{MODE_INFO[m].title}</div>
                  <div className="mt-1 text-xs text-muted-foreground">{MODE_INFO[m].text}</div>
                </button>
              ))}
            </div>
            <FileDrop tone="success" label="Migration file" accept={['.json']} title="Drop a data file or plan template here, or click to choose it" hint="JSON file (.json). It replaces the current plan."
              fileName={fileInfo?.name} fileHint={fileInfo ? `${!fileInfo.validation.ok ? 'Not a valid migration file, nothing was loaded' : fileRecords ? `Loaded · ${Array.from(fileRecords.values()).reduce((n, r) => n + r.length, 0)} records` : 'Loaded · configuration only'} · click to choose another file` : undefined} onFile={(f) => void loadFile(f)} />
            <Card className="flex flex-wrap items-center gap-2 p-3">
              <Button size="sm" variant="outline" disabled={!plan.tables.length} onClick={() => void doExport(false)}><FileJson /> Save plan template</Button>
              <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: 'Start a new, empty plan?', confirmLabel: 'New plan', message: 'The current configuration is discarded (save a plan template first if needed).' })) { setPlan(newPlan(plan.mode)); setFileRecords(null); setFileInfo(null); setReport(null); } }}>New plan</Button>
            </Card>
            {fileInfo && fileInfo.validation.issues.length > 0 && (
              <Card className="p-3">
                <div className="mb-1 text-xs font-medium text-muted-foreground">Validation report</div>
                <ul className="space-y-0.5 text-xs">
                  {fileInfo.validation.issues.map((i, n) => <li key={n} className={i.severity === 'error' ? 'text-destructive' : 'text-warning'}>{i.severity.toUpperCase()} {i.path}: {i.message}</li>)}
                </ul>
              </Card>
            )}
            {plan.mode === 'import' && !fileRecords && <Notice tone="warning">Import mode needs a data file. Load a JSON file exported with records.</Notice>}
          </div>
        );
      case 'tables':
        return <TablesStep plan={plan} client={metaClient} canAdd={plan.mode !== 'import'} onAdd={(n) => void addTables(n)} onRemove={(n) => setPlan((p) => ({ ...p, tables: resequence([...p.tables].sort((a, b) => a.sequence - b.sequence).filter((t) => t.logicalName !== n)) }))} onOpen={(n) => { setCurrent(n); setStep('attributes'); }} fileRecords={fileRecords} />;
      case 'attributes':
      case 'filters':
      case 'lookups':
      case 'identity': {
        if (!table) return <EmptyState title="No tables in the plan" message="Add tables in the Tables step." />;
        const props = { plan, table, update: (patch: Partial<TableConfig>) => updateTable(table.logicalName, patch), source: plan.mode === 'import' ? null : sourceClient, target: targetClient };
        return (
          <div>
            {tableTabs}
            {step === 'attributes' && <AttributesStep {...props} />}
            {step === 'filters' && (plan.mode === 'import' ? <Notice tone="info">Import mode uses the records stored in the file; filters apply only when the plan runs against a source.</Notice> : <FiltersStep {...props} />)}
            {step === 'lookups' && <LookupsStep {...props} />}
            {step === 'identity' && <IdentityStep {...props} setPlan={setPlan} />}
          </div>
        );
      }
      case 'sequence':
        return <SequenceStep plan={plan} setPlan={setPlan} deps={deps} running={running} canRun={connectionsOk && plan.mode !== 'export'} onRunTable={(n) => void execute([n])} />;
      case 'preview':
        return <PreviewStep plan={plan} source={plan.mode === 'import' ? null : sourceClient} target={targetClient} sourceInfo={source} targetInfo={target} deps={deps} fileName={fileInfo?.name} dryRun={(limit) => runEngine({ dryRun: true, dryRunLimit: limit })} running={running} />;
      case 'execute':
        return (
          <div className="space-y-3">
            {!connectionsOk && <Notice tone="warning">Connect the {needSource && source?.status !== 'connected' ? 'source' : 'target'} environment first (step 1).</Notice>}
            {plan.mode === 'export' ? (
              <Card className="space-y-2 p-3">
                <div className="font-semibold">Export to JSON</div>
                <div className="text-[13px] text-muted-foreground">Each table is exported with its own columns and FetchXML, source GUIDs, lookup references (with the values needed by each lookup rule), sequence and configuration. No tokens or credentials are included.</div>
                <div className="flex gap-2">
                  <Button disabled={running || !sourceClient || !plan.tables.length} onClick={() => void doExport(true)}>{running ? <Loader2 className="animate-spin" /> : <Download />} Export data file</Button>
                  <Button variant="outline" disabled={!plan.tables.length} onClick={() => void doExport(false)}><FileJson /> Export plan template only</Button>
                </div>
                {exportProgress && <div className="text-xs text-muted-foreground"><Loader2 className="mr-1 inline size-3 animate-spin" />{exportProgress}</div>}
              </Card>
            ) : (
              <Card className="flex flex-wrap items-center gap-2 p-3">
                <Button disabled={running || !connectionsOk || !plan.tables.some((t) => !t.skip) || (plan.mode === 'import' && !fileRecords)} onClick={() => void execute()}><Play /> Run migration plan</Button>
                {running && !paused && <Button variant="outline" onClick={() => { controllerRef.current?.pause(); setPaused(true); }}><Pause /> Pause</Button>}
                {running && paused && <Button variant="outline" onClick={() => { controllerRef.current?.resume(); setPaused(false); }}><Play /> Resume</Button>}
                {running && <Button variant="destructive" onClick={() => controllerRef.current?.cancel()}><Square /> Cancel</Button>}
                {phase && <span className="text-xs text-muted-foreground"><Loader2 className="mr-1 inline size-3 animate-spin" />{paused ? 'Paused — ' : ''}{phase}</span>}
              </Card>
            )}
            {live.length > 0 && <SummaryTable rows={sorted.map((t) => live.find((l) => l.table === t.logicalName)).filter(Boolean) as TableRunSummary[]} />}
          </div>
        );
      case 'results':
        return <ResultsStep plan={plan} report={report} running={running} onRetry={() => void runEngine({ retry: true })} />;
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        icon={<ArrowRightLeft className="size-5" />}
        title="Data Migrator"
        subtitle="Configuration-driven record migration between Dataverse environments — direct, or through versioned JSON."
        actions={
          <span className="flex items-center gap-2 text-xs">
            {source && <span>Source: <b>{source.env.name}</b></span>}
            <span>→</span>
            {target ? <span>Target: <b>{target.env.name}</b></span> : <span className="text-muted-foreground">no target</span>}
            <Badge variant="outline">{MODE_INFO[plan.mode].title}</Badge>
          </span>
        }
      />
      <div className="grid min-h-0 flex-1 grid-cols-[210px_1fr]">
        <nav className="overflow-auto border-r border-border py-2" aria-label="Migration steps">
          {STEPS.map((s, i) => (
            <button key={s.id} onClick={() => setStep(s.id)} className={cn('flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-secondary', step === s.id && 'bg-secondary font-semibold')}>
              <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full border text-[12px]', step === s.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border')}>{i + 1}</span>
              {s.title}
              {s.id === 'connections' && connectionsOk && <CheckCircle2 className="ml-auto size-3.5 text-success" />}
              {s.id === 'tables' && plan.tables.length > 0 && <span className="ml-auto text-[12px] text-muted-foreground">{plan.tables.length}</span>}
              {s.id === 'sequence' && deps.warnings.length > 0 && <span className="ml-auto text-[12px] text-warning">⚠ {deps.warnings.length}</span>}
            </button>
          ))}
        </nav>
        <div className="min-h-0 overflow-auto p-4">
          <h2 className="mb-3 text-[15px] font-semibold">{STEPS.find((s) => s.id === step)?.title}</h2>
          {stepBody()}
          <div className="mt-4 flex gap-2 border-t border-border pt-3">
            <Button size="sm" variant="outline" disabled={step === STEPS[0].id} onClick={() => setStep(STEPS[Math.max(0, STEPS.findIndex((s) => s.id === step) - 1)].id)}>Back</Button>
            <Button size="sm" disabled={step === 'results'} onClick={() => setStep(STEPS[Math.min(STEPS.length - 1, STEPS.findIndex((s) => s.id === step) + 1)].id)}>Next</Button>
          </div>
        </div>
      </div>
      {dialog}
    </div>
  );
}

// ---------------------------------------------------------------- tables step

function TablesStep({ plan, client, canAdd, onAdd, onRemove, onOpen, fileRecords }: { plan: MigrationPlan; client: DataverseClient | null; canAdd: boolean; onAdd: (names: string[]) => void; onRemove: (n: string) => void; onOpen: (n: string) => void; fileRecords: Map<string, MigrationRecord[]> | null }) {
  const entities = useAsync(client && canAdd ? () => MetadataService.listEntities(client) : null, [client, canAdd]);
  const [q, setQ] = React.useState('');
  const [kind, setKind] = React.useState<'all' | 'custom' | 'standard'>('all');
  const [pick, setPick] = React.useState<Set<string>>(new Set());
  const inPlan = new Set(plan.tables.map((t) => t.logicalName));
  const list = (entities.data ?? []).filter((e) => {
    const s = q.trim().toLowerCase();
    if (s && !matchesQuery(s, e.LogicalName, labelText(e.DisplayName))) return false;
    if (kind === 'custom') return !!e.IsCustomEntity;
    if (kind === 'standard') return !e.IsCustomEntity;
    return true;
  });
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Card className="flex min-h-[300px] flex-col p-3">
        <div className="mb-2 text-xs font-medium text-muted-foreground">Available tables</div>
        {!canAdd ? <Notice tone="info">In import mode the tables come from the JSON file.</Notice> : !client ? <Notice tone="warning">Connect the source first.</Notice> : (
          <>
            <div className="mb-2 flex gap-2">
              <SearchInput className="flex-1" value={q} onChange={setQ} placeholder="Search by display or logical name…" />
              <Select className="w-32" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Table type"><option value="all">All</option><option value="custom">Custom</option><option value="standard">Standard</option></Select>
              <Button size="sm" disabled={!pick.size} onClick={() => { onAdd(Array.from(pick)); setPick(new Set()); }}>Add ({pick.size})</Button>
            </div>
            {entities.loading ? <LoadingState /> : entities.error ? <ErrorState error={entities.error} /> : (
              <div className="max-h-[420px] overflow-auto">
                {list.slice(0, 500).map((e) => (
                  <label key={e.LogicalName} className={cn('flex items-center gap-2 px-1 py-0.5 text-[13px]', inPlan.has(e.LogicalName) && 'opacity-50')}>
                    <input type="checkbox" disabled={inPlan.has(e.LogicalName)} checked={pick.has(e.LogicalName)} onChange={(ev) => { const n = new Set(pick); if (ev.target.checked) n.add(e.LogicalName); else n.delete(e.LogicalName); setPick(n); }} />
                    <span className="flex-1 truncate">{labelText(e.DisplayName) || e.LogicalName}</span>
                    <code className="font-mono text-[12px] text-violet">{e.LogicalName}</code>
                    {e.IsCustomEntity && <Badge variant="outline">custom</Badge>}
                  </label>
                ))}
                {list.length > 500 && <div className="p-1 text-xs text-muted-foreground">Showing 500 of {list.length} — refine the search.</div>}
              </div>
            )}
          </>
        )}
      </Card>
      <Card className="p-3">
        <div className="mb-2 text-xs font-medium text-muted-foreground">Migration plan ({plan.tables.length})</div>
        {!plan.tables.length ? <EmptyState title="No tables yet" /> : (
          <DataTable
            dense
            rows={[...plan.tables].sort((a, b) => a.sequence - b.sequence)}
            rowKey={(t) => t.logicalName}
            columns={[
              { key: 'sequence', header: '#' },
              { key: 'displayName', header: 'Table', render: (t) => <span>{t.displayName} <code className="font-mono text-[12px] text-violet">{t.logicalName}</code></span> },
              { key: 'attrs', header: 'Columns', render: (t) => t.attributes.length },
              { key: 'filter', header: 'Filter', render: (t) => (t.filter.mode === 'fetchxml' ? 'FetchXML' : t.filter.builder.conditions.length ? `${t.filter.builder.conditions.length} condition(s)` : 'All records') },
              { key: 'id', header: 'GUID', render: (t) => t.operation.identity },
              ...(fileRecords ? [{ key: 'records', header: 'Records', render: (t: TableConfig) => fileRecords.get(t.logicalName)?.length ?? 0 }] : []),
              { key: 'act', header: '', render: (t) => (
                <span className="flex gap-1">
                  <Button size="xs" variant="outline" onClick={() => onOpen(t.logicalName)}>Configure</Button>
                  <Button size="iconSm" variant="ghost" aria-label={`Remove ${t.logicalName}`} onClick={() => onRemove(t.logicalName)}><Trash2 /></Button>
                </span>
              ) },
            ]}
          />
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- sequence step

function SequenceStep({ plan, setPlan, deps, running, canRun, onRunTable }: { plan: MigrationPlan; setPlan: (fn: (p: MigrationPlan) => MigrationPlan) => void; deps: ReturnType<typeof analyzeDependencies>; running: boolean; canRun: boolean; onRunTable: (n: string) => void }) {
  const sorted = [...plan.tables].sort((a, b) => a.sequence - b.sequence);
  const [drag, setDrag] = React.useState<number | null>(null);
  const move = (from: number, to: number) => setPlan((p) => ({ ...p, tables: moveTable(p.tables, from, to) }));
  const setOpt = (patch: Partial<MigrationPlan['options']>) => setPlan((p) => ({ ...p, options: { ...p.options, ...patch } }));
  return (
    <div className="space-y-3">
      <Card className="divide-y divide-border">
        {sorted.map((t, i) => (
          <div
            key={t.logicalName}
            draggable
            onDragStart={() => setDrag(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => { if (drag !== null && drag !== i) move(drag, i); setDrag(null); }}
            className={cn('flex items-center gap-2 px-3 py-2 text-[13px]', t.skip && 'opacity-50', drag === i && 'bg-secondary')}
          >
            <GripVertical className="size-4 cursor-grab text-muted-foreground" aria-hidden />
            <span className="w-6 text-right font-mono">{t.sequence}</span>
            <span className="flex-1">{t.displayName} <code className="font-mono text-[12px] text-violet">{t.logicalName}</code></span>
            {t.status && t.status !== 'pending' && <Badge variant={STATUS_VARIANT[t.status]}>{t.status}</Badge>}
            {deps.warnings.some((w) => w.kind === 'order' && w.tables[0] === t.logicalName) && <Badge variant="warning">depends on later table</Badge>}
            <Checkbox checked={t.skip} onChange={(v) => setPlan((p) => ({ ...p, tables: p.tables.map((x) => (x.logicalName === t.logicalName ? { ...x, skip: v } : x)) }))} label={<span className="text-xs">Skip</span>} />
            <Button size="iconSm" variant="ghost" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label="Move up"><ArrowUp /></Button>
            <Button size="iconSm" variant="ghost" disabled={i === sorted.length - 1} onClick={() => move(i, i + 1)} aria-label="Move down"><ArrowDown /></Button>
            <Button size="xs" variant="outline" disabled={running || !canRun || t.skip} onClick={() => onRunTable(t.logicalName)}><Play /> Run only this table</Button>
          </div>
        ))}
        {!sorted.length && <EmptyState title="No tables in the plan" />}
      </Card>
      <Card className="space-y-1.5 p-3">
        <div className="text-xs font-medium text-muted-foreground">Execution options</div>
        <Checkbox checked={plan.options.stagedLookups} onChange={(v) => setOpt({ stagedLookups: v })} label="Staged lookups: resolve deferred lookups in a relink pass after all tables" />
        <Checkbox checked={plan.options.autoDeferForwardReferences} disabled={!plan.options.stagedLookups} onChange={(v) => setOpt({ autoDeferForwardReferences: v })} label="Automatically defer lookups to the same table or to tables later in the sequence (handles circular relationships)" />
        <Checkbox checked={plan.options.failFast} onChange={(v) => setOpt({ failFast: v })} label="Fail-fast: stop the whole run at the first failed record" />
      </Card>
      <Card className="space-y-2 p-3">
        <div className="text-xs font-medium text-muted-foreground">Relationships & dependencies</div>
        {!deps.edges.length ? <div className="text-[13px] text-muted-foreground">No lookups between the selected tables.</div> : (
          <ul className="text-xs">{deps.edges.map((e, i) => <li key={i}><code>{e.from}.{e.attribute}</code> → <code>{e.to}</code></li>)}</ul>
        )}
        {deps.warnings.map((w, i) => <Notice key={i} tone={w.kind === 'order' ? 'warning' : 'info'}>{w.message}</Notice>)}
        {!deps.orderOk && (
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            Recommended order: <code className="text-xs">{deps.recommendedOrder.join(' → ')}</code>
            <Button size="xs" variant="outline" onClick={() => setPlan((p) => ({ ...p, tables: applyOrder(p.tables, deps.recommendedOrder) }))}>Apply recommended order</Button>
            <span className="text-xs text-muted-foreground">(or keep your order — warnings do not block execution)</span>
          </div>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- preview step

function PreviewStep({ plan, source, target, sourceInfo, targetInfo, deps, fileName, dryRun, running }: {
  plan: MigrationPlan; source: DataverseClient | null; target: DataverseClient | null; sourceInfo: ConnectionInfo | null; targetInfo: ConnectionInfo | null;
  deps: ReturnType<typeof analyzeDependencies>; fileName?: string; dryRun: (limit: number) => Promise<MigrationReport | undefined>; running: boolean;
}) {
  const [previews, setPreviews] = React.useState<TablePreview[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [dry, setDry] = React.useState<MigrationReport | null>(null);
  const [limit, setLimit] = React.useState(200);
  const sorted = [...plan.tables].sort((a, b) => a.sequence - b.sequence).filter((t) => !t.skip);
  const validate = async () => {
    setBusy(true);
    try {
      const out: TablePreview[] = [];
      for (const t of sorted) out.push(await previewTable(t, source, target));
      setPreviews(out);
    } finally {
      setBusy(false);
    }
  };
  const blocking = (previews ?? []).reduce((n, p) => n + p.blocking.length, 0);
  const issues = (dry?.logs ?? []).flatMap((l) => (l.lookupIssues ?? []).map((i) => ({ ...i, table: l.table, record: l.sourceId })));
  return (
    <div className="space-y-3">
      <Card className="p-3">
        <KeyValueGrid items={[
          ['Mode', MODE_INFO[plan.mode].title],
          ['Source', plan.mode === 'import' ? `JSON file ${fileName ?? ''}` : sourceInfo ? `${sourceInfo.env.name} (${sourceInfo.env.url})` : '—'],
          ['Target', targetInfo ? `${targetInfo.env.name} (${targetInfo.env.url})${targetInfo.env.type === 'PROD' ? ' — PRODUCTION' : ''}` : '—'],
          ['Sequence', sorted.map((t) => t.logicalName).join(' → ') || '—'],
          ['Options', `${plan.options.stagedLookups ? 'staged lookups' : 'single pass'}${plan.options.failFast ? ', fail-fast' : ''}`],
        ]} />
      </Card>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy || !sorted.length} onClick={() => void validate()}>{busy ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} Validate plan</Button>
        <Field label="Dry run records per table" className="w-44"><Input type="number" min={1} value={limit} onChange={(e) => setLimit(Math.max(1, Number(e.target.value) || 200))} /></Field>
        <Button variant="outline" disabled={running || !target || plan.mode === 'export'} onClick={async () => setDry((await dryRun(limit)) ?? null)}>{running ? <Loader2 className="animate-spin" /> : <Play />} Dry run (no writes)</Button>
        {previews && <Badge variant={blocking ? 'destructive' : 'success'}>{blocking ? `${blocking} blocking error(s)` : 'No blocking errors'}</Badge>}
      </div>
      {deps.warnings.map((w, i) => <Notice key={i} tone={w.kind === 'order' ? 'warning' : 'info'}>{w.message}</Notice>)}
      {previews && (
        <DataTable
          rows={previews}
          rowKey={(p) => p.table}
          renderExpanded={(p) => {
            const t = plan.tables.find((x) => x.logicalName === p.table)!;
            return (
              <div className="space-y-2 text-xs">
                <div><b>Columns:</b> {t.attributes.join(', ')}</div>
                <div><b>Lookup rules:</b> {t.lookupRules.map((r) => `${r.attribute}→${r.targetEntity} (${r.strategy}${r.matchAttribute ? `:${r.matchAttribute}` : ''})`).join(', ') || 'none'}</div>
                <div><b>Filter:</b> {t.filter.mode === 'fetchxml' ? <pre className="max-h-40 overflow-auto rounded bg-muted p-1">{t.filter.fetchXml}</pre> : `${t.filter.builder.conditions.length} condition(s), ${t.filter.builder.type.toUpperCase()}`}</div>
                {p.blocking.map((b, i) => <div key={i} className="text-destructive">✖ {b}</div>)}
                {p.warnings.map((b, i) => <div key={i} className="text-warning">⚠ {b}</div>)}
              </div>
            );
          }}
          columns={[
            { key: 'table', header: 'Table', render: (p) => <code className="font-mono text-xs">{p.table}</code> },
            { key: 'count', header: 'Estimated records', render: (p) => (p.count ? `${p.count.count.toLocaleString()}${p.count.capped ? '+' : ''}` : p.countError ? <span className="text-destructive">{p.countError}</span> : '—') },
            { key: 'cols', header: 'Columns', render: (p) => plan.tables.find((t) => t.logicalName === p.table)?.attributes.length },
            { key: 'strategy', header: 'GUID strategy', render: (p) => plan.tables.find((t) => t.logicalName === p.table)?.operation.identity },
            { key: 'blocking', header: 'Errors', render: (p) => (p.blocking.length ? <Badge variant="destructive">{p.blocking.length}</Badge> : <Badge variant="success">0</Badge>) },
            { key: 'warnings', header: 'Warnings', render: (p) => (p.warnings.length ? <Badge variant="warning">{p.warnings.length}</Badge> : '0') },
          ]}
        />
      )}
      {dry && (
        <Card className="space-y-2 p-3">
          <div className="font-semibold">Dry run (first {limit} record(s) per table — nothing was written)</div>
          <SummaryTable rows={dry.tables} labels={{ created: 'Would create', updated: 'Would update', skipped: 'Would skip' }} />
          {issues.length > 0 ? (
            <DataTable dense rows={issues} rowKey={(i) => `${i.table}|${i.record}|${i.attribute}`} columns={[
              { key: 'table', header: 'Table' }, { key: 'record', header: 'Source record', render: (i) => <code className="text-[12px]">{i.record}</code> },
              { key: 'attribute', header: 'Lookup' }, { key: 'entity', header: 'References' }, { key: 'name', header: 'Name' },
              { key: 'reason', header: 'Issue', render: (i) => <Badge variant={i.reason === 'multiple' ? 'warning' : 'destructive'}>{i.reason}</Badge> },
              { key: 'action', header: 'Behaviour' }, { key: 'detail', header: 'Detail', render: (i) => <span className="text-[12px]">{i.detail}</span> },
            ]} />
          ) : <div className="text-[13px] text-success">All lookups in the sample resolved.</div>}
          {dry.logs.some((l) => l.status === 'failed') && (
            <div className="text-xs">
              <b>Problems found:</b>
              <ul className="ml-4 list-disc">{dry.logs.filter((l) => l.status === 'failed').slice(0, 20).map((l, i) => <li key={i}>{l.table} {l.sourceId}: {l.errorMessage}</li>)}</ul>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- results

function SummaryTable({ rows, labels = {} }: { rows: TableRunSummary[]; labels?: Partial<Record<'created' | 'updated' | 'skipped', string>> }) {
  return (
    <DataTable
      dense
      rows={rows}
      rowKey={(r) => r.table}
      columns={[
        { key: 'table', header: 'Table', render: (r) => <code className="font-mono text-xs">{r.table}</code> },
        { key: 'status', header: 'Status', render: (r) => <span title={r.error}><Badge variant={STATUS_VARIANT[r.status]}>{r.status}</Badge>{r.error && <span className="ml-1 text-[12px] text-destructive">{r.error}</span>}</span> },
        { key: 'retrieved', header: 'Retrieved', className: 'text-right' },
        { key: 'created', header: labels.created ?? 'Created', className: 'text-right' },
        { key: 'updated', header: labels.updated ?? 'Updated', className: 'text-right' },
        { key: 'skipped', header: labels.skipped ?? 'Skipped', className: 'text-right' },
        { key: 'failed', header: 'Failed', className: 'text-right', render: (r) => (r.failed ? <span className="font-semibold text-destructive">{r.failed}</span> : 0) },
        { key: 'unresolvedLookups', header: 'Unresolved lookups', className: 'text-right' },
      ]}
    />
  );
}

function ResultsStep({ plan, report, running, onRetry }: { plan: MigrationPlan; report: MigrationReport | null; running: boolean; onRetry: () => void }) {
  const [q, setQ] = React.useState('');
  const [status, setStatus] = React.useState('');
  if (!report) return <EmptyState title="No results yet" message="Run the migration on the Execution step." />;
  const total = (k: keyof TableRunSummary) => report.tables.reduce((n, t) => n + (Number(t[k]) || 0), 0);
  const logs = report.logs.filter((l: RecordLog) => {
    if (status && l.status !== status) return false;
    const s = q.trim().toLowerCase();
    return !s || l.table.includes(s) || l.sourceId.includes(s) || (l.targetId ?? '').includes(s) || (l.errorMessage ?? '').toLowerCase().includes(s);
  });
  const name = plan.name.replace(/[^\w-]+/g, '_');
  const failed = total('failed');
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
        {([
          ['Tables', report.tables.length], ['Processed', total('retrieved')], ['Created', total('created')], ['Updated', total('updated')],
          ['Skipped', total('skipped')], ['Failed', failed], ['Unresolved lookups', total('unresolvedLookups')], ['Duration', report.durationMs ? `${Math.round(report.durationMs / 1000)} s` : '—'],
        ] as [string, React.ReactNode][]).map(([k, v]) => (
          <Card key={k} className="p-2 text-center"><div className="text-[12px] text-muted-foreground">{k}</div><div className={cn('text-lg font-semibold', k === 'Failed' && failed && 'text-destructive')}>{v}</div></Card>
        ))}
      </div>
      {report.relinkPass && <div className="text-xs text-muted-foreground">Relink pass: {report.relinkPass.succeeded} / {report.relinkPass.attempted} record(s) updated, {report.relinkPass.failed} failed.</div>}
      <SummaryTable rows={report.tables} />
      <Card className="flex flex-wrap gap-2 p-2">
        <Button size="sm" variant="outline" onClick={() => ExportService.text(`${name}-report-${timestampForFile()}.json`, reportJson(report), 'application/json')}><Download /> Report (JSON)</Button>
        <Button size="sm" variant="outline" onClick={() => ExportService.text(`${name}-log-${timestampForFile()}.csv`, reportCsv(report), 'text/csv;charset=utf-8')}><Download /> Record log (CSV)</Button>
        <Button size="sm" variant="outline" onClick={() => ExportService.text(`${name}-summary-${timestampForFile()}.csv`, summaryCsv(report), 'text/csv;charset=utf-8')}><Download /> Table summary (CSV)</Button>
        <Button size="sm" variant="outline" disabled={!failed} onClick={() => ExportService.text(`${name}-failed-${timestampForFile()}.json`, failedRecordsFile(plan, report), 'application/json')}><FileJson /> Failed records (re-importable JSON)</Button>
        <Button size="sm" disabled={!failed || running} onClick={onRetry}><RotateCcw /> Retry failed records</Button>
      </Card>
      {report.logTruncated && <Notice tone="info">The in-memory log was capped; all failures are kept and the counters are exact.</Notice>}
      <div className="flex gap-2">
        <SearchInput className="w-72" value={q} onChange={setQ} placeholder="Search table, GUID or error…" />
        <Select className="w-40" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status filter">
          <option value="">All statuses</option><option value="success">Success</option><option value="skipped">Skipped</option><option value="failed">Failed</option>
        </Select>
      </div>
      <DataTable
        dense
        rows={logs}
        rowKey={(l) => `${l.table}|${l.sourceId}|${l.operation}|${l.at}`}
        renderExpanded={(l) => (l.lookupIssues?.length ? (
          <ul className="text-xs">{l.lookupIssues.map((i, n) => <li key={n}>{i.attribute} → {i.entity} {i.name ? `“${i.name}”` : i.sourceId}: <b>{i.reason}</b> ({i.action}) — {i.detail}</li>)}</ul>
        ) : null)}
        columns={[
          { key: 'status', header: '', render: (l) => (l.status === 'failed' ? <XCircle className="size-4 text-destructive" /> : l.status === 'success' ? <CheckCircle2 className="size-4 text-success" /> : <span className="text-muted-foreground">–</span>) },
          { key: 'at', header: 'Time', render: (l) => new Date(l.at).toLocaleTimeString() },
          { key: 'table', header: 'Table' },
          { key: 'sourceId', header: 'Source GUID', render: (l) => <code className="text-[12px]">{l.sourceId}</code> },
          { key: 'targetId', header: 'Target GUID', render: (l) => <code className="text-[12px]">{l.targetId ?? ''}</code> },
          { key: 'operation', header: 'Operation' },
          { key: 'statusText', header: 'Status', value: (l) => l.status, render: (l) => l.status },
          { key: 'error', header: 'Error', render: (l) => (l.errorMessage ? <span className={cn('text-[12px]', l.status === 'failed' && 'text-destructive')}>{l.errorCode ? `${l.errorCode}: ` : ''}{l.errorMessage}</span> : l.lookupIssues?.length ? <span className="text-[12px] text-warning">{l.lookupIssues.length} lookup issue(s)</span> : '') },
        ]}
      />
    </div>
  );
}

