import * as React from 'react';
import { Copy, Download, Image as ImageIcon, Pencil, Plug, Plus, Power, RefreshCw, Trash2, Upload } from 'lucide-react';
import type { FeatureProps } from '../types';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import type { DataverseEnvironment } from '../../../shared/types/environment';
import { SolutionMoverService, canReceive } from '../../../shared/services/SolutionMoverService';
import { IMAGE_TYPES, ISOLATION, PluginRegistrationService as Reg, STAGES, type PluginAssembly, type PluginStep, type PluginType, type StepImage } from '../../../shared/services/plugins/PluginRegistrationService';
import { AssemblyBackupService } from '../../../shared/services/plugins/AssemblyBackupService';
import { downloadBlob } from '../../../shared/utils/browser';
import { Badge, Button, Checkbox } from '../../components/ui/primitives';
import { EmptyState, ErrorState, FactList, LoadingState, NameChips, StateBadge, Notice, PanelHeader, SearchInput } from '../../components/common';
import { useConfirm } from '../../components/Dialog';
import { useAction, useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { useAppStore } from '../../state/appStore';
import { cn } from '../../lib/cn';
import { AssemblyDialog, ImageDialog, StepDialog } from './PluginDialogs';

type Open =
  | { kind: 'assembly'; update: boolean }
  | { kind: 'step'; type: PluginType; step?: PluginStep; copy?: boolean }
  | { kind: 'image'; step: PluginStep; image?: StepImage };

export default function PluginRegistration(_: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  if (!env || !client) return <EmptyState title="No environment" message="Select a Dataverse environment first." />;
  return <Registration key={env.id} env={env} client={client} />;
}

const IconButton = ({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) => (
  <Button variant="ghost" size="iconSm" aria-label={label} title={label} disabled={disabled} onClick={onClick}>{children}</Button>
);

function Registration({ env, client }: { env: DataverseEnvironment; client: DataverseClient }) {
  const notify = useAppStore((s) => s.notify);
  const { confirm, dialog } = useConfirm();
  const [search, setSearch] = React.useState('');
  const [typeSearch, setTypeSearch] = React.useState('');
  const [microsoft, setMicrosoft] = React.useState(false);
  const [selectedId, setSelectedId] = React.useState('');
  const [open, setOpen] = React.useState<Open | null>(null);
  const assemblies = useAsync(() => Reg.assemblies(client), [client]);
  const solutions = useAsync(() => SolutionMoverService.solutions(client).then((l) => l.filter(canReceive)), [client]);
  // The id travels with the rows, so the classes of the assembly chosen before are never shown under another one.
  const loaded = useAsync(selectedId ? () => Reg.types(client, selectedId).then((types) => ({ id: selectedId, types })) : null, [client, selectedId]);

  const text = search.trim().toLowerCase();
  const list = (assemblies.data ?? []).filter((a) => (microsoft || !a.microsoft) && (!text || a.name.toLowerCase().includes(text)));
  const current = assemblies.data?.find((a) => a.id === selectedId);
  const types = loaded.data && loaded.data.id === selectedId ? loaded.data.types : undefined;
  const wanted = typeSearch.trim().toLowerCase();
  const shown = types?.map((t) => ({ ...t, visible: !wanted || t.typeName.toLowerCase().includes(wanted) ? t.steps : t.steps.filter((s) => [s.name, s.message, s.table].some((v) => v.toLowerCase().includes(wanted))) }))
    .filter((t) => !wanted || t.visible.length || t.typeName.toLowerCase().includes(wanted));

  const act = useAction(async (what: string, done: string, fn: () => Promise<unknown>) => {
    try { await fn(); notify({ tone: 'success', title: `${what} was ${done}` }); }
    // Also after a failure: part of it may have been done.
    finally { loaded.reload(); }
  }, (what, done) => `${what} was not ${done}`);

  const finish = (message: string) => { setOpen(null); notify({ tone: 'success', title: message }); loaded.reload(); };

  const removeAssembly = async (a: PluginAssembly, all: PluginType[]) => {
    const steps = all.reduce((n, t) => n + t.steps.length, 0);
    const ok = await confirm({
      title: `Unregister ${a.name}?`, destructive: true, confirmLabel: 'Unregister assembly', typeToConfirm: a.name,
      message: `This deletes the assembly, ${all.length} class(es) and ${steps} step(s) with their images from ${env.name}. It cannot be undone. Use Plugin Assembly Backup first to keep the DLL and a list of the steps.`,
    });
    if (!ok) return;
    await act.run(`Assembly “${a.name}”`, 'unregistered', async () => { await Reg.unregister(client, all, a); setSelectedId(''); });
    assemblies.reload();
  };
  const removeType = async (t: PluginType) => {
    if (await confirm({ title: `Unregister ${t.typeName}?`, destructive: true, confirmLabel: 'Unregister class', message: `This deletes the class and its ${t.steps.length} step(s) with their images. It cannot be undone.` })) await act.run(`Class “${t.typeName}”`, 'unregistered', () => Reg.unregister(client, [t]));
  };
  const removeStep = async (s: PluginStep) => {
    if (await confirm({ title: 'Unregister this step?', destructive: true, confirmLabel: 'Unregister step', message: `${s.name}: the step, its ${s.images.length} image(s) and its secure configuration are deleted. Disable it instead if you may need it again.` })) await act.run(`Step “${s.name}”`, 'unregistered', () => Reg.deleteStep(client, s));
  };
  const toggle = async (s: PluginStep) => {
    if (s.enabled && !(await confirm({ title: 'Disable this step?', destructive: true, confirmLabel: 'Disable step', message: `${s.name} no longer runs until it is enabled again.` }))) return;
    await act.run(`Step “${s.name}”`, s.enabled ? 'disabled' : 'enabled', () => Reg.setEnabled(client, s, !s.enabled));
  };
  const removeImage = async (s: PluginStep, i: StepImage) => {
    if (await confirm({ title: `Unregister image ${i.name}?`, destructive: true, confirmLabel: 'Unregister image', message: `Code that reads the alias “${i.alias}” no longer finds it.` })) await act.run(`Image “${i.name}” of step “${s.name}”`, 'unregistered', () => Reg.deleteImage(client, i));
  };
  const download = useAction(async (a: PluginAssembly) => { const f = await AssemblyBackupService.file(client, a); downloadBlob(f.name, new Blob([f.bytes as BlobPart])); }, (a) => `Assembly “${a.name}” was not downloaded`);
  const busy = act.busy;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Plugin Registration Manager" icon={<Plug className="size-4" />} subtitle={`${env.name} · assemblies, classes, steps and images`}
        actions={<><Button size="sm" variant="outline" disabled={assemblies.loading || loaded.loading} onClick={() => { assemblies.reload(); loaded.reload(); }}><RefreshCw /> Refresh</Button><Button size="sm" onClick={() => setOpen({ kind: 'assembly', update: false })}><Plus /> Register assembly</Button></>} />
      <div className="flex min-h-0 flex-1">
        <div className="flex w-72 shrink-0 flex-col border-r border-border">
          <div className="space-y-2 border-b border-border p-2"><SearchInput value={search} onChange={setSearch} placeholder="Search assemblies…" /><Checkbox checked={microsoft} onChange={setMicrosoft} label="Show Microsoft assemblies" /></div>
          <div className="min-h-0 flex-1 overflow-auto">
            {assemblies.error ? <ErrorState error={assemblies.error} onRetry={assemblies.reload} /> : !assemblies.data ? <LoadingState label="Reading assemblies…" /> : !list.length ? <EmptyState title="No assemblies" message={text ? 'Nothing matches the search.' : 'Register your first assembly.'} /> : list.map((a) => (
              <button key={a.id} type="button" onClick={() => setSelectedId(a.id)} className={cn('block w-full border-b border-border px-3 py-2 text-left text-[13px] hover:bg-secondary', a.id === selectedId && 'bg-secondary')}>
                <div className="truncate font-medium">{a.name}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">{a.version}{a.managed && <Badge variant="secondary">Managed</Badge>}{a.packageId && <Badge variant="secondary">Package</Badge>}</div>
              </button>
            ))}
          </div>
        </div>
        <div className="min-h-0 min-w-0 flex-1 overflow-auto p-4">
          {!current ? <EmptyState title="Choose an assembly" message="Its plug-in classes, steps and images are shown here." /> : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-semibold">{current.name}</div>
                  <FactList className="mt-1" items={[['Version', current.version], ['Key', current.publicKeyToken || 'none'], ['Isolation', ISOLATION[current.isolation] ?? current.isolation], ['Modified', current.modifiedOn && new Date(current.modifiedOn).toLocaleString()]]} />
                </div>
                <Button size="sm" variant="outline" disabled={download.busy} onClick={() => void download.run(current)}><Download /> Download</Button>
                <Button size="sm" variant="outline" disabled={!types || busy || current.managed || !!current.packageId} onClick={() => setOpen({ kind: 'assembly', update: true })}><Upload /> Update</Button>
                <Button size="sm" variant="outline" disabled={!types || busy || current.managed || !!current.packageId} onClick={() => void removeAssembly(current, types!)}><Trash2 /> Unregister</Button>
              </div>
              {current.managed && <Notice>This assembly comes from a managed solution. It is updated or removed through that solution; you can still add your own steps.</Notice>}
              {current.packageId && !current.managed && <Notice>This assembly belongs to a plug-in package. Its steps can be managed here; the package itself is updated with the pac CLI or Visual Studio.</Notice>}
              <SearchInput value={typeSearch} onChange={setTypeSearch} placeholder="Search class, step, message, table…" className="max-w-sm" />
              {loaded.error ? <ErrorState error={loaded.error} onRetry={loaded.reload} /> : !shown ? <LoadingState label="Reading classes and steps…" /> : !shown.length ? <EmptyState title="No classes" message={wanted ? 'Nothing matches the search.' : 'No class of this assembly is registered. Use Update to register them.'} /> : shown.map((t) => (
                <section key={t.id} className="rounded-md border border-border" aria-label={t.typeName}>
                  <div className="flex items-center gap-2 bg-panel/50 px-3 py-1.5">
                    <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium">{t.typeName}</span>
                    {t.workflow ? <Badge variant="secondary">Workflow activity</Badge> : <Button size="xs" variant="outline" disabled={busy} onClick={() => setOpen({ kind: 'step', type: t })}><Plus /> Step</Button>}
                    <IconButton label={`Unregister class ${t.typeName}`} disabled={busy || t.managed || !!current.packageId} onClick={() => void removeType(t)}><Trash2 /></IconButton>
                  </div>
                  {t.visible.map((s) => (
                    <div key={s.id} role="group" aria-label={`${s.message} of ${s.table || 'any table'}`} className="space-y-2 border-t border-border px-3 py-2.5 text-[13px]">
                      <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
                        <div className="min-w-[200px] flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{s.message}</span>
                            {s.table ? <code className="break-all font-mono text-violet">{s.table}</code> : <span className="text-muted-foreground">any table</span>}
                            <StateBadge on={s.enabled} />{s.managed && <Badge variant="secondary">Managed</Badge>}
                          </div>
                          <div className="mt-0.5 break-words text-xs text-muted-foreground">{s.name}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <IconButton label="Add image" disabled={busy || s.managed} onClick={() => setOpen({ kind: 'image', step: s })}><ImageIcon /></IconButton>
                          <IconButton label="Edit step" disabled={busy || s.managed} onClick={() => setOpen({ kind: 'step', type: t, step: s })}><Pencil /></IconButton>
                          <IconButton label="Copy step" disabled={busy} onClick={() => setOpen({ kind: 'step', type: t, step: s, copy: true })}><Copy /></IconButton>
                          <IconButton label={s.enabled ? 'Disable step' : 'Enable step'} disabled={busy} onClick={() => void toggle(s)}><Power /></IconButton>
                          <IconButton label="Unregister step" disabled={busy || s.managed} onClick={() => void removeStep(s)}><Trash2 /></IconButton>
                        </div>
                      </div>
                      <FactList items={[['Stage', STAGES[s.stage] ?? s.stage], ['Mode', s.mode === 1 ? 'Asynchronous' : 'Synchronous'], ['Order', s.rank], ['Runs as', s.runAsId && (s.runAsName ?? s.runAsId)], ['Secure configuration', s.secureConfigId && 'Yes']]} />
                      {(s.filteringAttributes || /^Update/.test(s.message)) && <FactList items={[['Runs when changed', <NameChips key="c" names={s.filteringAttributes} empty="Any column" />]]} />}
                      {!!s.images.length && (
                        <ul aria-label="Images" className="space-y-1.5">
                          {s.images.map((i) => (
                            <li key={i.id} className="flex items-start gap-2 rounded-md border border-border bg-panel px-2.5 py-2">
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"><Badge variant="outline">{i.type === 2 ? 'Pre- and post-image' : IMAGE_TYPES[i.type]}</Badge><span className="break-all font-medium">{i.name}</span><FactList items={[['Alias', <code key="a" className="break-all font-mono">{i.alias}</code>]]} /></div>
                                <FactList items={[['Columns', <NameChips key="c" names={i.attributes} />]]} />
                              </div>
                              <IconButton label={`Edit image ${i.name}`} disabled={busy || s.managed} onClick={() => setOpen({ kind: 'image', step: s, image: i })}><Pencil /></IconButton>
                              <IconButton label={`Unregister image ${i.name}`} disabled={busy || s.managed} onClick={() => void removeImage(s, i)}><Trash2 /></IconButton>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                  {!t.workflow && !t.steps.length && <div className="border-t border-border px-3 py-1.5 text-xs text-muted-foreground">No steps: this plug-in never runs.</div>}
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
      {open?.kind === 'assembly' && <AssemblyDialog client={client} current={open.update ? current : undefined} types={types ?? []} solutions={solutions.data ?? []} onClose={() => { setOpen(null); loaded.reload(); }}
        onDone={(id, failed, info) => {
          setOpen(null); setSelectedId(id); assemblies.reload(); loaded.reload();
          const done = `Assembly “${info.name}” ${info.version} was ${open.update ? 'updated' : 'registered'}`;
          notify(failed.length ? { tone: 'warning', title: `${done}, but ${failed.length} class(es) were not registered`, message: failed.join('\n') } : { tone: 'success', title: done });
        }} />}
      {open?.kind === 'step' && <StepDialog client={client} type={open.type} step={open.step} copy={open.copy} solutions={solutions.data ?? []} onClose={() => setOpen(null)} onDone={(name) => finish(`Step “${name}” was ${open.step && !open.copy ? 'updated' : 'registered'}`)} />}
      {open?.kind === 'image' && <ImageDialog client={client} step={open.step} image={open.image} onClose={() => setOpen(null)} onDone={(name) => finish(`Image “${name}” of step “${open.step.name}” was ${open.image ? 'updated' : 'registered'}`)} />}
      {dialog}
    </div>
  );
}
