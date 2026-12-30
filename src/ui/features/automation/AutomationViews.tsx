import * as React from 'react';
import { Check, Copy, Download, ExternalLink, Loader2, Minus, PanelTop, Plus, Search, Table2, Braces } from 'lucide-react';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import type { AutomationDiscovery } from '../../../shared/services/automation/AutomationDiscoveryService';
import { FieldDependencyService, type FieldDependencyAnalysis, type FieldDependencyResult, type FieldDependencyRow } from '../../../shared/services/automation/FieldDependencyService';
import { HIT_LABEL } from '../../../shared/services/automation/ScriptUsageService';
import { layoutGraph, pathIds } from '../../../shared/services/automation/GraphLayout';
import type { DepGraph, DepNode, NodeType } from '../../../shared/services/automation/DependencyIntelligenceService';
import { componentLinks, TARGET_LABEL, type ComponentLink, type ComponentRef, type LinkContext } from '../../../shared/services/automation/ComponentLinks';
import { orderKeys } from '../../../shared/utils/csv';
import { ExportService } from '../../../shared/services/ExportService';
import { MetadataService } from '../../../shared/services/MetadataService';
import { labelText } from '../../../shared/utils/format';
import { matchesQuery } from '../../../shared/utils/search';
import { downloadText, timestampForFile } from '../../../shared/utils/browser';
import { useAppStore } from '../../state/appStore';
import { Button, Card, Select } from '../../components/ui/primitives';
import { NameChips, Notice, SearchInput } from '../../components/common';
import { FieldPicker, type PickerTable } from '../../components/TablePicker';
import { cn } from '../../lib/cn';

// ---------------- colour codes ----------------

/** One colour per component kind, used by chips, the graph and the legend. */
export const KIND_COLOR: Record<string, string> = {
  table: '#3b82f6', form: '#eab308', view: '#84cc16', chart: '#a3e635', column: '#14b8a6', relationship: '#0ea5e9', webresource: '#ec4899', script: '#ec4899', handler: '#f472b6', button: '#d946ef',
  step: '#f97316', image: '#fb923c', plugintype: '#a855f7', assembly: '#8b5cf6', process: '#10b981', flow: '#06b6d4', customapi: '#ef4444', component: '#94a3b8',
};
export const KIND_LABEL: Record<string, string> = {
  table: 'Table', form: 'Form', view: 'View', chart: 'Chart', column: 'Column', relationship: 'Relationship', webresource: 'Web resource', script: 'JavaScript', handler: 'Form script', button: 'Command bar', step: 'Plug-in step', image: 'Step image',
  plugintype: 'Plug-in type', assembly: 'Assembly', process: 'Workflow / process', flow: 'Cloud flow', customapi: 'Custom API', component: 'Other component',
};
const GOOD = '#22c55e', WARN = '#f59e0b', BAD = '#ef4444', MUTED = '#94a3b8', INFO = '#38bdf8';

/** Semantic colour for common status words (state, mode, confidence, stage…). */
export function toneColor(v: string): string | undefined {
  const s = v.toLowerCase();
  if (['confirmed', 'enabled', 'on', 'activated', 'active', 'yes', 'asynchronous'].includes(s)) return s === 'asynchronous' ? INFO : GOOD;
  if (['inferred'].includes(s)) return WARN;
  if (['disabled', 'off', 'draft', 'suspended', 'inactive'].includes(s)) return BAD;
  if (s === 'no') return MUTED;
  if (['synchronous', 'pre-validation', 'pre-operation'].includes(s)) return WARN;
  if (['post-operation', 'main operation'].includes(s)) return INFO;
  if (/error|denied|failed/.test(s)) return BAD;
  return undefined;
}

export function Chip({ color, children, title }: { color?: string; children: React.ReactNode; title?: string }) {
  const c = color ?? MUTED;
  return <span title={title} className="inline-flex items-center rounded-full border px-1.5 py-px text-[12px] font-medium leading-4" style={{ color: c, borderColor: `${c}88`, background: `${c}1f` }}>{children}</span>;
}
export const KindChip = ({ kind }: { kind: string }) => <Chip color={KIND_COLOR[kind]}>{KIND_LABEL[kind] ?? kind}</Chip>;
export const ToneChip = ({ value, label }: { value: string; label?: string }) => <Chip color={toneColor(value)}>{label ?? value}</Chip>;

// ---------------- open-in links ----------------

const TARGET_COLOR: Record<ComponentLink['target'], string> = { crm: '#3b82f6', classic: '#94a3b8', maker: '#a855f7', flow: '#06b6d4', admin: '#f59e0b', editor: '#ec4899' };

/** Lets link buttons open a tool (the JavaScript editor) in the console without threading a prop through every table. */
export const OpenToolContext = React.createContext<((id: string, params?: Record<string, string>) => void) | undefined>(undefined);

/** One small link per place a component can be opened (CRM, classic editor, make.powerapps.com, make.powerautomate.com…). */
export function LinkButtons({ links, className }: { links: ComponentLink[]; className?: string }) {
  const openTool = React.useContext(OpenToolContext);
  // The same destination is never offered twice.
  const seen = new Set<string>();
  links = links.filter((l) => { const k = l.tool ? `tool:${l.tool.id}:${JSON.stringify(l.tool.params)}` : l.url; if (seen.has(k)) return false; seen.add(k); return true; });
  if (!links.length) return <span className="text-[12px] text-muted-foreground">—</span>;
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1', className)}>
      {links.map((l) => l.tool ? (
        <button key={`tool:${l.tool.id}:${JSON.stringify(l.tool.params)}`} type="button" disabled={!openTool} title={l.label} aria-label={l.label} onClick={(e) => { e.stopPropagation(); openTool?.(l.tool!.id, l.tool!.params); }}
          className="inline-flex items-center gap-0.5 rounded-full border px-1.5 py-px text-[12px] font-medium leading-4 hover:underline" style={{ color: TARGET_COLOR[l.target], borderColor: `${TARGET_COLOR[l.target]}88`, background: `${TARGET_COLOR[l.target]}14` }}>
          {l.label}<ExternalLink className="size-2.5" />
        </button>
      ) : (
        <a key={l.url} href={l.url} target="_blank" rel="noreferrer noopener" title={`${l.label}\n${l.url}`} aria-label={`${l.label} (${TARGET_LABEL[l.target]})`} onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center gap-0.5 rounded-full border px-1.5 py-px text-[12px] font-medium leading-4 hover:underline" style={{ color: TARGET_COLOR[l.target], borderColor: `${TARGET_COLOR[l.target]}88`, background: `${TARGET_COLOR[l.target]}14` }}>
          {l.label}<ExternalLink className="size-2.5" />
        </a>
      ))}
    </span>
  );
}

/** What a dependency-graph node is, in terms the link builder understands. */
export function refFromNode(n: DepNode): ComponentRef {
  const raw = n.id.split(':').slice(1).join(':');
  const meta = (n.meta ?? {}) as Record<string, unknown>;
  switch (n.type) {
    case 'table': return { kind: 'table', entity: n.label };
    case 'webresource': return { kind: 'webresource', id: String(meta.webResourceId ?? ''), name: n.label };
    case 'process': return { kind: 'process', id: raw, category: typeof meta.categoryCode === 'number' ? meta.categoryCode : undefined };
    case 'component': return { kind: 'component' };
    default: return { kind: n.type, id: raw };
  }
}

// ---------------- JSON viewer ----------------

/** Syntax-coloured, copyable JSON. */
export function JsonView({ value, className }: { value: unknown; className?: string }) {
  const text = React.useMemo(() => JSON.stringify(value, null, 2) ?? '', [value]);
  const parts = React.useMemo(() => {
    if (text.length > 200_000) return [text]; // one element per value would freeze the page
    const out: React.ReactNode[] = [];
    const rx = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false)\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
    let last = 0, m: RegExpExecArray | null, i = 0;
    while ((m = rx.exec(text))) {
      if (m.index > last) out.push(text.slice(last, m.index));
      const color = m[1] ? (m[2] ? '#7dd3fc' : '#86efac') : m[3] ? '#c4b5fd' : m[0] === 'null' ? '#94a3b8' : '#fdba74';
      out.push(<span key={i++} style={{ color }}>{m[1] ? m[1] : m[0]}</span>);
      if (m[2]) out.push(m[2]);
      last = m.index + m[0].length;
    }
    out.push(text.slice(last));
    return out;
  }, [text]);
  return <pre className={cn('max-h-[60vh] overflow-auto rounded-md bg-muted/40 p-3 font-mono text-[11.5px] leading-5', className)} data-testid="json-view">{parts}</pre>;
}

// ---------------- table / JSON result panel ----------------

export interface GridColumn<T> { key: string; header: string; render?: (row: T) => React.ReactNode; text?: (row: T) => string }

/**
 * A result set shown either as a readable colour-coded table or as JSON, with
 * copy (tab-separated, pastes straight into Excel / Teams / Word) and download.
 */
export function ResultPanel<T extends object>({ title, rows, columns, json, fileName, searchable = true, onRowClick }: { title?: string; rows: T[]; columns: GridColumn<T>[]; json?: unknown; fileName: string; searchable?: boolean; onRowClick?: (r: T) => void }) {
  const notify = useAppStore((s) => s.notify);
  const [view, setView] = React.useState<'table' | 'json'>('table');
  const [q, setQ] = React.useState('');
  const shown = React.useMemo(() => (q.trim() ? rows.filter((r) => matchesQuery(q, ...columns.map((c) => c.text?.(r) ?? String((r as any)[c.key] ?? '')))) : rows), [rows, q, columns]);
  const tableRef = React.useRef<HTMLTableElement>(null);
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); notify({ tone: 'success', title: `${what} copied` }); } catch { notify({ tone: 'error', title: 'Copy failed' }); }
  };
  const copyTable = () => {
    const lines = Array.from(tableRef.current?.querySelectorAll('tr') ?? []).map((tr) => Array.from(tr.querySelectorAll('th,td')).map((c) => (c as HTMLElement).innerText.replace(/\s+/g, ' ').trim()).join('\t'));
    void copy(lines.join('\n'), 'Table');
  };
  const jsonValue = json ?? shown;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {title && <span className="font-semibold">{title}</span>}
        <span className="text-muted-foreground">{shown.length}{shown.length !== rows.length ? ` of ${rows.length}` : ''} row(s)</span>
        <div className="ml-2 flex rounded-md bg-secondary p-0.5">
          <Button size="xs" variant={view === 'table' ? 'default' : 'ghost'} onClick={() => setView('table')}><Table2 /> Table</Button>
          <Button size="xs" variant={view === 'json' ? 'default' : 'ghost'} onClick={() => setView('json')}><Braces /> JSON</Button>
        </div>
        {searchable && <SearchInput value={q} onChange={setQ} placeholder="Filter rows" className="w-48" />}
        <span className="ml-auto flex gap-1">
          <Button size="xs" variant="outline" onClick={() => (view === 'table' ? copyTable() : void copy(JSON.stringify(jsonValue, null, 2), 'JSON'))}><Copy /> Copy {view === 'table' ? 'table' : 'JSON'}</Button>
          <Button size="xs" variant="outline" onClick={() => ExportService.csv(fileName, shown.map((r) => orderKeys(r as object, ['name', 'id'])))}><Download /> CSV</Button>
          <Button size="xs" variant="outline" onClick={() => downloadText(`${fileName}-${timestampForFile()}.json`, JSON.stringify(jsonValue, null, 2), 'application/json')}><Download /> JSON</Button>
        </span>
      </div>
      {view === 'json' ? <JsonView value={jsonValue} /> : (
        <div className="overflow-auto rounded-md border border-border">
          <table ref={tableRef} className="w-full text-[12px]">
            <thead className="sticky top-0 bg-panel text-left text-muted-foreground"><tr>{columns.map((c) => <th scope="col" key={c.key} className="px-2 py-1 font-medium">{c.header}</th>)}</tr></thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={i} className={cn('border-t border-border/50 align-top hover:bg-muted/30', onRowClick && 'cursor-pointer focus-visible:bg-secondary')} onClick={() => onRowClick?.(r)} tabIndex={onRowClick ? 0 : undefined}
                  onKeyDown={onRowClick ? (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onRowClick(r); } } : undefined}>
                  {columns.map((c) => <td key={c.key} className="px-2 py-1">{c.render ? c.render(r) : String((r as any)[c.key] ?? '')}</td>)}
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={columns.length} className="px-2 py-4 text-center text-muted-foreground">Nothing to show.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------- field dependencies ----------------

const LINES = 4;
/** The lines of a script that use the column, the first few until asked for all. */
function ScriptLines({ row }: { row: FieldDependencyRow }) {
  const [all, setAll] = React.useState(false);
  const hits = row.hits ?? [];
  return (
    <div className="space-y-1">
      <div>{row.usage}</div>
      {hits.length > 0 && (
        <ul className="min-w-[26rem] max-w-[640px] space-y-px rounded border border-border/60 bg-muted/30 px-2 py-1">
          {(all ? hits : hits.slice(0, LINES)).map((h) => (
            <li key={`${h.line}|${h.kind}`} className="flex gap-2 text-[12px]" title={`${HIT_LABEL[h.kind]}${h.via ? `: ${h.via}` : ''}`}>
              <span className="w-10 shrink-0 text-right font-mono text-muted-foreground">{h.line}</span>
              <code className={cn('min-w-0 break-all font-mono', h.kind === 'comment' && 'italic text-muted-foreground')}>{h.code}</code>
            </li>
          ))}
        </ul>
      )}
      {hits.length > LINES && <Button size="xs" variant="ghost" onClick={() => setAll(!all)}>{all ? 'Show fewer lines' : `Show all ${hits.length} lines`}</Button>}
    </div>
  );
}

function ScriptPlaces({ where }: { where: string[] }) {
  const shown = where.slice(0, 5);
  return (
    <ul className="text-[12px] font-normal text-muted-foreground">
      {shown.map((w) => <li key={w}>{w}</li>)}
      {where.length > shown.length && <li><details><summary className="cursor-pointer">{where.length - shown.length} more</summary><ul>{where.slice(shown.length).map((w) => <li key={w}>{w}</li>)}</ul></details></li>}
    </ul>
  );
}

/** Says that the command bar is not part of the result yet, and reads it when asked. */
function CommandBarNote({ state, reading, onRead, error }: { state: FieldDependencyResult['commandBar']; reading: boolean; onRead: () => void; error?: string }) {
  const [seconds, setSeconds] = React.useState(0);
  React.useEffect(() => {
    if (!reading) return undefined;
    const t0 = Date.now(); setSeconds(0);
    const t = setInterval(() => setSeconds(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(t);
  }, [reading]);
  if (state === 'read') return <div role="status" className="flex items-center gap-1.5 text-[13px] text-success"><Check className="size-4" /> The command bar is included.</div>;
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-[13px]">
      <PanelTop aria-hidden className="size-5 shrink-0 text-primary" />
      <div className="min-w-0 flex-1 basis-72">
        <div className="font-medium">{state === 'failed' ? 'The command bar could not be read completely' : 'The command bar is not included'}</div>
        <div className="text-xs text-muted-foreground">{state === 'failed' && error ? error : 'Its buttons, rules and scripts may also use this column. Reading it can take up to 3 minutes the first time; you can keep working with this list.'}</div>
      </div>
      <Button size="sm" variant="primary" disabled={reading} onClick={onRead}>{reading ? <><Loader2 className="animate-spin" /> Reading… {seconds} s</> : <><PanelTop /> {state === 'failed' ? 'Try again' : 'Read command bar'}</>}</Button>
    </div>
  );
}

export function FieldDependenciesView({ client, d }: { client: DataverseClient; d: AutomationDiscovery }) {
  const [columns, setColumns] = React.useState<PickerTable[]>();
  const [field, setField] = React.useState('');
  const [busy, setBusy] = React.useState('');
  const [err, setErr] = React.useState('');
  const [res, setRes] = React.useState<FieldDependencyResult | null>(null);
  const [more, setMore] = React.useState<FieldDependencyAnalysis['readCommandBar']>();
  const [reading, setReading] = React.useState(false);
  // An answer for a column that is no longer chosen is dropped.
  const runId = React.useRef(0);
  React.useEffect(() => {
    runId.current++;
    setColumns(undefined); setRes(null); setField(''); setBusy(''); setErr(''); setReading(false);
    void MetadataService.getAttributes(client, d.entity).then((a) => setColumns(a.filter((x) => !x.IsLogical && !x.AttributeOf).map((x) => ({ logicalName: x.LogicalName, displayName: labelText(x.DisplayName), custom: !!x.IsCustomAttribute, note: x.AttributeTypeName?.Value?.replace(/Type$/, '') ?? x.AttributeType }))), (e) => setErr(String((e as Error).message)));
  }, [client, d.entity]);
  const run = async (name = field) => {
    if (!name) return;
    const id = ++runId.current;
    const now = () => id === runId.current;
    setBusy('Analysing…'); setErr(''); setRes(null); setReading(false);
    try {
      const r = await FieldDependencyService.analyze(client, d, name, (m) => { if (now()) setBusy(m); });
      if (now()) { setRes(r.result); setMore(() => r.readCommandBar); }
    } catch (e) { if (now()) setErr((e as Error).message); } finally { if (now()) setBusy(''); }
  };
  const readCommandBar = async () => {
    if (!more) return;
    const id = runId.current;
    setReading(true);
    try { const r = await more(); if (id === runId.current) setRes(r); } finally { if (id === runId.current) setReading(false); }
  };
  return (
    <div className="space-y-3 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <FieldPicker key={d.entity} table={d.entity} columns={columns} error={!!err && !columns} value={field} clearable={false} placeholder="Choose a column…" className="max-w-sm" onChange={(v) => { setField(v); void run(v); }} />
        <Button size="sm" onClick={() => void run()} disabled={!field || !!busy}>{busy ? <Loader2 className="animate-spin" /> : <Search />} Find dependencies</Button>
        {busy && <span className="text-xs text-muted-foreground">{busy}</span>}
      </div>
      {err && <Notice tone="danger">{err}</Notice>}
      {!res && !busy && !err && <p className="text-[13px] text-muted-foreground">Pick a column to see every form, view, process, plug-in step, flow and script that uses it.</p>}
      {res && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <b>{res.displayName || res.attribute}</b> <code className="font-mono text-violet">{res.attribute}</code>
            {Array.from(new Set(res.rows.map((r) => r.kind))).map((k) => <span key={k} className="inline-flex items-center gap-1"><KindChip kind={k} /><span className="text-muted-foreground">{res.rows.filter((r) => r.kind === k).length}</span></span>)}
            {!res.rows.length && <Chip color={MUTED}>no dependencies found</Chip>}
          </div>
          <CommandBarNote state={res.commandBar} reading={reading} onRead={() => void readCommandBar()} error={res.sources.find((x) => x.source.startsWith('Command bar') && !x.ok)?.error} />
          <ResultPanel
            title="Components that use this column"
            fileName={`${res.entity}-${res.attribute}-dependencies`}
            rows={res.rows}
            json={res}
            columns={[
              { key: 'type', header: 'Component', render: (r) => <span className="inline-flex flex-col gap-0.5"><KindChip kind={r.kind} />{r.type !== KIND_LABEL[r.kind] && <span className="text-[12px] text-muted-foreground">{r.type}</span>}</span>, text: (r) => `${r.type} ${KIND_LABEL[r.kind]}` },
              { key: 'name', header: 'Name', render: (r) => <span className="font-medium">{r.name}{r.detail && <div className="text-[12px] font-normal text-muted-foreground">{r.detail}</div>}{r.where && <ScriptPlaces where={r.where} />}</span>, text: (r) => [r.name, r.detail, ...(r.where ?? [])].filter(Boolean).join(' | ') },
              { key: 'usage', header: 'How it uses the column', render: (r) => <ScriptLines row={r} />, text: (r) => [r.usage, ...(r.hits ?? []).map((h) => `line ${h.line}: ${h.code}`)].join(' | ') },
              { key: 'confidence', header: 'Confidence', render: (r) => <ToneChip value={r.confidence} /> },
              { key: 'source', header: 'Read from', render: (r) => <span className="font-mono text-[12px] text-muted-foreground">{r.source}</span> },
              { key: 'open', header: 'Open in', render: (r) => <LinkButtons className="whitespace-nowrap" links={r.kind === 'script' ? componentLinks({ origin: client.env.url }, { kind: 'webresource', name: r.name }) : []} />, text: () => '' },
            ]}
          />
          <details className="text-xs"><summary className="cursor-pointer text-muted-foreground">Sources checked ({res.sources.filter((s) => s.ok).length}/{res.sources.length} readable)</summary>
            <ul className="mt-1 space-y-0.5">{res.sources.map((s) => <li key={s.source} className="flex items-center gap-2"><Chip color={s.ok ? GOOD : BAD}>{s.ok ? `${s.count}` : 'failed'}</Chip>{s.source}{s.error && <span className="text-destructive">{s.error}</span>}</li>)}</ul>
          </details>
          <details className="text-xs"><summary className="cursor-pointer text-muted-foreground">Scripts searched ({res.scripts.searched.length}){res.scripts.missing.length + res.scripts.failed.length > 0 && ` · ${res.scripts.missing.length + res.scripts.failed.length} not readable`}{res.scripts.skipped.length > 0 && ` · ${res.scripts.skipped.length} from Microsoft skipped`}</summary>
            <dl className="mt-1 space-y-1">{([['Searched', res.scripts.searched], ['Could not be read', res.scripts.failed], ['Used, but not in this environment', res.scripts.missing], ['Microsoft scripts, not searched', res.scripts.skipped]] as const).filter(([, l]) => l.length).map(([t, l]) => <div key={t}><dt className="font-medium">{t}</dt><dd className="break-all font-mono text-muted-foreground">{l.join(', ')}</dd></div>)}</dl>
          </details>
          <ul className="list-disc pl-5 text-xs text-muted-foreground">{res.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </>
      )}
    </div>
  );
}

// ---------------- all components (unified table / JSON) ----------------

export interface ComponentRow { kind: string; name: string; id: string; detail: string; state: string; mode: string; confidence: string; source: string; ref?: ComponentRef }

/** Every discovered component in one flat, colour-codable list. Pure. */
/** The link reference stays off the enumerable keys so CSV / JSON exports keep only the plain columns. */
function withRef(row: ComponentRow, ref: ComponentRef): ComponentRow {
  Object.defineProperty(row, 'ref', { value: ref, enumerable: false });
  return row;
}

export function componentRows(d: AutomationDiscovery): ComponentRow[] {
  const out: ComponentRow[] = [];
  for (const s of d.steps.items) out.push(withRef({ kind: 'step', name: s.name, id: s.id, detail: `${s.message} · ${s.stage}${s.filteringAttributes.length ? ` · ${s.filteringAttributes.join(',')}` : ''}`, state: s.state, mode: s.mode, confidence: 'confirmed', source: 'sdkmessageprocessingstep' }, { kind: 'step', id: s.id }));
  for (const p of d.processes.items) out.push(withRef({ kind: 'process', name: p.name, id: p.id, detail: `${p.category} · ${p.scope}`, state: p.state === 'Activated' ? 'Enabled' : p.state, mode: p.mode, confidence: 'confirmed', source: 'workflow' }, { kind: 'process', id: p.id, category: p.categoryCode }));
  for (const f of d.flows.items) out.push(withRef({ kind: 'flow', name: f.name, id: f.id, detail: `${f.relation}${f.triggerMessage ? ` · ${f.triggerMessage}` : ''}`, state: f.state, mode: '', confidence: f.confidence, source: 'workflow.clientdata' }, { kind: 'flow', id: f.id }));
  for (const l of d.formLibraries.items) out.push(withRef({ kind: 'webresource', name: l.name, id: l.formId, detail: `library on form "${l.form}"`, state: 'Enabled', mode: '', confidence: 'confirmed', source: 'systemform.formxml' }, { kind: 'webresource', id: l.webResourceId, name: l.name }));
  for (const h of d.formHandlers.items) out.push(withRef({ kind: 'handler', name: `${h.functionName} (${h.library})`, id: `${h.formId}:${h.event}:${h.order}`, detail: `${h.event}${h.attribute ? ` · ${h.attribute}` : ''} on "${h.form}"`, state: h.enabled ? 'Enabled' : 'Disabled', mode: '', confidence: 'confirmed', source: 'systemform.formxml' }, { kind: 'handler', id: h.formId, entity: d.entity, name: h.library }));
  for (const a of d.customApis.items) out.push(withRef({ kind: 'customapi', name: a.uniqueName, id: a.id, detail: `${a.isFunction ? 'Function' : 'Action'} · ${a.binding}${a.relation === 'parameter' ? ' · table in parameter' : ''}`, state: a.state, mode: '', confidence: 'confirmed', source: 'customapi' }, { kind: 'customapi', id: a.id }));
  for (const r of d.relationships.items) out.push(withRef({ kind: 'relationship', name: r.schemaName, id: r.schemaName, detail: `${r.kind} → ${r.relatedEntity}`, state: '', mode: '', confidence: 'confirmed', source: 'EntityDefinitions' }, { kind: 'relationship', entity: r.relatedEntity }));
  return out;
}

export function AllComponentsView({ d, linkCtx }: { d: AutomationDiscovery; linkCtx?: LinkContext }) {
  const rows = React.useMemo(() => componentRows(d), [d]);
  const [kind, setKind] = React.useState('');
  const kinds = Array.from(new Set(rows.map((r) => r.kind)));
  const filtered = kind ? rows.filter((r) => r.kind === kind) : rows;
  return (
    <div className="space-y-2 p-3">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <Button size="xs" variant={kind === '' ? 'default' : 'outline'} onClick={() => setKind('')}>All {rows.length}</Button>
        {kinds.map((k) => <button key={k} onClick={() => setKind(k === kind ? '' : k)} className={cn('rounded-full', kind === k && 'ring-2 ring-primary')}><KindChip kind={k} /></button>)}
      </div>
      <ResultPanel
        fileName={`${d.entity}-components`}
        rows={filtered}
        json={{ entity: d.entity, components: filtered, raw: { steps: d.steps.items, processes: d.processes.items, flows: d.flows.items, formLibraries: d.formLibraries.items, formHandlers: d.formHandlers.items, customApis: d.customApis.items, relationships: d.relationships.items } }}
        columns={[
          { key: 'kind', header: 'Component', render: (r) => <KindChip kind={r.kind} />, text: (r) => KIND_LABEL[r.kind] ?? r.kind },
          { key: 'name', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
          { key: 'detail', header: 'Details', render: (r) => { const [a, b, columns] = r.kind === 'step' ? r.detail.split(' · ') : [r.detail.split(' · ')]; return <div className="space-y-1"><div className="flex flex-wrap gap-x-3">{[a, b].flat().filter(Boolean).map((x, i) => <span key={i}>{x}</span>)}</div>{columns && <NameChips names={columns} max={4} />}</div>; } },
          { key: 'state', header: 'State', render: (r) => (r.state ? <ToneChip value={r.state} /> : null) },
          { key: 'mode', header: 'Mode', render: (r) => (r.mode && r.mode !== '—' ? <ToneChip value={r.mode} /> : null) },
          { key: 'confidence', header: 'Confidence', render: (r) => <ToneChip value={r.confidence} /> },
          { key: 'id', header: 'Id', render: (r) => <span className="font-mono text-[12px] text-muted-foreground">{r.id}</span> },
          ...(linkCtx ? [{ key: 'open', header: 'Open in', render: (r: ComponentRow) => <LinkButtons links={r.ref ? componentLinks(linkCtx, r.ref) : []} />, text: () => '' }] : []),
        ]}
      />
    </div>
  );
}

// ---------------- graph ----------------

export function GraphView({ graph, entity, linkCtx }: { graph: DepGraph; entity: string; linkCtx?: LinkContext }) {
  const [types, setTypes] = React.useState<NodeType[]>([]);
  const [maxDepth, setMaxDepth] = React.useState(3);
  const [zoom, setZoom] = React.useState(1);
  const [q, setQ] = React.useState('');
  const [sel, setSel] = React.useState<string | null>(null);
  const layout = React.useMemo(() => layoutGraph(graph, { types, maxDepth }), [graph, types, maxDepth]);
  const chain = React.useMemo(() => new Set(sel ? pathIds(graph, sel) : []), [graph, sel]);
  const present = Array.from(new Set(Array.from(graph.nodes.values()).map((n) => n.type))).filter((t) => t !== 'table') as NodeType[];
  const hit = (n: { node: { label: string; detail?: string; type: string } }) => !!q.trim() && matchesQuery(q, n.node.label, n.node.detail, KIND_LABEL[n.node.type]);
  const selected = sel ? graph.nodes.get(sel) : undefined;
  const toggle = (t: NodeType) => setTypes((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
  const ellipsis = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  return (
    <div className="space-y-2 p-3" data-testid="dep-graph">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {present.map((t) => <button key={t} aria-pressed={types.includes(t)} onClick={() => toggle(t)} className={cn('rounded-full', types.length && !types.includes(t) && 'opacity-40')}><KindChip kind={t} /></button>)}
        {types.length > 0 && <Button size="xs" variant="ghost" onClick={() => setTypes([])}>Show all</Button>}
        <label className="ml-2 flex items-center gap-1 text-muted-foreground">Hops <Select value={String(maxDepth)} onChange={(e) => setMaxDepth(Number(e.target.value))} className="h-7 w-16" aria-label="Maximum hops">{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}</Select></label>
        <SearchInput value={q} onChange={setQ} placeholder="Highlight by name" className="w-48" />
        <span className="ml-auto flex items-center gap-1">
          <Button size="iconSm" variant="outline" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.4, +(z - 0.15).toFixed(2)))}><Minus /></Button>
          <span className="w-10 text-center text-muted-foreground">{Math.round(zoom * 100)}%</span>
          <Button size="iconSm" variant="outline" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(2, +(z + 0.15).toFixed(2)))}><Plus /></Button>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-[12px] text-muted-foreground">
        <span className="inline-flex items-center gap-1"><svg width="26" height="6"><line x1="0" y1="3" x2="26" y2="3" stroke="#64748b" strokeWidth="2" /></svg> confirmed</span>
        <span className="inline-flex items-center gap-1"><svg width="26" height="6"><line x1="0" y1="3" x2="26" y2="3" stroke="#f59e0b" strokeWidth="2" strokeDasharray="4 3" /></svg> inferred</span>
        <span>{layout.nodes.length} nodes · {layout.edges.length} links{layout.hidden ? ` · ${layout.hidden} hidden (use the type filter)` : ''} · click a node to trace its chain back to <code className="font-mono">{entity}</code></span>
      </div>
      <Card className="overflow-auto p-0" style={{ maxHeight: '58vh' }}>
        <svg width={layout.width * zoom} height={layout.height * zoom} viewBox={`0 0 ${layout.width} ${layout.height}`} role="img" aria-label={`Dependency graph of ${entity}`}>
          {layout.edges.map((e, i) => {
            const mx = (e.x1 + e.x2) / 2;
            const onChain = chain.has(e.from) && chain.has(e.to);
            return <path key={i} d={`M${e.x1},${e.y1} C${mx},${e.y1} ${mx},${e.y2} ${e.x2},${e.y2}`} fill="none" stroke={onChain ? '#38bdf8' : e.confidence === 'inferred' ? '#f59e0b' : '#64748b'} strokeWidth={onChain ? 2.5 : 1.2} strokeDasharray={e.confidence === 'inferred' ? '5 4' : undefined} opacity={sel && !onChain ? 0.25 : 0.85}><title>{e.relation} ({e.confidence})</title></path>;
          })}
          {layout.nodes.map((n) => {
            const color = KIND_COLOR[n.node.type] ?? MUTED;
            const dim = (sel && !chain.has(n.id)) || (q.trim() && !hit(n));
            return (
              <g key={n.id} transform={`translate(${n.x},${n.y})`} opacity={dim ? 0.3 : 1} className="cursor-pointer" onClick={() => setSel(sel === n.id ? null : n.id)} role="button" aria-label={`${KIND_LABEL[n.node.type]} ${n.node.label}`}>
                <rect width={n.w} height={n.h} rx={7} fill={`${color}26`} stroke={chain.has(n.id) ? '#38bdf8' : color} strokeWidth={chain.has(n.id) || sel === n.id ? 2.5 : 1.3} />
                <rect width={5} height={n.h} rx={2} fill={color} />
                <text x={12} y={14} fontSize={10} fill={color} fontWeight={600}>{KIND_LABEL[n.node.type]}</text>
                <text x={12} y={27} fontSize={11.5} fill="currentColor">{ellipsis(n.node.label, 30)}</text>
                <title>{`${n.node.label}${n.node.detail ? `\n${n.node.detail}` : ''}`}</title>
              </g>
            );
          })}
        </svg>
      </Card>
      {selected && (
        <Card className="space-y-1 p-3 text-[12px]">
          <div className="flex flex-wrap items-center gap-2"><KindChip kind={selected.type} /><b>{selected.label}</b>{selected.detail && <span className="text-muted-foreground">{selected.detail}</span>}{linkCtx && <LinkButtons links={componentLinks(linkCtx, refFromNode(selected))} className="ml-auto" />}</div>
          <div className="text-muted-foreground">Chain: {Array.from(chain).map((id) => graph.nodes.get(id)?.label ?? id).join(' → ')}</div>
          <JsonView value={{ ...selected, meta: selected.meta }} className="max-h-48" />
        </Card>
      )}
    </div>
  );
}
