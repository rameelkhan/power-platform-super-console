import * as React from 'react';
import { BookOpen, Clock, FilePlus2, Globe2, Loader2, Save, Send, ShieldCheck, Square, UserCheck } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useActiveImpersonation, useAsync, useClient } from '../../hooks/useEnv';
import type { ApiCollection, ApiRequestDefinition, RequestHistoryEntry } from '../../../shared/types/collections';
import type { HttpMethod } from '../../../shared/types/dataverse';
import { CollectionService, emptyCollection, emptyRequest, findRequest } from '../../../shared/services/CollectionService';
import { PLAYGROUND_EXAMPLES, WebApiPlaygroundService, fullRequestUrl, normalizeRequest, odataToQuery, parseRequestUrl, resolveRequestUrl, variablesMap, type ODataOptions } from '../../../shared/services/WebApiPlaygroundService';
import { StorageKeys, StorageService } from '../../../shared/storage/StorageService';
import { formatBytes } from '../../../shared/utils/format';
import { newId } from '../../../shared/utils/guid';
import { Badge, Button, Checkbox, Input, Select, Tabs, Textarea, tabPanel } from '../../components/ui/primitives';
import { CopyButton, EmptyState, Notice } from '../../components/common';
import { JsonEditor } from '../../components/editors';
import { useConfirm } from '../../components/Dialog';
import { FileDrop } from '../../components/FileDrop';
import { CollectionsPanel, MethodTag } from './CollectionsPanel';
import { SaveRequestDialog, type SaveTarget } from './SaveRequestDialog';
import { KeyValueEditor } from './KeyValueEditor';
import { ResponseViewer, type PlaygroundResult } from './ResponseViewer';
import { cn } from '../../lib/cn';

const METHODS: HttpMethod[] = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'];

function ODataBuilder({ onApply }: { onApply: (o: ODataOptions) => void }) {
  const [o, setO] = React.useState<ODataOptions>({});
  const f = (k: keyof ODataOptions, label: string, ph: string) => (
    <div className="flex items-center gap-2">
      <span className="w-20 font-mono text-xs text-violet">{label}</span>
      <Input className="h-7 font-mono text-xs" placeholder={ph} value={(o[k] as string) ?? ''} onChange={(e) => setO({ ...o, [k]: e.target.value })} />
    </div>
  );
  return (
    <div className="space-y-1.5">
      {f('select', '$select', 'name,accountnumber')}
      {f('filter', '$filter', "statecode eq 0 and contains(name,'con')")}
      {f('expand', '$expand', 'primarycontactid($select=fullname)')}
      {f('orderby', '$orderby', 'createdon desc')}
      {f('top', '$top', '50')}
      <div className="flex items-center gap-3">
        <Checkbox checked={!!o.count} onChange={(v) => setO({ ...o, count: v })} label={<span className="font-mono text-xs">$count=true</span>} />
        <Button size="xs" onClick={() => onApply(o)}>Apply to query params</Button>
      </div>
      <div className="text-[12px] text-muted-foreground">Server-driven paging: set a page size via the <code>Prefer: odata.maxpagesize=N</code> header; use "Next page" on the response.</div>
    </div>
  );
}

export default function Playground({ compact, params }: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  const impersonation = useActiveImpersonation();
  const settings = useAppStore((s) => s.settings);
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const { confirm, dialog } = useConfirm();

  const [req, setReq] = React.useState<ApiRequestDefinition>(() => normalizeRequest(emptyRequest({ url: params?.url ?? 'WhoAmI' })));
  const [owner, setOwner] = React.useState<{ collectionId: string } | null>(null);
  /** What is being typed in the URL box, so the cursor stays put; otherwise the box shows the request's own URL. */
  const [typedUrl, setTypedUrl] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  /** The document to upload: kept in memory only, never saved with the request. */
  const [file, setFile] = React.useState<File | null>(null);
  const [percent, setPercent] = React.useState<number | null>(null);
  const [dirty, setDirty] = React.useState(false);
  const [tab, setTab] = React.useState<'params' | 'odata' | 'headers' | 'body' | 'docs'>('params');
  const [side, setSide] = React.useState<'collections' | 'history' | 'examples'>('collections');
  const [result, setResult] = React.useState<PlaygroundResult | null>(null);
  const [sending, setSending] = React.useState(false);
  const abortRef = React.useRef<AbortController | null>(null);
  const [collections, setCollections] = React.useState<ApiCollection[]>([]);
  const history = useAsync<RequestHistoryEntry[]>(() => CollectionService.history(), [result]);

  const reloadCollections = React.useCallback(() => void CollectionService.list().then(setCollections), []);
  React.useEffect(() => {
    reloadCollections();
    return StorageService.subscribe((ch) => { if (StorageKeys.collections in ch) reloadCollections(); });
  }, [reloadCollections]);

  // Open a saved request (from global search). Never executes it automatically.
  React.useEffect(() => {
    if (!params?.requestId || !params.collectionId) return;
    void CollectionService.list().then((list) => {
      const c = list.find((x) => x.id === params.collectionId);
      const hit = c && findRequest(c, params.requestId!);
      if (hit) {
        setReq(normalizeRequest(JSON.parse(JSON.stringify(hit.request))));
        setTypedUrl(null);
        setOwner({ collectionId: c.id });
        setDirty(false);
      }
    });
  }, [params?.requestId, params?.collectionId]);

  if (!env || !client) return <EmptyState title="No environment selected" message="The Playground targets the active environment's Web API endpoint." />;

  const coll = owner ? collections.find((c) => c.id === owner.collectionId) : undefined;
  const saved = !!coll && !!findRequest(coll, req.id);
  const vars = variablesMap(env, coll?.variables);
  let previewUrl = '';
  try {
    previewUrl = resolveRequestUrl(req, env, vars);
  } catch {
    previewUrl = req.url;
  }

  const update = (patch: Partial<ApiRequestDefinition>) => {
    setReq((r) => ({ ...r, ...patch }));
    if ('query' in patch) setTypedUrl(null);
    setDirty(true);
  };

  const send = async (overrideUrl?: string) => {
    const r = overrideUrl ? { ...req, url: overrideUrl, query: [] } : req;
    if (r.method === 'DELETE' || ((r.method !== 'GET') && env.type === 'PROD')) {
      const ok = await confirm({
        title: `${r.method} request${env.type === 'PROD' ? ' in PRODUCTION' : ''}`,
        message: <div className="space-y-1"><code className="break-all font-mono text-xs">{r.method} {overrideUrl ?? previewUrl}</code>{impersonation && r.identity !== 'authenticated' && <Notice tone="warning">Executed on behalf of <b>{impersonation.target.fullname}</b>.</Notice>}</div>,
        confirmLabel: `Send ${r.method}`,
        destructive: r.method === 'DELETE' || env.type === 'PROD',
      });
      if (!ok) return;
    }
    setSending(true);
    abortRef.current = new AbortController();
    const at = new Date().toISOString();
    try {
      const out = await WebApiPlaygroundService.send(client, r, vars, abortRef.current.signal, { file, onProgress: setPercent });
      setResult({ response: out.response, url: out.url, at });
      void CollectionService.addHistory({ id: newId(), at, environmentId: env.id, method: r.method, url: out.url, status: out.response.status, durationMs: out.response.durationMs, request: { ...r, body: r.body.length > 20000 ? r.body.slice(0, 20000) : r.body }, impersonatedAs: out.response.impersonation.applied ? out.response.impersonation.targetName : undefined });
    } catch (e) {
      setResult({ error: e, url: overrideUrl ?? previewUrl, at });
      if ((e as Error).name !== 'AbortError') void CollectionService.addHistory({ id: newId(), at, environmentId: env.id, method: r.method, url: previewUrl, status: (e as any).status ?? 0, durationMs: 0, request: r });
    } finally {
      setSending(false);
      setPercent(null);
      abortRef.current = null;
    }
  };

  const store = async (t: SaveTarget) => {
    try {
      let collectionId = t.collectionId;
      if (!collectionId) {
        const c = emptyCollection(t.newCollection);
        await CollectionService.upsert(c);
        collectionId = c.id;
      }
      const toSave = { ...req, id: t.copy ? newId() : req.id, name: t.name };
      await CollectionService.saveRequest(collectionId, t.folderId || collectionId, toSave);
      setReq(toSave);
      setOwner({ collectionId });
      setDirty(false);
      setSaving(false);
      setSide('collections');
      reloadCollections();
      notify({ tone: 'success', title: 'Request saved', message: t.name });
    } catch (e) {
      notifyError('Save failed', e);
    }
  };

  // A request that is not in a collection (or no longer is) asks where to put it.
  const save = async () => {
    if (saved && owner) await store({ name: req.name, collectionId: owner.collectionId, folderId: '', newCollection: '', copy: false });
    else setSaving(true);
  };

  const loadRequest = (r: ApiRequestDefinition, collectionId: string | null) => {
    setReq(normalizeRequest(JSON.parse(JSON.stringify(r))));
    setTypedUrl(null);
    setFile(null);
    setTab(r.bodyMode === 'file' ? 'body' : tab);
    setOwner(collectionId ? { collectionId } : null);
    setDirty(false);
    setResult(null);
  };

  const builder = (
    <div className="flex min-h-0 min-w-0 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border p-2">
        <Select value={req.method} onChange={(e) => update({ method: e.target.value as HttpMethod })} className={cn('w-24 font-mono font-bold')} aria-label="HTTP method">
          {METHODS.map((m) => <option key={m}>{m}</option>)}
        </Select>
        <Input value={typedUrl ?? fullRequestUrl(req)} onChange={(e) => { update(parseRequestUrl(e.target.value, req.query)); setTypedUrl(e.target.value); }} onBlur={() => setTypedUrl(null)} onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey || compact) && void send()} className="min-w-[200px] flex-1 font-mono text-[12px]" placeholder="accounts?$top=5  (relative to the Web API root)" aria-label="Request URL" />
        {sending ? (
          <Button variant="destructive" onClick={() => abortRef.current?.abort()}><Square /> Cancel</Button>
        ) : (
          <Button onClick={() => void send()}><Send /> Send</Button>
        )}
        {!compact && <Button variant="outline" onClick={() => void save()}><Save /> {saved ? `Save${dirty ? '*' : ''}` : 'Save to collection'}</Button>}
        {!compact && saved && <Button variant="outline" title="Save a copy to a collection" onClick={() => setSaving(true)}><FilePlus2 /> Save as</Button>}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-2 py-1 text-[12px]">
        <Globe2 className="size-3 text-muted-foreground" />
        <code className="max-h-16 min-w-0 flex-1 overflow-y-auto break-all font-mono text-muted-foreground" title={previewUrl} aria-label="Full request URL">{previewUrl}</code>
        <CopyButton value={previewUrl} label="request URL" />
        {impersonation ? (
          <label className={cn('flex items-center gap-1 rounded px-1.5 py-0.5', req.identity === 'authenticated' ? 'bg-success/10 text-success' : 'bg-impersonation/10 text-impersonation')}>
            <Checkbox checked={req.identity === 'authenticated'} onChange={(v) => update({ identity: v ? 'authenticated' : 'default' })} />
            {req.identity === 'authenticated' ? <><ShieldCheck className="size-3" /> Send as authenticated user</> : <><UserCheck className="size-3" /> As {impersonation.target.fullname}</>}
          </label>
        ) : (
          <Badge variant="secondary"><ShieldCheck className="size-3" /> authenticated identity</Badge>
        )}
        <span className="text-muted-foreground">API {env.apiVersion}</span>
        {settings.readOnlyMode && <Badge variant="cyan">read-only: GET only</Badge>}
      </div>
      {!compact && (
        <>
          <Tabs panelId="playground-request" value={tab} onChange={setTab} className="px-2" items={[{ value: 'params', label: 'Params', count: req.query.filter((q) => q.enabled).length }, { value: 'odata', label: 'OData builder' }, { value: 'headers', label: 'Headers', count: req.headers.filter((h) => h.enabled).length }, { value: 'body', label: 'Body' }, { value: 'docs', label: 'Description' }]} />
          <div className="h-[220px] overflow-auto p-2" {...tabPanel('playground-request', tab)}>
            {tab === 'params' && <KeyValueEditor items={req.query} onChange={(q) => update({ query: q })} keyPlaceholder="$filter" />}
            {tab === 'odata' && <ODataBuilder onApply={(o) => { const add = odataToQuery(o).map((x) => ({ ...x, id: newId() })); update({ query: [...req.query.filter((q) => !add.some((a) => a.key === q.key)), ...add] }); setTab('params'); }} />}
            {tab === 'headers' && (
              <div className="space-y-2">
                <KeyValueEditor items={req.headers} onChange={(h) => update({ headers: h })} keyPlaceholder="Header" />
                <div className="text-[12px] text-muted-foreground">Sent automatically: Accept, OData-Version 4.0, OData-MaxVersion 4.0, Content-Type (when a body is present), Prefer: odata.include-annotations="*". Authentication uses your Dataverse session — never paste tokens here.</div>
              </div>
            )}
            {tab === 'body' && (
              <div className="flex h-full flex-col gap-1">
                <div className="flex items-center gap-2 text-xs">
                  <Select className="h-7 w-28" value={req.bodyMode} aria-label="Body type" onChange={(e) => { const bodyMode = e.target.value as ApiRequestDefinition['bodyMode']; update({ bodyMode, ...(bodyMode === 'file' && req.method === 'GET' ? { method: 'PATCH' as const } : {}) }); }}><option value="none">none</option><option value="json">JSON</option><option value="raw">raw</option><option value="file">file (upload)</option></Select>
                  {req.bodyMode === 'json' && <Button size="xs" variant="ghost" onClick={() => { try { update({ body: JSON.stringify(JSON.parse(req.body || '{}'), null, 2) }); } catch (e) { notifyError('Invalid JSON', e); } }}>Format JSON</Button>}
                  {(req.method === 'GET' || req.method === 'DELETE') && req.bodyMode !== 'none' && <span className="text-warning">Body is ignored for {req.method}.</span>}
                </div>
                {req.bodyMode === 'file' ? (
                  <div className="space-y-2 text-xs">
                    <FileDrop compact tone="success" label="File to upload" title="Drop a file here, or click to choose it" fileName={file?.name} fileHint={file ? `${formatBytes(file.size)} · click to choose another file` : undefined} onFile={(f) => { setFile(f); update({ fileName: f.name }); }} />
                    {!file && <div className="text-warning">{req.fileName ? `Choose the file again (last time: ${req.fileName}). Files are not saved with a request.` : 'No file chosen.'}</div>}
                    <div className="text-muted-foreground">For a Dataverse file or image column use <b>PATCH</b> and a URL that ends with the column&apos;s logical name: <code>accounts(&lt;record id&gt;)/new_document</code>. Content-Type and x-ms-file-name are added for you. Files over 16 MB, and names with Arabic or other non-English letters, are sent in parts.</div>
                  </div>
                ) : req.bodyMode === 'json' ? <div className="min-h-0 flex-1 rounded border border-border"><JsonEditor value={req.body} onChange={(v) => update({ body: v })} /></div> : req.bodyMode === 'raw' ? <Textarea className="flex-1 font-mono text-xs" value={req.body} onChange={(e) => update({ body: e.target.value })} /> : <div className="text-xs text-muted-foreground">No body.</div>}
              </div>
            )}
            {tab === 'docs' && (
              <div className="space-y-1">
                <Input value={req.name} onChange={(e) => update({ name: e.target.value })} placeholder="Request name" />
                <Textarea rows={5} value={req.description ?? ''} onChange={(e) => update({ description: e.target.value })} placeholder="Description" />
                {req.warnings?.length ? <Notice tone="warning" title="Imported with compatibility warnings">{req.warnings.map((w) => <div key={w} className="text-xs">{w}</div>)}</Notice> : null}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );

  if (compact) {
    return (
      <div className="flex flex-col">
        {builder}
        <div className="h-[300px] border-t border-border"><ResponseViewer result={result} compact onNextPage={(l) => void send(l)} /></div>
        {sending && <div className="flex items-center gap-1 p-1 text-xs text-muted-foreground"><Loader2 className="size-3 animate-spin" /> Sending…</div>}
      </div>
    );
  }

  return (
    <div className="grid h-full min-h-0 grid-cols-[260px_minmax(0,1fr)]">
      <div className="flex min-h-0 flex-col border-r border-border">
        <Tabs panelId="playground-side" value={side} onChange={setSide} className="px-1" items={[{ value: 'collections', label: 'Collections' }, { value: 'history', label: <Clock className="size-3.5" /> }, { value: 'examples', label: <BookOpen className="size-3.5" /> }]} />
        <div className="min-h-0 flex-1" {...tabPanel('playground-side', side)}>
          {side === 'collections' && <CollectionsPanel collections={collections} activeRequestId={saved ? req.id : undefined} onOpen={(cid, r) => loadRequest(r, cid)} onChanged={reloadCollections} />}
          {side === 'history' && (
            <div className="h-full overflow-auto p-1">
              {(history.data ?? []).filter((h) => h.environmentId === env.id).map((h) => (
                <button key={h.id} className="flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-[12px] hover:bg-secondary/60" onClick={() => loadRequest({ ...h.request, id: newId() }, null)} title={h.url}>
                  <MethodTag m={h.method} />
                  <span className="min-w-0 flex-1 truncate font-mono">{h.url.replace(/^https:\/\/[^/]+\/api\/data\/v[\d.]+\//, '')}</span>
                  <Badge variant={h.status && h.status < 400 ? 'success' : 'destructive'}>{h.status || 'ERR'}</Badge>
                </button>
              ))}
              <Button size="xs" variant="ghost" className="w-full" onClick={async () => { await CollectionService.clearHistory(); history.reload(); }}>Clear history</Button>
            </div>
          )}
          {side === 'examples' && (
            <div className="h-full overflow-auto p-1">
              {Array.from(new Set(PLAYGROUND_EXAMPLES.map((e) => e.group))).map((g) => (
                <div key={g} className="mb-2">
                  <div className="px-1 text-[12px] font-medium text-muted-foreground">{g}</div>
                  {PLAYGROUND_EXAMPLES.filter((e) => e.group === g).map((e) => (
                    <button key={e.name} title={e.description} className="flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-[12px] hover:bg-secondary/60" onClick={() => loadRequest(emptyRequest({ name: e.name, method: e.method, url: e.url, body: e.body ?? '', bodyMode: e.bodyMode ?? (e.body ? 'json' : 'none'), description: e.description }), null)}>
                      <MethodTag m={e.method} />
                      <span className="truncate">{e.name}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)]">
        {builder}
        <div className="min-h-0 min-w-0 overflow-hidden border-t border-border">
          {sending ? <div className="flex h-full items-center justify-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" /> {percent === null ? 'Waiting for Dataverse…' : `Uploading… ${percent}%`}</div> : <ResponseViewer result={result} onNextPage={(l) => void send(l)} />}
        </div>
      </div>
      {saving && <SaveRequestDialog collections={collections} request={req} copy={saved} onClose={() => setSaving(false)} onSave={(t) => store(t)} />}
      {dialog}
    </div>
  );
}
