import * as React from 'react';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import { MetadataService } from '../../../shared/services/MetadataService';
import type { MoverSolution } from '../../../shared/services/SolutionMoverService';
import { readAssembly, type AssemblyClass, type AssemblyInfo } from '../../../shared/services/plugins/DotNetAssembly';
import { AssemblyBackupService } from '../../../shared/services/plugins/AssemblyBackupService';
import {
  IMAGE_TYPES, PluginRegistrationService as Reg, STAGES, defaultStepName, planUpdate, validateImage, validateStep,
  type PluginAssembly, type PluginStep, type PluginType, type StepDraft, type StepImage,
} from '../../../shared/services/plugins/PluginRegistrationService';
import { downloadBlob, preciseTimestamp } from '../../../shared/utils/browser';
import { Button, Checkbox, Field, Input, Select, Textarea } from '../../components/ui/primitives';
import { EntityPicker } from '../../components/TablePicker';
import { Notice, SearchInput } from '../../components/common';
import { Dialog } from '../../components/Dialog';
import { FileDrop } from '../../components/FileDrop';
import { errorText, useAction, useAsync } from '../../hooks/useEnv';

const Problems = ({ list, tone = 'danger' }: { list: string[]; tone?: 'danger' | 'warning' }) => (list.length ? <Notice tone={tone}>{list.map((p, i) => <div key={i}>{p}</div>)}</Notice> : null);

export function SolutionSelect({ value, onChange, solutions }: { value: string; onChange: (v: string) => void; solutions: MoverSolution[] }) {
  return (
    <Field label="Add to solution" hint="Optional. Without one, the component is only in the default solution.">
      <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Add to solution">
        <option value="">None</option>
        {solutions.map((s) => <option key={s.id} value={s.uniqueName}>{s.name}</option>)}
      </Select>
    </Field>
  );
}

/** Register a new assembly, or replace the DLL of a registered one. */
export function AssemblyDialog({ client, current, types, solutions, onClose, onDone }: {
  client: DataverseClient; current?: PluginAssembly; types: PluginType[]; solutions: MoverSolution[]; onClose: () => void; onDone: (id: string, failed: string[], info: AssemblyInfo) => void;
}) {
  const [file, setFile] = React.useState<{ name: string; bytes: Uint8Array; info: AssemblyInfo } | null>(null);
  const [problem, setProblem] = React.useState('');
  const [chosen, setChosen] = React.useState<Set<string>>(new Set());
  const [solution, setSolution] = React.useState('');
  const [backup, setBackup] = React.useState(true);
  const plan = current && file ? planUpdate(current, types, file.info) : null;
  const offered: AssemblyClass[] = plan ? plan.added : file?.info.classes ?? [];

  const pick = async (f: File) => {
    setFile(null); setProblem('');
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const info = await readAssembly(bytes);
      setFile({ name: f.name, bytes, info });
      setChosen(new Set(info.classes.filter((c) => c.kind !== 'possible').map((c) => c.typeName)));
    } catch (e) { setProblem(errorText(e)); }
  };

  const save = useAction(async () => {
    if (!file) return;
    const classes = offered.filter((c) => chosen.has(c.typeName));
    if (!current) {
      const r = await Reg.register(client, file.bytes, file.info, classes, { solution });
      onDone(r.id, r.failed, file.info);
      return;
    }
    // Without the backup the update does not start.
    if (backup) { const old = await AssemblyBackupService.file(client, current); downloadBlob(`${current.name}_${current.version}_${preciseTimestamp()}.dll`, new Blob([old.bytes as BlobPart])); }
    const r = await Reg.update(client, current, file.bytes, file.info, plan!, classes);
    onDone(current.id, r.failed, file.info);
  }, `Assembly “${current?.name ?? file?.info.name ?? ''}” was not ${current ? 'updated' : 'registered'}`);

  return (
    <Dialog open onOpenChange={(v) => !v && !save.busy && onClose()} wide title={current ? `Update ${current.name}` : 'Register new assembly'}
      description="The DLL is read in your browser and sent only to this environment."
      footer={<><Button variant="outline" disabled={save.busy} onClick={onClose}>Cancel</Button><Button disabled={save.busy || !file || !!plan?.problems.length} onClick={() => void save.run()}>{save.busy ? 'Working…' : current ? 'Update assembly' : 'Register'}</Button></>}
    >
      <div className="space-y-3 text-[13px]">
        <FileDrop tone={current ? 'primary' : 'success'} label="Assembly file" accept={['.dll']} title={current ? 'Drop the new plug-in assembly here, or click to choose it' : 'Drop a plug-in assembly here, or click to choose it'} hint={current ? 'The .dll that replaces the registered one' : 'Plug-in assembly (.dll)'}
          fileName={file?.name} fileHint="Click to choose another file" disabled={save.busy} onFile={(f) => void pick(f)} />
        {problem && <Notice tone="danger">{problem}</Notice>}
        {file && (
          <>
            <div className="font-mono text-xs">{file.info.name}, Version={file.info.version}, Culture={file.info.culture}, PublicKeyToken={file.info.publicKeyToken || 'null'}</div>
            {plan && <Problems list={plan.problems} />}
            {plan && <Problems list={plan.warnings} tone="warning" />}
            {!current && !file.info.publicKeyToken && <Notice tone="warning">This assembly is not signed. Dataverse normally asks for a signed assembly.</Notice>}
            {!!plan?.removed.length && !plan.problems.length && <Notice tone="warning" title="Will be unregistered (not in the new file, no steps)">{plan.removed.map((t) => t.typeName).join(', ')}</Notice>}
            <div>
              <div className="mb-1 font-medium">{current ? 'New classes to register' : 'Classes to register'}</div>
              {offered.map((c) => (
                <div key={c.typeName} className="flex items-center gap-2 py-0.5">
                  <Checkbox checked={chosen.has(c.typeName)} onChange={(v) => setChosen((s) => { const n = new Set(s); if (v) n.add(c.typeName); else n.delete(c.typeName); return n; })} label={c.typeName} />
                  <span className="text-xs text-muted-foreground">{c.kind === 'plugin' ? 'plug-in' : c.kind === 'workflow' ? 'workflow activity' : `perhaps a plug-in: its base class ${c.base} is in another DLL`}</span>
                </div>
              ))}
              {!offered.length && <div className="text-muted-foreground">{current ? 'No new classes in this file.' : 'No plug-in or workflow activity classes were found in this file.'}</div>}
            </div>
            {current && <Checkbox checked={backup} onChange={setBackup} label="Download the current DLL first" />}
            {!current && <SolutionSelect value={solution} onChange={setSolution} solutions={solutions} />}
          </>
        )}
      </div>
    </Dialog>
  );
}

function ColumnPicker({ client, table, value, onChange, label, all }: { client: DataverseClient; table: string; value: string; onChange: (v: string) => void; label: string; all: string }) {
  const [search, setSearch] = React.useState('');
  const columns = useAsync(table ? () => MetadataService.getAttributes(client, table) : null, [client, table]);
  const chosen = value.split(',').map((x) => x.trim()).filter(Boolean);
  const text = search.trim().toLowerCase();
  const shown = (columns.data ?? []).filter((c) => !text || c.LogicalName.includes(text) || (c.DisplayName?.UserLocalizedLabel?.Label ?? '').toLowerCase().includes(text));
  return (
    <Field label={label} hint={chosen.length ? `${chosen.length} chosen` : all}>
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder="Logical names, separated by commas" aria-label={label} className="font-mono text-xs" />
      {table && (
        <div className="mt-1 rounded-md border border-border p-2">
          <SearchInput value={search} onChange={setSearch} placeholder="Search columns…" />
          <div className="mt-1 max-h-36 overflow-auto">
            {shown.map((c) => <div key={c.LogicalName}><Checkbox checked={chosen.includes(c.LogicalName)} onChange={(v) => onChange((v ? [...chosen, c.LogicalName] : chosen.filter((x) => x !== c.LogicalName)).join(','))} label={`${c.DisplayName?.UserLocalizedLabel?.Label ?? c.LogicalName} (${c.LogicalName})`} /></div>)}
            {columns.loading && 'Reading columns…'}
            {!!columns.error && <span className="text-destructive">{errorText(columns.error)}</span>}
          </div>
        </div>
      )}
    </Field>
  );
}

export function StepDialog({ client, type, step, copy, solutions, onClose, onDone }: {
  client: DataverseClient; type: PluginType; step?: PluginStep; /** Start a new step from this one. */ copy?: boolean; solutions: MoverSolution[]; onClose: () => void; onDone: (name: string) => void;
}) {
  const editing = !!step && !copy;
  const [d, setD] = React.useState<StepDraft>(() => ({
    id: editing ? step!.id : undefined, typeId: type.id, name: step?.name ?? '', messageId: step?.messageId ?? '', message: step?.message ?? '', filterId: step?.filterId, table: step?.table ?? '', stage: step?.stage ?? 40, mode: step?.mode ?? 0, rank: step?.rank ?? 1,
    filteringAttributes: step?.filteringAttributes ?? '', description: step?.description ?? '', configuration: step?.configuration ?? '', asyncAutoDelete: step?.asyncAutoDelete ?? true, secureConfiguration: '',
    secureConfigId: editing ? step!.secureConfigId : undefined, runAs: step?.runAsId ?? '', hadRunAs: editing && !!step!.runAsId,
  }));
  const [named, setNamed] = React.useState(!!step);
  const [solution, setSolution] = React.useState('');
  const messages = useAsync(editing ? null : () => Reg.messages(client), [client, editing]);
  const tables = useAsync(!editing && d.messageId ? () => Reg.tables(client, d.messageId) : null, [client, editing, d.messageId]);
  const change = (p: Partial<StepDraft>) => setD((o) => { const n = { ...o, ...p }; return named || 'name' in p ? n : { ...n, name: defaultStepName(type.typeName, n.message, n.table) }; });
  const setMessage = (name: string) => change({ message: name, messageId: messages.data?.find((m) => m.name.toLowerCase() === name.trim().toLowerCase())?.id ?? '', filterId: undefined, table: '' });
  const setTable = (table: string) => change({ table, filterId: tables.data?.find((t) => t.table === table.trim().toLowerCase())?.filterId });
  const problems = validateStep(d);
  if (d.table && !d.filterId) problems.push(`${d.message || 'This message'} is not available on “${d.table}”.`);
  const save = useAction(async () => { await Reg.saveStep(client, d, solution); onDone(d.name.trim()); }, `Step “${d.name.trim()}” was not ${editing ? 'updated' : 'registered'}`);

  return (
    <Dialog open onOpenChange={(v) => !v && !save.busy && onClose()} wide title={editing ? 'Edit step' : 'Register new step'} description={type.typeName}
      footer={<><Button variant="outline" disabled={save.busy} onClick={onClose}>Cancel</Button><Button disabled={save.busy || !!problems.length} onClick={() => void save.run()}>{save.busy ? 'Saving…' : editing ? 'Save step' : 'Register step'}</Button></>}
    >
      <div className="grid gap-3 text-[13px] md:grid-cols-2">
        <Field label="Message" hint={editing ? 'To change the message or table, copy the step.' : messages.loading ? 'Reading messages…' : undefined}>
          <Input value={d.message} disabled={editing} list="ppsc-messages" onChange={(e) => setMessage(e.target.value)} placeholder="Create, Update, …" aria-label="Message" />
          <datalist id="ppsc-messages">{messages.data?.map((m) => <option key={m.id} value={m.name} />)}</datalist>
        </Field>
        <Field label="Table" hint={editing ? undefined : tables.loading ? 'Reading tables…' : 'Empty: every table the message supports.'}>
          <EntityPicker value={d.table} disabled={editing || !d.messageId || tables.loading} onChange={setTable} placeholder={d.messageId || editing ? 'Every table' : 'Choose a message first'} tables={(tables.data ?? []).map((t) => ({ logicalName: t.table }))} />
        </Field>
        <Field label="Stage">
          <Select value={d.stage} onChange={(e) => change({ stage: Number(e.target.value) })} aria-label="Stage">
            {!STAGES[d.stage] && <option value={d.stage}>{d.stage}</option>}
            {Object.entries(STAGES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
        </Field>
        <Field label="Mode"><Select value={d.mode} onChange={(e) => change({ mode: Number(e.target.value) })} aria-label="Mode"><option value={0}>Synchronous</option><option value={1}>Asynchronous</option></Select></Field>
        <Field label="Execution order"><Input type="number" min={0} value={Number.isNaN(d.rank) ? '' : d.rank} onChange={(e) => change({ rank: e.target.value === '' ? NaN : Number(e.target.value) })} aria-label="Execution order" /></Field>
        <Field label="Run as" hint="Empty: the calling user."><Input value={d.runAs} onChange={(e) => change({ runAs: e.target.value })} placeholder="E-mail, full name or user ID" aria-label="Run as" /></Field>
        <Field label="Name" className="md:col-span-2"><Input value={d.name} onChange={(e) => { setNamed(true); change({ name: e.target.value }); }} aria-label="Step name" /></Field>
        <Field label="Description" className="md:col-span-2"><Input value={d.description} maxLength={256} onChange={(e) => change({ description: e.target.value })} aria-label="Description" /></Field>
        {/^Update/.test(d.message) && <div className="md:col-span-2"><ColumnPicker client={client} table={d.filterId ? d.table : ''} value={d.filteringAttributes} onChange={(v) => change({ filteringAttributes: v })} label="Filtering columns" all="None: runs on every update. Choose columns to avoid needless runs." /></div>}
        <Field label="Unsecure configuration"><Textarea rows={3} value={d.configuration} onChange={(e) => change({ configuration: e.target.value })} aria-label="Unsecure configuration" /></Field>
        <Field label="Secure configuration" hint={d.secureConfigId ? 'One is stored. Leave empty to keep it.' : copy && step?.secureConfigId ? 'The secure configuration is not copied: enter it again.' : 'Only administrators can read it later.'}><Textarea rows={3} value={d.secureConfiguration} onChange={(e) => change({ secureConfiguration: e.target.value })} aria-label="Secure configuration" /></Field>
        {d.mode === 1 && <Checkbox checked={d.asyncAutoDelete} onChange={(v) => change({ asyncAutoDelete: v })} label="Delete the system job when it succeeds" />}
        {!editing && <SolutionSelect value={solution} onChange={setSolution} solutions={solutions} />}
        {!!d.message && <div className="md:col-span-2"><Problems list={problems} tone="warning" /></div>}
      </div>
    </Dialog>
  );
}

/** PreImage, PostImage or (for both) Image; numbered when the step already has an image with that name or alias. Pure. */
export function defaultImageName(type: number, images: Pick<StepImage, 'name' | 'alias'>[]): string {
  const base = ['PreImage', 'PostImage'][type] ?? 'Image';
  const taken = new Set(images.flatMap((i) => [i.name.toLowerCase(), i.alias.toLowerCase()]));
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base}${n}`;
  return name;
}

export function ImageDialog({ client, step, image, onClose, onDone }: { client: DataverseClient; step: PluginStep; image?: StepImage; onClose: () => void; onDone: (name: string) => void }) {
  const [d, setD] = React.useState(() => {
    const type = image?.type ?? (step.message.startsWith('Create') ? 1 : 0);
    const name = defaultImageName(type, step.images);
    return { id: image?.id, name: image?.name ?? name, alias: image?.alias ?? name, type, attributes: image?.attributes ?? '' };
  });
  /** The proposed name follows the type of a new image, as long as the user has not typed another one. */
  const setType = (type: number) => {
    const [was, now] = [d.type, type].map((t) => defaultImageName(t, step.images));
    setD({ ...d, type, ...(!image && d.name === was ? { name: now } : {}), ...(!image && d.alias === was ? { alias: now } : {}) });
  };
  const problems = validateImage(d, step);
  const save = useAction(async () => { await Reg.saveImage(client, step, d); onDone(d.name.trim()); }, `Image “${d.name.trim()}” of step “${step.name}” was not ${image ? 'updated' : 'registered'}`);
  return (
    <Dialog open onOpenChange={(v) => !v && !save.busy && onClose()} title={image ? 'Edit image' : 'Register new image'} description={step.name}
      footer={<><Button variant="outline" disabled={save.busy} onClick={onClose}>Cancel</Button><Button disabled={save.busy || !!problems.length} onClick={() => void save.run()}>{image ? 'Save image' : 'Register image'}</Button></>}
    >
      <div className="space-y-3 text-[13px]">
        <Field label="Image type"><Select value={d.type} onChange={(e) => setType(Number(e.target.value))} aria-label="Image type">{IMAGE_TYPES.map((l, i) => <option key={l} value={i}>{l}</option>)}</Select></Field>
        <Field label="Name"><Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} aria-label="Image name" /></Field>
        <Field label="Alias" hint="The key your code uses to read the image."><Input value={d.alias} onChange={(e) => setD({ ...d, alias: e.target.value })} aria-label="Alias" /></Field>
        <ColumnPicker client={client} table={step.table} value={d.attributes} onChange={(v) => setD({ ...d, attributes: v })} label="Columns" all="None chosen: all columns, which is slower." />
        <Problems list={problems} tone="warning" />
      </div>
    </Dialog>
  );
}
