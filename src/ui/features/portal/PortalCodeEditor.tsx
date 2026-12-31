import * as React from 'react';
import { Copy, Download, Lightbulb, ExternalLink, Eraser, FilePlus2, Globe2, Languages, Loader2, Save, Upload } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import {
  PortalCacheService, PortalService, aboutUrl, languageForFile, portalOrigin,
  type EditorModel, type PortalRecord, type PortalSource, type EditorLanguage,
} from '../../../shared/services/portal/PortalService';
import type { PortalModel } from '../../../shared/services/portal/PortalService';
import { describeSources, groupSites, mergeComponents, type ComponentEntry, type SiteGroup } from '../../../shared/services/portal/PortalSites';
import { CLONEABLE, WebFileService, isCreatable, labelLanguages, readUploadFile, bytesFromBase64, type WebFileItem, type WebFileStorage } from '../../../shared/services/portal/PortalAuthoring';
import { FilePreview } from './FilePreview';
import { PortalFormPane } from './PortalFormPane';
import { PortalFormService } from '../../../shared/services/portal/PortalFormService';
import { CloneDialog, CreateDialog, IntellisenseDialog, TranslateSnippetDialog, type IntellisenseSettings } from './PortalDialogs';
import { createPortalIntel } from '../../../shared/services/portal/PortalIntelSource';
import { StorageKeys, StorageService } from '../../../shared/storage/StorageService';
import { NavigationService } from '../../../shared/services/NavigationService';
import { Badge, Button, Checkbox, Input, Select, Tabs } from '../../components/ui/primitives';
import { Capped, EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { CodeEditor } from '../../components/editors';
import { FileDrop, FileDropZone } from '../../components/FileDrop';
import { LanguageBadge } from '../../components/LanguageBadge';
import { cn } from '../../lib/cn';

/** Ask the browser for access to the portal's origin (must run inside the click handler). */
async function ensureHostPermission(origin: string): Promise<boolean> {
  const perms = (globalThis as { chrome?: typeof chrome }).chrome?.permissions;
  if (!perms?.contains) return true;
  const pattern = `${origin}/*`;
  try {
    if (await perms.contains({ origins: [pattern] })) return true;
    return await perms.request({ origins: [pattern] });
  } catch {
    return false;
  }
}

/** Cache purge is switched off for now (hidden in the UI); the service stays available. */
const PURGE_ENABLED = false;

export default function PortalCodeEditor({ compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const [sources, setSources] = React.useState<PortalSource[] | null>(null);
  /** Sites grouped by name across every data model; the data model of each component is identified, never chosen. */
  const [groups, setGroups] = React.useState<SiteGroup[] | null>(null);
  const [groupKey, setGroupKey] = React.useState('');
  const [entries, setEntries] = React.useState<ComponentEntry[]>([]);
  const [recModel, setRecModel] = React.useState<EditorModel | null>(null);
  const [intelOpen, setIntelOpen] = React.useState(false);
  const [intelSettings, setIntelSettings] = React.useState<IntellisenseSettings>({ typings: '', typeCheck: false });
  const components = entries.map((e) => e.def);
  const [compKey, setCompKey] = React.useState('webtemplate');
  const [search, setSearch] = React.useState('');
  const [list, setList] = React.useState<PortalRecord[] | null>(null);
  const [listBusy, setListBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);

  // the open record
  const [rec, setRec] = React.useState<PortalRecord | null>(null);
  const [field, setField] = React.useState('');
  const [orig, setOrig] = React.useState<Record<string, string>>({});
  const [draft, setDraft] = React.useState<Record<string, string>>({});
  const [files, setFiles] = React.useState<WebFileItem[]>([]);
  const [fileId, setFileId] = React.useState('');
  const [storage, setStorage] = React.useState<WebFileStorage>('attachment');
  const [createOpen, setCreateOpen] = React.useState(false);
  /** Site markers, table permissions and web roles are edited with a form: a new one is being filled in / the form has unsaved edits. */
  const [creatingForm, setCreatingForm] = React.useState(false);
  const [formDirty, setFormDirty] = React.useState(false);
  const [cloneOpen, setCloneOpen] = React.useState(false);
  const [translateOpen, setTranslateOpen] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const replaceInput = React.useRef<HTMLInputElement>(null);
  const [fileEtag, setFileEtag] = React.useState<string | undefined>();
  const [saving, setSaving] = React.useState(false);
  const [opening, setOpening] = React.useState(false);
  const [conflict, setConflict] = React.useState(false);

  // cache purge
  const [portalUrl, setPortalUrl] = React.useState('');
  const [purgeAfter, setPurgeAfter] = React.useState(false);
  const [purging, setPurging] = React.useState(false);
  const [purgeMsg, setPurgeMsg] = React.useState<{ ok: boolean; text: string; steps: string[]; manual?: boolean } | null>(null);

  const entry = entries.find((e) => e.def.key === compKey);
  const comp = entry?.def;
  const model: EditorModel = entry?.model ?? 'mspp';
  const websiteId = entry?.websiteId ?? '';
  /** Data model of the record that is open (a web file can come from either). */
  const opModel: EditorModel = recModel ?? model;
  const group = groups?.find((g) => g.key === groupKey);
  const isFile = !!comp?.attachment;
  const isForm = !!comp?.form;
  const dirty = isForm ? formDirty : isFile ? (!!fileId && draft.__file !== orig.__file) : !!comp && comp.fields.some((f) => (draft[f.col] ?? '') !== (orig[f.col] ?? ''));

  // ---- IntelliSense: saved typings, and live knowledge of this environment and site ----
  React.useEffect(() => {
    void StorageService.get<IntellisenseSettings>(StorageKeys.portalIntellisense, { typings: '', typeCheck: false }).then(setIntelSettings);
  }, []);
  React.useEffect(() => {
    void import('../../components/editors/portalIntellisense').then((m) => m.applyUserTypings(intelSettings.typings, intelSettings.typeCheck));
  }, [intelSettings]);
  const standardMember = group?.members.find((m) => m.model !== 'enhanced');
  React.useEffect(() => {
    if (!client) return;
    const intel = createPortalIntel(client, () => (standardMember ? { model: standardMember.model as PortalModel, websiteId: standardMember.id } : undefined));
    let live = true;
    void import('../../components/editors/portalIntellisense').then((m) => { if (live) m.setPortalIntel(intel); });
    return () => { live = false; void import('../../components/editors/portalIntellisense').then((m) => m.setPortalIntel(undefined)); };
  }, [client, standardMember?.model, standardMember?.id]);

  // ---- bootstrap: which data models exist and every site in each; same-named sites become one site ----
  const [sitesList, setSitesList] = React.useState<{ id: string; name: string; url: string }[]>([]);
  React.useEffect(() => {
    if (!client) return;
    let live = true;
    setSources(null); setGroups(null);
    (async () => {
      try {
        const found = await PortalService.detectModels(client);
        if (!live) return;
        setSources(found);
        const lists = await Promise.all(found.map(async (f) => (await PortalService.websites(client, f.model).catch(() => [])).map((w) => ({ model: f.model, id: w.id, name: w.name }))));
        if (!live) return;
        const g = groupSites(lists.flat());
        setGroups(g);
        setGroupKey((cur) => (g.some((x) => x.key === cur) ? cur : g[0]?.key ?? ''));
      } catch (e) {
        if (live) setError(e);
      }
    })();
    PortalService.sites(client).then((s) => live && setSitesList(s));
    return () => { live = false; };
     
  }, [client]);

  // ---- components: what each data model of the site offers, merged into one list ----
  React.useEffect(() => {
    if (!client || !group) return;
    let live = true;
    setEntries([]); setList(null); setRec(null); setRecModel(null);
    Promise.all(group.members.map(async (member) => ({ member, comps: await PortalService.availableComponents(client, member.model).catch(() => []) }))).then(
      (per) => { if (!live) return; const e = mergeComponents(per); setEntries(e); setCompKey((cur) => (e.some((x) => x.def.key === cur) ? cur : e[0]?.def.key ?? '')); },
      (e) => live && setError(e),
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, groupKey, groups]);

  // Suggest the portal URL for the selected website.
  React.useEffect(() => {
    if (!group || portalUrl) return;
    const match = sitesList.find((s) => s.name.toLowerCase() === group.name.toLowerCase()) ?? (sitesList.length === 1 ? sitesList[0] : undefined);
    if (match) setPortalUrl(match.url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupKey, sitesList]);

  /** Records of the current component; web files are read from every data model that holds them. */
  const fetchRows = React.useCallback(async (): Promise<PortalRecord[]> => {
    if (!client || !comp || !entry) return [];
    if (comp.form) return PortalFormService.list(client, entry.model, comp.form, entry.websiteId || undefined, '');
    // Each data model lists with its own component definition (the enhanced web file is a different table from mspp_webfile).
    const parts = [{ model: entry.model, websiteId: entry.websiteId, def: comp }, ...(entry.also ? [entry.also] : [])];
    const lists = await Promise.all(parts.map(async (p) => (await PortalService.list(client, p.model, p.def, p.websiteId || undefined, '')).map((r) => ({ ...r, model: p.model }))));
    // The same file often exists in both data models (the standard rows mirror the enhanced ones): list it once, from the
    // first model in priority order, and keep standard rows only when the enhanced model has no file of that name.
    // Records of one data model are never merged: a snippet or page has the same name in every language.
    const seen = new Set<string>();
    const key = (r: PortalRecord) => (r.extra.find((e) => e.label === 'partialurl')?.value || r.name).trim().toLowerCase();
    let merged: PortalRecord[] = lists.flatMap((rows) => { const fresh = rows.filter((r) => !seen.has(key(r))); rows.forEach((r) => seen.add(key(r))); return fresh; });
    if (comp.languageCol && entry.websiteId) merged = await labelLanguages(client, entry.model as PortalModel, entry.websiteId, merged);
    return merged.sort((a, b) => a.name.localeCompare(b.name) || (a.language ?? '').localeCompare(b.language ?? ''));
  }, [client, comp, entry]);

  const listRun = React.useRef(0);
  const loadList = React.useCallback(async (): Promise<PortalRecord[]> => {
    if (!client || !comp) return [];
    const run = ++listRun.current; // an answer for a component that was left meanwhile is ignored
    setListBusy(true); setError(null);
    try {
      const rows = await fetchRows();
      if (run === listRun.current) setList(rows);
      return rows;
    } catch (e) { if (run === listRun.current) setError(e); return []; } finally { if (run === listRun.current) setListBusy(false); }
  }, [client, comp, fetchRows]);

  const keyword = search.trim().toLowerCase();
  const shown = React.useMemo(() => (!list || !keyword ? list : list.filter((r) => [r.name, r.language ?? '', ...r.extra.map((e) => e.value)].some((v) => v.toLowerCase().includes(keyword)))), [list, keyword]);

  React.useEffect(() => {
    if (comp && (websiteId || !comp.hasWebsite)) { setList(null); void loadList(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comp?.key, websiteId, model, entries]);

  if (!client || !env) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;
  if (sources && !sources.length) return <EmptyState title="No portal tables found" message="This environment has neither classic portal (adx_) nor Power Pages (mspp_) website tables." icon={<Globe2 className="size-8" />} />;

  const confirmDiscard = () => !dirty || window.confirm('You have unsaved changes in the open item. Discard them?');

  const open = async (r: PortalRecord, force = false) => {
    if (!comp || (!force && !confirmDiscard())) return;
    const rm: EditorModel = r.model ?? model;
    setRecModel(rm);
    if (comp.form) { setError(null); setCreatingForm(false); setFormDirty(false); setRec(r); return; }
    setOpening(true); setConflict(false); setError(null); setFiles([]); setFileId('');
    try {
      if (comp.attachment) {
        setRec(r);
        const { storage: st, items } = await WebFileService.items(client, rm, r.id);
        setStorage(st);
        setFiles(items);
        // Only .css / .js / .txt are rendered; anything else is listed but never opened in the editor.
        const first = items.find((x) => x.renderable);
        if (first) await openFile(first, items, r.id, rm);
        else { setOrig({}); setDraft({}); setFileId(items[0]?.id ?? ''); }
      } else {
        const loaded = await PortalService.load(client, rm as PortalModel, comp, r.id);
        setRec({ ...loaded, languageId: r.languageId, languageCode: r.languageCode, language: r.language });
        const vals: Record<string, string> = {};
        for (const f of comp.fields) vals[f.col] = String(loaded.values[`${rm}_${f.col}`] ?? '');
        setOrig(vals); setDraft(vals); setField(comp.fields[0]?.col ?? '');
      }
    } catch (e) {
      setError(e);
    } finally {
      setOpening(false);
    }
  };

  const openFile = async (a: WebFileItem, all = files, recId = rec?.id ?? '', m: EditorModel = opModel) => {
    setFiles(all); setFileId(a.id); setField('__file');
    const t = await WebFileService.readText(client, m, recId, a);
    setFileEtag(t.etag);
    setOrig({ __file: t.text }); setDraft({ __file: t.text });
  };

  const purge = async (silent = false): Promise<boolean> => {
    setPurgeMsg(null);
    let origin: string;
    try { origin = portalOrigin(portalUrl); } catch (e) { setPurgeMsg({ ok: false, text: (e as Error).message, steps: [], manual: false }); return false; }
    setPurging(true);
    try {
      const granted = await ensureHostPermission(origin);
      if (!granted) { setPurgeMsg({ ok: false, text: `Access to ${origin} was not granted, so PPSC cannot call the portal from here.`, steps: [], manual: true }); return false; }
      const r = await PortalCacheService.purge(origin);
      setPurgeMsg({ ok: r.ok, text: r.message, steps: r.steps, manual: r.needsManual });
      if (r.ok && !silent) notify({ tone: 'success', title: 'Portal cache purge requested' });
      return r.ok;
    } catch (e) {
      setPurgeMsg({ ok: false, text: (e as Error).message, steps: [], manual: true });
      return false;
    } finally {
      setPurging(false);
    }
  };

  const save = async (force = false) => {
    if (!comp || !rec || !dirty) return;
    setSaving(true); setConflict(false); setError(null);
    try {
      if (isFile) {
        const item = files.find((x) => x.id === fileId);
        if (!item) throw new Error('No file is open.');
        const etag = await WebFileService.saveText(client, opModel, rec.id, item, draft.__file ?? '', force ? undefined : fileEtag);
        setFileEtag(etag); setOrig({ __file: draft.__file ?? '' });
      } else {
        const changes: Record<string, string> = {};
        for (const f of comp.fields) if ((draft[f.col] ?? '') !== (orig[f.col] ?? '')) changes[f.col] = draft[f.col] ?? '';
        const next = await PortalService.save(client, opModel as PortalModel, comp, rec, changes, force);
        setRec({ ...next, languageId: rec.languageId, languageCode: rec.languageCode, language: rec.language });
        const vals: Record<string, string> = {};
        for (const f of comp.fields) vals[f.col] = String(next.values[`${opModel}_${f.col}`] ?? '');
        setOrig(vals); setDraft(vals);
      }
      notify({ tone: 'success', title: `Saved “${rec.name}”` });
      if (PURGE_ENABLED && purgeAfter && portalUrl) await purge(true);
    } catch (e) {
      const msg = (e as Error).message ?? '';
      if (/412|precondition|etag|modified/i.test(msg) || (e as { status?: number }).status === 412) setConflict(true);
      else setError(e);
    } finally {
      setSaving(false);
    }
  };

  const selectedFile = files.find((f) => f.id === fileId);
  const creatable = !!comp && (isCreatable(comp.key) || isForm);
  const cloneable = !!comp && CLONEABLE.has(comp.key) && !isFile;
  const translatable = comp?.key === 'contentsnippet' && !!websiteId;

  const afterCreate = async (id: string) => {
    notify({ tone: 'success', title: `${isFile ? 'Uploaded' : 'Created'} successfully` });
    const created = (await loadList()).find((r) => r.id === id);
    if (created) await open(created, true);
  };

  const downloadSelected = async () => {
    if (!rec || !selectedFile) return;
    try {
      const { base64 } = await WebFileService.readBase64(client, opModel, rec.id, selectedFile);
      const url = URL.createObjectURL(new Blob([bytesFromBase64(base64)], { type: selectedFile.mimetype || 'application/octet-stream' }));
      const a = document.createElement('a');
      a.href = url; a.download = selectedFile.filename; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { setError(e); }
  };

  const replaceFile = async (f: File | undefined, dropped = false) => {
    if (!f || !rec) return;
    // The upload starts at once, and a drop is easily made by mistake.
    if (dropped && selectedFile) {
      if (!window.confirm(`Replace “${selectedFile.filename}” with “${f.name}”? The stored file is overwritten.${dirty ? ' Your unsaved edits are discarded.' : ''}`)) return;
    } else if (dirty && !window.confirm('Replacing the file discards your unsaved edits. Continue?')) return;
    setUploading(true); setError(null);
    try {
      await WebFileService.upload(client, opModel, rec.id, await readUploadFile(f), selectedFile);
      notify({ tone: 'success', title: `Uploaded “${f.name}”` });
      const { storage: st, items } = await WebFileService.items(client, opModel, rec.id);
      setStorage(st); setFiles(items);
      const next = items.find((x) => x.renderable) ?? items[0];
      if (next?.renderable) await openFile(next, items, rec.id, opModel); else { setFileId(next?.id ?? ''); setOrig({}); setDraft({}); }
    } catch (e) { setError(e); } finally { setUploading(false); if (replaceInput.current) replaceInput.current.value = ''; }
  };

  const language: EditorLanguage = isFile ? languageForFile(files.find((f) => f.id === fileId)?.filename ?? '', files.find((f) => f.id === fileId)?.mimetype) : comp?.fields.find((f) => f.col === field)?.language ?? 'html';
  const editorKey = `${rec?.id}|${field}|${fileId}`;
  const activeValue = draft[isFile ? '__file' : field] ?? '';

  const body = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-2">
        <label className="space-y-0.5 text-xs text-muted-foreground">Website
          <Select value={groupKey} onChange={(e) => { if (confirmDiscard()) { setRec(null); setRecModel(null); setGroupKey(e.target.value); } }} className="w-72" aria-label="Website">
            {(groups ?? []).map((g) => <option key={g.key} value={g.key}>{g.name}</option>)}
            {groups && !groups.length && <option value="">No websites</option>}
            {!groups && <option value="">Detecting sites…</option>}
          </Select>
        </label>
        {entries.length > 0 && <div className="pb-1 text-xs text-muted-foreground" data-testid="detected-model">Detected: <b className="text-foreground">{describeSources(entries)}</b></div>}
        <label className="space-y-0.5 text-xs text-muted-foreground">Component
          <Select value={compKey} onChange={(e) => { if (confirmDiscard()) { setCompKey(e.target.value); setRec(null); setCreatingForm(false); setFormDirty(false); } }} className="w-64" aria-label="Component type">
            {components.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </Select>
        </label>
        {PURGE_ENABLED && <div className="ml-auto flex flex-wrap items-end gap-2">
          <label className="space-y-0.5 text-xs text-muted-foreground">Portal URL
            <span className="flex gap-1">
              <Input value={portalUrl} onChange={(e) => setPortalUrl(e.target.value)} list="ppsc-portal-sites" placeholder="https://contoso.powerappsportals.com" className="w-72" aria-label="Portal URL" />
              <datalist id="ppsc-portal-sites">{sitesList.map((s) => <option key={s.id} value={s.url}>{s.name}</option>)}</datalist>
            </span>
          </label>
          <Button variant="outline" size="sm" disabled={!portalUrl || purging} onClick={() => void purge()} title="Clears the portal's server-side cache, like the Clear cache button on /_services/about">{purging ? <Loader2 className="animate-spin" /> : <Eraser />} Purge cache</Button>
          <Button variant="ghost" size="sm" disabled={!portalUrl} onClick={() => { try { void NavigationService.open(aboutUrl(portalOrigin(portalUrl))); } catch (e) { notify({ tone: 'error', title: (e as Error).message }); } }}><ExternalLink /> Admin page</Button>
        </div>}
      </div>
      {PURGE_ENABLED && purgeMsg && (
        <div className="px-4 pt-2">
          <Notice tone={purgeMsg.ok ? 'success' : 'warning'} title={purgeMsg.ok ? 'Cache purge sent' : 'Cache not purged'}>
            {purgeMsg.text}
            {purgeMsg.steps.length > 0 && <div className="mt-1 font-mono text-[12px] text-muted-foreground">{purgeMsg.steps.join(' → ')}</div>}
            {purgeMsg.manual && portalUrl && <div className="mt-1"><Button size="xs" variant="outline" onClick={() => { try { void NavigationService.open(aboutUrl(portalOrigin(portalUrl))); } catch { /* invalid url */ } }}>Open portal admin page</Button></div>}
          </Notice>
        </div>
      )}

      <div className="grid min-h-0 flex-1 gap-0 lg:grid-cols-[minmax(240px,320px)_1fr]">
        <div className="flex min-h-0 flex-col border-r border-border">
          <div className="flex items-center gap-2 border-b border-border bg-panel px-3 py-1.5" data-testid="components-title">
            <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold">{comp?.label ?? 'Components'}{list ? <span className="ml-1.5 font-normal text-muted-foreground">({keyword && shown ? `${shown.length} of ${list.length}` : list.length})</span> : null}</h3>
            {creatable && comp && (websiteId || !comp.hasWebsite) && (
              <Button size="xs" variant="outline" onClick={() => { if (isForm) { if (confirmDiscard()) { setError(null); setFormDirty(false); setRec(null); setRecModel(null); setCreatingForm(true); } } else setCreateOpen(true); }} title={isFile ? 'Upload a new web file' : `Add a new ${comp.label.toLowerCase()}`}>{isFile ? <Upload /> : <FilePlus2 />} {isFile ? 'Upload' : 'New'}</Button>
            )}
          </div>
          <div className="flex items-center gap-1 border-b border-border p-2">
            <SearchInput value={search} onChange={setSearch} placeholder={`Search ${comp?.label.toLowerCase() ?? ''}`} className="flex-1" />
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {listBusy && !list ? <LoadingState /> : <Capped items={shown ?? []}>{(r) => (
              <button key={r.id} onClick={() => void open(r)} className={cn('block w-full border-b border-border/50 px-3 py-1.5 text-left text-[13px] hover:bg-secondary', rec?.id === r.id && 'bg-secondary')}>
                <div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-medium" title={r.name}>{r.name}</span>{r.language && (r.languageId ? <LanguageBadge code={r.languageCode} name={r.language} className="shrink-0" /> : <Badge variant="secondary" className="shrink-0">{r.language}</Badge>)}</div>
                {r.extra.length > 0 && <div className="truncate text-[12px] text-muted-foreground">{r.extra.map((e) => `${e.label}: ${e.value}`).join(' · ')}</div>}
              </button>
            )}</Capped>}
            {shown && !shown.length && <div className="p-4 text-center text-xs text-muted-foreground">Nothing found.</div>}
          </div>
          {comp && <div className="border-t border-border p-2 text-[12px] text-muted-foreground">{comp.description}</div>}
        </div>

        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="flex items-center gap-2 border-b border-border bg-panel px-3 py-1.5" data-testid="editor-title">
            <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold">Editor preview{rec ? <span className="ml-1.5 font-normal text-muted-foreground">· {comp?.label} › {rec.name}{rec.language ? ` · ${rec.language}` : ''}</span> : null}</h3>
          </div>
          {error ? <div className="p-3"><ErrorState error={error} /></div> : null}
          {isForm && comp && (rec || creatingForm) && (
            <PortalFormPane client={client} model={recModel ?? model} comp={comp} websiteId={websiteId} rec={rec} creating={creatingForm} onDirty={setFormDirty}
              onSaved={(id, created) => { notify({ tone: 'success', title: created ? 'Created' : `Saved “${rec?.name ?? ''}”` }); setCreatingForm(false); void afterCreate(id); }}
              onCancel={() => { setCreatingForm(false); setFormDirty(false); }} />
          )}
          {!rec && !creatingForm && !error && <EmptyState title="Choose an item to edit" message={isForm ? 'Choose an item to edit it, or use New to add one. Changes are saved straight to Dataverse.' : 'Templates, pages, files, snippets, scripts and site settings open in a code editor. Changes are saved straight to Dataverse.'} icon={<Globe2 className="size-8" />} />}
          {rec && !isForm && (
            <FileDropZone tone="primary" title={`Drop the file to replace ${selectedFile?.filename ?? ''}`} disabled={!isFile || !selectedFile || uploading || opening} className="flex min-h-0 flex-1 flex-col" onFile={(f) => void replaceFile(f, true)}>
              <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
                <span className="text-[13px] font-semibold">{rec.name}</span>
                {rec.language && (rec.languageId ? <LanguageBadge code={rec.languageCode} name={rec.language} /> : <Badge variant="secondary">{rec.language}</Badge>)}
                {dirty && <Badge variant="warning">unsaved</Badge>}
                {!isFile && comp && comp.fields.length > 1 && <Tabs value={field} onChange={setField} className="border-0" items={comp.fields.map((f) => ({ value: f.col, label: f.label }))} />}
                {isFile && files.length > 1 && (
                  <Select value={fileId} onChange={(e) => { const a = files.find((x) => x.id === e.target.value); if (a && confirmDiscard()) { if (a.renderable) void openFile(a); else { setFileId(a.id); setOrig({}); setDraft({}); } } }} className="w-64" aria-label="File">
                    {files.map((f) => <option key={f.id} value={f.id}>{f.filename}{f.renderable ? '' : ' (not previewed)'}</option>)}
                  </Select>
                )}
                {isFile && <>
                  <input ref={replaceInput} type="file" className="sr-only" aria-label="Replace file" onChange={(e) => void replaceFile(e.target.files?.[0])} />
                  <Button size="xs" variant="outline" disabled={uploading || opening} title={selectedFile ? 'Choose a file, or drop it on the editor' : undefined} onClick={() => replaceInput.current?.click()}>{uploading ? <Loader2 className="animate-spin" /> : <Upload />} {selectedFile ? 'Replace file' : 'Upload file'}</Button>
                  {selectedFile && <Button size="xs" variant="ghost" onClick={() => void downloadSelected()}><Download /> Download</Button>}
                </>}
                <Button size="xs" variant="ghost" onClick={() => setIntelOpen(true)} title="IntelliSense: Liquid, FetchXML, Web API URLs, client API, your own typings"><Lightbulb /> IntelliSense</Button>
                {cloneable && <Button size="xs" variant="outline" onClick={() => setCloneOpen(true)} title="Create a copy under a new name"><Copy /> Clone</Button>}
                {translatable && <Button size="xs" variant="outline" disabled={!!dirty} onClick={() => setTranslateOpen(true)} title={dirty ? 'Save your changes first' : 'Translate this snippet into another website language'}><Languages /> Translate</Button>}
                <span className="ml-auto flex items-center gap-2">
                  {PURGE_ENABLED && <Checkbox checked={purgeAfter} onChange={setPurgeAfter} label="Purge cache after save" disabled={!portalUrl} />}
                  <Button size="sm" disabled={!dirty || saving || opening} onClick={() => void save()}>{saving ? <Loader2 className="animate-spin" /> : <Save />} Save</Button>
                </span>
              </div>
              {conflict && (
                <div className="px-3 pt-2">
                  <Notice tone="warning" title="This item changed since you opened it">Someone (or the portal itself) saved a newer version. Save anyway to overwrite it, or copy your text, reopen the item and merge.
                    <div className="mt-1 flex gap-2"><Button size="xs" variant="destructive" onClick={() => void save(true)}>Overwrite</Button><Button size="xs" variant="outline" onClick={() => setConflict(false)}>Keep editing</Button></div>
                  </Notice>
                </div>
              )}
              <div className="min-h-0 flex-1">
                {opening ? <LoadingState label="Opening…" /> : isFile && !selectedFile?.renderable ? (
                  selectedFile ? <FilePreview client={client} model={opModel} recId={rec.id} item={selectedFile} /> : (
                    <div className="space-y-2 p-4 text-sm text-muted-foreground" data-testid="no-preview">
                      <div>This web file has no content yet.</div>
                      <FileDrop tone="success" label="Content file" title="Drop a file here, or click to choose it" hint="It is uploaded at once." busy={uploading} onFile={(f) => void replaceFile(f)} />
                      <div className="text-xs">{storage === 'filecolumn' ? 'Content is stored in the web file’s file column (enhanced data model).' : 'Content is stored as an attachment (note) on the web file.'}</div>
                    </div>
                  )
                ) : (
                  <CodeEditor key={editorKey} portal value={activeValue} language={language} onChange={(v) => setDraft((d) => ({ ...d, [isFile ? '__file' : field]: v }))} onSave={() => void save()} />
                )}
              </div>
            </FileDropZone>
          )}
        </div>
      </div>
      <IntellisenseDialog open={intelOpen} onOpenChange={setIntelOpen} value={intelSettings} onSave={(v) => { setIntelSettings(v); void StorageService.set(StorageKeys.portalIntellisense, v); notify({ tone: 'success', title: 'IntelliSense settings saved' }); }} />
      {comp && !isForm && <CreateDialog open={createOpen} onOpenChange={setCreateOpen} client={client} model={model} comp={comp} websiteId={websiteId} onCreated={(id) => void afterCreate(id)} />}
      {comp && <CloneDialog open={cloneOpen} onOpenChange={setCloneOpen} client={client} model={model as PortalModel} comp={comp} source={rec} onCloned={(id) => { notify({ tone: 'success', title: 'Copy created' }); void afterCreate(id); }} />}
      {comp && <TranslateSnippetDialog open={translateOpen} onOpenChange={setTranslateOpen} client={client} model={model as PortalModel} comp={comp} websiteId={websiteId} source={rec} sourceValue={orig.value ?? ''} onSaved={(id) => { notify({ tone: 'success', title: 'Translation saved' }); void afterCreate(id); }} />}
      <div className="border-t border-border px-4 py-1 text-[12px] text-muted-foreground">
        Changes are stored in Dataverse and the portal picks them up after its cache refreshes. Ctrl+S saves.
      </div>
    </div>
  );
  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Globe2 className="size-5" />} title="Power Pages Code Studio" subtitle="Edit Power Pages / portal web templates, pages, files, snippets, scripts and site settings, and manage site markers, table permissions and web roles — classic (adx_) and enhanced (mspp_) data models —" />
      {body}
    </div>
  );
}
