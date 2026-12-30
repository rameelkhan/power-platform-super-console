import * as React from 'react';
import { Download, Languages, Loader2, Save, Upload, Wand2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useAsync, useClient } from '../../hooks/useEnv';
import { MetadataService } from '../../../shared/services/MetadataService';
import { KIND_LABELS, TranslationService, exportTranslationsCsv, validateTranslationImport, type TranslationChange, type TranslationItem, type TranslationKind, type ApplyResult } from '../../../shared/services/TranslationService';
import { ExportService } from '../../../shared/services/ExportService';
import { UiLanguageService } from '../../../shared/services/UiLanguageService';
import { languageName } from '../../../shared/utils/format';
import { Badge, Button, Card, Checkbox, Input, Select } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { EntityPicker } from '../../components/TablePicker';
import { Dialog } from '../../components/Dialog';
import { FileDropDialog } from '../../components/FileDrop';
import { cn } from '../../lib/cn';
import { readFileAsText, timestampForFile } from '../../../shared/utils/browser';
import type { RunResult } from '../../../shared/services/AutoTranslateService';
import { AutoTranslateDialog } from './AutoTranslateDialog';
import { lcidToBcp47 } from '../../../shared/services/AutoTranslateService';

const lcidLang = (l: number) => lcidToBcp47(l);

type Pending = Record<string, Record<number, string>>; // itemId -> lang -> new label

export default function TranslationManager(_: FeatureProps) {
  const client = useClient();
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const [entity, setEntity] = React.useState('');
  const [formIds, setFormIds] = React.useState<Set<string>>(new Set());
  const [switchLanguage, setSwitchLanguage] = React.useState(true);
  const [info, setInfo] = React.useState('');
  const [warning, setWarning] = React.useState('');
  const [includeChoices, setIncludeChoices] = React.useState(true);
  const [items, setItems] = React.useState<TranslationItem[] | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [pending, setPending] = React.useState<Pending>({});
  const [kind, setKind] = React.useState<TranslationKind | ''>('');
  const [q, setQ] = React.useState('');
  const [compareA, setCompareA] = React.useState<number | ''>('');
  const [compareB, setCompareB] = React.useState<number | ''>('');
  const [onlyMissing, setOnlyMissing] = React.useState(false);
  const [importing, setImporting] = React.useState(false);
  const [preview, setPreview] = React.useState<{ changes: TranslationChange[]; errors: string[]; warnings: string[]; source: string } | null>(null);
  const [applying, setApplying] = React.useState(false);
  const [progress, setProgress] = React.useState('');
  const [result, setResult] = React.useState<ApplyResult | null>(null);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [autoOpen, setAutoOpen] = React.useState(false);
  /** `${itemId}|${lcid}` of cells filled by machine translation and not edited since. */
  const [autoCells, setAutoCells] = React.useState<Set<string>>(new Set());

  const langs = useAsync(client ? () => MetadataService.languages(client) : null, [client]);
  const forms = useAsync(client && entity ? () => MetadataService.getForms(client, entity) : null, [client, entity]);

  React.useEffect(() => {
    if (!client) return;
    UiLanguageService.recover(client).then((done) => { if (done) notify({ tone: 'info', title: 'Your display language was set back', message: 'An earlier Translation Manager run was interrupted while it read form labels.' }); }).catch((e) => notifyError('Your display language could not be set back', e));
  }, [client, notify, notifyError]);

  const valueOf = React.useCallback((it: TranslationItem, l: number) => pending[it.id]?.[l] ?? it.labels[l] ?? '', [pending]);

  if (!client) return <EmptyState title="No environment selected" />;
  const base = langs.data?.base ?? 1033;
  const allLangs = langs.data?.provisioned ?? [base];
  const shownLangs = compareA && compareB ? [compareA, compareB] : allLangs;

  const load = async (keepResult = false) => {
    setLoading(true);
    setError(null);
    setPending({});
    setAutoCells(new Set());
    setSelected(new Set());
    setWarning('');
    setInfo('');
    if (!keepResult) setResult(null);
    try {
      setItems(await TranslationService.loadEntity(client, entity, { includeChoices, formIds: Array.from(formIds), languages: allLangs, baseLanguage: base, switchLanguage, onInfo: (m) => setInfo((x) => (x ? `${x} ${m}` : m)), onProgress: setProgress, onWarning: (m) => setWarning((w) => (w ? `${w} ${m}` : m)) }));
    } catch (e) {
      setError(e);
    } finally {
      setProgress('');
      setLoading(false);
    }
  };

  const edit = (it: TranslationItem, l: number, v: string) => {
    setAutoCells((s) => {
      if (!s.has(`${it.id}|${l}`)) return s;
      const n = new Set(s);
      n.delete(`${it.id}|${l}`);
      return n;
    });
    setPending((p) => {
      const next = { ...p, [it.id]: { ...(p[it.id] ?? {}) } };
      if (v === (it.labels[l] ?? '')) delete next[it.id][l];
      else next[it.id][l] = v;
      if (!Object.keys(next[it.id]).length) delete next[it.id];
      return next;
    });
  };

  const applyAuto = (r: RunResult) => {
    const next = { ...pending };
    const cells = new Set(autoCells);
    for (const [id, byLang] of Object.entries(r.translations)) {
      const it = items?.find((x) => x.id === id);
      if (!it) continue;
      next[id] = { ...(next[id] ?? {}) };
      for (const [l, text] of Object.entries(byLang)) {
        if (text === (it.labels[Number(l)] ?? '')) delete next[id][Number(l)];
        else {
          next[id][Number(l)] = text;
          cells.add(`${id}|${l}`);
        }
      }
      if (!Object.keys(next[id]).length) delete next[id];
    }
    setPending(next);
    setAutoCells(cells);
    if (r.translated) notify({ tone: 'success', title: `${r.translated} label(s) machine translated`, message: 'Review them in the table, then use Preview & save.' });
  };

  const t = q.trim().toLowerCase();
  const rows = (items ?? []).filter((it) => {
    if (kind && it.kind !== kind) return false;
    if (t && !it.context.toLowerCase().includes(t) && !Object.values(it.labels).some((x) => x.toLowerCase().includes(t))) return false;
    if (onlyMissing && it.editable && !shownLangs.some((l) => !valueOf(it, l))) return false;
    return true;
  });

  const visibleRows = rows.slice(0, 1500);
  const selectableVisible = visibleRows.filter((it) => it.editable);
  const allVisibleSelected = selectableVisible.length > 0 && selectableVisible.every((it) => selected.has(it.id));
  const toggleRow = (id: string, v: boolean) => setSelected((s) => {
    const n = new Set(s);
    if (v) n.add(id);
    else n.delete(id);
    return n;
  });

  const pendingChanges: TranslationChange[] = (items ?? []).flatMap((it) => Object.entries(pending[it.id] ?? {}).map(([l, after]) => ({ item: it, languageCode: Number(l), before: it.labels[Number(l)] ?? '', after })));

  const bulkCopyBase = (target: number) => {
    const next = { ...pending };
    let n = 0;
    for (const it of rows) {
      if (!it.editable || valueOf(it, target) || !it.labels[base]) continue;
      next[it.id] = { ...(next[it.id] ?? {}), [target]: it.labels[base] };
      n++;
    }
    setPending(next);
    notify({ tone: 'info', title: `${n} empty ${languageName(target)} label(s) pre-filled from ${languageName(base)}`, message: 'Review and translate before saving.' });
  };

  const apply = async (changes: TranslationChange[]) => {
    setApplying(true);
    setResult(null);
    try {
      const r = await TranslationService.applyChanges(client, changes, setProgress, base);
      setResult(r);
      setPreview(null);
      const clean = !r.failed.length && r.published && !r.unverified.length && !r.notChecked && !r.warning;
      notify({ tone: clean ? 'success' : 'warning', title: clean ? `Translations saved, published and verified: ${r.ok.length}` : `Translations: ${r.ok.length} saved, ${r.failed.length} failed, ${r.unverified.length} not confirmed in the published form${r.notChecked ? ', form labels not checked' : ''}` });
      // Reload so the grid shows what is really stored — but keep the save/verify report visible.
      await load(true);
    } catch (e) {
      notifyError('Saving translations failed', e);
    } finally {
      setApplying(false);
      setProgress('');
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        icon={<Languages className="size-5" />}
        title="Translation Manager"
        subtitle="Table, column, choice and form (tab/section/field/header) labels across provisioned languages."
        actions={
          items && (
            <>
              <Button size="sm" variant="outline" onClick={() => ExportService.text(`translations-${entity}-${timestampForFile()}.csv`, '﻿' + exportTranslationsCsv(items, allLangs), 'text/csv;charset=utf-8')}><Download /> Export CSV</Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setImporting(true)}
              >
                <Upload /> Import CSV
              </Button>
              <FileDropDialog open={importing} onClose={() => setImporting(false)} heading="Import translations" description="You see the changes first. Nothing is saved until you confirm them." tone="primary" label="Translations file" accept={['.csv']}
                title="Drop the translated CSV here, or click to choose it" hint="The file from Export CSV (.csv)" onFile={(f) => void readFileAsText(f).then((text) => setPreview({ ...validateTranslationImport(text, items, allLangs, base), source: f.name }), (e) => notifyError('The file could not be read', e))} />
            </>
          )
        }
      />
      <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-2">
        <div className="w-56"><EntityPicker value={entity} onChange={(v) => { setEntity(v); setFormIds(new Set()); }} /></div>
        <Checkbox checked={includeChoices} onChange={setIncludeChoices} label="Include choices" />
        {entity && forms.data && (
          <details className="relative">
            <summary className="cursor-pointer rounded-md border border-border px-2 py-1 text-xs">Forms ({formIds.size} selected)</summary>
            <div className="absolute z-20 mt-1 max-h-64 w-80 overflow-auto rounded-md border border-border bg-panel p-2 shadow-lg">
              {forms.data.map((f) => (
                <div key={f.formid}><Checkbox checked={formIds.has(f.formid)} onChange={(v) => { const s = new Set(formIds); if (v) s.add(f.formid); else s.delete(f.formid); setFormIds(s); }} label={<span>{f.name} <span className="text-muted-foreground">(type {f.type})</span></span>} /></div>
              ))}
            </div>
          </details>
        )}
        {formIds.size > 0 && allLangs.length > 1 && <Checkbox checked={switchLanguage} onChange={setSwitchLanguage} label={<span title="Form labels of all languages come from Dataverse's Export translations. Labels that are missing there can only be read by switching your own display language for a few seconds per language; it is set back afterwards.">Switch my display language if needed</span>} />}
        <Button size="sm" disabled={!entity || loading || langs.loading} onClick={() => void load()}>{loading && <Loader2 className="animate-spin" />} Load labels</Button>
        <div className="ml-auto text-xs text-muted-foreground">
          Base language: <b>{languageName(base)} ({base})</b> · Provisioned: {allLangs.map((l) => `${l}`).join(', ')}
        </div>
      </div>
      {items && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
          <SearchInput value={q} onChange={setQ} className="w-56" />
          <Select value={kind} onChange={(e) => setKind(e.target.value as TranslationKind | '')} className="w-48" aria-label="Label type">
            <option value="">All label types</option>
            {Object.entries(KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          <span className="text-xs text-muted-foreground">Compare</span>
          <Select value={compareA} onChange={(e) => setCompareA(e.target.value ? Number(e.target.value) : '')} className="w-36" aria-label="Language A"><option value="">all languages</option>{allLangs.map((l) => <option key={l} value={l}>{languageName(l)}</option>)}</Select>
          <Select value={compareB} onChange={(e) => setCompareB(e.target.value ? Number(e.target.value) : '')} className="w-36" aria-label="Language B"><option value="">—</option>{allLangs.map((l) => <option key={l} value={l}>{languageName(l)}</option>)}</Select>
          <Checkbox checked={onlyMissing} onChange={setOnlyMissing} label="Only missing translations" />
          <details className="relative">
            <summary className="cursor-pointer rounded-md border border-border px-2 py-1 text-xs"><Wand2 className="mr-1 inline size-3" />Bulk</summary>
            <div className="absolute z-20 mt-1 w-72 rounded-md border border-border bg-panel p-2 shadow-lg">
              {allLangs.filter((l) => l !== base).map((l) => <Button key={l} size="xs" variant="ghost" className="w-full justify-start" onClick={() => bulkCopyBase(l)}>Pre-fill empty {languageName(l)} from {languageName(base)}</Button>)}
              {allLangs.length === 1 && <span className="text-xs text-muted-foreground">Only one language provisioned.</span>}
            </div>
          </details>
          {selected.size > 0 && <span className="ml-auto font-mono text-[12px] text-muted-foreground">{selected.size} selected <button className="font-sans text-primary hover:underline" onClick={() => setSelected(new Set())}>Clear</button></span>}
          <Button size="sm" variant="outline" className={cn(!selected.size && 'ml-auto')} disabled={allLangs.length < 2} title={allLangs.length < 2 ? 'Only one language is provisioned' : 'Machine translate labels for free'} onClick={() => setAutoOpen(true)}><Languages /> Auto-translate</Button>
          <Button size="sm" disabled={!pendingChanges.length} onClick={() => setPreview({ changes: pendingChanges, errors: [], warnings: [], source: 'manual edits' })}><Save /> Preview & save ({pendingChanges.length})</Button>
        </div>
      )}
      {warning && <Notice tone="warning" className="mx-4 mt-2 text-xs">{warning}</Notice>}
      {info && <Notice tone="info" className="mx-4 mt-2 text-xs">{info}</Notice>}
      {result && (
        <div className="px-4 pt-2">
          <Notice tone={result.failed.length || result.unverified.length || result.notChecked || result.warning ? 'warning' : 'success'} title={`${result.ok.length} label(s) saved${!result.ok.length ? '' : result.published ? ' and published' : ' but NOT published'}${result.verified ? `, ${result.verified} confirmed after publishing` : ''}${result.failed.length ? `, ${result.failed.length} failed` : ''}`}>
            {result.failed.map((f) => <div key={f.context} className="text-xs"><b>{f.context}</b>: {f.error}</div>)}
            {result.unverified.map((u) => <div key={u.context} className="text-xs"><b>{u.context}</b>: saved, but the published form shows {u.actual === undefined ? 'no label' : `“${u.actual}”`} instead of “{u.expected}”. Publish the form again, then reload it.</div>)}
            {result.notChecked && <div className="text-xs">The published form labels could not be checked in their own language. {result.notChecked}</div>}
            {result.warning && <div className="text-xs font-semibold">{result.warning}</div>}
            {result.republishedAll && <div className="text-xs text-muted-foreground">The table publish did not make every label visible, so all customizations were published once.</div>}
            {result.published && !result.unverified.length && !result.failed.length && <div className="text-xs text-muted-foreground">Open apps cache form definitions in the browser. If a label still looks old, use <b>Clear Cookies &amp; Cache</b> and reload the app.</div>}
          </Notice>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {loading ? <LoadingState label={progress || 'Loading metadata labels…'} /> : error ? <ErrorState error={error} /> : !items ? <EmptyState title="Choose a table and load its labels" icon={<Languages className="size-8" />} /> : (
          <table className="w-full text-[13px]">
            <thead className="sticky top-0 z-10 bg-panel text-left text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="w-8 py-1.5 pl-3"><input type="checkbox" className="accent-[hsl(var(--primary))]" aria-label="Select all visible rows" checked={allVisibleSelected} disabled={!selectableVisible.length} onChange={(e) => setSelected((s) => { const n = new Set(s); selectableVisible.forEach((it) => (e.target.checked ? n.add(it.id) : n.delete(it.id))); return n; })} /></th>
                <th scope="col" className="px-2 py-1.5">Type</th>
                <th scope="col" className="px-2 py-1.5">Element</th>
                {shownLangs.map((l) => <th scope="col" key={l} className="min-w-[200px] px-2 py-1.5">{languageName(l)} <span className="font-mono">({l})</span>{l === base && <Badge className="ml-1">base</Badge>}</th>)}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((it) => {
                const differ = compareA && compareB && valueOf(it, compareA) === valueOf(it, compareB) && valueOf(it, compareA) !== '';
                return (
                  <tr key={it.id} className="border-b border-border/50 align-top">
                    <td className="py-1 pl-3 pt-2">{it.editable && <input type="checkbox" className="accent-[hsl(var(--primary))]" aria-label={`Select ${it.context}`} checked={selected.has(it.id)} onChange={(e) => toggleRow(it.id, e.target.checked)} />}</td>
                    <td className="px-2 py-1"><Badge variant="outline">{KIND_LABELS[it.kind]}</Badge></td>
                    <td className="px-2 py-1"><code className="break-all font-mono text-[12px] text-violet">{it.context}</code>{!it.editable && <div className="text-[12px] text-warning">{it.reason}</div>}</td>
                    {shownLangs.map((l) => {
                      const v = valueOf(it, l);
                      const changed = pending[it.id]?.[l] !== undefined;
                      const auto = changed && autoCells.has(`${it.id}|${l}`);
                      return (
                        <td key={l} className="px-2 py-1">
                          {it.editable ? (
                            <div className="relative">
                              <Input dir="auto" lang={lcidLang(l)} value={v} onChange={(e) => edit(it, l, e.target.value)} title={auto ? 'Machine translated. Review before saving' : undefined} className={cn('h-7', changed && 'border-primary bg-primary/5', auto && 'pr-12', !v && 'border-warning/50', differ && 'border-cyan/40')} aria-label={`${it.context} ${l}`} />
                              {auto && <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-mono text-[12px] text-primary">auto</span>}
                            </div>
                          ) : <span className="text-xs text-muted-foreground">—</span>}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {rows.length > 1500 && <div className="p-2 text-center text-xs text-muted-foreground">Showing 1,500 of {rows.length}; narrow the filter.</div>}
      </div>
      <Notice tone="info" className="m-2 text-xs">
        Column/table labels use metadata PUT with <code>MSCRM.MergeLabels</code>; choice labels use <code>UpdateOptionValue</code>/<code>UpdateStateValue</code>; form tab/section/field/header labels use <code>ExportTranslation</code>/<code>ImportTranslation</code>, or <code>systemform.formxml</code> when that is not possible. Every save is followed by <code>PublishXml</code>. Grid column headers come from column display names and cannot be set per view. Labels from managed layers may be overridden by future solution imports.
      </Notice>
      {items && (
        <AutoTranslateDialog
          open={autoOpen}
          onOpenChange={setAutoOpen}
          rows={rows}
          items={items}
          selectedIds={selected}
          languages={allLangs}
          baseLanguage={base}
          valueOf={valueOf}
          onApply={applyAuto}
        />
      )}
      <Dialog
        open={!!preview}
        onOpenChange={(v) => !v && setPreview(null)}
        wide
        title="Translation changes preview"
        description={preview ? `Source: ${preview.source}` : undefined}
        footer={
          <>
            {progress && <span className="mr-auto text-xs text-muted-foreground">{progress}</span>}
            <Button variant="outline" onClick={() => setPreview(null)}>Cancel</Button>
            <Button disabled={!preview?.changes.length || !!preview?.errors.length || applying} onClick={() => preview && void apply(preview.changes)}>{applying && <Loader2 className="animate-spin" />} Save & publish {preview?.changes.length} change(s)</Button>
          </>
        }
      >
        {preview && (
          <div className="space-y-2">
            {preview.errors.length > 0 && <Notice tone="danger" title={`${preview.errors.length} error(s) — fix the file before importing`}>{preview.errors.slice(0, 50).map((e) => <div key={e} className="text-xs">{e}</div>)}</Notice>}
            {preview.warnings.length > 0 && <Notice tone="warning" title={`${preview.warnings.length} warning(s)`}>{preview.warnings.slice(0, 30).map((e) => <div key={e} className="text-xs">{e}</div>)}</Notice>}
            {preview.changes.some((c) => c.item.formId && c.item.kind !== 'form-name') && <Notice tone="info" className="text-xs">Tab, section and field labels are saved with Dataverse&apos;s Import translations, which can take a few minutes. If a label cannot be saved that way, PPSC switches your own display language for a few seconds and sets it back. Do not close this page meanwhile.</Notice>}
            <Card className="max-h-[420px] overflow-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-panel text-left text-muted-foreground"><tr><th scope="col" className="px-2 py-1">Element</th><th scope="col" className="px-2">Lang</th><th scope="col" className="px-2">Before</th><th scope="col" className="px-2">After</th></tr></thead>
                <tbody>
                  {preview.changes.map((c, i) => (
                    <tr key={i} className="border-t border-border/50">
                      <td className="px-2 py-1"><Badge variant="outline">{KIND_LABELS[c.item.kind]}</Badge> <code className="font-mono">{c.item.context}</code></td>
                      <td className="px-2">{c.languageCode}</td>
                      <td dir="auto" className="px-2 text-destructive/80 line-through">{c.before || '∅'}</td>
                      <td dir="auto" className="px-2 text-success">{c.after || '∅'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!preview.changes.length && <EmptyState title="No differences found" />}
            </Card>
          </div>
        )}
      </Dialog>
    </div>
  );
}
