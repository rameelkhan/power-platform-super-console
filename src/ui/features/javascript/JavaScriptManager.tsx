import * as React from 'react';
import { CloudUpload, FileCode2, FlaskConical, GitCompare, History, Loader2, Lock, Play, Save, Wand2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { WebResourceService, WEB_RESOURCE_TYPES, TEXT_TYPES, hashContent, readOnlyReason, type CodeSnapshot, type WebResourceSummary } from '../../../shared/services/WebResourceService';
import { Badge, Button, Card, Field, Input, Select, Tabs, Textarea, tabPanel } from '../../components/ui/primitives';
import { Capped, EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { CodeEditor, DiffViewer, type CodeEditorHandle } from '../../components/editors';
import { useConfirm } from '../../components/Dialog';
import { cn } from '../../lib/cn';

const LANG: Record<number, string> = { 1: 'html', 2: 'css', 3: 'javascript', 4: 'xml', 9: 'xml', 11: 'xml', 12: 'xml' };

interface LogLine { level: string; text: string }

function PreviewPanel({ code }: { code: string }) {
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [entry, setEntry] = React.useState('');
  const [fields, setFields] = React.useState('[\n  { "name": "name", "value": "Contoso" }\n]');
  const [logs, setLogs] = React.useState<LogLine[]>([]);
  const [running, setRunning] = React.useState(false);
  React.useEffect(() => {
    const on = (ev: MessageEvent) => {
      if (ev.source !== frame.current?.contentWindow || ev.data?.source !== 'ppsc-sandbox') return;
      if (ev.data.type === 'ppsc-result') {
        setLogs(ev.data.logs);
        setRunning(false);
      }
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  const run = () => {
    let parsed: unknown = [];
    try {
      parsed = JSON.parse(fields);
    } catch {
      setLogs([{ level: 'error', text: 'Mock field JSON is invalid.' }]);
      return;
    }
    setRunning(true);
    setLogs([]);
    // Reload the sandbox for a clean global scope on every run.
    const f = frame.current!;
    f.onload = () => f.contentWindow?.postMessage({ type: 'ppsc-run', code, entry: entry.trim() || undefined, fields: parsed }, '*');
    f.src = chrome.runtime.getURL('sandbox.html') + '#' + Date.now();
  };
  return (
    <div className="grid h-full min-h-0 grid-cols-[320px_1fr] gap-3 p-3">
      <div className="space-y-2">
        <Notice tone="info" title="Isolated preview — not deployment">
          Code runs only when you click <b>Run preview</b>, inside a sandboxed extension page with a unique origin. It has no access to your CRM session, cookies, chrome APIs or network; <code>Xrm</code> is a mock that logs every call.
        </Notice>
        <Field label="Entry function (optional)" hint="e.g. Contoso.Account.onLoad — called with a mock executionContext"><Input value={entry} onChange={(e) => setEntry(e.target.value)} className="font-mono" /></Field>
        <Field label="Mock field values (JSON)"><Textarea rows={6} className="font-mono text-xs" value={fields} onChange={(e) => setFields(e.target.value)} /></Field>
        <Button onClick={run} disabled={running}>{running ? <Loader2 className="animate-spin" /> : <Play />} Run preview</Button>
      </div>
      <Card className="min-h-0 overflow-auto bg-background p-2 font-mono text-[12px]">
        {!logs.length && <div className="text-muted-foreground">Preview output will appear here.</div>}
        {logs.map((l, i) => (
          <div key={i} className={cn('whitespace-pre-wrap border-b border-border/40 py-0.5', l.level === 'error' && 'text-destructive', l.level === 'warn' && 'text-warning', l.level === 'Xrm' && 'text-cyan', l.level === 'info' && 'text-muted-foreground')}>
            <span className="mr-2 inline-block w-10 text-[12px] opacity-60">{l.level}</span>{l.text}
          </div>
        ))}
      </Card>
      <iframe ref={frame} title="PPSC preview sandbox" className="hidden" sandbox="allow-scripts" />
    </div>
  );
}

function Editor({ res, onClosed }: { res: WebResourceSummary; onClosed: () => void }) {
  const client = useClient()!;
  const env = useActiveEnv()!;
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const { confirm, dialog } = useConfirm();
  const server = useAsync(() => WebResourceService.getContent(client, res.webresourceid), [res.webresourceid]);
  const [code, setCode] = React.useState<string | null>(null);
  const [view, setView] = React.useState<'edit' | 'diff' | 'preview' | 'snapshots'>('edit');
  const [busy, setBusy] = React.useState<string | null>(null);
  const [draftInfo, setDraftInfo] = React.useState<string>('');
  const [snapshots, setSnapshots] = React.useState<CodeSnapshot[]>([]);
  const editorRef = React.useRef<CodeEditorHandle>(null);
  const lang = LANG[res.webresourcetype] ?? 'plaintext';
  const lockedReason = readOnlyReason({ name: res.name, ismanaged: server.data?.summary.ismanaged ?? res.ismanaged, iscustomizable: server.data?.summary.iscustomizable ?? res.iscustomizable });
  const locked = !!lockedReason;
  const serverContent = server.data?.content ?? '';

  React.useEffect(() => {
    if (!server.data) return;
    void WebResourceService.getDraft(env.id, res.webresourceid).then((d) => {
      if (!locked && d && d.content !== server.data!.content) {
        setCode(d.content);
        setDraftInfo(d.baseHash !== hashContent(server.data!.content) ? `Restored local draft from ${new Date(d.savedAt).toLocaleString()} — the server version changed since; review the diff.` : `Restored local draft from ${new Date(d.savedAt).toLocaleString()}.`);
      } else setCode(server.data!.content);
    });
    void WebResourceService.snapshots(env.id, res.webresourceid).then(setSnapshots);
  }, [server.data, env.id, res.webresourceid, locked]);

  // Autosave local draft (debounced).
  React.useEffect(() => {
    if (code === null || !server.data || locked) return; // read-only resources never get a draft
    const t = setTimeout(() => {
      if (code === serverContent) void WebResourceService.deleteDraft(env.id, res.webresourceid);
      else void WebResourceService.saveDraft({ webResourceId: res.webresourceid, name: res.name, environmentId: env.id, content: code, baseHash: hashContent(serverContent), savedAt: new Date().toISOString() });
    }, 800);
    return () => clearTimeout(t);
  }, [code, serverContent, server.data, env.id, res.webresourceid, res.name, locked]);

  if (server.loading || code === null) return server.error ? <ErrorState error={server.error} /> : <LoadingState label="Loading web resource…" />;
  const dirty = code !== serverContent;
  const managed = !!server.data?.summary.ismanaged;

  const save = async (andPublish: boolean) => {
    if (locked) return; // strictly read-only
    const ok = await confirm({
      title: andPublish ? 'Save and publish web resource?' : 'Save web resource?',
      message: (
        <div className="space-y-1">
          <div><code className="font-mono">{res.name}</code> in <b>{env.name}</b></div>
          <div className="text-xs text-muted-foreground">A version snapshot of the current server content is stored locally first. {andPublish ? 'Publishing makes the change live for all users of this environment.' : 'Saved changes are not visible to users until published.'}</div>
          {managed && <Notice tone="warning">This web resource is managed — saving creates an unmanaged layer.</Notice>}
        </div>
      ),
      confirmLabel: andPublish ? 'Save & publish' : 'Save',
      destructive: andPublish,
    });
    if (!ok) return;
    try {
      setBusy('save');
      await WebResourceService.save(client, res.webresourceid, code, { snapshotReason: andPublish ? 'Before save & publish' : 'Before save' });
      if (andPublish) {
        setBusy('publish');
        await WebResourceService.publish(client, [res.webresourceid]);
      }
      await WebResourceService.deleteDraft(env.id, res.webresourceid);
      notify({ tone: 'success', title: andPublish ? 'Saved and published' : 'Saved (not published)', message: res.name });
      server.reload();
      setSnapshots(await WebResourceService.snapshots(env.id, res.webresourceid));
    } catch (e) {
      notifyError('Save failed', e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
        <FileCode2 className="size-4 text-primary" />
        <code className="font-mono text-[13px]">{res.name}</code>
        <Badge variant="outline">{WEB_RESOURCE_TYPES[res.webresourcetype]}</Badge>
        {managed && <Badge variant="secondary">managed</Badge>}
        {locked && <Badge variant="outline" className="gap-1"><Lock className="size-3" /> read-only</Badge>}
        {locked ? null : dirty ? <Badge variant="warning">modified · draft saved locally</Badge> : <Badge variant="success">in sync with server</Badge>}
        <Tabs panelId="js-editor" value={view} onChange={setView} className="ml-3 border-0" items={[{ value: 'edit', label: 'Edit' }, { value: 'diff', label: <span className="flex items-center gap-1"><GitCompare className="size-3.5" /> Diff</span> }, ...(res.webresourcetype === 3 ? [{ value: 'preview' as const, label: <span className="flex items-center gap-1"><FlaskConical className="size-3.5" /> Preview</span> }] : []), { value: 'snapshots', label: <span className="flex items-center gap-1"><History className="size-3.5" /> Snapshots ({snapshots.length})</span> }]} />
        <div className="ml-auto flex gap-1.5">
          {!locked && view === 'edit' && <Button size="sm" variant="outline" onClick={() => void editorRef.current?.format()}><Wand2 /> Format</Button>}
          {!locked && <Button size="sm" variant="outline" disabled={!dirty} onClick={() => setCode(serverContent)}>Revert</Button>}
          {!locked && <Button size="sm" variant="secondary" disabled={!dirty || !!busy} onClick={() => void save(false)}>{busy === 'save' ? <Loader2 className="animate-spin" /> : <Save />} Save</Button>}
          {!locked && <Button size="sm" disabled={!!busy} onClick={() => void save(true)}>{busy === 'publish' ? <Loader2 className="animate-spin" /> : <CloudUpload />} {dirty ? 'Save & publish' : 'Publish'}</Button>}
          <Button size="sm" variant="ghost" onClick={onClosed}>Close</Button>
        </div>
      </div>
      {locked && <Notice tone="warning" className="mx-3 mt-2" title="Read-only">{lockedReason} You can read, search and copy the code; nothing can be changed or published.</Notice>}
      {!locked && draftInfo && <Notice tone="info" className="mx-3 mt-2">{draftInfo}</Notice>}
      <div className="min-h-0 flex-1" {...tabPanel('js-editor', view)}>
        {view === 'edit' && <CodeEditor ref={editorRef} value={code} onChange={locked ? undefined : setCode} language={lang} readOnly={locked} onSave={() => !locked && dirty && void save(false)} />}
        {view === 'diff' && <DiffViewer original={serverContent} modified={code} language={lang} />}
        {view === 'preview' && <PreviewPanel code={code} />}
        {view === 'snapshots' && (
          <div className="space-y-1 overflow-auto p-3">
            {!snapshots.length && <EmptyState title="No snapshots yet" message="A snapshot of the server version is stored automatically before every save." />}
            {snapshots.map((s) => (
              <Card key={s.id} className="flex items-center gap-2 p-2 text-[13px]">
                <span>{new Date(s.at).toLocaleString()}</span>
                <Badge variant="secondary">{s.reason}</Badge>
                <span className="text-xs text-muted-foreground">{s.content.length} chars</span>
                <Button size="xs" variant="outline" className="ml-auto" disabled={locked} onClick={() => { setCode(s.content); setView('diff'); }}>Load into editor</Button>
              </Card>
            ))}
          </div>
        )}
      </div>
      {dialog}
    </div>
  );
}

export default function JavaScriptManager({ params }: FeatureProps) {
  const client = useClient();
  const [type, setType] = React.useState<string>('3');
  const [q, setQ] = React.useState(params?.name ?? '');
  const [open, setOpen] = React.useState<WebResourceSummary | null>(null);
  const list = useAsync(client ? () => WebResourceService.list(client, { types: type ? [Number(type)] : TEXT_TYPES }) : null, [client, type]);
  const drafts = useAsync(() => WebResourceService.listDrafts(), [open]);

  React.useEffect(() => {
    if (params?.name && list.data && !open) {
      const hit = list.data.find((w) => w.name === params.name);
      if (hit) setOpen(hit);
    }
  }, [params?.name, list.data, open]);

  if (!client) return <EmptyState title="No environment selected" />;
  const t = q.trim().toLowerCase();
  const rows = (list.data ?? []).filter((w) => !t || w.name.toLowerCase().includes(t) || (w.displayname ?? '').toLowerCase().includes(t));
  const draftIds = new Set((drafts.data ?? []).filter((d) => d.environmentId === client.env.id).map((d) => d.webResourceId));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<FileCode2 className="size-5" />} title="JavaScript Manager" subtitle="Edit, diff, snapshot, preview (sandboxed) and publish web resources. Previewing never touches the live CRM session." />
      <div className="grid min-h-0 flex-1 grid-cols-[300px_1fr]">
        <div className="flex min-h-0 flex-col border-r border-border">
          <div className="space-y-2 border-b border-border p-2">
            <SearchInput value={q} onChange={setQ} placeholder="Search web resources" />
            <Select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type">
              <option value="">All text types</option>
              {TEXT_TYPES.map((x) => <option key={x} value={x}>{WEB_RESOURCE_TYPES[x]}</option>)}
            </Select>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {list.loading ? <LoadingState /> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : <Capped items={rows}>{(w) => (
              <button key={w.webresourceid} onClick={() => setOpen(w)} className={cn('block w-full border-b border-border/50 px-3 py-1.5 text-left hover:bg-secondary/50', open?.webresourceid === w.webresourceid && 'bg-primary/10')}>
                <div className="flex items-center gap-1">
                  <code className="truncate font-mono text-[12px]">{w.name}</code>
                  {draftIds.has(w.webresourceid) && <Badge variant="warning">draft</Badge>}
                  {readOnlyReason(w) && <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="read-only" />}
                </div>
                <div className="text-[12px] text-muted-foreground">{w.displayname} · {w.modifiedon ? new Date(w.modifiedon).toLocaleDateString() : ''}</div>
              </button>
            )}</Capped>}
          </div>
          <div className="border-t border-border px-3 py-1 text-[12px] text-muted-foreground">{rows.length} web resources</div>
        </div>
        <div className="min-h-0">{open ? <Editor key={open.webresourceid} res={open} onClosed={() => setOpen(null)} /> : <EmptyState title="Select a web resource" icon={<FileCode2 className="size-8" />} />}</div>
      </div>
    </div>
  );
}
