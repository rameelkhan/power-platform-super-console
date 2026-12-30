import * as React from 'react';
import { ChevronLeft, ChevronRight, Copy, Download, FileCode2, ListChecks, Loader2, Play, Plus, Save, Square, Trash2, Upload, Wand2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import {
  AGGREGATES, DATE_GROUPINGS, OPERATORS, buildFetchXml, emptyFilter, emptyModel, formatXml, parseFetchXml, validateXml,
  type FxCondition, type FxFilter, type FxLink, type FxModel,
} from '../../../shared/services/fetchxml/FetchXmlModel';
import { FetchXmlQueryService, SavedFetchQueries, rowsToRecords, type FxPageResult, type FxRow, type SavedFetchQuery } from '../../../shared/services/fetchxml/FetchXmlQueryService';
import { MetadataService } from '../../../shared/services/MetadataService';
import { ExportService } from '../../../shared/services/ExportService';
import { downloadText, readFileAsText } from '../../../shared/utils/browser';
import { Badge, Button, Card, Checkbox, Input, Select } from '../../components/ui/primitives';
import { Capped, CopyButton, EmptyState, ErrorState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { EntityPicker } from '../../components/TablePicker';
import { Dialog } from '../../components/Dialog';
import { FileDropZone } from '../../components/FileDrop';
import { CodeEditor } from '../../components/editors';
import { cn } from '../../lib/cn';

const STARTER = '<fetch version="1.0" mapping="logical" count="50">\n  <entity name="account">\n    <attribute name="name" />\n    <order attribute="name" descending="false" />\n  </entity>\n</fetch>';

function FilterEditor({ f, onChange, attrs, depth = 0 }: { f: FxFilter; onChange: (f: FxFilter) => void; attrs: string[]; depth?: number }) {
  const setCond = (i: number, c: FxCondition) => onChange({ ...f, conditions: f.conditions.map((x, j) => (j === i ? c : x)) });
  return (
    <div className={cn('space-y-1 rounded border border-border p-1.5', depth > 0 && 'ml-3')}>
      <div className="flex items-center gap-1 text-xs">
        <Select value={f.type} onChange={(e) => onChange({ ...f, type: e.target.value as 'and' | 'or' })} className="w-20" aria-label="Filter group type"><option value="and">AND</option><option value="or">OR</option></Select>
        <Button size="xs" variant="outline" onClick={() => onChange({ ...f, conditions: [...f.conditions, { attribute: attrs[0] ?? '', operator: 'eq', value: '' }] })}><Plus /> Condition</Button>
        <Button size="xs" variant="outline" onClick={() => onChange({ ...f, filters: [...f.filters, emptyFilter(f.type === 'and' ? 'or' : 'and')] })}><Plus /> Group</Button>
      </div>
      {f.conditions.map((c, i) => {
        const ar = OPERATORS.find((o) => o.op === c.operator)?.arity ?? 'one';
        return (
          <div key={i} className="flex flex-wrap items-center gap-1">
            <Input list="fx-attrs" value={c.attribute} onChange={(e) => setCond(i, { ...c, attribute: e.target.value })} className="w-36 font-mono" aria-label="Condition attribute" />
            <Select value={c.operator} onChange={(e) => setCond(i, { ...c, operator: e.target.value })} className="w-40" aria-label="Condition operator">{OPERATORS.map((o) => <option key={o.op} value={o.op}>{o.label} ({o.op})</option>)}</Select>
            {ar === 'one' && <Input value={c.value ?? ''} onChange={(e) => setCond(i, { ...c, value: e.target.value })} className="w-40" aria-label="Condition value" />}
            {(ar === 'many' || ar === 'two') && <Input value={(c.values ?? []).join(', ')} onChange={(e) => setCond(i, { ...c, values: e.target.value.split(',').map((v) => v.trim()).filter(Boolean) })} placeholder={ar === 'two' ? 'from, to' : 'v1, v2, …'} className="w-40" aria-label="Condition values" />}
            <Button size="iconSm" variant="ghost" aria-label="Remove condition" onClick={() => onChange({ ...f, conditions: f.conditions.filter((_, j) => j !== i) })}><Trash2 /></Button>
          </div>
        );
      })}
      {f.filters.map((s, i) => (
        <div key={i} className="flex items-start gap-1">
          <div className="flex-1"><FilterEditor f={s} attrs={attrs} depth={depth + 1} onChange={(n) => onChange({ ...f, filters: f.filters.map((x, j) => (j === i ? n : x)) })} /></div>
          <Button size="iconSm" variant="ghost" aria-label="Remove group" onClick={() => onChange({ ...f, filters: f.filters.filter((_, j) => j !== i) })}><Trash2 /></Button>
        </div>
      ))}
    </div>
  );
}

function Builder({ model, onChange, attrNames }: { model: FxModel; onChange: (m: FxModel) => void; attrNames: string[] }) {
  const [attrQ, setAttrQ] = React.useState('');
  const has = (n: string) => model.attributes.some((a) => a.name === n);
  const toggle = (n: string, on: boolean) => onChange({ ...model, attributes: on ? [...model.attributes, { name: n }] : model.attributes.filter((a) => a.name !== n) });
  const setLink = (i: number, l: FxLink) => onChange({ ...model, links: model.links.map((x, j) => (j === i ? l : x)) });
  const setAttr = (i: number, patch: Partial<FxModel['attributes'][number]>) => onChange({ ...model, attributes: model.attributes.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  return (
    <div className="space-y-3 text-[13px]">
      <datalist id="fx-attrs">{attrNames.map((a) => <option key={a} value={a} />)}</datalist>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <Checkbox checked={model.distinct} onChange={(v) => onChange({ ...model, distinct: v })} label="distinct" />
        <Checkbox checked={model.aggregate} onChange={(v) => onChange({ ...model, aggregate: v, allAttributes: v ? false : model.allAttributes })} label="aggregate" />
        <Checkbox checked={model.noLock} onChange={(v) => onChange({ ...model, noLock: v })} label="no-lock" />
        <Checkbox checked={model.returnTotal} onChange={(v) => onChange({ ...model, returnTotal: v })} label="returntotalrecordcount" />
        <label className="flex items-center gap-1">top <Input type="number" min={1} value={model.top ?? ''} onChange={(e) => onChange({ ...model, top: Number(e.target.value) || undefined })} className="w-20" aria-label="top" /></label>
      </div>
      <div>
        <div className="mb-1 flex items-center gap-2 text-xs font-semibold text-muted-foreground">Columns <Checkbox checked={model.allAttributes} onChange={(v) => onChange({ ...model, allAttributes: v })} label="all-attributes" disabled={model.aggregate} /></div>
        {!model.allAttributes && (
          <>
            <SearchInput value={attrQ} onChange={setAttrQ} placeholder="Filter columns" className="mb-1" />
            <div className="max-h-40 overflow-auto rounded border border-border p-1">
              {attrNames.filter((a) => a.includes(attrQ.toLowerCase())).slice(0, 300).map((a) => <div key={a}><Checkbox checked={has(a)} onChange={(v) => toggle(a, v)} label={<code className="font-mono text-xs">{a}</code>} /></div>)}
            </div>
          </>
        )}
        {model.attributes.length > 0 && (
          <table className="mt-1 w-full text-xs"><tbody>
            {model.attributes.map((a, i) => (
              <tr key={a.name + i}>
                <td className="pr-1 font-mono">{a.name}</td>
                <td><Input value={a.alias ?? ''} placeholder="alias" onChange={(e) => setAttr(i, { alias: e.target.value || undefined })} className="w-24" aria-label={`Alias for ${a.name}`} /></td>
                {model.aggregate && (
                  <>
                    <td><Select value={a.aggregate ?? ''} onChange={(e) => setAttr(i, { aggregate: e.target.value || undefined, groupby: e.target.value ? undefined : a.groupby })} className="w-28" aria-label={`Aggregate for ${a.name}`}><option value="">—</option>{AGGREGATES.map((g) => <option key={g}>{g}</option>)}</Select></td>
                    <td><Checkbox checked={!!a.groupby} onChange={(v) => setAttr(i, { groupby: v || undefined, aggregate: v ? undefined : a.aggregate })} label="group" /></td>
                    <td><Select value={a.dategrouping ?? ''} onChange={(e) => setAttr(i, { dategrouping: e.target.value || undefined })} className="w-28" aria-label={`Date grouping for ${a.name}`}><option value="">no date group</option>{DATE_GROUPINGS.map((g) => <option key={g}>{g}</option>)}</Select></td>
                  </>
                )}
              </tr>
            ))}
          </tbody></table>
        )}
      </div>
      <div>
        <div className="mb-1 text-xs font-semibold text-muted-foreground">Filter</div>
        <FilterEditor f={model.filter} onChange={(f) => onChange({ ...model, filter: f })} attrs={attrNames} />
      </div>
      <div>
        <div className="mb-1 flex items-center gap-2 text-xs font-semibold text-muted-foreground">Sort <Button size="xs" variant="outline" onClick={() => onChange({ ...model, orders: [...model.orders, { attribute: attrNames[0] ?? '', descending: false }] })}><Plus /> Order</Button></div>
        {model.orders.map((o, i) => (
          <div key={i} className="mb-1 flex items-center gap-1">
            <Input list="fx-attrs" value={o.alias ?? o.attribute ?? ''} onChange={(e) => onChange({ ...model, orders: model.orders.map((x, j) => (j === i ? (model.aggregate ? { ...x, alias: e.target.value, attribute: undefined } : { ...x, attribute: e.target.value, alias: undefined }) : x)) })} className="w-40 font-mono" aria-label="Order by" />
            <Checkbox checked={o.descending} onChange={(v) => onChange({ ...model, orders: model.orders.map((x, j) => (j === i ? { ...x, descending: v } : x)) })} label="descending" />
            <Button size="iconSm" variant="ghost" aria-label="Remove order" onClick={() => onChange({ ...model, orders: model.orders.filter((_, j) => j !== i) })}><Trash2 /></Button>
          </div>
        ))}
      </div>
      <div>
        <div className="mb-1 flex items-center gap-2 text-xs font-semibold text-muted-foreground">Linked tables <Button size="xs" variant="outline" onClick={() => onChange({ ...model, links: [...model.links, { name: '', from: '', to: '', alias: `l${model.links.length + 1}`, linkType: 'inner', allAttributes: false, attributes: [], filter: emptyFilter(), orders: [], links: [] }] })}><Plus /> Link</Button></div>
        {model.links.map((l, i) => (
          <Card key={i} className="mb-1 space-y-1 p-2">
            <div className="flex flex-wrap items-center gap-1">
              <EntityPicker value={l.name} onChange={(v) => setLink(i, { ...l, name: v })} placeholder="Table" className="w-36" />
              <Input value={l.from} onChange={(e) => setLink(i, { ...l, from: e.target.value })} placeholder="from" className="w-28 font-mono" aria-label="Link from" />
              <Input value={l.to} onChange={(e) => setLink(i, { ...l, to: e.target.value })} placeholder="to" className="w-28 font-mono" aria-label="Link to" />
              <Input value={l.alias ?? ''} onChange={(e) => setLink(i, { ...l, alias: e.target.value || undefined })} placeholder="alias" className="w-20" aria-label="Link alias" />
              <Select value={l.linkType} onChange={(e) => setLink(i, { ...l, linkType: e.target.value as 'inner' | 'outer' })} className="w-24" aria-label="Join type"><option value="inner">inner</option><option value="outer">outer</option></Select>
              <Button size="iconSm" variant="ghost" aria-label="Remove link" onClick={() => onChange({ ...model, links: model.links.filter((_, j) => j !== i) })}><Trash2 /></Button>
            </div>
            <Input value={l.attributes.map((a) => a.name).join(', ')} onChange={(e) => setLink(i, { ...l, attributes: e.target.value.split(',').map((s) => s.trim()).filter(Boolean).map((name) => ({ name })) })} placeholder="linked columns, comma separated" className="font-mono" aria-label="Linked columns" />
            <FilterEditor f={l.filter} attrs={[]} onChange={(f) => setLink(i, { ...l, filter: f })} />
          </Card>
        ))}
      </div>
    </div>
  );
}

function Results({ rows, columns, primaryId, onView }: { rows: FxRow[]; columns: string[]; primaryId: string; onView: (r: FxRow) => void }) {
  const notify = useAppStore((s) => s.notify);
  const [q, setQ] = React.useState('');
  const [sort, setSort] = React.useState<{ col: string; dir: 1 | -1 } | null>(null);
  const shown = React.useMemo(() => {
    const t = q.trim().toLowerCase();
    let r = t ? rows.filter((x) => Object.values(x.cells).some((c) => c.text.toLowerCase().includes(t))) : rows;
    if (sort) {
      r = [...r].sort((a, b) => {
        const av = a.cells[sort.col]?.raw;
        const bv = b.cells[sort.col]?.raw;
        if (av == null) return 1;
        if (bv == null) return -1;
        if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * sort.dir;
        return a.cells[sort.col].text.localeCompare(b.cells[sort.col].text, undefined, { numeric: true }) * sort.dir;
      });
    }
    return r;
  }, [rows, q, sort]);
  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => notify({ tone: 'success', title: 'Copied', message: text.slice(0, 80) }));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 p-1.5">
        <SearchInput value={q} onChange={setQ} placeholder="Search results" className="w-56" />
        <span className="text-xs text-muted-foreground">{shown.length} of {rows.length} row(s) · {columns.length} column(s)</span>
        <Button size="xs" variant="outline" className="ml-auto" disabled={!rows.length} onClick={() => ExportService.json('fetchxml-results', rowsToRecords(shown, columns, 'json'))}><Download /> JSON</Button>
        <Button size="xs" variant="outline" disabled={!rows.length} onClick={() => ExportService.csv('fetchxml-results', rowsToRecords(shown, columns, 'csv'))}><Download /> CSV</Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-[12px]" data-testid="fx-grid">
          <thead className="sticky top-0 bg-panel"><tr>
            <th scope="col" className="w-14 px-1"><span className="sr-only">Row actions</span></th>
            {columns.map((c) => (
              <th scope="col" key={c} style={{ resize: 'horizontal', overflow: 'hidden', minWidth: 80 }} aria-sort={sort?.col === c ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} className="whitespace-nowrap border-b border-border px-2 py-1 text-left font-mono font-medium">
                <button type="button" className="w-full text-left hover:text-primary" onClick={() => setSort(sort?.col === c ? (sort.dir === 1 ? { col: c, dir: -1 } : null) : { col: c, dir: 1 })}>
                  {c}<span aria-hidden>{sort?.col === c ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</span>
                </button>
              </th>
            ))}
          </tr></thead>
          <tbody>
            <Capped items={shown} colSpan={columns.length + 1}>{(r, i) => (
              <tr key={r.id ?? i} className="border-b border-border/40 hover:bg-muted/40">
                <td className="whitespace-nowrap px-1">
                  <Button size="iconSm" variant="ghost" title="View full record" aria-label="View record" onClick={() => onView(r)}><FileCode2 /></Button>
                  {r.id && <Button size="iconSm" variant="ghost" title={`Copy ${primaryId}`} aria-label="Copy record id" onClick={() => copy(r.id!)}><Copy /></Button>}
                </td>
                {columns.map((c) => {
                  const cell = r.cells[c];
                  return (
                    <td key={c} className="max-w-[320px] cursor-copy truncate px-2 py-0.5" title="Click to copy" onClick={() => cell && copy(cell.text)}>
                      {cell?.lookup ? <span>{cell.text} <Badge variant="outline">{cell.lookup.entity || 'lookup'}</Badge></span> : cell?.text}
                    </td>
                  );
                })}
              </tr>
            )}</Capped>
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function FetchXmlBuilder({ compact, params, openTool }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const [xml, setXml] = React.useState(() => params?.xml ?? (params?.entity ? buildFetchXml(emptyModel(params.entity)) : STARTER));
  const [tab, setTab] = React.useState<'builder' | 'xml'>('builder');
  const [pageSize, setPageSize] = React.useState(50);
  const [maxAll, setMaxAll] = React.useState(10000);
  const [busy, setBusy] = React.useState('');
  const [error, setError] = React.useState<unknown>(null);
  const [res, setRes] = React.useState<{ rows: FxRow[]; columns: string[]; primaryId: string; info: string; page?: FxPageResult; truncated?: boolean } | null>(null);
  const [cookies, setCookies] = React.useState<(string | undefined)[]>([undefined]);
  const [pageNo, setPageNo] = React.useState(1);
  const [viewing, setViewing] = React.useState<FxRow | null>(null);
  const [saveName, setSaveName] = React.useState('');
  const [saveFolder, setSaveFolder] = React.useState('');
  const [saved, setSaved] = React.useState<SavedFetchQuery[]>([]);
  const [currentId, setCurrentId] = React.useState<string | undefined>();
  const abort = React.useRef<AbortController | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => { void SavedFetchQueries.list().then(setSaved); }, []);
  const parsed = React.useMemo(() => parseFetchXml(xml), [xml]);
  const issues = React.useMemo(() => validateXml(xml), [xml]);
  const errors = issues.filter((i) => i.level === 'error');
  const entity = parsed.model?.entity ?? '';
  const attrs = useAsync(client && entity ? () => MetadataService.getAttributes(client, entity).catch(() => []) : null, [client, entity]);
  const attrNames = (attrs.data ?? []).filter((a) => !a.IsLogical).map((a) => a.LogicalName);
  const locked = !parsed.model || parsed.unsupported.length > 0;

  if (!client || !env) return <EmptyState title="No environment selected" />;

  const update = (m: FxModel) => setXml(buildFetchXml(m));
  const resetPaging = () => { setCookies([undefined]); setPageNo(1); };

  const run = async (page: number, cookie: string | undefined) => {
    setError(null); setBusy('Running…');
    abort.current = new AbortController();
    try {
      const r = await FetchXmlQueryService.page(client, xml, { page, count: pageSize, cookie, signal: abort.current.signal });
      setRes({ rows: r.rows, columns: r.columns, primaryId: r.primaryId, page: r, info: `${r.rows.length} record(s) on page ${r.page}${r.totalCount !== undefined ? ` of ${r.totalCount}${r.totalCapped ? '+ (count capped by Dataverse)' : ''} total` : ''} · ${r.durationMs} ms · ${r.entity}` });
      setPageNo(page);
      setCookies((c) => { const n = [...c]; n[page] = r.cookie; return n; });
    } catch (e) { setError(e); setRes(null); } finally { setBusy(''); }
  };
  const runAll = async () => {
    setError(null); resetPaging();
    abort.current = new AbortController();
    try {
      const r = await FetchXmlQueryService.all(client, xml, { pageSize: Math.max(pageSize, 500), maxRecords: maxAll, signal: abort.current.signal, onProgress: (n, p) => setBusy(`Retrieved ${n} record(s) (page ${p})… `) });
      setRes({ rows: r.rows, columns: r.columns, primaryId: r.primaryId, truncated: r.truncated, info: `${r.rows.length} record(s) over ${r.pages} page(s) · ${r.durationMs} ms · ${r.entity}${r.truncated ? ` · stopped at the ${maxAll} record limit` : ''}` });
    } catch (e) { setError(e); setRes(null); } finally { setBusy(''); }
  };

  const doSave = async () => {
    const s = await SavedFetchQueries.save({ id: currentId, name: saveName.trim() || `${entity || 'query'} ${new Date().toLocaleString()}`, folder: saveFolder.trim(), xml });
    setCurrentId(s.id); setSaved(await SavedFetchQueries.list()); notify({ tone: 'success', title: 'Query saved', message: s.name });
  };
  const importFile = async (f: File) => {
    const text = await readFileAsText(f);
    const p = parseFetchXml(text);
    if (p.error) { notify({ tone: 'error', title: 'Not valid FetchXML', message: p.error }); return; }
    setXml(text); setCurrentId(undefined); setRes(null); setSaveName(f.name.replace(/\.[^.]+$/, ''));
  };
  const folders = Array.from(new Set(saved.map((s) => s.folder))).sort();

  const body = (
    <div className={cn('grid min-h-0 flex-1 gap-3 overflow-hidden', compact ? 'p-2' : 'p-3 lg:grid-cols-[minmax(380px,520px)_1fr]')}>
      <FileDropZone tone="success" accept={['.xml', '.txt']} title="Drop the file to open its query" className="flex min-h-0 flex-col" onFile={(f) => void importFile(f)}>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto">
        <div className="flex flex-wrap items-center gap-1">
          <EntityPicker value={entity} onChange={(v) => { if (v !== entity) { update(emptyModel(v)); setRes(null); resetPaging(); } }} placeholder="Choose a table…" className="w-44" />
          <Button size="xs" variant={tab === 'builder' ? 'default' : 'outline'} onClick={() => setTab('builder')}>Builder</Button>
          <Button size="xs" variant={tab === 'xml' ? 'default' : 'outline'} onClick={() => setTab('xml')}>FetchXML</Button>
          <Button size="xs" variant="outline" title="Format" onClick={() => { try { setXml(formatXml(xml)); } catch (e) { notify({ tone: 'error', title: 'Cannot format', message: (e as Error).message }); } }}><Wand2 /> Format</Button>
          <CopyButton value={xml} label="FetchXML" size="xs" showText />
        </div>
        {tab === 'builder' ? (
          locked ? (
            <Notice tone="warning" title={parsed.error ? 'FetchXML is not valid' : 'Visual editing is paused'}>
              {parsed.error ?? <>The XML contains parts the visual builder cannot represent, so editing here would drop them: <ul className="list-disc pl-4">{parsed.unsupported.slice(0, 8).map((u) => <li key={u}>{u}</li>)}</ul>Edit in the FetchXML tab (nothing is discarded).</>}
            </Notice>
          ) : <Builder model={parsed.model!} onChange={update} attrNames={attrNames} />
        ) : (
          <div className="h-[360px] overflow-hidden rounded border border-border"><CodeEditor value={xml} onChange={setXml} language="xml" height="100%" /></div>
        )}
        {issues.length > 0 && <div className="space-y-0.5 text-xs" data-testid="fx-issues">{issues.map((i, k) => <div key={k} className={i.level === 'error' ? 'text-destructive' : 'text-warning'}>{i.level === 'error' ? '✖' : '⚠'} {i.message}</div>)}</div>}
        <Card className="space-y-1.5 p-2 text-[13px]">
          <div className="text-xs font-semibold text-muted-foreground">Saved queries</div>
          <div className="flex flex-wrap gap-1">
            <Input value={saveName} onChange={(e) => setSaveName(e.target.value)} placeholder="Name" className="w-36" aria-label="Query name" />
            <Input list="fx-folders" value={saveFolder} onChange={(e) => setSaveFolder(e.target.value)} placeholder="Folder" className="w-28" aria-label="Query folder" />
            <datalist id="fx-folders">{folders.map((f) => <option key={f} value={f} />)}</datalist>
            <Button size="sm" variant="outline" onClick={() => void doSave()}><Save /> {currentId ? 'Update' : 'Save'}</Button>
            <Button size="sm" variant="outline" title="Choose a .xml or .txt file, or drop it on the query" onClick={() => fileRef.current?.click()}><Upload /> Import</Button>
            <Button size="sm" variant="outline" onClick={() => downloadText(`${saveName || entity || 'query'}.xml`, xml, 'application/xml')}><Download /> Export</Button>
            <input ref={fileRef} type="file" accept=".xml,.txt" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
          </div>
          {folders.map((f) => (
            <div key={f}>
              <div className="text-[12px] font-semibold text-muted-foreground">{f || 'Unfiled'}</div>
              {saved.filter((s) => s.folder === f).map((s) => (
                <div key={s.id} className={cn('flex items-center gap-1 rounded px-1', currentId === s.id && 'bg-primary/10')}>
                  <button className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => { setXml(s.xml); setCurrentId(s.id); setSaveName(s.name); setSaveFolder(s.folder); setRes(null); resetPaging(); }}>{s.name}</button>
                  <Button size="iconSm" variant="ghost" title="Rename to the name in the box" aria-label={`Rename ${s.name}`} disabled={!saveName.trim()} onClick={async () => { await SavedFetchQueries.rename(s.id, saveName.trim()); setSaved(await SavedFetchQueries.list()); }}><FileCode2 /></Button>
                  <Button size="iconSm" variant="ghost" title="Duplicate" aria-label={`Duplicate ${s.name}`} onClick={async () => { await SavedFetchQueries.duplicate(s.id); setSaved(await SavedFetchQueries.list()); }}><Copy /></Button>
                  <Button size="iconSm" variant="ghost" title="Delete" aria-label={`Delete ${s.name}`} onClick={async () => { await SavedFetchQueries.remove(s.id); if (currentId === s.id) setCurrentId(undefined); setSaved(await SavedFetchQueries.list()); }}><Trash2 /></Button>
                </div>
              ))}
            </div>
          ))}
          {!saved.length && <div className="text-xs text-muted-foreground">No saved queries yet.</div>}
        </Card>
      </div>
      </FileDropZone>

      <div className="flex min-h-0 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={!!busy || !!errors.length} onClick={() => { resetPaging(); void run(1, undefined); }}>{busy ? <Loader2 className="animate-spin" /> : <Play />} Execute</Button>
          <label className="flex items-center gap-1 text-xs">Page size <Input type="number" min={1} max={5000} value={pageSize} onChange={(e) => setPageSize(Math.max(1, Math.min(5000, Number(e.target.value) || 50)))} className="w-20" aria-label="Page size" /></label>
          <Button size="sm" variant="outline" disabled={!res?.page || pageNo <= 1 || !!busy} onClick={() => void run(pageNo - 1, cookies[pageNo - 2])}><ChevronLeft /> Prev</Button>
          <span className="text-xs">Page {pageNo}</span>
          <Button size="sm" variant="outline" disabled={!res?.page?.more || !!busy} onClick={() => void run(pageNo + 1, cookies[pageNo])}>Next <ChevronRight /></Button>
          <label className="ml-auto flex items-center gap-1 text-xs">max <Input type="number" min={1} value={maxAll} onChange={(e) => setMaxAll(Math.max(1, Number(e.target.value) || 1))} className="w-24" aria-label="Maximum records" /></label>
          <Button size="sm" variant="outline" disabled={!!busy || !!errors.length} onClick={() => void runAll()}>Retrieve all</Button>
          {openTool && !parsed.model?.aggregate && <Button size="sm" variant="outline" disabled={!!busy || !!errors.length || !entity} title="Update or delete the records this query finds" onClick={() => openTool('bulk-fetchxml', { xml })}><ListChecks /> Bulk change…</Button>}
          {busy && <Button size="sm" variant="outline" onClick={() => abort.current?.abort()}><Square /> Stop</Button>}
        </div>
        {busy && <div className="text-xs text-muted-foreground">{busy}</div>}
        {error ? <ErrorState error={error} /> : null}
        {res && <div className="text-xs text-muted-foreground" data-testid="fx-info">{res.info}</div>}
        {res?.truncated && <Notice tone="warning">More records exist than the maximum you set; results are incomplete.</Notice>}
        {res ? <Results rows={res.rows} columns={res.columns} primaryId={res.primaryId} onView={setViewing} /> : !error && !busy && <EmptyState title="No results yet" message="Execute the query to see records. Paging uses the FetchXML paging cookie, so large tables are never assumed to fit in one request." icon={<Play className="size-8" />} />}
      </div>

      <Dialog open={!!viewing} onOpenChange={(v) => !v && setViewing(null)} title="Record data" description={viewing?.id} footer={<Button variant="outline" onClick={() => setViewing(null)}>Close</Button>}>
        <pre className="max-h-96 overflow-auto rounded bg-muted p-2 font-mono text-xs">{JSON.stringify(viewing?.raw, null, 2)}</pre>
      </Dialog>
    </div>
  );
  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<FileCode2 className="size-5" />} title="FetchXML Builder" subtitle="Build, validate, run and page FetchXML against the connected environment." />
      {body}
    </div>
  );
}
