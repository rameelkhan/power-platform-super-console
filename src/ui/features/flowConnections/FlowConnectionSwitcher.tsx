import * as React from 'react';
import { ArrowRight, Cable, Download, RefreshCw, Undo2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import type { DataverseEnvironment } from '../../../shared/types/environment';
import { FlowConnectionService, connectorName, type ConnectionRef, type FlowBackup, type FlowState, type SaveAs, type SwitchFlow, type SwitchJob, type SwitchResult, type SwitchStatus } from '../../../shared/services/automation/FlowConnectionService';
import { sameName } from '../../../shared/services/automation/FlowClientData';
import { componentLinks } from '../../../shared/services/automation/ComponentLinks';
import { PlatformEnvironmentService } from '../../../shared/services/PlatformEnvironmentService';
import { ExportService, ImportService } from '../../../shared/services/ExportService';
import { Badge, Button, Checkbox, Field, Select } from '../../components/ui/primitives';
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
const TITLE = 'Flow Connection Switcher';
/** Security roles that may use the tool, by name. */
const ROLES = ['System Administrator', 'System Customizer'] as const;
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
  const [results, setResults] = React.useState<SwitchResult[] | null>(null);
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

  const execute = async (jobs: SwitchJob[], as: SaveAs, backup: boolean) => {
    const mine = new AbortController();
    abort.current = mine;
    setResults(null);
    setProgress({ done: 0, total: jobs.length, text: 'Reading flows' });
    try {
      setResults(await FlowConnectionService.run(client, jobs, {
        saveAs: as, signal: mine.signal,
        onBackup: (b) => { if (backup) ExportService.json('flow-connections-backup', b); },
        onProgress: (done, total, text) => setProgress({ done, total, text }),
      }));
      setSelected(new Set());
    } finally { setProgress(null); inventory.reload(); }
  };
  const asText = saveAs === 'owner' ? 'Each flow is saved as its owner.' : `The flows are saved as ${impersonation ? meLabel : 'you'}.`;

  const run = useAction(async () => {
    if (!target) return;
    const off = chosen.filter((f) => f.state !== 'On').length;
    const managed = chosen.filter((f) => f.managed).length;
    const ok = await confirm({
      title: `Switch ${plural(chosen.length, 'flow')}?`, destructive: true, confirmLabel: 'Switch',
      message: <>In {env.name}, these flows will use <b>{target.displayName}</b> instead of {sources.map(label).join(', ')}. {asText} A backup file is downloaded first.</>,
      details: (
        <ul className="list-disc space-y-1 pl-5 text-xs">
          <li>{chosen.slice(0, 8).map((f) => f.name).join(', ')}{chosen.length > 8 ? ` and ${chosen.length - 8} more` : ''}</li>
          {!target.connected && <li className="text-warning">The new reference has no connection yet. Flows cannot run with it until you choose one.</li>}
          {!target.active && <li className="text-warning">The new reference is inactive.</li>}
          {!!off && <li>{plural(off, 'flow')} {off === 1 ? 'is' : 'are'} not on. Dataverse may refuse to change {off === 1 ? 'it until it is' : 'them until they are'} turned on.</li>}
          {!!managed && <li>{plural(managed, 'managed flow')}: the change becomes an unmanaged layer, which hides later solution updates of the flow.</li>}
        </ul>),
    });
    if (ok) await execute(chosen.map((f) => FlowConnectionService.switchJob(f, sources, target.name)), saveAs, true);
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
  const columns: Column<SwitchFlow>[] = [
    { key: 'name', header: 'Flow', value: (f) => f.name, render: (f) => <span className="inline-flex flex-wrap items-center gap-1.5">{flowLink(f.id, f.name)}{f.managed && <Badge variant="outline">Managed</Badge>}</span> },
    { key: 'state', header: 'Status', value: (f) => f.state, render: (f) => <Badge variant={STATE[f.state]}>{f.state}</Badge> },
    { key: 'owner', header: 'Owner', value: (f) => f.owner, render: (f) => <>{f.owner}{f.teamOwned && <span className="text-muted-foreground"> (team)</span>}</> },
    { key: 'change', header: 'Change', value: (f) => f.refs.filter((r) => isSource(r.name)).map((r) => label(r.name)).join(', '), render: (f) => (
      <span className="inline-flex flex-wrap items-center gap-1">{Array.from(new Set(f.refs.filter((r) => isSource(r.name)).map((r) => label(r.name)))).join(', ')}<ArrowRight className="size-3 text-muted-foreground" aria-label="to" />{target ? <b className="font-medium">{target.displayName}</b> : <span className="text-muted-foreground">choose in step 2</span>}</span>) },
    { key: 'modified', header: 'Modified', value: (f) => Date.parse(f.modifiedOn ?? '') || 0, render: (f) => (f.modifiedOn ? new Date(f.modifiedOn).toLocaleDateString() : '—') },
  ];
  const resultColumns: Column<SwitchResult>[] = [
    { key: 'name', header: 'Flow', value: (r) => r.name, render: (r) => flowLink(r.id, r.name) },
    { key: 'status', header: 'Result', value: (r) => STATUS[r.status][0], render: (r) => <Badge variant={STATUS[r.status][1]}>{STATUS[r.status][0]}</Badge> },
    { key: 'savedAs', header: 'Saved as', value: (r) => (r.savedAs === 'Me' ? meLabel : r.savedAs), render: (r) => (r.savedAs === 'Me' ? meLabel : r.savedAs || '—') },
    { key: 'message', header: 'Details', value: (r) => r.message, render: (r) => r.message || r.changes.map((c) => `${label(c.from)} → ${label(c.to)}`).filter((t, i, a) => a.indexOf(t) === i).join(', ') },
  ];
  const undoable = (results ?? []).filter((r) => r.changes.length);

  const ready = !!target && !!chosen.length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title={TITLE} icon={<Cable className="size-4" />} subtitle={`${env.name} · replace connection references in many cloud flows at once`}
        actions={<>
          <Button size="sm" variant="outline" disabled={inventory.loading || busy} onClick={inventory.reload}><RefreshCw /> Refresh</Button>
          <Button size="sm" variant="outline" disabled={!inventory.data || busy} title="Save which flow uses which connection reference as CSV" onClick={usage}><Download /> Usage CSV</Button>
          <Button size="sm" variant="outline" disabled={busy} title="Put earlier references back with a backup file" onClick={() => void undoFile()}><Undo2 /> Undo from file</Button>
          {progress ? <Button size="sm" variant="outline" title="Stops after the flow that is being saved" onClick={() => abort.current?.abort()}>Cancel</Button>
            : <Button size="sm" disabled={busy || inventory.loading || !!results || !ready} onClick={() => void run.run()}>Switch {chosen.length ? plural(chosen.length, 'flow') : 'flows'}</Button>}
        </>} />
      {access.state === 'denied' && <RoleLockNotice tool={TITLE} wanted={ROLES} access={access} userName={impersonation?.target.fullname} />}
      {access.state === 'checking' && <p className="px-4 py-2 text-xs text-muted-foreground" role="status">Checking your security roles…</p>}
      {progress && (
        <div className="border-b border-border px-4 py-2 text-xs" role="status">
          <div className="mb-1 text-muted-foreground">{progress.text} ({Math.min(progress.done + 1, progress.total)} of {progress.total})</div>
          <div className="h-1 overflow-hidden rounded bg-secondary"><div className="h-full bg-primary transition-[width]" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} /></div>
        </div>
      )}
      {results ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-xs" role="status">
            {(Object.keys(STATUS) as SwitchStatus[]).map((s) => [s, results.filter((r) => r.status === s).length] as const).filter(([, n]) => n).map(([s, n]) => <Badge key={s} variant={STATUS[s][1]}>{STATUS[s][0]}: {n}</Badge>)}
            <div className="ml-auto flex gap-1.5">
              <Button size="xs" variant="outline" onClick={() => ExportService.csv('flow-connection-results', results.map((r) => ({ Flow: r.name, Id: r.id, Result: STATUS[r.status][0], 'Saved as': r.savedAs, From: r.changes.map((c) => c.from).join(', '), To: r.changes.map((c) => c.to).join(', '), Details: r.message })))}>CSV</Button>
              {!!undoable.length && <Button size="xs" variant="outline" disabled={busy} onClick={() => void undo.run(undoable, '')}><Undo2 /> Undo {plural(undoable.length, 'flow')}</Button>}
              <Button size="xs" disabled={busy} onClick={() => setResults(null)}>Back to flows</Button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto"><DataTable rows={results} columns={resultColumns} rowKey={(r) => r.id} className="h-full" /></div>
        </div>
      ) : inventory.error ? <ErrorState error={inventory.error} onRetry={inventory.reload} />
        : !locked && !inventory.data ? <LoadingState label={loadedFlows ? `Reading flows… ${loadedFlows}` : 'Reading connection references and flows…'} />
        : !locked && !refs.length ? <EmptyState title="No connection references" message="This environment has no connection references, and no cloud flow in a solution uses one." /> : (
          <>
            {!!inventory.data?.unreadable.length && <Notice tone="warning" className="mx-4 mt-2" title={`${plural(inventory.data.unreadable.length, 'flow')} could not be read and will not be changed`}>{inventory.data.unreadable.slice(0, 5).join(', ')}{inventory.data.unreadable.length > 5 ? ` and ${inventory.data.unreadable.length - 5} more` : ''}</Notice>}
            <div aria-disabled={locked || undefined} className={cn('flex min-h-0 flex-1 flex-col overflow-auto lg:flex-row lg:overflow-hidden', locked && 'pointer-events-none select-none opacity-50')}>
              <fieldset disabled={busy} className="flex min-w-0 shrink-0 flex-col border-b border-border lg:min-h-0 lg:w-96 lg:border-b-0 lg:border-r">
                <legend className="sr-only">Connection references</legend>
                <section aria-labelledby="fcs-from" className="flex min-h-0 flex-1 flex-col">
                  <div className="space-y-2 px-3 pb-2 pt-3">
                    <div className="flex items-center gap-2"><h2 id="fcs-from" className="text-[13px] font-semibold">1. Replace</h2>{!!sources.length && <Button size="xs" variant="ghost" className="ml-auto" onClick={() => { setSources([]); setTargetName(''); setSelected(new Set()); }}>Clear ({sources.length})</Button>}</div>
                    <div className="flex gap-2">
                      <SearchInput value={sourceSearch} onChange={setSourceSearch} placeholder="Search references…" className="min-w-0 flex-1" />
                      <Select className="w-36" aria-label="Connector" disabled={!!sources.length} title={sources.length ? 'All references must use the same connector' : undefined} value={sources.length ? chosenConnector : connector} onChange={(e) => setConnector(e.target.value)}><option value="">All connectors</option>{connectors.map((c) => <option key={c} value={c}>{connectorName(c)}</option>)}</Select>
                    </div>
                    <Checkbox checked={unused} onChange={setUnused} label={<span className="text-xs">Show references that no flow uses</span>} />
                  </div>
                  <RefList rows={sourceRows} multiple checked={isSource} onPick={toggleSource} empty={locked ? 'Not available.' : refs.some((r) => r.flows) ? 'Nothing matches the search and filters.' : 'No flow uses a connection reference.'} />
                </section>
                <section aria-labelledby="fcs-to" className="flex min-h-0 flex-1 flex-col border-t border-border">
                  <div className="space-y-2 px-3 pb-2 pt-3">
                    <h2 id="fcs-to" className="text-[13px] font-semibold">2. With this one{chosenConnector && <span className="font-normal text-muted-foreground"> · {connectorName(chosenConnector)}</span>}</h2>
                    {!!sources.length && <SearchInput value={targetSearch} onChange={setTargetSearch} placeholder="Search new reference…" />}
                  </div>
                  <RefList rows={targetRows} checked={(n) => sameName(n, targetName)} onPick={(n) => setTargetName(n)} empty={locked ? 'Not available.' : !sources.length ? 'First choose what to replace. Only references of the same connector can take its place.' : targetSearch ? 'Nothing matches the search.' : 'There is no other reference for this connector. Create one in a solution in Power Apps, then refresh.'} />
                </section>
              </fieldset>
              <fieldset disabled={locked} aria-labelledby="fcs-flows" className="flex min-h-80 min-w-0 flex-1 flex-col lg:min-h-0">
                <div className="flex flex-wrap items-end gap-2 px-4 pb-2 pt-3 text-xs">
                  <div className="mr-2 self-center"><h2 id="fcs-flows" className="text-[13px] font-semibold">3. In these flows</h2><span className="text-muted-foreground" role="status">{sources.length ? `${flowRows.length} of ${affected.length} shown · ${chosen.length} selected` : ''}</span></div>
                  <SearchInput value={flowSearch} onChange={setFlowSearch} placeholder="Search flow or owner…" className="w-56" />
                  <Select className="w-32" aria-label="Flow status" value={state} onChange={(e) => setState(e.target.value)}><option value="">Any status</option>{Object.keys(STATE).map((s) => <option key={s}>{s}</option>)}</Select>
                  <Field label="Save as" className="ml-auto w-44"><Select value={saveAs} disabled={busy || !!impersonation} title={impersonation ? 'Stop impersonating to save as the owner of each flow' : 'Saving a flow needs access to the connection behind the new reference'} onChange={(e) => setSaveAs(e.target.value as SaveAs)}><option value="owner">Owner of each flow</option><option value="me">{meLabel}</option></Select></Field>
                </div>
                <div className="min-h-0 flex-1 overflow-auto">
                  <DataTable rows={flowRows} columns={columns} rowKey={(f) => f.id} selectable selected={selected} onSelectedChange={busy ? undefined : select} className="h-full"
                    empty={<EmptyState title={locked ? 'Locked' : !sources.length ? 'Choose the reference to replace' : 'No flows'} message={locked ? 'This tool needs another security role.' : !sources.length ? 'The cloud flows that use it are listed here.' : affected.length ? 'Nothing matches the search and filters.' : 'No flow uses the chosen reference.'} />} />
                </div>
              </fieldset>
            </div>
          </>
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
    <div className="max-h-72 min-h-24 flex-1 overflow-auto px-2 pb-2 lg:max-h-none">
      {!rows.length && <p className="px-1 py-3 text-xs text-muted-foreground">{empty}</p>}
      {shown.map((r) => (
        <label key={r.name} className={cn('flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 hover:bg-secondary/60', checked(r.name) && 'bg-primary/10')}>
          <input type={multiple ? 'checkbox' : 'radio'} name={multiple ? undefined : group} aria-label={r.displayName} className="mt-1 size-3.5 shrink-0 accent-[hsl(var(--primary))]" checked={checked(r.name)} onChange={(e) => onPick(r.name, e.target.checked)} />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium">
              <span className="break-words">{r.displayName}</span>
              {r.missing ? <Badge variant="destructive" title="Flows use it, but it does not exist in this environment">Missing</Badge> : !r.connected && <Badge variant="warning" title="No connection is chosen for this reference">No connection</Badge>}
              {!r.missing && !r.active && <Badge variant="secondary">Inactive</Badge>}
              {r.managed && <Badge variant="outline">Managed</Badge>}
            </span>
            {r.displayName !== r.name && <span className="block break-all font-mono text-xs text-muted-foreground">{r.name}</span>}
            <span className="block text-xs text-muted-foreground">{[multiple && connectorName(r.connector), r.owner].filter(Boolean).join(' · ')}</span>
          </span>
          <span className="shrink-0 pt-0.5 text-xs text-muted-foreground">{plural(r.flows, 'flow')}</span>
        </label>
      ))}
      {rows.length > shown.length && <p className="px-2 py-1 text-xs text-muted-foreground">{rows.length - shown.length} more. Search to narrow the list.</p>}
    </div>
  );
}
