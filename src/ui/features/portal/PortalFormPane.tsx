import * as React from 'react';
import { Loader2, Save } from 'lucide-react';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import type { EditorModel, PortalComponentDef, PortalRecord } from '../../../shared/services/portal/PortalService';
import type { LookupOption } from '../../../shared/services/portal/PortalAuthoring';
import { PortalFormService, type FormData, type FormDescription, type FormField, type LinkField } from '../../../shared/services/portal/PortalFormService';
import { MetadataService } from '../../../shared/services/MetadataService';
import { Badge, Button, Checkbox, Field, Input, Select, Textarea } from '../../components/ui/primitives';
import { LoadingState, Notice } from '../../components/common';
import { LookupPicker } from './PortalDialogs';

export interface PortalFormPaneProps {
  client: DataverseClient;
  model: EditorModel;
  comp: PortalComponentDef;
  websiteId: string;
  /** The record to edit; null with `creating` for a new one. */
  rec: PortalRecord | null;
  creating: boolean;
  onSaved: (id: string, created: boolean) => void;
  onCancel: () => void;
  onDirty: (dirty: boolean) => void;
}

const sameLinks = (a: Record<string, string[]>, b: Record<string, string[]>) => JSON.stringify(Object.entries(a).map(([k, v]) => [k, [...v].sort()]).sort()) === JSON.stringify(Object.entries(b).map(([k, v]) => [k, [...v].sort()]).sort());

/** Multi-select of linked records (web roles of a permission, permissions of a role) with a filter box. */
function LinkPicker({ options, value, onChange }: { options: LookupOption[]; value: string[]; onChange: (v: string[]) => void }) {
  const [q, setQ] = React.useState('');
  const selected = new Set(value);
  const shown = options.filter((o) => !q.trim() || o.name.toLowerCase().includes(q.trim().toLowerCase()));
  const toggle = (id: string) => onChange(selected.has(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div className="rounded-md border border-border">
      <div className="flex items-center gap-2 border-b border-border p-1.5">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter…" className="h-7" aria-label="Filter" />
        <span className="shrink-0 text-xs text-muted-foreground">{value.length} selected</span>
        {value.length > 0 && <Button size="xs" variant="ghost" onClick={() => onChange([])}>Clear</Button>}
      </div>
      <div className="max-h-56 overflow-auto p-1">
        {shown.slice(0, 400).map((o) => <div key={o.id} className="px-1.5 py-0.5 hover:bg-secondary"><Checkbox checked={selected.has(o.id)} onChange={() => toggle(o.id)} label={<span className="break-all">{o.name}</span>} /></div>)}
        {!shown.length && <div className="p-2 text-xs text-muted-foreground">Nothing to show.</div>}
        {shown.length > 400 && <div className="p-1 text-[11px] text-muted-foreground">Showing 400 of {shown.length}. Filter to narrow.</div>}
      </div>
    </div>
  );
}

export function PortalFormPane({ client, model, comp, websiteId, rec, creating, onSaved, onCancel, onDirty }: PortalFormPaneProps) {
  const kind = comp.form!;
  const [desc, setDesc] = React.useState<FormDescription | null>(null);
  const [orig, setOrig] = React.useState<FormData | null>(null);
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [links, setLinks] = React.useState<Record<string, string[]>>({});
  const [options, setOptions] = React.useState<Record<string, LookupOption[]>>({});
  const [tables, setTables] = React.useState<string[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');

  // Fields, options and (for an existing record) its values.
  React.useEffect(() => {
    if (!creating && !rec) { setOrig(null); setDesc(null); return; }
    let live = true;
    setLoading(true); setError(''); setDesc(null);
    (async () => {
      try {
        const d = await PortalFormService.describe(client, model, kind);
        const targets = Array.from(new Set([...d.fields.filter((f) => f.kind === 'lookup').map((f) => f.target!), ...d.links.map((l) => l.target)]));
        const [opts, data] = await Promise.all([
          Promise.all(targets.map(async (t) => [t, await PortalFormService.options(client, model, t, websiteId || undefined).catch(() => [])] as const)),
          creating ? Promise.resolve<FormData>({ values: {}, links: {} }) : PortalFormService.load(client, model, kind, rec!.id),
        ]);
        if (d.fields.some((f) => f.kind === 'table')) MetadataService.listEntities(client).then((l) => live && setTables(l.map((e) => e.LogicalName)), () => undefined);
        if (!live) return;
        const init: Record<string, string> = {};
        for (const f of d.fields) init[f.key] = data.values[f.key] ?? (f.kind === 'bool' ? 'false' : f.kind === 'choice' ? f.options?.[0]?.value ?? '' : '');
        const lk: Record<string, string[]> = {};
        for (const l of d.links) lk[l.key] = data.links[l.key] ?? [];
        setDesc(d); setOptions(Object.fromEntries(opts)); setOrig({ ...data, values: init, links: lk }); setValues(init); setLinks(lk);
      } catch (e) {
        if (live) setError((e as Error).message);
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
    // `rec` is a new object each time the item is (re)opened, so a saved item is read again.
  }, [client, model, kind, rec, creating, websiteId]);

  const dirty = !!orig && (JSON.stringify(values) !== JSON.stringify(orig.values) || !sameLinks(links, orig.links));
  React.useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  React.useEffect(() => () => onDirty(false), [onDirty]);

  const save = async () => {
    if (!orig) return;
    setBusy(true); setError('');
    try {
      const id = await PortalFormService.save(client, model, kind, websiteId || undefined, { id: creating ? undefined : rec?.id, values, links }, orig);
      onSaved(id, creating);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!creating && !rec) return null;
  if (loading || !desc) return error ? <div className="p-3"><Notice tone="danger" title="Could not open">{error}</Notice></div> : <LoadingState label="Opening…" />;

  const set = (key: string, v: string) => setValues((cur) => ({ ...cur, [key]: v }));
  const render = (f: FormField) => (
    <Field key={f.key} label={`${f.label}${f.required ? ' *' : ''}`} hint={f.kind === 'bool' ? undefined : f.hint}>
      {f.kind === 'bool' ? <div><Checkbox checked={values[f.key] === 'true'} onChange={(v) => set(f.key, String(v))} label={f.hint ?? f.label} /></div>
        : f.kind === 'lookup' ? <LookupPicker options={(options[f.target!] ?? []).filter((o) => o.id !== rec?.id)} value={values[f.key] ?? ''} onChange={(v) => set(f.key, v)} required={f.required} />
        : f.kind === 'choice' ? <Select value={values[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)}>{(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
        : f.kind === 'textarea' ? <Textarea rows={3} value={values[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} />
        : f.kind === 'table' ? <><Input value={values[f.key] ?? ''} list="ppsc-form-tables" onChange={(e) => set(f.key, e.target.value.trim().toLowerCase())} className="font-mono" /><datalist id="ppsc-form-tables">{tables.map((t) => <option key={t} value={t} />)}</datalist></>
        : <Input value={values[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} />}
    </Field>
  );
  const groups: { name: string; fields: FormField[] }[] = [];
  for (const f of desc.fields) {
    const name = f.group ?? '';
    const g = groups.find((x) => x.name === name);
    if (g) g.fields.push(f); else groups.push({ name, fields: [f] });
  }
  const link = (l: LinkField) => (
    <Field key={l.key} label={l.label} hint={l.hint}>
      <LinkPicker options={options[l.target] ?? []} value={links[l.key] ?? []} onChange={(v) => setLinks((cur) => ({ ...cur, [l.key]: v }))} />
    </Field>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="form-pane">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
        <span className="text-[13px] font-semibold">{creating ? `New ${desc.spec.noun}` : rec?.name}</span>
        {dirty && <Badge variant="warning">unsaved</Badge>}
        <span className="ml-auto flex items-center gap-2">
          {creating && <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>}
          <Button size="sm" disabled={busy || !dirty} onClick={() => void save()}>{busy ? <Loader2 className="animate-spin" /> : <Save />} {creating ? 'Create' : 'Save'}</Button>
        </span>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4">
        {error && <Notice tone="danger" title="Could not save">{error}</Notice>}
        {groups.map((g) => (
          <div key={g.name} className="space-y-3">
            {g.name && <div className="border-b border-border pb-1 text-[12px] font-semibold text-muted-foreground">{g.name}</div>}
            <div className={g.name === 'Privileges' ? 'grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3' : 'space-y-3'}>{g.fields.map(render)}</div>
          </div>
        ))}
        {desc.links.map(link)}
        {model === 'enhanced' && kind !== 'sitemarker' && <div className="text-[11px] text-muted-foreground">Saved to the site’s components. The links between roles and permissions are stored in the permission, as Power Pages does.</div>}
      </div>
    </div>
  );
}
