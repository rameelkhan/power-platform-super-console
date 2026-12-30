import * as React from 'react';
import { ChevronDown, ChevronRight, Copy, Download, FolderPlus, Folder, MoreHorizontal, Pencil, Plus, Send, Trash2, Upload, Variable } from 'lucide-react';
import * as DM from '@radix-ui/react-dropdown-menu';
import type { ApiCollection, ApiFolder, ApiRequestDefinition } from '../../../shared/types/collections';
import { CollectionService, emptyCollection, emptyRequest, findRequest } from '../../../shared/services/CollectionService';
import { exportPostmanCollection, importPostmanCollection } from '../../../shared/services/PostmanService';
import { fullRequestUrl } from '../../../shared/services/WebApiPlaygroundService';
import { ExportService } from '../../../shared/services/ExportService';
import { useAppStore } from '../../state/appStore';
import { Badge, Button, Input, Textarea } from '../../components/ui/primitives';
import { Dialog, useConfirm } from '../../components/Dialog';
import { FileDropDialog } from '../../components/FileDrop';
import { readFileAsText } from '../../../shared/utils/browser';
import { Notice } from '../../components/common';
import { KeyValueEditor } from './KeyValueEditor';
import { cn } from '../../lib/cn';

const METHOD_COLORS: Record<string, string> = { GET: 'text-success', POST: 'text-warning', PATCH: 'text-accent', PUT: 'text-violet', DELETE: 'text-destructive' };

export function MethodTag({ m }: { m: string }) {
  return <span className={cn('w-12 shrink-0 font-mono text-[12px] font-bold', METHOD_COLORS[m])}>{m}</span>;
}

function Menu({ items }: { items: { label: string; icon?: React.ReactNode; onSelect: () => void; danger?: boolean }[] }) {
  return (
    <DM.Root>
      <DM.Trigger asChild>
        <button className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="More actions" onClick={(e) => e.stopPropagation()}>
          <MoreHorizontal className="size-3.5" />
        </button>
      </DM.Trigger>
      <DM.Portal>
        <DM.Content className="z-50 min-w-[160px] rounded-md border border-border bg-panel p-1 shadow-xl" sideOffset={4}>
          {items.map((i) => (
            <DM.Item key={i.label} onSelect={i.onSelect} className={cn('flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs outline-none data-[highlighted]:bg-secondary', i.danger && 'text-destructive')}>
              {i.icon}
              {i.label}
            </DM.Item>
          ))}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}

export interface CollectionsPanelProps {
  collections: ApiCollection[];
  activeRequestId?: string;
  onOpen: (collectionId: string, req: ApiRequestDefinition) => void;
  onChanged: () => void;
}

export function CollectionsPanel({ collections, activeRequestId, onOpen, onChanged }: CollectionsPanelProps) {
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const { confirm, dialog } = useConfirm();
  const [open, setOpen] = React.useState<Set<string>>(new Set());
  const [prompt, setPrompt] = React.useState<{ title: string; value: string; desc?: string; withDesc?: boolean; onOk: (v: string, d?: string) => Promise<void> } | null>(null);
  const [varsFor, setVarsFor] = React.useState<ApiCollection | null>(null);
  const [warnings, setWarnings] = React.useState<{ name: string; list: string[] } | null>(null);

  // Opens the folders around the request that is being edited, once per request, so a new or saved one is visible.
  const revealed = React.useRef<string>();
  React.useEffect(() => {
    if (!activeRequestId || revealed.current === activeRequestId) return;
    const c = collections.find((x) => findRequest(x, activeRequestId));
    if (!c) return;
    revealed.current = activeRequestId;
    const ids = [c.id];
    const walk = (folders: ApiFolder[]) => folders.forEach((f) => { if (findRequest(f, activeRequestId)) { ids.push(f.id); walk(f.folders); } });
    walk(c.folders);
    setOpen((s) => new Set([...s, ...ids]));
  }, [activeRequestId, collections]);

  const newRequest = (c: ApiCollection, parentId: string) => setPrompt({
    title: 'New request', value: '', onOk: async (v) => {
      const r = emptyRequest({ name: v });
      await CollectionService.saveRequest(c.id, parentId, r);
      onChanged();
      onOpen(c.id, r);
    },
  });

  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const wrap = (fn: () => Promise<unknown>) => async () => { try { await fn(); onChanged(); } catch (e) { notifyError('Collection operation failed', e); } };

  const [importing, setImporting] = React.useState(false);
  const importPostman = async (f: File) => {
    try {
      const { collection, warnings: w } = importPostmanCollection(await readFileAsText(f));
      await CollectionService.upsert(collection);
      onChanged();
      notify({ tone: w.length ? 'warning' : 'success', title: `Imported "${collection.name}"`, message: w.length ? `${w.length} compatibility warning(s). Imported requests are never executed automatically.` : 'Imported requests are never executed automatically.' });
      if (w.length) setWarnings({ name: collection.name, list: w });
    } catch (e) {
      notifyError('Postman import failed', e);
    }
  };

  const renderRequests = (c: ApiCollection, list: ApiRequestDefinition[], depth: number) =>
    list.map((r) => (
      <div
        key={r.id}
        role="button"
        tabIndex={0}
        onClick={() => onOpen(c.id, r)}
        onKeyDown={(e) => e.key === 'Enter' && onOpen(c.id, r)}
        className={cn('group flex cursor-pointer items-center gap-1 rounded py-0.5 pr-1 text-[12px] hover:bg-secondary/60', activeRequestId === r.id && 'bg-primary/15')}
        style={{ paddingLeft: depth * 12 + 6 }}
        title={[fullRequestUrl(r), r.description].filter(Boolean).join('\n')}
      >
        <MethodTag m={r.method} />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{r.name}</span>
          <span className="block truncate font-mono text-[11px] text-muted-foreground">{fullRequestUrl(r) || 'no URL'}</span>
        </span>
        {r.warnings?.length ? <Badge variant="warning" title={r.warnings.join('\n')}>!</Badge> : null}
        <Menu
          items={[
            { label: 'Rename / describe', icon: <Pencil className="size-3" />, onSelect: () => setPrompt({ title: 'Rename request', value: r.name, desc: r.description, withDesc: true, onOk: async (v, d) => { await CollectionService.saveRequest(c.id, c.id, { ...r, name: v, description: d }); onChanged(); } }) },
            { label: 'Duplicate', icon: <Copy className="size-3" />, onSelect: wrap(() => CollectionService.duplicateRequest(c.id, r.id)) },
            { label: 'Delete', icon: <Trash2 className="size-3" />, danger: true, onSelect: async () => { if (await confirm({ title: 'Delete request?', message: r.name, confirmLabel: 'Delete' })) await wrap(() => CollectionService.deleteRequest(c.id, r.id))(); } },
          ]}
        />
      </div>
    ));

  const renderFolder = (c: ApiCollection, f: ApiFolder, depth: number): React.ReactNode => (
    <div key={f.id}>
      <div className="group flex cursor-pointer items-center gap-1 rounded py-0.5 pr-1 text-[12px] hover:bg-secondary/60" style={{ paddingLeft: depth * 12 + 2 }} title={f.description}>
        <button type="button" aria-expanded={open.has(f.id)} onClick={() => toggle(f.id)} className="flex min-w-0 flex-1 items-center gap-1 text-left">
          {open.has(f.id) ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          <Folder className="size-3.5 text-warning" />
          <span className="min-w-0 flex-1 truncate">{f.name}</span>
        </button>
        <Menu
          items={[
            { label: 'New request', icon: <Send className="size-3" />, onSelect: () => newRequest(c, f.id) },
            { label: 'New sub-folder', icon: <FolderPlus className="size-3" />, onSelect: () => setPrompt({ title: 'New folder', value: '', onOk: async (v) => { await CollectionService.addFolder(c.id, f.id, v); onChanged(); } }) },
            { label: 'Rename', icon: <Pencil className="size-3" />, onSelect: () => setPrompt({ title: 'Rename folder', value: f.name, onOk: async (v) => { await CollectionService.renameFolder(c.id, f.id, v); onChanged(); } }) },
            { label: 'Delete folder', icon: <Trash2 className="size-3" />, danger: true, onSelect: async () => { if (await confirm({ title: 'Delete folder and its requests?', message: f.name, confirmLabel: 'Delete' })) await wrap(() => CollectionService.deleteFolder(c.id, f.id))(); } },
          ]}
        />
      </div>
      {open.has(f.id) && (
        <>
          {f.folders.map((sf) => renderFolder(c, sf, depth + 1))}
          {renderRequests(c, f.requests, depth + 1)}
          {!f.folders.length && !f.requests.length && <div className="py-0.5 text-[12px] italic text-muted-foreground" style={{ paddingLeft: (depth + 1) * 12 + 6 }}>empty</div>}
        </>
      )}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <FileDropDialog open={importing} onClose={() => setImporting(false)} heading="Import a Postman collection" description="Imported requests are never executed automatically." tone="success" label="Postman collection file" accept={['.json']}
        title="Drop a collection here, or click to choose it" hint="Postman collection v2.0 or v2.1 (.json)" onFile={(f) => void importPostman(f)} />
      <div className="flex items-center gap-1 border-b border-border p-1.5">
        <span className="flex-1 px-1 text-[12px] font-medium text-muted-foreground">Collections</span>
        <Button size="iconSm" variant="ghost" title="New collection" onClick={() => setPrompt({ title: 'New collection', value: 'My collection', withDesc: true, onOk: async (v, d) => { await CollectionService.upsert({ ...emptyCollection(v), description: d }); onChanged(); } })}><Plus /></Button>
        <Button size="iconSm" variant="ghost" title="Import Postman collection (v2.0/v2.1)" onClick={() => setImporting(true)}><Upload /></Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-1">
        {!collections.length && <div className="p-2 text-xs text-muted-foreground">No collections. Create one or import a Postman collection.</div>}
        {collections.map((c) => (
          <div key={c.id} className="mb-1">
            <div className="group flex cursor-pointer items-center gap-1 rounded py-0.5 pr-1 text-[12px] font-medium hover:bg-secondary/60" title={c.description}>
              <button type="button" aria-expanded={open.has(c.id)} onClick={() => toggle(c.id)} className="flex min-w-0 flex-1 items-center gap-1 text-left">
                {open.has(c.id) ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
              </button>
              {c.importWarnings?.length ? <button type="button" aria-label={`${c.importWarnings.length} import warning(s) for ${c.name}`} onClick={() => setWarnings({ name: c.name, list: c.importWarnings! })}><Badge variant="warning">{c.importWarnings.length}</Badge></button> : null}
              <Menu
                items={[
                  { label: 'New request', icon: <Send className="size-3" />, onSelect: () => newRequest(c, c.id) },
                  { label: 'New folder', icon: <FolderPlus className="size-3" />, onSelect: () => setPrompt({ title: 'New folder', value: '', onOk: async (v) => { await CollectionService.addFolder(c.id, c.id, v); onChanged(); } }) },
                  { label: 'Variables', icon: <Variable className="size-3" />, onSelect: () => setVarsFor(c) },
                  { label: 'Rename / describe', icon: <Pencil className="size-3" />, onSelect: () => setPrompt({ title: 'Rename collection', value: c.name, desc: c.description, withDesc: true, onOk: async (v, d) => { await CollectionService.upsert({ ...c, name: v, description: d }); onChanged(); } }) },
                  { label: 'Export (Postman v2.1)', icon: <Download className="size-3" />, onSelect: () => ExportService.json(`${c.name.replace(/[^\w-]+/g, '_')}.postman_collection`, exportPostmanCollection(c)) },
                  { label: 'Delete collection', icon: <Trash2 className="size-3" />, danger: true, onSelect: async () => { if (await confirm({ title: 'Delete collection?', message: c.name, confirmLabel: 'Delete' })) await wrap(() => CollectionService.remove(c.id))(); } },
                ]}
              />
            </div>
            {open.has(c.id) && (
              <>
                {c.folders.map((f) => renderFolder(c, f, 1))}
                {renderRequests(c, c.requests, 1)}
                {!c.folders.length && !c.requests.length && <div className="py-0.5 pl-5 text-[12px] italic text-muted-foreground">empty</div>}
              </>
            )}
          </div>
        ))}
      </div>

      <Dialog open={!!prompt} onOpenChange={(v) => !v && setPrompt(null)} title={prompt?.title ?? ''} footer={<><Button variant="outline" onClick={() => setPrompt(null)}>Cancel</Button><Button disabled={!prompt?.value.trim()} onClick={async () => { if (!prompt) return; try { await prompt.onOk(prompt.value.trim(), prompt.desc); setPrompt(null); } catch (e) { notifyError('Collection operation failed', e); } }}>OK</Button></>}>
        {prompt && (
          <div className="space-y-2">
            <Input autoFocus value={prompt.value} onChange={(e) => setPrompt({ ...prompt, value: e.target.value })} aria-label="Name" />
            {prompt.withDesc && <Textarea rows={3} placeholder="Description (optional)" value={prompt.desc ?? ''} onChange={(e) => setPrompt({ ...prompt, desc: e.target.value })} />}
          </div>
        )}
      </Dialog>
      <Dialog open={!!varsFor} onOpenChange={(v) => !v && setVarsFor(null)} title={`Variables — ${varsFor?.name}`} footer={<Button onClick={async () => { if (varsFor) { await CollectionService.upsert(varsFor); onChanged(); } setVarsFor(null); }}>Save</Button>}>
        {varsFor && (
          <div className="space-y-2">
            <KeyValueEditor items={varsFor.variables} onChange={(v) => setVarsFor({ ...varsFor, variables: v })} keyPlaceholder="name" valuePlaceholder="value" allowSecret />
            <Notice tone="info">Use <code>{'{{name}}'}</code> in URL, params, headers or body. Built-ins: <code>{'{{baseUrl}}'}</code>, <code>{'{{webapiurl}}'}</code>, <code>{'{{apiVersion}}'}</code> (resolved from the active environment).</Notice>
          </div>
        )}
      </Dialog>
      <Dialog open={!!warnings} onOpenChange={(v) => !v && setWarnings(null)} wide title={`Postman compatibility warnings — ${warnings?.name}`}>
        <div className="space-y-1 text-xs">{warnings?.list.map((w, i) => <div key={i} className="rounded border border-warning/40 bg-warning/5 px-2 py-1">{w}</div>)}</div>
      </Dialog>
      {dialog}
    </div>
  );
}
