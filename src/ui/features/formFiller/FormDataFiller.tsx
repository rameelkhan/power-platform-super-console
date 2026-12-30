import * as React from 'react';
import { Eraser, FileText, Loader2, RefreshCw, Save, Sparkles, Upload, Wand2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { PageService } from '../../../shared/services/PageService';
import { DataGenerator, type FillerTemplate, type FormFieldDescriptor, type GeneratedValue } from '../../../shared/services/DataGeneratorService';
import { checkFileSize, generatePdf, generateTxt, type GeneratedFile } from '../../../shared/services/FileGeneratorService';
import { fileNameForColumn, uploadToFileColumns, type BulkUploadResult } from '../../../shared/services/BulkFileUploadService';
import { MetadataService } from '../../../shared/services/MetadataService';
import { RecordService } from '../../../shared/services/RecordService';
import { StorageKeys, StorageService } from '../../../shared/storage/StorageService';
import { downloadBlob } from '../../../shared/utils/browser';
import { newId } from '../../../shared/utils/guid';
import { Badge, Button, Card, Checkbox, Field, Input, Select, Tabs, Textarea, tabPanel } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, Notice, PanelHeader } from '../../components/common';
import { useConfirm } from '../../components/Dialog';
import { cn } from '../../lib/cn';
import type { AttributeMetadata } from '../../../shared/types/dataverse';
import { mapLimit } from '../../../shared/utils/parallel';

interface FormInfo { entityName: string; recordId: string | null; formType: number; fields: (FormFieldDescriptor & { hasControl: boolean; canUpdate: boolean; canCreate: boolean })[]; error?: string }

function FileGenerator({ entity, recordId, compact }: { entity: string; recordId: string | null; compact?: boolean }) {
  const client = useClient()!;
  const notify = useAppStore((s) => s.notify);
  const { confirm, dialog } = useConfirm();
  const [kind, setKind] = React.useState<'pdf' | 'txt'>('pdf');
  const [name, setName] = React.useState('ppsc-test-document');
  const [title, setTitle] = React.useState('PPSC Test Document');
  const [content, setContent] = React.useState(() => new DataGenerator().paragraph() + '\n\n' + new DataGenerator().paragraph());
  const [columns, setColumns] = React.useState<Set<string>>(new Set());
  const [suffix, setSuffix] = React.useState(true);
  const [fileCols, setFileCols] = React.useState<AttributeMetadata[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState('');
  const [results, setResults] = React.useState<BulkUploadResult[] | null>(null);
  React.useEffect(() => {
    if (entity) void MetadataService.getAttributes(client, entity).then((a) => setFileCols(a.filter((x) => x.AttributeTypeName?.Value === 'FileType')));
  }, [client, entity]);
  const file: GeneratedFile = kind === 'pdf' ? generatePdf(title, content, name) : generateTxt(content, name);
  const chosen = fileCols.filter((c) => columns.has(c.LogicalName));
  const tooBig = chosen.filter((c) => checkFileSize(file, c.MaxSizeInKB));

  const toggle = (col: string, on: boolean) => {
    const n = new Set(columns);
    if (on) n.add(col); else n.delete(col);
    setColumns(n);
  };

  const upload = async () => {
    if (!recordId || !chosen.length) return;
    const uploadable = chosen.filter((c) => !checkFileSize(file, c.MaxSizeInKB));
    const ok = await confirm({
      title: `Upload the generated file to ${uploadable.length} column(s)?`,
      confirmLabel: `Upload to ${uploadable.length} column(s)`,
      message: (
        <div className="space-y-1 text-[13px]">
          <div>Record <code className="font-mono text-xs">{entity} · {recordId}</code>. Existing files in these columns are replaced.</div>
          <ul className="ml-4 list-disc font-mono text-xs">
            {uploadable.map((c) => <li key={c.LogicalName}>{c.LogicalName} ← {fileNameForColumn(file, c.LogicalName, suffix)} ({file.size} B)</li>)}
          </ul>
          {tooBig.length > 0 && <Notice tone="warning">Skipped (file too large for the column): {tooBig.map((c) => c.LogicalName).join(', ')}</Notice>}
        </div>
      ),
    });
    if (!ok) return;
    setBusy(true);
    setResults(null);
    try {
      const r = await uploadToFileColumns(client, entity, recordId, chosen.map((c) => ({ logicalName: c.LogicalName, maxSizeInKB: c.MaxSizeInKB })), file, {
        suffixColumn: suffix,
        onProgress: (done, total, col) => setProgress(done < total ? `Uploading ${col}… (${done + 1}/${total})` : ''),
      });
      setResults(r);
      const okCount = r.filter((x) => x.ok).length;
      notify({ tone: okCount === r.length ? 'success' : okCount ? 'warning' : 'error', title: `Uploaded to ${okCount} of ${r.length} column(s)`, message: okCount ? 'Refresh the form to see the files.' : undefined });
    } finally {
      setBusy(false);
      setProgress('');
    }
  };

  return (
    <div className={cn('grid gap-3', compact ? 'p-2' : 'p-4 lg:grid-cols-2')}>
      <Card className="space-y-2 p-3">
        <div className="flex gap-2">
          <Field label="Type" className="w-24"><Select value={kind} onChange={(e) => setKind(e.target.value as 'pdf' | 'txt')}><option value="pdf">PDF</option><option value="txt">TXT</option></Select></Field>
          <Field label="File name" className="flex-1"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        </div>
        {kind === 'pdf' && <Field label="Title"><Input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>}
        <Field label="Content"><Textarea rows={compact ? 4 : 8} value={content} onChange={(e) => setContent(e.target.value)} /></Field>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setContent(new DataGenerator().paragraph() + '\n\n' + new DataGenerator().paragraph())}><Sparkles /> Random text</Button>
          <Button size="sm" variant="outline" onClick={() => downloadBlob(file.fileName, new Blob([file.bytes as BlobPart], { type: file.mimeType }))}><FileText /> Download ({file.size} B)</Button>
        </div>
      </Card>
      <Card className="space-y-2 p-3">
        <div className="flex items-center justify-between">
          <div className="text-xs font-medium text-muted-foreground">Attach to Dataverse file columns</div>
          {fileCols.length > 1 && recordId && (
            <div className="flex gap-1">
              <Button size="xs" variant="ghost" onClick={() => setColumns(new Set(fileCols.map((c) => c.LogicalName)))}>All</Button>
              <Button size="xs" variant="ghost" onClick={() => setColumns(new Set())}>None</Button>
            </div>
          )}
        </div>
        {!recordId ? <Notice tone="warning">Save the record first — file columns can only be uploaded to an existing record.</Notice> : !fileCols.length ? <Notice tone="info">This table has no file columns.</Notice> : (
          <>
            <div className="max-h-56 space-y-1 overflow-auto rounded-md border border-border p-1.5">
              {fileCols.map((c) => {
                const err = checkFileSize(file, c.MaxSizeInKB);
                const res = results?.find((r) => r.column === c.LogicalName);
                return (
                  <label key={c.LogicalName} className={cn('flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-secondary/50', columns.has(c.LogicalName) && 'bg-primary/5')}>
                    <Checkbox checked={columns.has(c.LogicalName)} onChange={(v) => toggle(c.LogicalName, v)} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px]">{c.DisplayName?.UserLocalizedLabel?.Label ?? c.LogicalName}</span>
                      <span className="block truncate font-mono text-[12px] text-muted-foreground">{c.LogicalName}{c.MaxSizeInKB ? ` · max ${c.MaxSizeInKB} KB` : ''}</span>
                    </span>
                    {err && <Badge variant="warning" title={err}>too large</Badge>}
                    {res && (res.ok ? <Badge variant="success">uploaded</Badge> : <Badge variant="destructive" title={res.error}>{res.skipped ? 'skipped' : 'failed'}</Badge>)}
                  </label>
                );
              })}
            </div>
            <Checkbox checked={suffix} onChange={setSuffix} label={<span className="text-[13px]">Add the column name to each file name (e.g. {fileNameForColumn(file, fileCols[0].LogicalName, true)})</span>} />
            <Button disabled={!chosen.length || chosen.length === tooBig.length || busy} onClick={() => void upload()}>
              {busy ? <Loader2 className="animate-spin" /> : <Upload />} {busy && progress ? progress : `Upload to ${chosen.length || ''} selected column${chosen.length === 1 ? '' : 's'}`}
            </Button>
            {results?.some((r) => !r.ok) && (
              <Notice tone="warning" title="Some columns were not updated">
                {results.filter((r) => !r.ok).map((r) => <div key={r.column} className="text-xs"><code className="font-mono">{r.column}</code>: {r.error}</div>)}
              </Notice>
            )}
            <div className="text-xs text-muted-foreground">One documented upload request per column (PATCH /{'{set}'}({'{id}'})/{'{column}'}), run one after another; a failure in one column does not affect the others. Nothing is uploaded without your confirmation.</div>
          </>
        )}
      </Card>
      {dialog}
    </div>
  );
}

export default function FormDataFiller({ compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const ctx = useAppStore((s) => s.pageContext);
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const [form, setForm] = React.useState<FormInfo | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [generated, setGenerated] = React.useState<Record<string, GeneratedValue>>({});
  const [onlyEmpty, setOnlyEmpty] = React.useState(true);
  const [includeHidden, setIncludeHidden] = React.useState(false);
  const [tab, setTab] = React.useState<'fields' | 'files'>('fields');
  const [naming, setNaming] = React.useState(false);
  const [templateName, setTemplateName] = React.useState('');
  const [templates, setTemplates] = React.useState<FillerTemplate[]>([]);
  const [busy, setBusy] = React.useState(false);
  const target = { tabId: ctx?.isCrmPage ? ctx.tabId : undefined, envUrl: env?.url };

  const detect = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const f = await PageService.exec<FormInfo>('getFormFields', [], target);
      if (f.error) throw new Error(f.error);
      setForm(f);
      const eligible = f.fields.filter((x) => x.hasControl && !x.disabled && (x.visible || includeHidden) && (f.formType === 1 ? x.canCreate : x.canUpdate));
      setSelected(new Set(eligible.filter((x) => !onlyEmpty || x.value === null || x.value === '').map((x) => x.name)));
      setGenerated({});
      setTemplates((await StorageService.get<FillerTemplate[]>(StorageKeys.fillerTemplates, [])).filter((t) => t.entity === f.entityName));
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx?.tabId, env?.url, onlyEmpty, includeHidden]);

  React.useEffect(() => {
    void detect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx?.tabId]);

  if (!client || !env) return <EmptyState title="No environment selected" />;
  const eligible = (form?.fields ?? []).filter((x) => x.hasControl && (x.visible || includeHidden));

  const generate = async () => {
    if (!form) return;
    setBusy(true);
    try {
      const gen = new DataGenerator();
      const targets = Array.from(new Set(eligible.filter((f) => selected.has(f.name) && f.type === 'lookup').flatMap((f) => f.targets ?? [])));
      const candidates: Record<string, { id: string; name: string; entityType: string }[]> = {};
      await mapLimit(targets, async (t) => {
        const r = await RecordService.randomRecord(client, t).catch(() => null);
        candidates[t] = r ? [{ id: r.id, name: r.name, entityType: t }] : [];
      });
      const out: Record<string, GeneratedValue> = {};
      for (const f of eligible) if (selected.has(f.name)) out[f.name] = gen.valueFor(f, candidates);
      setGenerated(out);
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    const values = Object.values(generated).filter((g) => !g.skipped && g.value !== null).map((g) => ({ name: g.name, type: g.type, value: g.value }));
    try {
      const r = await PageService.exec<{ results: { name: string; ok: boolean; error?: string }[] }>('setFieldValues', [values], target);
      const failed = r.results.filter((x) => !x.ok);
      notify({ tone: failed.length ? 'warning' : 'success', title: `${r.results.length - failed.length} field(s) filled on the form`, message: failed.length ? failed.map((f) => `${f.name}: ${f.error}`).join('\n') : 'Values are only on the form — review and save the record yourself. Dataverse validates everything on save.' });
      void detect();
    } catch (e) {
      notifyError('Fill failed', e);
    }
  };

  const clear = async () => {
    try {
      const r = await PageService.exec<{ results: { ok: boolean }[] }>('clearFields', [Array.from(selected)], target);
      notify({ tone: 'success', title: `${r.results.filter((x) => x.ok).length} field(s) cleared on the form` });
      void detect();
    } catch (e) {
      notifyError('Clear failed', e);
    }
  };

  const saveTemplate = async () => {
    if (!form) return;
    const name = templateName.trim();
    if (!name) return;
    setNaming(false);
    setTemplateName('');
    const t: FillerTemplate = { id: newId(), name, entity: form.entityName, values: Object.values(generated).filter((g) => !g.skipped).map((g) => ({ name: g.name, type: g.type, value: g.value })), createdOn: new Date().toISOString() };
    const all = await StorageService.update<FillerTemplate[]>(StorageKeys.fillerTemplates, [], (l) => [...l, t]);
    setTemplates(all.filter((x) => x.entity === form.entityName));
    notify({ tone: 'success', title: 'Template saved', message: name });
  };

  const applyTemplate = (t: FillerTemplate) => {
    const out: Record<string, GeneratedValue> = {};
    for (const v of t.values) out[v.name] = { ...v, display: typeof v.value === 'object' ? JSON.stringify(v.value) : String(v.value) };
    setGenerated(out);
    setSelected(new Set(t.values.map((v) => v.name)));
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!compact && <PanelHeader icon={<Wand2 className="size-5" />} title="Form Data Filler" subtitle="Populate the open form with realistic test data, templates and generated PDF/TXT files." actions={<Button size="sm" variant="outline" onClick={() => void detect()}><RefreshCw /> Re-detect fields</Button>} />}
      <div className={cn('flex items-end gap-2', compact ? 'px-2 pt-1' : 'px-4 pt-2')}>
        <Tabs panelId="form-filler" className="flex-1" value={tab} onChange={setTab} items={[{ value: 'fields', label: 'Form fields' }, { value: 'files', label: compact ? 'Files (PDF/TXT)' : 'Dummy files (PDF / TXT)' }]} />
        {compact && <Button size="iconSm" variant="ghost" title="Re-detect fields" onClick={() => void detect()}><RefreshCw /></Button>}
      </div>
      <div className="contents" {...tabPanel('form-filler', tab)}>
      {loading ? <LoadingState label="Detecting form fields…" /> : error ? <ErrorState error={error} onRetry={() => void detect()} /> : !form ? <EmptyState title="Open a record form in the CRM tab" /> : tab === 'files' ? <FileGenerator entity={form.entityName} recordId={form.recordId} compact={compact} /> : (
        <>
          <div className={cn('flex flex-wrap items-center border-b border-border text-[13px]', compact ? 'gap-2 px-2 py-1.5' : 'gap-3 px-4 py-2')}>
            <span><code className="font-mono text-violet">{form.entityName}</code> · {form.formType === 1 ? 'Create form' : 'Update form'} · {eligible.length} fields</span>
            <Checkbox checked={onlyEmpty} onChange={setOnlyEmpty} label="Pre-select empty fields only" />
            <Checkbox checked={includeHidden} onChange={setIncludeHidden} label="Include hidden fields" />
            <Button size="xs" variant="ghost" onClick={() => setSelected(new Set(eligible.filter((f) => !f.disabled).map((f) => f.name)))}>Select all</Button>
            <Button size="xs" variant="ghost" onClick={() => setSelected(new Set())}>None</Button>
            {templates.length > 0 && (
              <Select className="h-7 w-48" value="" onChange={(e) => { const t = templates.find((x) => x.id === e.target.value); if (t) applyTemplate(t); }} aria-label="Templates">
                <option value="">Use template…</option>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </Select>
            )}
            <div className={cn('flex flex-wrap gap-2', compact ? 'w-full' : 'ml-auto')}>
              <Button size="sm" variant="outline" onClick={() => void generate()} disabled={busy || !selected.size}>{busy ? <Loader2 className="animate-spin" /> : <Sparkles />} Generate preview</Button>
              {naming ? (
                <span className="flex gap-1">
                  <Input autoFocus className="h-8 w-36" placeholder="Template name" value={templateName} onChange={(e) => setTemplateName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void saveTemplate(); if (e.key === 'Escape') setNaming(false); }} aria-label="Template name" />
                  <Button size="sm" onClick={() => void saveTemplate()} disabled={!templateName.trim()}>Save</Button>
                </span>
              ) : (
                <Button size="sm" variant="outline" onClick={() => setNaming(true)} disabled={!Object.keys(generated).length}><Save /> Save template</Button>
              )}
              <Button size="sm" variant="outline" onClick={() => void clear()} disabled={!selected.size}><Eraser /> Clear selected</Button>
              <Button size="sm" onClick={() => void apply()} disabled={!Object.keys(generated).length}><Wand2 /> Fill form</Button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            <table className="w-full text-[13px]">
              <thead className="sticky top-0 bg-panel text-left text-xs text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="w-8 px-3" /><th scope="col" className="px-2 py-1.5">Field</th>{!compact && <th scope="col" className="px-2">Type</th>}{!compact && <th scope="col" className="px-2">Current</th>}<th scope="col" className="px-2">{compact ? 'Preview' : 'Generated preview'}</th></tr></thead>
              <tbody>
                {eligible.map((f) => {
                  const g = generated[f.name];
                  const blocked = f.disabled || (form.formType === 1 ? !f.canCreate : !f.canUpdate);
                  return (
                    <tr key={f.name} className={cn('border-b border-border/50', blocked && 'opacity-50')}>
                      <td className="px-3"><Checkbox checked={selected.has(f.name)} disabled={blocked} onChange={(v) => { const s = new Set(selected); if (v) s.add(f.name); else s.delete(f.name); setSelected(s); }} /></td>
                      <td className="px-2 py-1"><div>{f.label}</div><code className="font-mono text-[12px] text-violet">{f.name}</code>{f.requiredLevel === 'required' && <Badge variant="destructive" className="ml-1">required</Badge>}{blocked && <Badge variant="secondary" className="ml-1">{f.disabled ? 'read-only' : 'no privilege'}</Badge>}</td>
                      {!compact && <td className="px-2"><Badge variant="outline">{f.type}{f.format ? `/${f.format}` : ''}</Badge></td>}
                      {!compact && <td className="max-w-[220px] truncate px-2 text-xs text-muted-foreground">{f.text ?? (f.value === null ? '—' : typeof f.value === 'object' ? JSON.stringify(f.value) : String(f.value))}</td>}
                      <td className="px-2 text-xs">{g ? (g.skipped ? <span className="text-warning">{g.skipped}</span> : <span className="text-success">{g.display}</span>) : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!compact && <Notice tone="info" className="m-2 text-xs">Values are set on the open form with the Client API (setValue) only — nothing is saved until you save the record. Field security, business rules and server validation still apply.</Notice>}
        </>
      )}
      </div>
    </div>
  );
}
