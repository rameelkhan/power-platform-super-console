import type { DataverseClient } from '../../dataverse/DataverseClient';
import { odataString } from '../../dataverse/DataverseClient';
import { base64ToUtf8, utf8ToBase64 } from '../../utils/encoding';
import { normalizeGuid } from '../../utils/guid';
import { MetadataService } from '../MetadataService';

/**
 * Power Pages / Dynamics 365 Portals code editing.
 *
 * Both generations store the site in Dataverse tables that differ only by prefix:
 *   - portals / Power Pages standard data model  →  adx_*   (adx_webtemplate, adx_webpage, …)
 *   - Power Pages enhanced data model            →  mspp_*  (mspp_webtemplate, mspp_webpage, …)
 * Everything below is written against a model-neutral definition; the prefix is substituted at runtime and
 * every column is checked against the environment's metadata so a column that does not exist in one model
 * is simply not offered.
 */

export type PortalModel = 'adx' | 'mspp';
/**
 * adx_ (classic portals) and mspp_ (Power Pages standard data model) are one table per component; web file content is an
 * attachment (note). The enhanced data model keeps every component in `powerpagecomponent`, and a web file's content in
 * that row's `filecontent` file column.
 */
export type EditorModel = PortalModel | 'enhanced';
export const MODEL_LABEL: Record<EditorModel, string> = { adx: 'Classic portal (adx_)', mspp: 'Power Pages standard model (mspp_)', enhanced: 'Power Pages enhanced model (powerpagecomponent)' };

export type EditorLanguage = 'html' | 'css' | 'javascript' | 'json' | 'xml' | 'plaintext';

export interface PortalField {
  /** Column suffix (without prefix), e.g. "source" → adx_source / mspp_source. */
  col: string;
  label: string;
  language: EditorLanguage;
}

/** Components edited with a form (not a code editor): site markers, table permissions, web roles. */
export type FormKind = 'sitemarker' | 'webrole' | 'entitypermission';

export interface PortalComponentDef {
  key: string;
  label: string;
  /** Table suffix, e.g. "webtemplate". */
  table: string;
  /** false → not filtered by website (child tables such as web form steps). */
  hasWebsite: boolean;
  fields: PortalField[];
  /** Column suffixes shown next to the name in the list. */
  extra?: string[];
  /** Lookup to the website language: the same name exists once per language. */
  languageCol?: string;
  /** Web files keep their content in a note (annotation) attachment instead of a column. */
  attachment?: boolean;
  /** Set for components edited with a form. */
  form?: FormKind;
  description: string;
}

export const COMPONENTS: PortalComponentDef[] = [
  { key: 'webtemplate', label: 'Web templates', table: 'webtemplate', hasWebsite: true, fields: [{ col: 'source', label: 'Source (Liquid / HTML)', language: 'html' }], extra: ['mimetype'], description: 'Liquid templates that render pages, headers, footers and layouts.' },
  { key: 'webpage', label: 'Web pages', table: 'webpage', hasWebsite: true, fields: [{ col: 'copy', label: 'Copy (HTML)', language: 'html' }, { col: 'customcss', label: 'Custom CSS', language: 'css' }, { col: 'customjavascript', label: 'Custom JavaScript', language: 'javascript' }], extra: ['partialurl'], languageCol: 'webpagelanguageid', description: 'Page content with page-level CSS and JavaScript.' },
  { key: 'webfile', label: 'Web files (CSS / JS)', table: 'webfile', hasWebsite: true, fields: [], attachment: true, extra: ['partialurl'], description: 'Web file content: an attachment on the record (classic) or its file column (enhanced). CSS, JS and text files open in the editor; other types are listed only.' },
  { key: 'contentsnippet', label: 'Content snippets', table: 'contentsnippet', hasWebsite: true, fields: [{ col: 'value', label: 'Value', language: 'html' }], extra: ['type'], languageCol: 'contentsnippetlanguageid', description: 'Reusable text / HTML fragments.' },
  { key: 'entityform', label: 'Basic forms (startup script)', table: 'entityform', hasWebsite: true, fields: [{ col: 'registerstartupscript', label: 'Custom JavaScript', language: 'javascript' }], description: 'JavaScript that runs when a basic form loads.' },
  { key: 'webformstep', label: 'Advanced form steps (startup script)', table: 'webformstep', hasWebsite: false, fields: [{ col: 'registerstartupscript', label: 'Custom JavaScript', language: 'javascript' }], description: 'JavaScript that runs on an advanced form step.' },
  { key: 'entitylist', label: 'Lists (startup script)', table: 'entitylist', hasWebsite: true, fields: [{ col: 'registerstartupscript', label: 'Custom JavaScript', language: 'javascript' }], description: 'JavaScript that runs when a list loads.' },
  { key: 'sitesetting', label: 'Site settings', table: 'sitesetting', hasWebsite: true, fields: [{ col: 'value', label: 'Value', language: 'plaintext' }], description: 'Key / value configuration of the site.' },
];

export const FORM_COMPONENTS: PortalComponentDef[] = [
  { key: 'sitemarker', label: 'Site markers', table: 'sitemarker', hasWebsite: true, fields: [], form: 'sitemarker', description: 'Named shortcuts to a page, used in Liquid as {{ sitemarkers["Name"].url }}.' },
  { key: 'entitypermission', label: 'Table permissions', table: 'entitypermission', hasWebsite: true, fields: [], form: 'entitypermission', extra: ['entitylogicalname'], description: 'What a web role may do with the records of a table, and for which records (scope).' },
  { key: 'webrole', label: 'Web roles', table: 'webrole', hasWebsite: true, fields: [], form: 'webrole', description: 'Groups of permissions that are assigned to contacts (and the default roles of anonymous and signed-in visitors).' },
];

export const prefixed = (model: PortalModel, suffix: string) => `${model}_${suffix}`;

export interface PortalWebsite { id: string; name: string }

export interface PortalRecord {
  id: string;
  name: string;
  /** Raw column values by full logical name. */
  values: Record<string, unknown>;
  etag?: string;
  modifiedOn?: string;
  extra: { label: string; value: string }[];
  languageId?: string;
  /** For example "en-US"; decides the colour of the label. */
  languageCode?: string;
  /** What tells records with the same name apart: the language, or that there is none. */
  language?: string;
  /** Which data model this record was read from (a site can have records in more than one). */
  model?: EditorModel;
}

export interface PortalAttachment { id: string; filename: string; mimetype: string; size: number; text: boolean; etag?: string }

export interface PortalSource { model: EditorModel; label: string }

const TEXT_MIME = /^(text\/|application\/(javascript|x-javascript|json|xml|xhtml\+xml|x-www-form-urlencoded)|image\/svg\+xml)/i;
export const isTextMime = (mime: string | undefined, filename?: string) =>
  (!!mime && TEXT_MIME.test(mime)) || /\.(css|js|json|html?|xml|svg|txt|map|scss|less|ts)$/i.test(filename ?? '');

export function languageForFile(filename: string, mime?: string): EditorLanguage {
  const f = filename.toLowerCase();
  if (/\.(css|scss|less)$/.test(f) || mime === 'text/css') return 'css';
  if (/\.(js|mjs|ts)$/.test(f) || /javascript/.test(mime ?? '')) return 'javascript';
  if (/\.json$/.test(f) || /json/.test(mime ?? '')) return 'json';
  if (/\.(html?)$/.test(f) || mime === 'text/html') return 'html';
  if (/\.(xml|svg)$/.test(f) || /xml/.test(mime ?? '')) return 'xml';
  return 'plaintext';
}

/** Columns that only some portal tables have (e.g. modifiedon): selected only when the table really has them. */
async function optionalCols(client: DataverseClient, table: string, cols: string[]): Promise<string[]> {
  const have = await MetadataService.attributeNames(client, table);
  return cols.filter((c) => have.has(c));
}

/** The whole list is read once and searched on the screen, so it must not stop early on a large site. */
export const LIST_LIMIT = 20_000;

export const PortalService = {
  /** Which data models exist in this environment. Both can exist side by side. */
  async detectModels(client: DataverseClient): Promise<PortalSource[]> {
    const list = await MetadataService.listEntities(client);
    const have = new Set(list.map((e) => e.LogicalName));
    const out: PortalSource[] = [];
    if (have.has('adx_webtemplate') || have.has('adx_website')) out.push({ model: 'adx', label: MODEL_LABEL.adx });
    if (have.has('mspp_webtemplate') || have.has('mspp_website')) out.push({ model: 'mspp', label: MODEL_LABEL.mspp });
    if (have.has('powerpagecomponent') && have.has('powerpagesite')) out.push({ model: 'enhanced', label: MODEL_LABEL.enhanced });
    return out;
  },

  async websites(client: DataverseClient, model: EditorModel): Promise<PortalWebsite[]> {
    if (model === 'enhanced') {
      const r = await client.get<{ value: any[] }>('powerpagesites?$select=powerpagesiteid,name&$orderby=name');
      return (r.value ?? []).map((x) => ({ id: String(x.powerpagesiteid).toLowerCase(), name: x.name ?? '(unnamed)' }));
    }
    const t = prefixed(model, 'website');
    const set = await MetadataService.entitySetName(client, t);
    const rows = await client.get<{ value: any[] }>(`${set}?$select=${t}id,${model}_name&$orderby=${model}_name`);
    return (rows.value ?? []).map((r) => ({ id: String(r[`${t}id`]).toLowerCase(), name: r[`${model}_name`] ?? '(unnamed)' }));
  },

  /** Components whose table exists (and the fields whose columns exist) in this model. */
  async availableComponents(client: DataverseClient, model: EditorModel): Promise<PortalComponentDef[]> {
    if (model === 'enhanced') return [ENHANCED_WEBFILE, ...FORM_COMPONENTS.map((c) => ({ ...c, table: 'powerpagecomponent' }))];
    const list = await MetadataService.listEntities(client);
    const have = new Set(list.map((e) => e.LogicalName));
    const out: PortalComponentDef[] = [];
    // All tables at once: one after another, a slow environment made the whole tool wait for each of them.
    const present = await Promise.all(COMPONENTS.filter((c) => have.has(prefixed(model, c.table))).map(async (c) => ({ c, attrs: await MetadataService.attributeNames(client, prefixed(model, c.table)) })));
    for (const { c, attrs } of present) {
      const fields = c.fields.filter((f) => attrs.has(prefixed(model, f.col)));
      if (!c.attachment && !fields.length) continue;
      out.push({ ...c, fields, extra: (c.extra ?? []).filter((e) => attrs.has(prefixed(model, e))), hasWebsite: c.hasWebsite && attrs.has(prefixed(model, 'websiteid')) });
    }
    for (const c of FORM_COMPONENTS) if (have.has(prefixed(model, c.table))) out.push({ ...c });
    return out;
  },

  async list(client: DataverseClient, model: EditorModel, c: PortalComponentDef, websiteId: string | undefined, search: string): Promise<PortalRecord[]> {
    if (model === 'enhanced') return listEnhancedWebFiles(client, websiteId, search);
    const table = prefixed(model, c.table);
    const set = await MetadataService.entitySetName(client, table);
    const id = `${table}id`;
    const name = prefixed(model, 'name');
    const extra = (c.extra ?? []).map((e) => prefixed(model, e));
    const filters: string[] = [];
    if (c.hasWebsite && websiteId) filters.push(`_${prefixed(model, 'websiteid')}_value eq ${normalizeGuid(websiteId)}`);
    if (search.trim()) filters.push(`contains(${name},${odataString(search.trim())})`);
    const lang = c.languageCol && prefixed(model, c.languageCol);
    const root = prefixed(model, 'isroot');
    const optional = await optionalCols(client, table, ['modifiedon', ...(lang ? [lang, root] : [])]);
    const hasLang = !!lang && optional.includes(lang);
    const select = [id, name, ...optional.map((x) => (x === lang ? `_${x}_value` : x)), ...extra].join(',');
    const rows = await client.getAll<Record<string, any>>(`${set}?$select=${select}${filters.length ? `&$filter=${encodeURIComponent(filters.join(' and '))}` : ''}&$orderby=${name}`, { pageSize: 500, maxRecords: LIST_LIMIT });
    const languageOf = (r: Record<string, any>): Pick<PortalRecord, 'languageId' | 'language'> => {
      if (!hasLang) return {};
      const v = r[`_${lang}_value`];
      if (v) return { languageId: String(v).toLowerCase(), language: r[`_${lang}_value@OData.Community.Display.V1.FormattedValue`] ?? 'Unknown language' };
      return { language: c.key !== 'webpage' ? 'No language' : r[root] ? 'Root page' : undefined };
    };
    return rows.map((r) => ({
      ...languageOf(r),
      id: String(r[id]).toLowerCase(), name: r[name] ?? '(unnamed)', values: r, modifiedOn: r.modifiedon,
      extra: extra.map((e) => ({ label: e.replace(`${model}_`, ''), value: String(r[`${e}@OData.Community.Display.V1.FormattedValue`] ?? r[e] ?? '') })).filter((e) => e.value),
    }));
  },

  /** Load the code columns of one record (with its ETag for conflict detection). */
  async load(client: DataverseClient, model: PortalModel, c: PortalComponentDef, id: string): Promise<PortalRecord> {
    const table = prefixed(model, c.table);
    const set = await MetadataService.entitySetName(client, table);
    const cols = [`${table}id`, prefixed(model, 'name'), ...(await optionalCols(client, table, ['modifiedon'])), ...c.fields.map((f) => prefixed(model, f.col))];
    const r = await client.get<Record<string, any>>(`${set}(${normalizeGuid(id)})?$select=${cols.join(',')}`);
    return { id: normalizeGuid(id), name: r[prefixed(model, 'name')] ?? '(unnamed)', values: r, etag: r['@odata.etag'], modifiedOn: r.modifiedon, extra: [] };
  },

  /** Write changed columns. If-Match makes the save fail (412) when somebody else changed the record meanwhile. */
  async save(client: DataverseClient, model: PortalModel, c: PortalComponentDef, rec: PortalRecord, changes: Record<string, string>, force = false): Promise<PortalRecord> {
    const table = prefixed(model, c.table);
    const set = await MetadataService.entitySetName(client, table);
    const body: Record<string, string> = {};
    for (const f of c.fields) if (f.col in changes) body[prefixed(model, f.col)] = changes[f.col];
    await client.request({
      method: 'PATCH', path: `${set}(${rec.id})`, body, operation: `Save ${c.label}`,
      headers: force || !rec.etag ? { 'If-Match': '*' } : { 'If-Match': rec.etag },
    });
    return PortalService.load(client, model, c, rec.id);
  },

  // ---------------- web file attachments ----------------

  async attachments(client: DataverseClient, webFileId: string): Promise<PortalAttachment[]> {
    const r = await client.get<{ value: any[] }>(`annotations?$select=annotationid,filename,mimetype,filesize&$filter=${encodeURIComponent(`_objectid_value eq ${normalizeGuid(webFileId)} and isdocument eq true`)}&$orderby=createdon desc`);
    return (r.value ?? []).map((a) => ({ id: String(a.annotationid).toLowerCase(), filename: a.filename ?? '(no name)', mimetype: a.mimetype ?? '', size: a.filesize ?? 0, text: isTextMime(a.mimetype, a.filename), etag: a['@odata.etag'] }));
  },

  async attachmentText(client: DataverseClient, id: string): Promise<{ text: string; etag?: string }> {
    const r = await client.get<{ documentbody?: string; '@odata.etag'?: string }>(`annotations(${normalizeGuid(id)})?$select=documentbody`);
    return { text: r.documentbody ? base64ToUtf8(r.documentbody) : '', etag: r['@odata.etag'] };
  },

  async saveAttachment(client: DataverseClient, id: string, text: string, etag?: string): Promise<string | undefined> {
    await client.request({ method: 'PATCH', path: `annotations(${normalizeGuid(id)})`, body: { documentbody: utf8ToBase64(text), filesize: new TextEncoder().encode(text).length }, headers: { 'If-Match': etag ?? '*' }, operation: 'Save web file content' });
    return (await PortalService.attachmentText(client, id)).etag;
  },

  // ---------------- portal URL and cache ----------------

  /** Power Pages sites with their URL (table `powerpagesite`; absent in older environments). */
  async sites(client: DataverseClient): Promise<{ id: string; name: string; url: string }[]> {
    try {
      const r = await client.get<{ value: any[] }>('powerpagesites?$select=powerpagesiteid,name,websiteurl&$orderby=name');
      return (r.value ?? []).filter((s) => s.websiteurl).map((s) => ({ id: String(s.powerpagesiteid).toLowerCase(), name: s.name ?? '', url: String(s.websiteurl) }));
    } catch {
      return [];
    }
  },
};

// ---------------- cache purge ----------------

export interface PurgeForm { action: string; method: 'POST'; fields: Record<string, string>; button: string }

export function portalOrigin(input: string): string {
  const t = input.trim();
  if (!t) throw new Error('Enter the portal URL, e.g. https://contoso.powerappsportals.com');
  const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
  if (u.protocol !== 'https:') throw new Error('The portal URL must use https.');
  return u.origin;
}

export const aboutUrl = (origin: string) => `${origin}/_services/about`;

/**
 * Find the "Clear cache / Clear config" form on the portal's /_services/about page and describe the request that
 * the browser would send when the button is pressed (all hidden fields — including the anti-forgery token — plus
 * the button itself). Pure, so it is unit tested.
 */
export function parsePurgeForm(html: string, pageUrl: string): PurgeForm | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const wants = /clear\s*(server[- ]side\s*)?(cache|config)|purge\s*cache|refresh\s*cache|invalidate/i;
  for (const form of Array.from(doc.querySelectorAll('form'))) {
    const buttons = Array.from(form.querySelectorAll<HTMLElement>('button, input[type=submit], input[type=button], a'));
    const btn = buttons.find((b) => wants.test(((b as HTMLInputElement).value || b.textContent || '').trim()) || wants.test(b.getAttribute('name') ?? '') || wants.test(b.id));
    if (!btn) continue;
    const fields: Record<string, string> = {};
    for (const input of Array.from(form.querySelectorAll<HTMLInputElement>('input[name], select[name], textarea[name]'))) {
      const type = (input.type || '').toLowerCase();
      if (['submit', 'button', 'image', 'reset', 'file'].includes(type)) continue;
      if ((type === 'checkbox' || type === 'radio') && !input.checked && !input.hasAttribute('checked')) continue;
      fields[input.name] = input.value ?? '';
    }
    const bname = btn.getAttribute('name');
    if (bname) fields[bname] = (btn as HTMLInputElement).value ?? '';
    const action = new URL(form.getAttribute('action') || pageUrl, pageUrl).toString();
    return { action, method: 'POST', fields, button: ((btn as HTMLInputElement).value || btn.textContent || 'Clear cache').trim() };
  }
  return null;
}

export interface PurgeResult { ok: boolean; message: string; steps: string[]; needsManual?: boolean }

/** True when the fetched page is the portal's sign-in page instead of the about page. */
export function looksLikeSignIn(html: string, finalUrl: string): boolean {
  return /\/(signin|login|account\/login|\.auth\/login)/i.test(finalUrl) || (/<input[^>]+type=["']?password/i.test(html) && !/_services\/about|Portal Actions|Clear cache/i.test(html));
}

export const PortalCacheService = {
  /**
   * Clear the portal's server-side cache the way the /_services/about page does. Needs host permission for the portal
   * origin (requested by the UI on click) and an administrator session in this browser.
   */
  async purge(portalUrl: string, fetcher: typeof fetch = fetch): Promise<PurgeResult> {
    const origin = portalOrigin(portalUrl);
    const steps: string[] = [];
    let page: Response;
    try {
      page = await fetcher(aboutUrl(origin), { credentials: 'include', redirect: 'follow', cache: 'no-store' });
    } catch (e) {
      return { ok: false, needsManual: true, steps, message: `Could not reach ${aboutUrl(origin)} (${(e as Error).message}). Allow PPSC to access this site when asked, or use “Open portal admin page” and press Clear cache there.` };
    }
    steps.push(`GET /_services/about → ${page.status}`);
    const html = await page.text();
    if (looksLikeSignIn(html, page.url)) return { ok: false, needsManual: true, steps, message: 'You are not signed in to the portal as an administrator in this browser. Sign in with an administrator web role, then try again.' };
    if (page.status === 403 || page.status === 401) return { ok: false, needsManual: true, steps, message: 'The portal refused access to /_services/about — your portal account needs the Administrators web role.' };
    const form = parsePurgeForm(html, page.url || aboutUrl(origin));
    if (!form) return { ok: false, needsManual: true, steps, message: 'The portal’s about page does not contain a “Clear cache” action (the page layout may differ on this portal version). Open the page and use the button there.' };
    if (new URL(form.action).origin !== origin) return { ok: false, needsManual: true, steps, message: 'The clear-cache form posts to another site; refusing to submit it automatically.' };
    const res = await fetcher(form.action, { method: 'POST', credentials: 'include', redirect: 'follow', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form.fields).toString() });
    steps.push(`POST ${new URL(form.action).pathname} (“${form.button}”) → ${res.status}`);
    if (res.status >= 400) return { ok: false, steps, message: `The portal answered ${res.status} to “${form.button}”.` };
    return { ok: true, steps, message: `“${form.button}” was sent. The portal reloads its configuration in the background; new content is usually visible within a minute.` };
  },
};


// ---------------- enhanced data model ----------------

export const ENHANCED_WEBFILE: PortalComponentDef = {
  key: 'webfile', label: 'Web files (CSS / JS)', table: 'powerpagecomponent', hasWebsite: true, fields: [], attachment: true, extra: ['partialurl'],
  description: 'Web file content is stored in the file column of the component. CSS, JS and text files open in the editor; other types are listed only.',
};

const typeCache = new Map<string, number>();

/** The `componenttype` value whose label is `label` (e.g. "Web File"); falls back to the documented value. */
export async function enhancedComponentType(client: DataverseClient, label: string, fallback: number): Promise<number> {
  const key = `${client.env.id}|${label}`;
  if (typeCache.has(key)) return typeCache.get(key)!;
  let v = fallback;
  try {
    const r = await client.get<{ OptionSet?: { Options?: { Value: number; Label?: { UserLocalizedLabel?: { Label?: string }; LocalizedLabels?: { Label: string }[] } }[] } }>(
      `EntityDefinitions(LogicalName='powerpagecomponent')/Attributes(LogicalName='powerpagecomponenttype')/Microsoft.Dynamics.CRM.PicklistAttributeMetadata?$select=LogicalName&$expand=OptionSet($select=Options)`,
    );
    const hit = (r.OptionSet?.Options ?? []).find((o) => (o.Label?.UserLocalizedLabel?.Label ?? o.Label?.LocalizedLabels?.[0]?.Label ?? '').toLowerCase() === label.toLowerCase());
    if (hit) v = hit.Value;
  } catch {
    /* keep the documented value */
  }
  typeCache.set(key, v);
  return v;
}

export function parseComponentContent(content: unknown): Record<string, any> {
  try {
    return typeof content === 'string' && content ? JSON.parse(content) : {};
  } catch {
    return {};
  }
}

async function listEnhancedWebFiles(client: DataverseClient, siteId: string | undefined, search: string): Promise<PortalRecord[]> {
  const type = await enhancedComponentType(client, 'Web File', 3);
  const filters = [`powerpagecomponenttype eq ${type}`];
  if (siteId) filters.push(`_powerpagesiteid_value eq ${normalizeGuid(siteId)}`);
  if (search.trim()) filters.push(`contains(name,${odataString(search.trim())})`);
  const rows = await client.getAll<Record<string, any>>(`powerpagecomponents?$select=powerpagecomponentid,name,content,filecontent_name,modifiedon&$filter=${encodeURIComponent(filters.join(' and '))}&$orderby=name`, { pageSize: 500, maxRecords: LIST_LIMIT });
  return rows.map((r) => {
    const partial = parseComponentContent(r.content).partialurl;
    return { id: String(r.powerpagecomponentid).toLowerCase(), name: r.name ?? '(unnamed)', values: r, modifiedOn: r.modifiedon, model: 'enhanced' as const, extra: partial ? [{ label: 'partialurl', value: String(partial) }] : [] };
  });
}
