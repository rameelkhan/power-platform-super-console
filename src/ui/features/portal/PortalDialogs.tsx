import * as React from 'react';
import { Languages, Loader2, Upload } from 'lucide-react';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import type { EditorModel, PortalComponentDef, PortalModel, PortalRecord } from '../../../shared/services/portal/PortalService';
import {
  PortalAuthoring, SnippetTranslation, WebFileService, readUploadFile, translateHtml, websiteLanguages,
  type PreparedCreate, type UploadFile, type WebsiteLanguage,
} from '../../../shared/services/portal/PortalAuthoring';
import { ENGINES, ENGINE_LABELS, chromeTranslatorSupported, lcidToBcp47, type EngineId } from '../../../shared/services/AutoTranslateService';
import { Button, Checkbox, Field, Input, Select, Textarea } from '../../components/ui/primitives';
import { Notice, LoadingState } from '../../components/common';
import { Dialog } from '../../components/Dialog';
import { prefixed } from '../../../shared/services/portal/PortalService';
import { MetadataService } from '../../../shared/services/MetadataService';

interface Common { client: DataverseClient; model: PortalModel; comp: PortalComponentDef; websiteId: string }

/** Searchable lookup: a filter box above a list, so thousands of pages stay usable. */
export function LookupPicker({ options, value, onChange, required }: { options: { id: string; name: string }[]; value: string; onChange: (v: string) => void; required?: boolean }) {
  const [q, setQ] = React.useState('');
  const shown = q.trim() ? options.filter((o) => o.name.toLowerCase().includes(q.trim().toLowerCase())) : options;
  return (
    <div className="space-y-1">
      {options.length > 12 && <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter…" className="h-7" />}
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        {!required && <option value="">— none —</option>}
        {required && !value && <option value="">— choose —</option>}
        {shown.slice(0, 500).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </Select>
      {shown.length > 500 && <div className="text-[12px] text-muted-foreground">Showing 500 of {shown.length}. Filter to narrow.</div>}
    </div>
  );
}

// ---------------- create ----------------

export function CreateDialog({ open, onOpenChange, client, model, comp, websiteId, onCreated }: Omit<Common, 'model'> & { model: EditorModel } & { open: boolean; onOpenChange: (v: boolean) => void; onCreated: (id: string) => void }) {
  const [spec, setSpec] = React.useState<PreparedCreate | null>(null);
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [file, setFile] = React.useState<UploadFile | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const isFile = comp.key === 'webfile';

  React.useEffect(() => {
    if (!open) return;
    let live = true;
    setSpec(null); setValues({}); setFile(null); setError('');
    PortalAuthoring.prepareCreate(client, model, comp, websiteId).then((s) => {
      if (!live) return;
      setSpec(s);
      const init: Record<string, string> = {};
      for (const f of s.fields) {
        if (f.kind === 'choice' && f.options?.length) init[f.actualCol] = String(f.options[0].value);
        if (f.kind === 'lookup' && f.preferName) init[f.actualCol] = f.lookupOptions?.find((o) => o.name.toLowerCase() === f.preferName!.toLowerCase())?.id ?? '';
      }
      setValues(init);
    }, (e) => live && setError((e as Error).message));
    return () => { live = false; };
  }, [open, client, model, comp, websiteId]);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    const u = await readUploadFile(f);
    setFile(u);
    setValues((v) => {
      const nameCol = model === 'enhanced' ? 'name' : prefixed(model, 'name');
      const urlCol = model === 'enhanced' ? 'partialurl' : prefixed(model, 'partialurl');
      return { ...v, [nameCol]: v[nameCol] || u.name, [urlCol]: v[urlCol] || u.name };
    });
  };

  const submit = async () => {
    if (!spec) return;
    setBusy(true); setError('');
    try {
      if (isFile) {
        if (!file) throw new Error('Choose the file to upload.');
        onCreated(await WebFileService.createWithFile(client, model, comp, websiteId, spec, values, file));
      } else {
        onCreated(await PortalAuthoring.create(client, model, comp, websiteId, spec, values));
      }
      onOpenChange(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const singular = comp.label.replace(/\s*\(.*\)$/, '').replace(/s$/, '');
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={isFile ? 'Upload a web file' : `New ${singular.toLowerCase()}`}
      description={isFile ? 'Creates the web file record and stores the chosen file in it.' : 'Created in the selected website. Open it afterwards to edit its code.'}
      footer={<><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button disabled={!spec || busy} onClick={() => void submit()}>{busy && <Loader2 className="animate-spin" />} {isFile ? 'Upload' : 'Create'}</Button></>}
    >
      {!spec && !error ? <LoadingState label="Reading table definition…" /> : (
        <div className="space-y-3">
          {isFile && (
            <Field label="File" hint="Any file type can be uploaded. Only .css, .js and .txt files are shown in the editor.">
              <div className="flex items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] hover:bg-secondary"><Upload className="size-4" /> Choose file…<input type="file" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} /></label>
                {file && <span className="text-xs text-muted-foreground">{file.name} · {(file.size / 1024).toFixed(1)} KB</span>}
              </div>
            </Field>
          )}
          {spec?.fields.map((f) => (
            <Field key={f.actualCol} label={`${f.label}${f.required ? ' *' : ''}`} hint={f.hint}>
              {f.kind === 'lookup' ? (
                <LookupPicker options={f.lookupOptions ?? []} value={values[f.actualCol] ?? ''} onChange={(v) => setValues({ ...values, [f.actualCol]: v })} required={f.required} />
              ) : f.kind === 'choice' ? (
                <Select value={values[f.actualCol] ?? ''} onChange={(e) => setValues({ ...values, [f.actualCol]: e.target.value })}>
                  {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
              ) : (
                <Input value={values[f.actualCol] ?? ''} onChange={(e) => setValues({ ...values, [f.actualCol]: e.target.value })} />
              )}
            </Field>
          ))}
          {error && <Notice tone="danger" title="Could not create">{error}</Notice>}
        </div>
      )}
    </Dialog>
  );
}

// ---------------- clone ----------------

export function CloneDialog({ open, onOpenChange, client, model, comp, source, onCloned }: Omit<Common, 'websiteId'> & { source: PortalRecord | null; open: boolean; onOpenChange: (v: boolean) => void; onCloned: (id: string) => void }) {
  const [name, setName] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  React.useEffect(() => { if (open && source) { setName(`${source.name} - copy`); setError(''); } }, [open, source]);
  const run = async () => {
    if (!source) return;
    setBusy(true); setError('');
    try {
      onCloned(await PortalAuthoring.clone(client, model, comp, source.id, name));
      onOpenChange(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Clone “${source?.name ?? ''}”`} description="Creates a copy with a new name. Every other value is kept as it is."
      footer={<><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button disabled={busy || !name.trim() || name.trim() === source?.name} onClick={() => void run()}>{busy && <Loader2 className="animate-spin" />} Clone</Button></>}>
      <div className="space-y-3">
        <Field label="New name"><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        {name.trim() === source?.name && <div className="text-xs text-warning">Choose a name different from the original.</div>}
        {error && <Notice tone="danger" title="Could not clone">{error}</Notice>}
      </div>
    </Dialog>
  );
}

// ---------------- translate (content snippets) ----------------

export function TranslateSnippetDialog({ open, onOpenChange, client, model, comp, websiteId, source, sourceValue, onSaved }: Common & { source: PortalRecord | null; sourceValue: string; open: boolean; onOpenChange: (v: boolean) => void; onSaved: (id: string) => void }) {
  const chromeOk = chromeTranslatorSupported();
  const [langs, setLangs] = React.useState<WebsiteLanguage[] | null>(null);
  const [sourceLang, setSourceLang] = React.useState<WebsiteLanguage | null>(null);
  const [targetId, setTargetId] = React.useState('');
  const [engine, setEngine] = React.useState<EngineId>(chromeOk ? 'chrome' : 'mymemory');
  const [consent, setConsent] = React.useState(false);
  const [result, setResult] = React.useState('');
  const [busy, setBusy] = React.useState('');
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    if (!open || !source) return;
    let live = true;
    setLangs(null); setResult(''); setError(''); setTargetId(''); setSourceLang(null);
    (async () => {
      try {
        const all = await websiteLanguages(client, model, websiteId);
        // Source language: the one stored on the snippet being translated.
        const rec = await client.get<Record<string, any>>(`${await MetadataService.entitySetName(client, prefixed(model, 'contentsnippet'))}(${source.id})?$select=_${prefixed(model, 'contentsnippetlanguageid')}_value`).catch(() => ({} as Record<string, any>));
        const srcId = String(rec[`_${prefixed(model, 'contentsnippetlanguageid')}_value`] ?? '').toLowerCase();
        if (!live) return;
        setLangs(all);
        setSourceLang(all.find((l) => l.id === srcId) ?? null);
      } catch (e) {
        if (live) { setLangs([]); setError(`Website languages could not be read: ${(e as Error).message}`); }
      }
    })();
    return () => { live = false; };
  }, [open, source, client, model, websiteId]);

  const target = langs?.find((l) => l.id === targetId);
  const codeOf = (l?: WebsiteLanguage | null) => (l?.lcid ? lcidToBcp47(l.lcid) : l?.code?.split('-')[0]);
  const fromCode = codeOf(sourceLang) ?? 'en';
  const toCode = codeOf(target);

  const translate = async () => {
    if (!target || !toCode) { setError('Pick a target language that has a language code.'); return; }
    setBusy('Translating…'); setError(''); setResult('');
    let t: Awaited<ReturnType<(typeof ENGINES)[EngineId]['open']>> | null = null;
    try {
      t = await ENGINES[engine].open(fromCode, toCode, (f) => setBusy(f < 1 ? `Downloading language model ${Math.round(f * 100)}%` : 'Translating…'));
      setResult(await translateHtml(sourceValue, t.translate));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      t?.close();
      setBusy('');
    }
  };

  const save = async () => {
    if (!source || !target) return;
    setBusy('Saving…'); setError('');
    try {
      const r = await SnippetTranslation.save(client, model, comp, source.id, websiteId, target, result);
      onSaved(r.id);
      onOpenChange(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const blocked = engine === 'mymemory' && !consent;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} wide title={`Translate “${source?.name ?? ''}”`} description="Creates (or updates) the snippet with the same name in the target language. Review the text before saving."
      footer={<>
        {busy && <span className="mr-auto flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-4 animate-spin" />{busy}</span>}
        <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
        <Button variant="outline" disabled={!target || !!busy || blocked || !sourceValue.trim()} onClick={() => void translate()}><Languages /> Translate</Button>
        <Button disabled={!result.trim() || !!busy} onClick={() => void save()}>Save translation</Button>
      </>}>
      {!langs ? <LoadingState label="Reading website languages…" /> : (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Source (this snippet)" hint="Identified from the snippet's language">
              <div className="rounded-md border border-border bg-secondary px-2.5 py-1.5 text-[13px]">{sourceLang ? `${sourceLang.name}${sourceLang.lcid ? ` (${sourceLang.lcid})` : ''}` : 'No language set — treated as English'}</div>
            </Field>
            <Field label="Target language">
              <Select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                <option value="">— choose —</option>
                {langs.filter((l) => l.id !== sourceLang?.id).map((l) => <option key={l.id} value={l.id}>{l.name}{l.lcid ? ` (${l.lcid})` : ''}</option>)}
              </Select>
            </Field>
          </div>
          {!langs.length && <Notice tone="warning" title="No website languages">Add languages to this website (Website Languages) before translating snippets.</Notice>}
          <div className="space-y-1 text-[13px]">
            <label className="flex items-start gap-2"><input type="radio" name="snip-engine" disabled={!chromeOk} checked={engine === 'chrome'} onChange={() => setEngine('chrome')} className="mt-1" /><span>{ENGINE_LABELS.chrome}<span className="block text-xs text-muted-foreground">{chromeOk ? 'Free, runs on this computer.' : 'Needs Chrome 138 or later.'}</span></span></label>
            <label className="flex items-start gap-2"><input type="radio" name="snip-engine" checked={engine === 'mymemory'} onChange={() => setEngine('mymemory')} className="mt-1" /><span>{ENGINE_LABELS.mymemory}<span className="block text-xs text-muted-foreground">Free public service; text is sent to a third party.</span></span></label>
            {engine === 'mymemory' && <div className="ml-6"><Checkbox checked={consent} onChange={setConsent} label={<span className="text-xs">Send this text to api.mymemory.translated.net</span>} /></div>}
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <Field label="Source text"><Textarea readOnly rows={9} value={sourceValue} dir="auto" className="font-mono text-xs" /></Field>
            <Field label="Translation (editable)"><Textarea rows={9} value={result} onChange={(e) => setResult(e.target.value)} dir="auto" lang={toCode} className="font-mono text-xs" /></Field>
          </div>
          {error && <Notice tone="danger" title="Translation">{error}</Notice>}
        </div>
      )}
    </Dialog>
  );
}

// ---------------- IntelliSense settings ----------------

export interface IntellisenseSettings { typings: string; typeCheck: boolean }

export function IntellisenseDialog({ open, onOpenChange, value, onSave }: { open: boolean; onOpenChange: (v: boolean) => void; value: IntellisenseSettings; onSave: (v: IntellisenseSettings) => void }) {
  const [typings, setTypings] = React.useState(value.typings);
  const [typeCheck, setTypeCheck] = React.useState(value.typeCheck);
  React.useEffect(() => { if (open) { setTypings(value.typings); setTypeCheck(value.typeCheck); } }, [open, value]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} wide title="IntelliSense" description="Suggestions, hover help and type hints in the code editor. Press Ctrl+Space anywhere to open the suggestion list."
      footer={<><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button onClick={() => { onSave({ typings, typeCheck }); onOpenChange(false); }}>Save</Button></>}>
      <div className="space-y-3 text-[13px]">
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-md border border-border p-2.5"><b>Liquid</b> (web templates, snippets)<div className="text-xs text-muted-foreground">Tags, filters, objects and members such as <code>user.</code>, <code>page.</code>. Type <code>{'{%'}</code> or <code>{'{{'}</code> or <code>|</code>. Real snippet, web template, site setting, link set and site marker names appear inside <code>snippets['…']</code>, <code>settings['…']</code>, <code>{'{% include \'…'}</code>.</div></div>
          <div className="rounded-md border border-border p-2.5"><b>FetchXML</b> (inside <code>{'{% fetchxml %}'}</code>)<div className="text-xs text-muted-foreground">Table names in <code>&lt;entity name=""&gt;</code>, column names in <code>&lt;attribute&gt;</code>, <code>&lt;condition&gt;</code>, <code>&lt;order&gt;</code> and link-entity <code>from</code> / <code>to</code>, from your environment.</div></div>
          <div className="rounded-md border border-border p-2.5"><b>Web API URLs</b> (JavaScript)<div className="text-xs text-muted-foreground">After <code>/_api/</code> the entity sets; after <code>?$select=</code>, <code>$filter=</code>, <code>$orderby=</code> that table's columns (lookups as <code>_name_value</code>).</div></div>
          <div className="rounded-md border border-border p-2.5"><b>Portal client API</b> (JavaScript)<div className="text-xs text-muted-foreground"><code>webapi.safeAjax</code>, <code>shell</code>, <code>Page_Validators</code>, <code>Page_ClientValidate</code>, <code>ValidatorEnable</code> and jQuery (<code>$</code>) with parameter help.</div></div>
        </div>
        <Field label="Your own typings" hint="Paste TypeScript declarations (.d.ts) for libraries or helpers your site uses. They apply to every JavaScript file in the studio.">
          <Textarea rows={9} value={typings} onChange={(e) => setTypings(e.target.value)} spellCheck={false} className="font-mono text-xs" placeholder={'declare namespace MySite {\n  function formatPrice(value: number, currency?: string): string;\n}'} />
        </Field>
        <Checkbox checked={typeCheck} onChange={setTypeCheck} label="Check JavaScript types and show problems (squiggles) as you type" />
      </div>
    </Dialog>
  );
}
