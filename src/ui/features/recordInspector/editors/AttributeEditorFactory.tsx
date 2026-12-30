import * as React from 'react';
import { DatePicker } from '../../../components/DatePicker';
import { ChevronDown, FileUp, Image as ImageIcon, Loader2, Search, X } from 'lucide-react';
import type { DataverseClient } from '../../../../shared/dataverse/DataverseClient';
import type { EditorAttribute, EditorValue, FileValue, LookupValue } from '../../../../shared/services/recordEditor/types';
import { LookupResolverService, type LookupCandidate } from '../../../../shared/services/recordEditor/LookupResolverService';
import { bytesToBase64 } from '../../../../shared/utils/encoding';
import { Badge, Button, Checkbox, Input, Select, Switch, Textarea } from '../../../components/ui/primitives';
import { EntityPicker } from '../../../components/TablePicker';
import { cn } from '../../../lib/cn';

export interface EditorProps {
  attr: EditorAttribute;
  value: EditorValue;
  onChange: (v: EditorValue) => void;
  client: DataverseClient;
  record: Record<string, any>;
  invalid?: boolean;
  autoFocus?: boolean;
}

// ---------------- date helpers ----------------

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO (UTC) → value for <input type="datetime-local"> in the user's local time. */
export function isoToLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Time-zone independent: the stored wall clock is the UTC component of the ISO value. */
export function isoToWallClockInput(iso: string | null): string {
  if (!iso) return '';
  return String(iso).slice(0, 16);
}

export function localInputToIso(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toISOString();
}

export function wallClockInputToIso(v: string): string | null {
  return v ? `${v}:00Z` : null;
}

// ---------------- individual editors ----------------

export function TextAttributeEditor({ attr, value, onChange, invalid, autoFocus }: EditorProps) {
  const v = (value as string | null) ?? '';
  const type = attr.format === 'Email' ? 'email' : attr.format === 'Url' ? 'url' : attr.format === 'Phone' ? 'tel' : 'text';
  return (
    <div className="flex items-center gap-1">
      <Input type={type} value={v} maxLength={attr.maxLength} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)} className={cn(invalid && 'border-destructive')} autoFocus={autoFocus} aria-label={attr.logicalName} />
      {attr.maxLength && <span className="shrink-0 text-[12px] text-muted-foreground">{v.length}/{attr.maxLength}</span>}
    </div>
  );
}

export function MemoAttributeEditor({ attr, value, onChange, invalid, autoFocus }: EditorProps) {
  const v = (value as string | null) ?? '';
  return (
    <div>
      <Textarea rows={4} value={v} maxLength={attr.maxLength} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)} className={cn('font-mono text-xs', invalid && 'border-destructive')} autoFocus={autoFocus} aria-label={attr.logicalName} />
      {attr.maxLength && <div className="text-right text-[12px] text-muted-foreground">{v.length}/{attr.maxLength}</div>}
    </div>
  );
}

export function NumberAttributeEditor({ attr, value, onChange, invalid, autoFocus }: EditorProps) {
  const [text, setText] = React.useState(value === null || value === undefined ? '' : String(value));
  React.useEffect(() => {
    const current = text.trim() === '' ? null : Number(text);
    if (current !== value && !(Number.isNaN(current) && typeof value === 'number' && Number.isNaN(value))) setText(value === null || value === undefined ? '' : String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const isInt = attr.kind === 'integer' || attr.kind === 'bigint';
  const step = isInt ? 1 : attr.precision !== undefined ? Math.pow(10, -attr.precision) : 'any';
  return (
    <div className="flex items-center gap-1">
      <Input
        type="number"
        inputMode={isInt ? 'numeric' : 'decimal'}
        step={step}
        min={attr.minValue}
        max={attr.maxValue}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(e.target.value.trim() === '' ? null : Number(e.target.value));
        }}
        className={cn('font-mono', invalid && 'border-destructive')}
        autoFocus={autoFocus}
        aria-label={attr.logicalName}
      />
      {attr.precision !== undefined && !isInt && <span className="shrink-0 text-[12px] text-muted-foreground">{attr.precision} dp</span>}
    </div>
  );
}

export function CurrencyAttributeEditor(props: EditorProps) {
  const currency = props.record['_transactioncurrencyid_value@OData.Community.Display.V1.FormattedValue'] as string | undefined;
  return (
    <div className="flex items-center gap-1.5">
      <Badge variant="secondary" title="Transaction currency of the record">{currency ?? 'Base currency'}</Badge>
      <div className="flex-1"><NumberAttributeEditor {...props} /></div>
    </div>
  );
}

export function DateAttributeEditor({ attr, value, onChange, invalid, autoFocus }: EditorProps) {
  if (attr.kind === 'date') {
    return (
      <div className="flex items-center gap-1.5">
        <DatePicker value={(value as string) ?? ''} onChange={(v) => onChange(v || null)} className={cn('w-44', invalid && '[&>button]:border-destructive')} autoFocus={autoFocus} ariaLabel={attr.logicalName} />
        <Badge variant="outline">{attr.dateTimeBehavior === 'DateOnly' ? 'Date only' : 'Date (user local)'}</Badge>
      </div>
    );
  }
  const tzi = attr.dateTimeBehavior === 'TimeZoneIndependent';
  return (
    <div className="flex items-center gap-1.5">
      <DatePicker
        withTime
        value={tzi ? isoToWallClockInput(value as string | null) : isoToLocalInput(value as string | null)}
        onChange={(v) => onChange(tzi ? wallClockInputToIso(v) : localInputToIso(v))}
        className={cn('w-56', invalid && '[&>button]:border-destructive')}
        autoFocus={autoFocus}
        ariaLabel={attr.logicalName}
      />
      <Badge variant="outline" title={tzi ? 'Stored without time-zone conversion' : 'Shown in your local time, stored as UTC'}>{tzi ? 'TZ independent' : `Local (${Intl.DateTimeFormat().resolvedOptions().timeZone})`}</Badge>
    </div>
  );
}

export function BooleanAttributeEditor({ attr, value, onChange }: EditorProps) {
  const v = value === true;
  return (
    <div className="flex items-center gap-2">
      <span className={cn('text-xs', !v && 'font-semibold')}>{attr.falseLabel ?? 'No'}</span>
      <Switch checked={v} onCheckedChange={(x) => onChange(x)} label={attr.logicalName} />
      <span className={cn('text-xs', v && 'font-semibold')}>{attr.trueLabel ?? 'Yes'}</span>
      {value === null && <Badge variant="outline">currently null</Badge>}
    </div>
  );
}

export function ChoiceAttributeEditor({ attr, value, onChange, invalid, record }: EditorProps) {
  let options = attr.options ?? [];
  if (attr.kind === 'status') {
    // Status reasons must belong to the (proposed or current) state; the inspector passes it via record.__proposedState.
    const state = record.__proposedState ?? record.statecode;
    options = options.filter((o) => o.state === undefined || o.state === state);
  }
  const nullable = attr.kind !== 'state' && attr.kind !== 'status' && attr.requiredLevel !== 'SystemRequired';
  return (
    <Select value={value === null || value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} className={cn(invalid && 'border-destructive')} aria-label={attr.logicalName}>
      {(nullable || value === null) && <option value="">{nullable ? '— none —' : '— select —'}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label} ({o.value})
        </option>
      ))}
    </Select>
  );
}

export function MultiSelectChoiceEditor({ attr, value, onChange }: EditorProps) {
  const selected = new Set((value as number[] | null) ?? []);
  const [open, setOpen] = React.useState(false);
  const labels = (attr.options ?? []).filter((o) => selected.has(o.value)).map((o) => o.label);
  return (
    <div className="relative">
      <button type="button" className="flex h-8 w-full items-center gap-1 rounded-md border border-input bg-background px-2 text-left text-[13px]" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={attr.logicalName}>
        <span className="min-w-0 flex-1 truncate">{labels.length ? labels.join(', ') : <span className="text-muted-foreground">— none —</span>}</span>
        <ChevronDown className="size-3.5" />
      </button>
      {open && (
        <div className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-md border border-border bg-panel p-1 shadow-lg">
          {(attr.options ?? []).map((o) => (
            <div key={o.value} className="px-1 py-0.5">
              <Checkbox
                checked={selected.has(o.value)}
                onChange={(c) => {
                  const s = new Set(selected);
                  if (c) s.add(o.value); else s.delete(o.value);
                  const arr = Array.from(s).sort((a, b) => a - b);
                  onChange(arr.length ? arr : null);
                }}
                label={<span>{o.label} <span className="text-muted-foreground">({o.value})</span></span>}
              />
            </div>
          ))}
          <div className="border-t border-border p-1 text-right">
            <Button size="xs" variant="ghost" onClick={() => setOpen(false)}>Done</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Relationship-aware lookup selector (single, polymorphic, Customer, Owner). */
export function LookupAttributeEditor({ attr, value, onChange, client, invalid }: EditorProps) {
  const targets = LookupResolverService.targets(attr);
  const current = value as LookupValue | null;
  const [target, setTarget] = React.useState(current?.entity && targets.includes(current.entity) ? current.entity : targets[0] ?? '');
  const [term, setTerm] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [results, setResults] = React.useState<LookupCandidate[]>([]);
  const [next, setNext] = React.useState<string | undefined>();
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  const run = React.useCallback(
    async (more = false) => {
      if (!target) return;
      setBusy(true);
      setErr(null);
      try {
        const page = await LookupResolverService.search(client, target, term, 20, more ? next : undefined);
        setResults((r) => (more ? [...r, ...page.candidates] : page.candidates));
        setNext(page.nextLink);
      } catch (e) {
        setErr((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [client, target, term, next],
  );

  React.useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => void run(false), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, target, term]);

  const nullable = attr.requiredLevel !== 'SystemRequired' && attr.kind !== 'owner';
  const kindLabel = attr.kind === 'customer' ? 'Customer' : attr.kind === 'owner' ? 'Owner' : targets.length > 1 ? 'Polymorphic' : 'Lookup';

  return (
    <div className="relative">
      <div className={cn('flex min-h-8 items-center gap-1 rounded-md border border-input bg-background px-1.5', invalid && 'border-destructive')}>
        {current ? (
          <span className="flex min-w-0 flex-1 items-center gap-1 text-[13px]">
            <Badge variant="secondary" className="font-mono">{current.entity}</Badge>
            <span className="truncate font-medium">{current.name ?? '(unnamed)'}</span>
            <code className="hidden truncate font-mono text-[12px] text-muted-foreground xl:inline">{current.id}</code>
          </span>
        ) : (
          <span className="flex-1 text-[13px] text-muted-foreground">— none —</span>
        )}
        <Badge variant="outline">{kindLabel}</Badge>
        {current && nullable && (
          <Button size="iconSm" variant="ghost" title="Clear" onClick={() => onChange(null)}><X /></Button>
        )}
        <Button size="iconSm" variant="ghost" title="Search" onClick={() => setOpen(!open)} aria-label={`Search ${attr.logicalName}`}><Search /></Button>
      </div>
      {open && (
        <div className="absolute z-30 mt-1 w-full min-w-[360px] rounded-md border border-border bg-panel p-2 shadow-xl">
          <div className="flex gap-1.5">
            {targets.length > 1 && (
              <EntityPicker label="Target table" value={target} onChange={(t) => { setTarget(t); setResults([]); }} className="w-44 shrink-0" clearable={false} tables={targets.map((t) => ({ logicalName: t }))} />
            )}
            <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder={`Search ${target} by name or GUID`} autoFocus />
          </div>
          <div className="mt-1.5 max-h-60 overflow-auto">
            {err && <div className="p-2 text-xs text-destructive">{err}</div>}
            {results.map((r) => (
              <button
                key={`${r.entity}:${r.id}`}
                className="flex w-full items-center gap-2 rounded px-2 py-1 text-left hover:bg-secondary"
                onClick={() => {
                  onChange({ entity: r.entity, id: r.id, name: r.name });
                  setOpen(false);
                }}
              >
                <span className="min-w-0 flex-1 truncate">{r.name}</span>
                <Badge variant="secondary">{r.entityDisplayName}</Badge>
                <code className="font-mono text-[12px] text-muted-foreground">{r.id}</code>
              </button>
            ))}
            {!busy && !results.length && !err && <div className="p-2 text-xs text-muted-foreground">No records found.</div>}
            {busy && <div className="flex items-center gap-1 p-2 text-xs text-muted-foreground"><Loader2 className="size-3 animate-spin" /> Searching…</div>}
            {next && !busy && <Button size="xs" variant="ghost" className="w-full" onClick={() => void run(true)}>Load more</Button>}
          </div>
          <div className="mt-1 text-[12px] text-muted-foreground">Eligible targets from relationship metadata: {targets.join(', ')}</div>
        </div>
      )}
    </div>
  );
}

export const CustomerLookupEditor = LookupAttributeEditor;
export const OwnerLookupEditor = LookupAttributeEditor;

function readFile(file: File): Promise<FileValue> {
  return file.arrayBuffer().then((buf) => ({ fileName: file.name, base64: bytesToBase64(new Uint8Array(buf)), size: file.size, mimeType: file.type || undefined }));
}

export function FileAttributeEditor({ attr, value, onChange, record }: EditorProps) {
  const fv = value as FileValue | null;
  const existing = record[`${attr.logicalName}_name`] as string | undefined;
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px]">
      {fv ? <Badge>{fv.fileName} · {Math.ceil(fv.size / 1024)} KB (pending upload)</Badge> : existing ? <Badge variant="secondary">Current: {existing}</Badge> : <span className="text-muted-foreground">No file</span>}
      <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-secondary">
        <FileUp className="size-3.5" /> Choose file
        <input type="file" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) onChange(await readFile(f)); }} />
      </label>
      {fv && <Button size="xs" variant="ghost" onClick={() => onChange(null)}>Undo</Button>}
      {attr.maxSizeInKB && <span className="text-[12px] text-muted-foreground">max {attr.maxSizeInKB} KB</span>}
    </div>
  );
}

export function ImageAttributeEditor({ attr, value, onChange, preview }: EditorProps & { preview?: string | null }) {
  const fv = value as FileValue | null;
  const src = fv ? `data:${fv.mimeType ?? 'image/png'};base64,${fv.base64}` : preview;
  return (
    <div className="flex items-center gap-2">
      {src ? <img src={src} alt={attr.logicalName} className="h-12 w-12 rounded border border-border object-cover" /> : <div className="flex h-12 w-12 items-center justify-center rounded border border-dashed border-border text-muted-foreground"><ImageIcon className="size-4" /></div>}
      <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-secondary">
        <FileUp className="size-3.5" /> Choose image
        <input type="file" accept="image/png,image/jpeg,image/gif,image/bmp" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) onChange(await readFile(f)); }} />
      </label>
      {fv && <Badge>{fv.fileName} (pending)</Badge>}
    </div>
  );
}

export function ReadOnlyAttributeView({ attr }: EditorProps) {
  return <span className="text-xs text-muted-foreground">Read-only — {attr.readOnlyReason}</span>;
}

/** Picks the editor component from the resolved metadata (never a generic text box for everything). */
export function AttributeEditor(props: EditorProps & { imagePreview?: string | null }) {
  switch (props.attr.kind) {
    case 'text': return <TextAttributeEditor {...props} />;
    case 'memo': return <MemoAttributeEditor {...props} />;
    case 'integer':
    case 'bigint':
    case 'decimal':
    case 'double': return <NumberAttributeEditor {...props} />;
    case 'money': return <CurrencyAttributeEditor {...props} />;
    case 'date':
    case 'datetime': return <DateAttributeEditor {...props} />;
    case 'boolean': return <BooleanAttributeEditor {...props} />;
    case 'choice':
    case 'state':
    case 'status': return <ChoiceAttributeEditor {...props} />;
    case 'multichoice': return <MultiSelectChoiceEditor {...props} />;
    case 'lookup': return <LookupAttributeEditor {...props} />;
    case 'customer': return <CustomerLookupEditor {...props} />;
    case 'owner': return <OwnerLookupEditor {...props} />;
    case 'file': return <FileAttributeEditor {...props} />;
    case 'image': return <ImageAttributeEditor {...props} preview={props.imagePreview} />;
    default: return <ReadOnlyAttributeView {...props} />;
  }
}

export { AttributeEditor as AttributeEditorFactory };
