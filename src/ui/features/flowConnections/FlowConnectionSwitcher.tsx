import * as React from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, Cable, Check, Download, RefreshCw, Undo2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import type { DataverseEnvironment } from '../../../shared/types/environment';
import { FlowConnectionService, connectorName, type ConnectionRef, type FlowBackup, type FlowState, type SaveAs, type SwitchFlow, type SwitchJob, type SwitchResult, type SwitchStatus } from '../../../shared/services/automation/FlowConnectionService';
import { sameName } from '../../../shared/services/automation/FlowClientData';
import { componentLinks } from '../../../shared/services/automation/ComponentLinks';
import { PlatformEnvironmentService } from '../../../shared/services/PlatformEnvironmentService';
import { ExportService, ImportService } from '../../../shared/services/ExportService';
import { Badge, Button, Checkbox, Select } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { DataTable, type Column } from '../../components/DataTable';
import { useConfirm } from '../../components/Dialog';
import { RoleLockNotice, useRequiredRole } from '../../components/RoleGate';
import { cn } from '../../lib/cn';
import { useAppStore } from '../../state/appStore';
import { useAction, useActiveEnv, useActiveImpersonation, useAsync, useClient } from '../../hooks/useEnv';

const STATUS: Record<SwitchStatus, [label: string, variant: 'success' | 'secondary' | 'warning' | 'destructive']> = {
  switched: ['Switched', 'success'], check: ['Switched, please check', 'warning'], unchanged: ['Nothing to change', 'secondary'], failed: ['Failed', 'destructive'], cancelled: ['Not done', 'secondary'],
};
const STATE: Record<FlowState, 'success' | 'secondary' | 'warning'> = { On: 'success', Off: 'secondary', Suspended: 'warning' };
const TITLE = 'Flow Connection Reference Switcher';
/** Security roles that may use the tool, by name. */
const ROLES = ['System Administrator', 'System Customizer'] as const;
const STEPS = ['Old reference', 'New reference', 'Flows', 'Review'] as const;
/** Rows drawn per list; the search narrows longer ones. */
const LIST_MAX = 200;

const matches = (text: string, ...values: string[]) => { const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean); const all = values.join(' ').toLowerCase(); return words.every((w) => all.includes(w)); };
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export default function FlowConnectionSwitcher(_: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  const impersonation = useActiveImpersonation();
  if (!env || !client) return <EmptyState title="No environment" message="Select a Dataverse environment first." />;
  // Another user starts from the beginning: nothing chosen or read as the one before stays.
  return <Switcher key={`${env.id} ${impersonation?.target.systemuserid ?? ''}`} env={env} client={client} />;
}

function Switcher({ env, client }: { env: DataverseEnvironment; client: DataverseClient }) {
  const { confirm, dialog } = useConfirm();
  const notifyError = useAppStore((s) => s.notifyError);
  const impersonation = useActiveImpersonation();
  const access = useRequiredRole(client, impersonation, ROLES);
  const locked = access.state !== 'allowed';
  const [wantedStep, setStep] = React.useState(0);
  const [sources, setSources] = React.useState<string[]>([]);
  const [targetName, setTargetName] = React.useState('');
  const [connector, setConnector] = React.useState('');
  const [unused, setUnused] = React.useState(false);
  const [sourceSearch, setSourceSearch] = React.useState('');
  const [targetSearch, setTargetSearch] = React.useState('');
  const [flowSearch, setFlowSearch] = React.useState('');
  const [state, setState] = React.useState('');
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [saveAsChoice, setSaveAs] = React.useState<SaveAs>('owner');
  const [loadedFlows, setLoadedFlows] = React.useState(0);
  const [progress, setProgress] = React.useState<{ done: number; total: number; text: string } | null>(null);
  const [results, setResults] = React.useState<{ rows: SwitchResult[]; undo: boolean } | null>(null);
  const [envId, setEnvId] = React.useState(env.powerPlatformEnvironmentId);
  const abort = React.useRef<AbortController | null>(null);
  const loading = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => { abort.current?.abort(); loading.current?.abort(); }, []);
  React.useEffect(() => {
    if (locked || env.powerPlatformEnvironmentId) return;
    let live = true;
    PlatformEnvironmentService.detectId(client).then((id) => { if (live) setEnvId(id); }, () => undefined);
    return () => { live = false; };
  }, [client, env.powerPlatformEnvironmentId, locked]);

  // Without the role nothing is read.
  const inventory = useAsync(locked ? null : () => {
    loading.current?.abort();
    loading.current = new AbortController();
    setLoadedFlows(0);
    return FlowConnectionService.load(client, { signal: loading.current.signal, onProgress: setLoadedFlows });
  }, [client, locked]);
  const refs = React.useMemo(() => inventory.data?.refs ?? [], [inventory.data]);
  const byName = React.useMemo(() => new Map(refs.map((r) => [r.name.toLowerCase(), r])), [refs]);
  const label = (name: string) => byName.get(name.toLowerCase())?.displayName ?? name;
  const isSource = (name: string) => sources.some((s) => sameName(s, name));

  // All sources share one connector: the first choice decides it.
  const chosenConnector = sources.length ? byName.get(sources[0].toLowerCase())?.connector ?? '' : '';
  const target = refs.find((r) => sameName(r.name, targetName));
  const connectors = Array.from(new Set(refs.map((r) => r.connector))).sort((a, b) => connectorName(a).localeCompare(connectorName(b)));
  const sourceRows = refs.filter((r) => (isSource(r.name) || unused || r.flows > 0) && (sources.length ? r.connector === chosenConnector : !connector || r.connector === connector) && matches(sourceSearch, r.displayName, r.name, connectorName(r.connector), r.owner));
  const targetRows = refs.filter((r) => !!sources.length && r.connector === chosenConnector && !r.missing && !isSource(r.name) && matches(targetSearch, r.displayName, r.name, r.owner));

  const affected = (inventory.data?.flows ?? []).filter((f) => f.refs.some((r) => isSource(r.name)));
  const flowRows = affected.filter((f) => (!state || f.state === state) && matches(flowSearch, f.name, f.owner));
  const chosen = affected.filter((f) => selected.has(f.id));
  // “Select all” works on the rows shown; what a filter hides stays selected.
  const select = (next: Set<string>) => { const visible = new Set(flowRows.map((f) => f.id)); setSelected(new Set([...[...selected].filter((id) => !visible.has(id)), ...next])); };
  const saveAs: SaveAs = impersonation ? 'me' : saveAsChoice;
  const meLabel = impersonation ? impersonation.target.fullname : 'Me';

  const toggleSource = (name: string, on: boolean) => {
    setSources((cur) => (on ? [...cur, name] : cur.filter((s) => !sameName(s, name))));
    if (on && sameName(name, targetName)) setTargetName('');
    if (!on && sources.length === 1) { setTargetName(''); setSelected(new Set()); }
  };

  // A step opens when the ones before it are answered.
  const furthest = !sources.length ? 0 : !target ? 1 : !chosen.length ? 2 : 3;
  const step = Math.min(wantedStep, furthest);
  const heading = React.useRef<HTMLHeadingElement>(null);
  const moved = React.useRef(false);
  const go = (n: number) => { moved.current = true; setStep(n); };
  React.useEffect(() => { if (moved.current) heading.current?.focus(); moved.current = false; }, [step, results]);
  const restart = () => { setResults(null); setSources([]); setTargetName(''); setSelected(new Set()); setSourceSearch(''); setTargetSearch(''); setFlowSearch(''); setState(''); go(0); };

  const execute = async (jobs: SwitchJob[], as: SaveAs, undoing: boolean) => {
    const mine = new AbortController();
    abort.current = mine;
    setResults(null);
    setProgress({ done: 0, total: jobs.length, text: 'Reading flows' });
    try {
      const rows = await FlowConnectionService.run(client, jobs, {
        saveAs: as, signal: mine.signal,
        onBackup: (b) => ExportService.json('flow-connections-backup', b),
        onProgress: (done, total, text) => setProgress({ done, total, text }),
      });
      moved.current = true;
      setResults({ rows, undo: undoing });
      // What did not work stays selected for another try.
      setSelected(new Set(undoing ? [] : rows.filter((x) => x.status === 'failed' || x.status === 'cancelled').map((x) => x.id)));
    } finally { setProgress(null); inventory.reload(); }
  };
  const asText = saveAs === 'owner' ? 'Each flow is saved as its owner.' : `The flows are saved as ${impersonation ? meLabel : 'you'}.`;

  const run = useAction(async () => {
    if (!target) return;
    const ok = await confirm({
      title: `Switch ${plural(chosen.length, 'flow')}?`, destructive: true, confirmLabel: 'Switch',
      message: <>In {env.name}, {chosen.length === 1 ? 'this flow' : 'these flows'} will use <b>{target.displayName}</b> from now on. You can undo this afterwards.</>,
    });
    if (ok) await execute(chosen.map((f) => FlowConnectionService.switchJob(f, sources, target.name)), saveAs, false);
  }, 'The flows were not switched');

  const undo = useAction(async (flows: { id: string; name: string; changes: SwitchResult['changes'] }[], from: string) => {
    const ok = await confirm({
      title: `Undo ${plural(flows.length, 'flow')}?`, destructive: true, confirmLabel: 'Undo',
      message: <>{from} In {env.name}, the earlier connection references are put back where the flow still has the new one. Other edits made since then stay. {asText}</>,
    });
    if (ok) await execute(flows.map(FlowConnectionService.undoJob), saveAs, true);
  }, 'The change was not undone');

  const undoFile = async () => {
    const file = await ImportService.pickText('.json,application/json');
    if (!file) return;
    let backup: FlowBackup;
    try { backup = FlowConnectionService.parseBackup(file.text, env.url); } catch (e) { notifyError('The backup cannot be used', e); return; }
    await undo.run(backup.flows, `Backup of ${new Date(backup.createdOn).toLocaleString()}.`);
  };

  const usage = () => ExportService.csv('flow-connection-usage', (inventory.data?.refs ?? []).flatMap((r) => {
    const base = { Reference: r.displayName, 'Logical name': r.name, Connector: connectorName(r.connector), 'Reference owner': r.owner, Status: r.missing ? 'Missing' : !r.active ? 'Inactive' : r.connected ? 'Connected' : 'No connection' };
    const using = (inventory.data?.flows ?? []).filter((f) => f.refs.some((x) => sameName(x.name, r.name)));
    return (using.length ? using : [undefined]).map((f) => ({ ...base, Flow: f?.name ?? '', 'Flow status': f?.state ?? '', 'Flow owner': f?.owner ?? '', 'Flow ID': f?.id ?? '' }));
  }));

  const busy = locked || run.busy || undo.busy;
  const flowLink = (id: string, name: string) => {
    const url = componentLinks({ origin: env.url, envId }, { kind: 'flow', id })[0]?.url;
    return url ? <a href={url} target="_blank" rel="noreferrer noopener" title="Open in Power Automate" className="font-medium hover:text-primary hover:underline">{name}</a> : <span className="font-medium">{name}</span>;
  };
  const usedNow = (f: SwitchFlow) => Array.from(new Set(f.refs.filter((x) => isSource(x.name)).map((x) => label(x.name)))).join(', ');
  const columns: Column<SwitchFlow>[] = [
    { key: 'name', header: 'Flow', value: (f) => f.name, render: (f) => <span className="inline-flex flex-wrap items-center gap-1.5">{flowLink(f.id, f.name)}{f.managed && <Badge variant="outline">Managed</Badge>}</span> },
    { key: 'state', header: 'Status', value: (f) => f.state, render: (f) => <Badge variant={STATE[f.state]}>{f.state}</Badge> },
    { key: 'owner', header: 'Owner', value: (f) => f.owner, render: (f) => <>{f.owner}{f.teamOwned && <span className="text-muted-foreground"> (team)</span>}</> },
    ...(sources.length > 1 ? [{ key: 'now', header: 'Uses now', value: (f: SwitchFlow) => usedNow(f), render: (f: SwitchFlow) => usedNow(f) }] : []),
    { key: 'modified', header: 'Modified', value: (f) => Date.parse(f.modifiedOn ?? '') || 0, render: (f) => (f.modifiedOn ? new Date(f.modifiedOn).toLocaleDateString() : '—') },
  ];
  const resultColumns: Column<SwitchResult>[] = [
    { key: 'name', header: 'Flow', value: (r) => r.name, render: (r) => flowLink(r.id, r.name) },
    { key: 'status', header: 'Result', value: (r) => STATUS[r.status][0], render: (r) => <Badge variant={STATUS[r.status][1]}>{STATUS[r.status][0]}</Badge> },
    { key: 'savedAs', header: 'Saved as', value: (r) => (r.savedAs === 'Me' ? meLabel : r.savedAs), render: (r) => (r.savedAs === 'Me' ? meLabel : r.savedAs || '—') },
    { key: 'message', header: 'Details', value: (r) => r.message, render: (r) => r.message || r.changes.map((c) => `${label(c.from)} → ${label(c.to)}`).filter((t, i, a) => a.indexOf(t) === i).join(', ') },
  ];
  const undoable = results && !results.undo ? results.rows.filter((r) => r.changes.length) : [];
  const count = (...of: SwitchStatus[]) => (results?.rows ?? []).filter((r) => of.includes(r.status)).length;
  const done = count('switched', 'check');
  const retry = results && !results.undo ? chosen.length : 0;
  const outcome = !results ? '' : results.undo ? `${plural(done, 'flow')} put back` : done ? `${plural(done, 'flow')} now ${done === 1 ? 'uses' : 'use'} ${target?.displayName ?? 'the new reference'}` : 'No flow was changed';

  const off = chosen.filter((f) => f.state !== 'On').length;
  const managed = chosen.filter((f) => f.managed).length;
  const service = chosenConnector ? connectorName(chosenConnector) : '';
  const answers = [sources.length === 1 ? label(sources[0]) : sources.length ? `${sources.length} chosen` : '', target?.displayName ?? '', chosen.length ? `${chosen.length} chosen` : '', ''];
  const question = ['Which connection reference do you want to replace?', 'Which connection reference should the flows use instead?', 'Which flows do you want to change?', 'Check and switch'][step];
  const help = [
    'A connection reference tells a flow which account it uses to sign in to a service, such as SharePoint or Outlook. Tick the old one. You can tick several of the same service.',
    `Only ${service} references are listed, because a flow cannot use one of another service.`,
    `${affected.length === 1 ? 'This flow uses' : `These ${affected.length} flows use`} the old reference. Only the flows you tick are changed.`,
    'Nothing has been changed yet.',
  ][step];
  const missingAnswer = ['Tick at least one reference to continue.', 'Choose one reference to continue.', 'Tick at least one flow to continue.', ''][step];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title={TITLE} icon={<Cable className="size-4" />} subtitle={`${env.name} · change which connection reference your cloud flows use`}
        actions={<>
          <Button size="sm" variant="ghost" disabled={inventory.loading || busy} onClick={inventory.reload}><RefreshCw /> Refresh</Button>
          <Button size="sm" variant="ghost" disabled={!inventory.data || busy} title="Save which flow uses which connection reference as CSV" onClick={usage}><Download /> Usage CSV</Button>
          <Button size="sm" variant="ghost" disabled={busy} title="Put earlier references back with a backup file" onClick={() => void undoFile()}><Undo2 /> Undo from file</Button>
        </>} />
      {access.state === 'denied' && <RoleLockNotice tool={TITLE} wanted={ROLES} access={access} userName={impersonation?.target.fullname} />}
      {progress ? (
        <div className="m-auto w-full max-w-md space-y-3 p-6 text-center" role="status">
          <h2 className="text-lg font-semibold">Working on {Math.min(progress.done + 1, progress.total)} of {progress.total}</h2>
          <div className="h-2 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-primary transition-[width]" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} /></div>
          <p className="break-words text-[13px] text-muted-foreground">{progress.text}</p>
          <Button size="sm" variant="outline" title="Stops after the flow that is being saved" onClick={() => abort.current?.abort()}>Cancel</Button>
        </div>
      ) : results ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="space-y-2 px-4 py-4">
            <h2 ref={heading} tabIndex={-1} className="flex items-center gap-2 text-lg font-semibold outline-none">{!!done && <Check className="size-5 shrink-0 text-success" aria-hidden />}{outcome}</h2>
            <div className="flex flex-wrap items-center gap-2 text-xs" role="status">{(Object.keys(STATUS) as SwitchStatus[]).filter((x) => count(x)).map((x) => <Badge key={x} variant={STATUS[x][1]}>{STATUS[x][0]}: {count(x)}</Badge>)}</div>
            {!!count('failed') && <p className="text-[13px] text-muted-foreground">The reason for each flow that failed is under Details.</p>}
          </div>
          <div className="min-h-0 flex-1 overflow-auto"><DataTable rows={results.rows} columns={resultColumns} rowKey={(r) => r.id} className="h-full" /></div>
          <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
            {!!undoable.length && <Button size="sm" variant="outline" disabled={busy} onClick={() => void undo.run(undoable, '')}><Undo2 /> Undo {plural(undoable.length, 'flow')}</Button>}
            <Button size="sm" variant="ghost" onClick={() => ExportService.csv('flow-connection-results', results.rows.map((r) => ({ Flow: r.name, Id: r.id, Result: STATUS[r.status][0], 'Saved as': r.savedAs, From: r.changes.map((c) => c.from).join(', '), To: r.changes.map((c) => c.to).join(', '), Details: r.message })))}><Download /> Results CSV</Button>
            <div className="ml-auto flex flex-wrap gap-2">
              {!!retry && <Button size="sm" variant="outline" disabled={busy} onClick={() => { setResults(null); go(3); }}>Try {plural(retry, 'flow')} again</Button>}
              <Button size="sm" disabled={busy} onClick={restart}>Switch other flows</Button>
            </div>
          </div>
        </div>
      ) : access.state === 'checking' ? <LoadingState label="Checking your security roles…" />
        : inventory.error ? <ErrorState error={inventory.error} onRetry={inventory.reload} />
        : !locked && !inventory.data ? <LoadingState label={loadedFlows ? `Reading flows… ${loadedFlows}` : 'Reading connection references and flows…'} />
        : !locked && !refs.length ? <EmptyState title="No connection references" message="This environment has no connection references, and no cloud flow in a solution uses one." /> : (
          <fieldset disabled={busy} aria-label="Switch connections" className={cn('flex min-h-0 min-w-0 flex-1 flex-col', locked && 'pointer-events-none select-none opacity-50')}>
            <nav aria-label="Steps" className="border-b border-border px-4 py-2">
              <ol className="grid grid-cols-4 gap-1">
                {STEPS.map((title, i) => (
                  <li key={title} className="min-w-0">
                    <button type="button" disabled={i > furthest} aria-current={i === step ? 'step' : undefined} onClick={() => go(i)} className={cn('flex w-full flex-col items-center gap-1 rounded-md px-1 py-1.5 text-center sm:flex-row sm:gap-2 sm:px-2 sm:text-left', i === step ? 'bg-secondary' : i <= furthest ? 'hover:bg-secondary/60' : 'cursor-default text-muted-foreground')}>
                      <span className={cn('grid size-6 shrink-0 place-items-center rounded-full border text-xs font-semibold', i === step ? 'border-primary bg-primary text-primary-foreground' : answers[i] ? 'border-primary text-primary' : 'border-border')}>{i !== step && answers[i] ? <Check className="size-3.5" aria-hidden /> : i + 1}</span>
                      <span className="min-w-0 max-w-full">
                        <span className="block text-xs font-medium sm:text-[13px]">{title}</span>
                        {answers[i] && <span className="hidden truncate text-xs text-muted-foreground sm:block" title={answers[i]}>{answers[i]}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
            {!!inventory.data?.unreadable.length && <Notice tone="warning" className="mx-4 mt-3" title={`${plural(inventory.data.unreadable.length, 'flow')} could not be read and will not be changed`}>{inventory.data.unreadable.slice(0, 5).join(', ')}{inventory.data.unreadable.length > 5 ? ` and ${inventory.data.unreadable.length - 5} more` : ''}</Notice>}
            <div className="px-4 pb-3 pt-4">
              <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold outline-none">{question}</h2>
              <p className="mt-0.5 max-w-3xl text-[13px] text-muted-foreground">{help}</p>
            </div>
            {step === 0 && <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pb-2">
                <SearchInput value={sourceSearch} onChange={setSourceSearch} placeholder="Search references…" className="w-64 max-w-full" />
                <Select className="w-44" aria-label="Service" disabled={busy || !!sources.length} title={sources.length ? 'All old references must be of the same service' : undefined} value={sources.length ? chosenConnector : connector} onChange={(e) => setConnector(e.target.value)}><option value="">All services</option>{connectors.map((c) => <option key={c} value={c}>{connectorName(c)}</option>)}</Select>
                <Checkbox checked={unused} onChange={setUnused} label={<span className="text-xs">Show references that no flow uses</span>} />
              </div>
              {!!sources.length && <p className="px-4 pb-2 text-xs text-muted-foreground">Showing {service} only. Untick your choice to see the other services.</p>}
              <RefList rows={sourceRows} multiple checked={isSource} onPick={toggleSource} empty={locked ? 'Not available.' : refs.some((x) => x.flows) ? 'Nothing matches the search and filters.' : 'No flow uses a connection reference.'} />
            </>}
            {step === 1 && <>
              <div className="px-4 pb-2"><SearchInput value={targetSearch} onChange={setTargetSearch} placeholder="Search references…" className="w-64 max-w-full" /></div>
              <RefList rows={targetRows} checked={(n) => sameName(n, targetName)} onPick={(n) => setTargetName(n)} empty={targetSearch ? 'Nothing matches the search.' : `There is no other ${service} connection reference. Create one in a solution in Power Apps, then select Refresh.`} />
            </>}
            {step === 2 && <>
              <div className="flex flex-wrap items-center gap-2 px-4 pb-2">
                <SearchInput value={flowSearch} onChange={setFlowSearch} placeholder="Search flow or owner…" className="w-64 max-w-full" />
                <Select className="w-32" aria-label="Flow status" value={state} onChange={(e) => setState(e.target.value)}><option value="">Any status</option>{Object.keys(STATE).map((x) => <option key={x}>{x}</option>)}</Select>
                {!!flowRows.length && <Button size="sm" variant="outline" disabled={flowRows.every((f) => selected.has(f.id))} onClick={() => select(new Set(flowRows.map((f) => f.id)))}>Select all {flowRows.length}</Button>}
                {!!chosen.length && <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>}
                <span className="text-xs text-muted-foreground" role="status">{chosen.length} of {affected.length} selected</span>
              </div>
              <div className="min-h-0 flex-1 overflow-auto">
                <DataTable rows={flowRows} columns={columns} rowKey={(f) => f.id} selectable selected={selected} onSelectedChange={busy ? undefined : select} className="h-full"
                  empty={<EmptyState title="No flows" message={affected.length ? 'Nothing matches the search and filters.' : 'No flow uses the old reference.'} />} />
              </div>
            </>}
            {step === 3 && target && (
              <div className="min-h-0 flex-1 space-y-5 overflow-auto px-4 pb-4 text-[13px]">
                <div className="grid max-w-3xl items-stretch gap-2 md:grid-cols-[1fr_auto_1fr]">
                  <div className="rounded-lg border border-border p-3"><div className="text-xs text-muted-foreground">Now</div>{sources.map((n) => <div key={n} className="break-words font-medium">{label(n)}</div>)}</div>
                  <div className="grid place-items-center text-muted-foreground"><ArrowRight className="hidden size-5 md:block" aria-hidden /><ArrowDown className="size-5 md:hidden" aria-hidden /></div>
                  <div className="rounded-lg border border-primary bg-primary/5 p-3"><div className="text-xs text-muted-foreground">After</div><div className="break-words font-medium">{target.displayName}</div><div className="text-xs text-muted-foreground">{[service, target.owner].filter(Boolean).join(' · ')}</div></div>
                </div>
                {(!target.connected || !target.active || !!off || !!managed) && (
                  <Notice tone="warning" className="max-w-3xl" title="Before you switch">
                    <ul className="list-disc space-y-1 pl-4">
                      {!target.connected && <li>The new reference has no connection yet. Flows cannot run with it until you choose one in Power Apps.</li>}
                      {!target.active && <li>The new reference is inactive.</li>}
                      {!!off && <li>{plural(off, 'flow')} {off === 1 ? 'is' : 'are'} not on. Dataverse may refuse to change {off === 1 ? 'it until it is' : 'them until they are'} turned on.</li>}
                      {!!managed && <li>{plural(managed, 'managed flow')}: the change becomes an unmanaged layer, which hides later solution updates of the flow.</li>}
                    </ul>
                  </Notice>)}
                <div role="radiogroup" aria-labelledby="fcs-save-as" className="max-w-3xl">
                  <h3 id="fcs-save-as" className="font-semibold">Who saves the flows?</h3>
                  <p className="text-xs text-muted-foreground">This person needs access to the connection behind the new reference.</p>
                  <div className="mt-2 space-y-1">
                    {([['owner', 'The owner of each flow', impersonation ? 'Not available while you impersonate somebody.' : 'Usual choice. You need the privilege Act on Behalf of Another User. Flows owned by a team are saved as you.'], ['me', meLabel, impersonation ? 'The user you impersonate.' : 'Choose this if that connection is yours or shared with you.']] as const).map(([value, title, text]) => (
                      <label key={value} className={cn('flex cursor-pointer items-start gap-2 rounded-md border border-border px-3 py-2', saveAs === value && 'border-primary bg-primary/5')}>
                        <input type="radio" name="fcs-save-as" aria-label={title} className="mt-0.5 size-3.5 shrink-0 accent-[hsl(var(--primary))]" disabled={!!impersonation && value === 'owner'} checked={saveAs === value} onChange={() => setSaveAs(value)} />
                        <span><span className="block font-medium">{title}</span><span className="block text-xs text-muted-foreground">{text}</span></span>
                      </label>))}
                  </div>
                </div>
                <section>
                  <h3 className="font-semibold">{plural(chosen.length, 'flow')} will change</h3>
                  <ul className="mt-1 max-h-40 max-w-3xl list-disc overflow-auto pl-5">{chosen.map((f) => <li key={f.id}>{flowLink(f.id, f.name)}</li>)}</ul>
                </section>
                <p className="max-w-3xl text-xs text-muted-foreground">PPSC downloads a backup file first, changes only the reference in each flow, and checks every flow after saving. You can undo it afterwards.</p>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3">
              {step > 0 && <Button size="sm" variant="outline" onClick={() => go(step - 1)}><ArrowLeft /> Back</Button>}
              <p className="min-w-0 flex-1 text-right text-xs text-muted-foreground" role="status">{!locked && step === furthest ? missingAnswer : ''}</p>
              {step < 3 ? <Button size="sm" disabled={busy || step >= furthest} onClick={() => go(step + 1)}>Next <ArrowRight /></Button>
                : <Button size="sm" disabled={busy || inventory.loading} onClick={() => void run.run()}>Switch {plural(chosen.length, 'flow')}</Button>}
            </div>
          </fieldset>
        )}
      {dialog}
    </div>
  );
}

function RefList({ rows, multiple, checked, onPick, empty }: { rows: ConnectionRef[]; multiple?: boolean; checked: (name: string) => boolean; onPick: (name: string, on: boolean) => void; empty: string }) {
  const group = React.useId();
  // What is chosen stays visible, however long the list is.
  const shown = rows.filter((r, i) => i < LIST_MAX || checked(r.name));
  return (
    <div className="min-h-0 flex-1 overflow-auto px-4 pb-3">
      {!rows.length && <p className="py-3 text-[13px] text-muted-foreground">{empty}</p>}
      {shown.map((r) => (
        <label key={r.name} className={cn('mb-1 flex max-w-3xl cursor-pointer items-start gap-3 rounded-md border border-border px-3 py-2 hover:bg-secondary/60', checked(r.name) && 'border-primary bg-primary/5')}>
          <input type={multiple ? 'checkbox' : 'radio'} name={multiple ? undefined : group} aria-label={r.displayName} className="mt-1 size-3.5 shrink-0 accent-[hsl(var(--primary))]" checked={checked(r.name)} onChange={(e) => onPick(r.name, e.target.checked)} />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium">
              <span className="break-words">{r.displayName}</span>
              {r.missing ? <Badge variant="destructive" title="Flows use it, but it does not exist in this environment">Missing</Badge> : !r.connected && <Badge variant="warning" title="No connection is chosen for this reference">No connection</Badge>}
              {!r.missing && !r.active && <Badge variant="secondary">Inactive</Badge>}
              {r.managed && <Badge variant="outline">Managed</Badge>}
            </span>
            {r.displayName !== r.name && <span className="block break-all font-mono text-xs text-muted-foreground">{r.name}</span>}
            <span className="block text-xs text-muted-foreground">{[multiple && connectorName(r.connector), r.owner && `Owner: ${r.owner}`].filter(Boolean).join(' · ')}</span>
          </span>
          <span className="shrink-0 pt-0.5 text-xs text-muted-foreground">{r.flows ? `Used by ${plural(r.flows, 'flow')}` : 'Not used'}</span>
        </label>
      ))}
      {rows.length > shown.length && <p className="px-2 py-1 text-xs text-muted-foreground">{rows.length - shown.length} more. Search to narrow the list.</p>}
    </div>
  );
}
