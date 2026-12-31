import * as React from 'react';
import { ArrowRightLeft, Download, FileText, ListTree, Loader2, Pencil, RefreshCw, Trash2, Upload } from 'lucide-react';
import type { FeatureProps } from '../types';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import type { DataverseEnvironment } from '../../../shared/types/environment';
import { DocumentTemplateService, WORD, extension, templateBlob, templateFileName, type CopyResult, type CopyStatus, type DocumentTemplate, type TemplateRelationship, type TemplateScope, type UploadPlan } from '../../../shared/services/documents/DocumentTemplateService';
import { createClient } from '../../../shared/services/clientFactory';
import { TempConnectionClient } from '../../../shared/services/connection/TempConnectionClient';
import { ExportService } from '../../../shared/services/ExportService';
import { createZip } from '../../../shared/services/codegen/zip';
import { downloadBlob, timestampForFile } from '../../../shared/utils/browser';
import { RequestAbortedError, describeError } from '../../../shared/dataverse/errors';
import { Badge, Button, Checkbox, Field, Input, Select, Tabs, tabPanel } from '../../components/ui/primitives';
import { FileDrop } from '../../components/FileDrop';
import { EntityPicker } from '../../components/TablePicker';
import { EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { DataTable, type Column } from '../../components/DataTable';
import { Dialog, useConfirm } from '../../components/Dialog';
import { ConnectionSide, type Side } from '../../components/ConnectionSide';
import { useAppStore } from '../../state/appStore';
import { useAction, useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';

const STATUS: Record<CopyStatus, [label: string, variant: 'success' | 'secondary' | 'warning' | 'destructive']> = {
  created: ['Created', 'success'], replaced: ['Replaced', 'success'], skipped: ['Skipped', 'secondary'], failed: ['Failed', 'destructive'], cancelled: ['Cancelled', 'warning'],
};

export default function DocumentTemplateManager(_: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  if (!env || !client) return <EmptyState title="No environment" message="Select a Dataverse environment first." />;
  return <Manager key={env.id} env={env} client={client} />;
}

function Manager({ env, client }: { env: DataverseEnvironment; client: DataverseClient }) {
  const { confirm, dialog } = useConfirm();
  const notify = useAppStore((s) => s.notify);
  const [scope, setScope] = React.useState<TemplateScope>('organization');
  const [search, setSearch] = React.useState('');
  const [type, setType] = React.useState('');
  const [table, setTable] = React.useState('');
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [progress, setProgress] = React.useState('');
  const [edit, setEdit] = React.useState<DocumentTemplate | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [fields, setFields] = React.useState<{ template?: DocumentTemplate } | null>(null);
  const [copying, setCopying] = React.useState(false);
  const [problems, setProblems] = React.useState<{ name: string; message: string }[]>([]);
  const abort = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => abort.current?.abort(), []);

  const loaded = useAsync(() => DocumentTemplateService.list(client, scope).then((rows) => ({ scope, rows })), [client, scope]);
  const all = React.useMemo(() => (loaded.data?.scope === scope ? loaded.data.rows : null), [loaded.data, scope]);
  const text = search.trim().toLowerCase();
  const rows = (all ?? []).filter((t) => (!type || t.type === Number(type)) && (!table || t.table === table) && (!text || [t.name, t.description, t.table].some((v) => v.toLowerCase().includes(text))));
  const chosen = (all ?? []).filter((t) => selected.has(t.id));
  // “Select all” works on the rows shown; what a filter hides stays selected.
  const select = (next: Set<string>) => { const visible = new Set(rows.map((t) => t.id)); setSelected(new Set([...[...selected].filter((id) => !visible.has(id)), ...next])); };
  const tables = Array.from(new Set((all ?? []).map((t) => t.table).filter(Boolean))).sort();

  const one = useAction(async (t: DocumentTemplate) => {
    const f = await DocumentTemplateService.file(client, t);
    downloadBlob(templateFileName(t), templateBlob(f.bytes, t.type));
    if (f.damaged) notify({ tone: 'warning', title: `${t.name} was already damaged`, message: f.damaged });
  }, 'The template could not be downloaded');
  const zip = useAction(async () => {
    const mine = new AbortController();
    abort.current = mine;
    setProblems([]);
    try {
      const r = await DocumentTemplateService.backup(client, chosen, (n, name) => setProgress(`${n + 1} of ${chosen.length}: ${name}`), mine.signal);
      if (r.entries.length > 1) downloadBlob(`document-templates-${timestampForFile()}.zip`, new Blob([createZip(r.entries) as BlobPart], { type: 'application/zip' }));
      setProblems(r.errors);
    } catch (e) { if (!(e instanceof RequestAbortedError)) throw e; } finally { setProgress(''); }
  }, 'The backup was not created');
  const state = useAction(async (draft: boolean) => {
    const todo = chosen.filter((t) => t.draft !== draft);
    if (!await confirm({ title: `${draft ? 'Deactivate' : 'Activate'} ${todo.length} template(s)?`, confirmLabel: draft ? 'Deactivate' : 'Activate', message: draft ? 'Users can no longer generate documents from them until they are activated again.' : 'Users can generate documents from them.' })) return;
    try { for (const t of todo) await DocumentTemplateService.write(client, t, { status: draft }, draft ? 'Deactivate' : 'Activate'); } finally { loaded.reload(); }
  }, 'Not every template was changed');
  const remove = useAction(async () => {
    if (!await confirm({ title: `Delete ${chosen.length} template(s)?`, destructive: true, confirmLabel: 'Delete', message: <>From {env.name}: {chosen.slice(0, 8).map((t) => t.name).join(', ')}{chosen.length > 8 ? ` and ${chosen.length - 8} more` : ''}. This cannot be undone. Use Download ZIP first to keep the files.</> })) return;
    try {
      for (const t of chosen) await DocumentTemplateService.remove(client, t);
      setSelected(new Set());
      notify({ tone: 'success', title: 'Templates deleted' });
    } finally { loaded.reload(); }
  }, 'Not every template was deleted');
  const busy = one.busy || zip.busy || state.busy || remove.busy;

  const columns: Column<DocumentTemplate>[] = [
    { key: 'name', header: 'Name', value: (t) => t.name, render: (t) => <div><button type="button" disabled={busy} title="Edit this template" className="rounded-sm text-left font-medium hover:text-primary hover:underline" onClick={() => setEdit(t)}>{t.name}</button>{t.description && <div className="text-xs text-muted-foreground">{t.description}</div>}</div> },
    { key: 'type', header: 'Type', value: (t) => (t.type === WORD ? 'Word' : 'Excel') },
    { key: 'table', header: 'Table', value: (t) => t.table, render: (t) => (t.table ? <code className="text-xs">{t.table}</code> : '—') },
    { key: 'status', header: 'Status', value: (t) => (t.draft ? 'Draft' : 'Activated'), render: (t) => <Badge variant={t.draft ? 'destructive' : 'success'}>{t.draft ? 'Draft' : 'Activated'}</Badge> },
    ...(scope === 'personal' ? [{ key: 'owner', header: 'Owner', value: (t: DocumentTemplate) => t.owner ?? '' }] : []),
    { key: 'modified', header: 'Modified', value: (t) => Date.parse(t.modifiedOn ?? '') || 0, render: (t) => (t.modifiedOn ? new Date(t.modifiedOn).toLocaleString() : '—') },
    { key: 'actions', header: '', sortable: false, render: (t) => (
      <div className="flex justify-end gap-1">
        <Button size="xs" variant="outline" disabled={busy} className="border-primary/60 bg-primary/15 font-semibold text-primary hover:bg-primary/25" aria-label={`Edit ${t.name}`} onClick={() => setEdit(t)}><Pencil /> Edit</Button>
        <Button size="xs" variant="outline" disabled={busy} aria-label={`Download ${t.name}`} onClick={() => void one.run(t)}><Download /> Download</Button>
      </div>) },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Document Template Manager" icon={<FileText className="size-4" />} subtitle={`${env.name} · manage Word and Excel templates and copy them to another environment`}
        actions={<>
          <Button size="sm" variant="outline" disabled={loaded.loading || busy} onClick={loaded.reload}><RefreshCw /> Refresh</Button>
          <Button size="sm" variant="outline" disabled={busy} title="Add one or more Word or Excel templates from your computer" onClick={() => setUploading(true)}><Upload /> Upload New</Button>
          {zip.busy ? <Button size="sm" variant="outline" onClick={() => abort.current?.abort()}>Cancel</Button> : <Button size="sm" variant="outline" disabled={!chosen.length || busy} onClick={() => void zip.run()}><Download /> Download ZIP</Button>}
          <Button size="sm" disabled={!chosen.length || busy} onClick={() => setCopying(true)}><ArrowRightLeft /> Copy to environment ({chosen.length})</Button>
        </>} />
      <Tabs panelId="doc-templates" className="px-4" value={scope} onChange={(s) => { setScope(s); setSelected(new Set()); setTable(''); }} items={[{ value: 'organization', label: 'Organization templates' }, { value: 'personal', label: 'Personal templates' }]} />
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-panel/50 px-4 py-2 text-xs">
        <SearchInput value={search} onChange={setSearch} placeholder="Search templates…" className="w-64" />
        <Select className="w-32" aria-label="Type" value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option><option value="2">Word</option><option value="1">Excel</option></Select>
        <div className="w-56"><EntityPicker value={table} onChange={setTable} placeholder="All tables" tables={tables.map((t) => ({ logicalName: t }))} /></div>
        <span className="text-muted-foreground" role="status">{progress}</span>
        <div className="ml-auto flex gap-1.5">
          <Button size="xs" variant="outline" disabled={busy} title="Refresh the columns and choose the related tables of the ticked Word template, or of a Word file from your computer" onClick={() => setFields({ template: chosen.length === 1 && chosen[0].type === WORD ? chosen[0] : undefined })}><ListTree /> Word fields</Button>
          <Button size="xs" variant="outline" disabled={busy || !chosen.some((t) => t.draft)} onClick={() => void state.run(false)}>Activate</Button>
          <Button size="xs" variant="outline" disabled={busy || !chosen.some((t) => !t.draft)} onClick={() => void state.run(true)}>Deactivate</Button>
          <Button size="xs" variant="outline" disabled={busy || !chosen.length} onClick={() => void remove.run()}><Trash2 /> Delete</Button>
        </div>
      </div>
      {!!problems.length && <Notice tone="warning" className="mx-4 mt-2" title={`${problems.length} template(s) are missing from the ZIP or damaged`}>{problems.map((p, i) => <div key={i}>{p.name}: {p.message}</div>)}</Notice>}
      <div className="min-h-0 flex-1 overflow-auto" {...tabPanel('doc-templates', scope)}>
        {loaded.error ? <ErrorState error={loaded.error} onRetry={loaded.reload} /> : !all ? <LoadingState label="Reading templates…" /> : <DataTable rows={rows} columns={columns} rowKey={(t) => t.id} selectable selected={selected} onSelectedChange={select} className="h-full" empty={<EmptyState title="No templates" message={all.length ? 'Nothing matches the search and filters.' : 'There are no templates here that you can read.'} />} />}
      </div>
      {fields && <FieldsDialog client={client} template={fields.template} onClose={(done) => { setFields(null); if (done) loaded.reload(); }} />}
      {uploading && <UploadDialog client={client} scope={scope} onClose={(done) => { setUploading(false); if (done) loaded.reload(); }} />}
      {edit && <EditDialog client={client} template={edit} onClose={(done) => { setEdit(null); if (done) loaded.reload(); }} />}
      {copying && <CopyDialog env={env} client={client} templates={chosen} onClose={() => setCopying(false)} />}
      {dialog}
    </div>
  );
}

const readBytes = async (f: File) => new Uint8Array(await f.arrayBuffer());

function UploadDialog({ client, scope, onClose }: { client: DataverseClient; scope: TemplateScope; onClose: (done: boolean) => void }) {
  const notify = useAppStore((s) => s.notify);
  const [file, setFile] = React.useState<{ bytes: Uint8Array; type: number; table: string; fileName: string } | null>(null);
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [table, setTable] = React.useState('');
  const [several, setSeveral] = React.useState<File[] | null>(null);
  const pick = useAction(async (f: File) => {
    setFile(null);
    const bytes = await readBytes(f);
    const info = await DocumentTemplateService.inspect(bytes);
    setFile({ bytes, ...info, fileName: f.name }); setName(f.name.replace(/\.(docx|xlsx)$/i, '')); setTable(info.table);
  }, 'The file cannot be used');
  const save = useAction(async () => {
    if (!file) return;
    const r = await DocumentTemplateService.upload(client, { name, description, table: table.trim().toLowerCase(), bytes: file.bytes, scope, language: await DocumentTemplateService.baseLanguage(client) });
    notify({ tone: r.warning ? 'warning' : 'success', title: 'Template uploaded', message: r.warning });
    onClose(true);
  }, 'The template was not uploaded');
  if (several) return <UploadSeveralDialog client={client} scope={scope} files={several} onClose={onClose} />;
  return (
    <Dialog open onOpenChange={(v) => { if (!v && !save.busy) onClose(false); }} title={`Upload new ${scope === 'personal' ? 'personal' : 'organization'} template`} footer={<><Button variant="outline" disabled={save.busy} onClick={() => onClose(false)}>Cancel</Button><Button disabled={!file || !name.trim() || !table.trim() || pick.busy || save.busy} onClick={() => void save.run()}>{save.busy ? <Loader2 className="animate-spin" /> : <Upload />} {save.busy ? 'Uploading…' : 'Upload'}</Button></>}>
      <div className="space-y-3">
        <FileDrop tone="success" label="Template file" accept={['.docx', '.xlsx']} title="Drop a template here, or click to choose it" hint="Word (.docx) or Excel (.xlsx), one or several" fileName={file?.fileName} fileHint={`${file?.type === WORD ? 'Word' : 'Excel'} template · click to choose another file`}
          busy={pick.busy} disabled={save.busy} onFile={(f) => void pick.run(f)} onFiles={setSeveral} />
        <Field label="Name"><Input value={name} maxLength={256} aria-label="Name" onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Description"><Input value={description} maxLength={100} aria-label="Description" onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label="Table" hint={file?.table ? 'Read from the Word file.' : file ? 'The file does not say which table it belongs to.' : undefined}><EntityPicker label="Table name" value={table} disabled={!!file?.table} onChange={setTable} /></Field>
      </div>
    </Dialog>
  );
}

type UploadRow = UploadPlan & { key: string; done?: 'ok' | 'failed'; message?: string };
const ACTION: Record<UploadPlan['action'], string> = { create: 'New template', replace: 'Replace file', ignore: 'Not uploaded' };

/** Several files: shows what happens to each one before anything is written. */
function UploadSeveralDialog({ client, scope, files, onClose }: { client: DataverseClient; scope: TemplateScope; files: File[]; onClose: (done: boolean) => void }) {
  const [rows, setRows] = React.useState<UploadRow[] | null>(null);
  const [progress, setProgress] = React.useState('');
  const [finished, setFinished] = React.useState(false);
  const plan = useAsync(async () => DocumentTemplateService.planUpload(files.map((f) => ({ name: f.name, bytes: () => readBytes(f) })), await DocumentTemplateService.list(client, scope)), [client, scope, files]);
  React.useEffect(() => { if (plan.data) setRows(plan.data.map((p, i) => ({ ...p, key: String(i) }))); }, [plan.data]);
  const change = (key: string, patch: Partial<UploadRow>) => setRows((now) => now?.map((r) => (r.key === key ? { ...r, ...patch } : r)) ?? null);
  const todo = (rows ?? []).filter((r) => r.action !== 'ignore');
  const run = useAction(async () => {
    const language = await DocumentTemplateService.baseLanguage(client);
    setFinished(true);
    for (const [n, r] of todo.entries()) {
      setProgress(`${n + 1} of ${todo.length}: ${r.name}`);
      try {
        const { warning } = r.existing ? await DocumentTemplateService.replaceFile(client, r.existing, r.bytes)
          : await DocumentTemplateService.upload(client, { name: r.name, description: '', table: r.table.trim().toLowerCase(), bytes: r.bytes, scope, language });
        change(r.key, { done: 'ok', message: warning });
      } catch (e) { change(r.key, { done: 'failed', message: describeError(e).message }); }
    }
    setProgress('');
  }, 'The templates were not uploaded');
  return (
    <Dialog open wide onOpenChange={(v) => { if (!v && !run.busy) onClose(finished); }} title={`Upload ${files.length} files`} description="A template with the same name and type gets the new file; its settings stay. Other files become new templates."
      footer={<>
        <span className="mr-auto self-center text-xs text-muted-foreground" role="status">{progress}</span>
        <Button variant="outline" disabled={run.busy} onClick={() => onClose(finished)}>{finished ? 'Close' : 'Cancel'}</Button>
        {!finished && <Button disabled={run.busy || !todo.length || todo.some((r) => !r.table.trim())} onClick={() => void run.run()}><Upload /> Upload ({todo.length})</Button>}
      </>}>
      {plan.error ? <ErrorState error={plan.error} onRetry={plan.reload} /> : !rows ? <LoadingState label="Reading the files…" /> : (
        <DataTable rows={rows} rowKey={(r) => r.key} columns={[
          { key: 'file', header: 'File', value: (r) => r.fileName },
          { key: 'table', header: 'Table', value: (r) => r.table, render: (r) => (r.action === 'create' && r.type !== WORD && !finished ? <EntityPicker label={`Table of ${r.fileName}`} value={r.table} onChange={(table) => change(r.key, { table })} /> : r.table || '—') },
          { key: 'action', header: 'Action', value: (r) => ACTION[r.action], render: (r) => <Badge variant={r.done === 'failed' ? 'destructive' : r.done ? 'success' : r.action === 'ignore' ? 'secondary' : r.action === 'replace' ? 'warning' : 'success'}>{r.done === 'failed' ? 'Failed' : r.done ? 'Uploaded' : ACTION[r.action]}</Badge> },
          { key: 'message', header: 'Details', value: (r) => r.message ?? r.reason ?? '' },
        ]} />
      )}
    </Dialog>
  );
}

/** Refreshes the fields a Word template offers, for a stored template or a file from the computer. */
function FieldsDialog({ client, template, onClose }: { client: DataverseClient; template?: DocumentTemplate; onClose: (done: boolean) => void }) {
  const notify = useAppStore((s) => s.notify);
  const [local, setLocal] = React.useState<File | null>(null);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [search, setSearch] = React.useState('');
  const source = useAsync(template || local ? async () => {
    let bytes: Uint8Array;
    if (template) {
      const f = await DocumentTemplateService.file(client, template);
      if (f.damaged) throw new Error(f.damaged);
      bytes = f.bytes;
    } else bytes = await readBytes(local!);
    return { bytes, ...(await DocumentTemplateService.fieldOptions(client, bytes)) };
  } : null, [client, template, local]);
  const data = source.data;
  const used = React.useMemo(() => new Set((data?.fields.used ?? []).map((u) => u.relationship).filter((r): r is string => !!r)), [data]);
  React.useEffect(() => { setSelected(new Set(data?.fields.relationships.map((r) => r.name) ?? [])); }, [data]);
  const text = search.trim().toLowerCase();
  const rows = (data?.relationships ?? []).filter((r) => !text || r.name.toLowerCase().includes(text) || r.table.includes(text));
  const choose = (next: Set<string>) => {
    const visible = new Set(rows.map((r) => r.name));
    // A relationship that the document uses cannot be left out.
    setSelected(new Set([...[...selected].filter((n) => !visible.has(n)), ...next, ...used]));
  };
  const run = useAction(async (store: boolean) => {
    if (!data) return;
    const r = await DocumentTemplateService.refreshFields(client, data.bytes, data.relationships.filter((x) => selected.has(x.name)));
    let warning = r.warning;
    if (store && template) warning = [warning, (await DocumentTemplateService.replaceFile(client, template, r.bytes)).warning].filter(Boolean).join(' ') || undefined;
    else downloadBlob(template ? templateFileName(template) : local!.name, templateBlob(r.bytes, WORD));
    notify({ tone: warning ? 'warning' : 'success', title: store ? 'Fields updated in the template' : 'File with the new fields downloaded', message: warning });
    if (store) onClose(true);
  }, 'The fields were not updated');
  return (
    <Dialog open wide onOpenChange={(v) => { if (!v && !run.busy) onClose(false); }} title={template ? `Word fields of ${template.name}` : 'Word fields of a file'} description="Adds new columns to the list in Word's XML Mapping pane and removes deleted ones. The text of the document does not change."
      footer={<>
        <Button variant="outline" disabled={run.busy} onClick={() => onClose(false)}>Close</Button>
        <Button variant="outline" disabled={!data || source.loading || run.busy} onClick={() => void run.run(false)}><Download /> Download updated file</Button>
        {template && <Button disabled={!data || source.loading || run.busy} onClick={() => void run.run(true)}>{run.busy ? <Loader2 className="animate-spin" /> : <Upload />} Save in the template</Button>}
      </>}>
      <div className="space-y-3">
        {!template && <FileDrop tone="primary" label="Word file" accept={['.docx']} title="Drop a Word template here, or click to choose it" hint="Or close this window and tick one Word template first" fileName={local?.name} fileHint="Click to choose another file" disabled={run.busy} onFile={setLocal} />}
        {source.error ? <ErrorState error={source.error} onRetry={source.reload} /> : source.loading ? <LoadingState label="Reading the fields…" /> : data && <>
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><SearchInput value={search} onChange={setSearch} placeholder="Search relationships…" className="w-64" /><span>Table <code>{data.fields.table}</code> · {selected.size} relationship(s) included</span></div>
          <DataTable<TemplateRelationship> rows={rows} rowKey={(r) => r.name} selectable selected={selected} onSelectedChange={choose} rowLabel={(r) => r.name} columns={[
            { key: 'name', header: 'Relationship', value: (r) => r.name },
            { key: 'kind', header: 'Type', value: (r) => r.kind },
            { key: 'table', header: 'Related table', value: (r) => r.table },
            { key: 'used', header: '', value: (r) => (used.has(r.name) ? 'Used in the document' : '') },
          ]} empty={<EmptyState title="No relationships" message="Nothing matches the search." />} />
        </>}
      </div>
    </Dialog>
  );
}

function EditDialog({ client, template, onClose }: { client: DataverseClient; template: DocumentTemplate; onClose: (done: boolean) => void }) {
  const notify = useAppStore((s) => s.notify);
  const [name, setName] = React.useState(template.name);
  const [description, setDescription] = React.useState(template.description);
  const [file, setFile] = React.useState<File | null>(null);
  const ext = `.${extension(template.type)}`;
  const save = useAction(async () => {
    let warning: string | undefined;
    // The file first: it can be refused, and then nothing has changed yet.
    if (file) warning = (await DocumentTemplateService.replaceFile(client, template, await readBytes(file))).warning;
    if (name.trim() !== template.name || description.trim() !== template.description) await DocumentTemplateService.write(client, template, { name: name.trim(), description: description.trim() || null });
    notify({ tone: warning ? 'warning' : 'success', title: 'Template saved', message: warning });
    onClose(true);
  }, 'The template was not saved completely');
  return (
    <Dialog open onOpenChange={(v) => { if (!v && !save.busy) onClose(false); }} title={`Edit ${template.name}`} footer={<><Button variant="outline" disabled={save.busy} onClick={() => onClose(false)}>Cancel</Button><Button disabled={!name.trim() || save.busy} onClick={() => void save.run()}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Name"><Input value={name} maxLength={256} aria-label="Name" onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Description"><Input value={description} maxLength={100} aria-label="Description" onChange={(e) => setDescription(e.target.value)} /></Field>
        <div className="space-y-1">
          <div className="flex items-center text-xs font-medium text-muted-foreground">Replace the file (optional){file && <Button size="xs" variant="ghost" className="ml-auto" disabled={save.busy} onClick={() => setFile(null)}>Keep the current file</Button>}</div>
          <FileDrop tone="primary" label="New file" accept={[ext]} title={`Drop the new ${ext} file here, or click to choose it`} hint="The stored file is overwritten. Download it first if you want to keep it." fileName={file?.name} fileHint="Replaces the stored file when you save · click to choose another file"
            disabled={save.busy} onFile={setFile} />
        </div>
      </div>
    </Dialog>
  );
}

function CopyDialog({ env, client, templates, onClose }: { env: DataverseEnvironment; client: DataverseClient; templates: DocumentTemplate[]; onClose: () => void }) {
  const environments = useAppStore((s) => s.environments);
  const { confirm, dialog } = useConfirm();
  const [side, setSide] = React.useState<Side | null>(null);
  const [replace, setReplace] = React.useState(false);
  const [progress, setProgress] = React.useState('');
  const [results, setResults] = React.useState<CopyResult[] | null>(null);
  const abort = React.useRef<AbortController | null>(null);
  const temp = React.useRef<Side | null>(null);
  temp.current = side;
  // A temporary connection exists only for this dialog.
  React.useEffect(() => {
    const drop = () => { if (temp.current?.temp) void TempConnectionClient.clear(temp.current.temp.state.id); };
    window.addEventListener('pagehide', drop);
    return () => { window.removeEventListener('pagehide', drop); abort.current?.abort(); drop(); };
  }, []);
  const target = side?.info.env;
  const sameEnv = !!target && target.url === env.url;
  const personal = templates.some((t) => t.scope === 'personal');
  const run = useAction(async () => {
    if (!target) return;
    const ok = await confirm({
      title: `Copy ${templates.length} template(s) to ${target.name}?`, confirmLabel: 'Copy', typeToConfirm: target.type === 'PROD' ? target.name : undefined,
      message: <div className="space-y-2">{target.type === 'PROD' && <Notice tone="danger" title="PRODUCTION target">{target.url}</Notice>}<p>{env.name} → {target.name}. Templates that are already there {replace ? 'are overwritten; their current files are not kept' : 'are skipped'}.</p></div>,
    });
    if (!ok) return;
    const mine = new AbortController();
    abort.current = mine;
    setResults(null);
    try {
      setResults(await DocumentTemplateService.copy(client, createClient(target), templates, { replace, signal: mine.signal, onItem: (n, name) => setProgress(`${n + 1} of ${templates.length}: ${name}`) }));
    } finally { setProgress(''); }
  }, 'The templates were not copied');
  const count = (s: CopyStatus) => results?.filter((r) => r.status === s).length ?? 0;
  return (
    <Dialog open wide onOpenChange={(v) => { if (!v && !run.busy) onClose(); }} title={`Copy ${templates.length} template(s) to another environment`} description={`Source: ${env.name}`}
      footer={<>
        <span className="mr-auto self-center text-xs text-muted-foreground" role="status">{progress}</span>
        {results && <Button variant="outline" onClick={() => ExportService.csv('document-templates-copy', results.map((r) => ({ Name: r.template.name, Type: extension(r.template.type), Table: r.template.table, Result: STATUS[r.status][0], Details: r.message ?? '' })))}>CSV</Button>}
        {run.busy ? <Button variant="outline" onClick={() => abort.current?.abort()}>Cancel</Button> : <Button variant="outline" onClick={onClose}>Close</Button>}
        <Button disabled={run.busy || side?.info.status !== 'connected' || sameEnv} onClick={() => void run.run()}>Copy</Button>
      </>}>
      <div className="space-y-3">
        <fieldset disabled={run.busy}><ConnectionSide role="Target" side={side} onSide={(s) => { setSide(s); setResults(null); }} environments={environments.filter((e) => e.url !== env.url)} /></fieldset>
        {sameEnv && <Notice tone="warning">The target is the environment the templates come from. Choose another one.</Notice>}
        <Checkbox checked={replace} onChange={setReplace} disabled={run.busy} label="Replace templates that are already in the target" />
        {personal && <Notice>Personal templates will belong to the user you are connected with in the target.</Notice>}
        {results && (
          <div>
            <div className="mb-2 flex flex-wrap gap-2" role="status">{(Object.keys(STATUS) as CopyStatus[]).filter(count).map((s) => <Badge key={s} variant={STATUS[s][1]}>{STATUS[s][0]}: {count(s)}</Badge>)}</div>
            <DataTable rows={results} rowKey={(r) => r.template.id} columns={[
              { key: 'name', header: 'Template', value: (r) => r.template.name },
              { key: 'status', header: 'Result', value: (r) => STATUS[r.status][0], render: (r) => <Badge variant={STATUS[r.status][1]}>{STATUS[r.status][0]}</Badge> },
              { key: 'message', header: 'Details', value: (r) => r.message ?? '' },
            ]} />
          </div>
        )}
      </div>
      {dialog}
    </Dialog>
  );
}
