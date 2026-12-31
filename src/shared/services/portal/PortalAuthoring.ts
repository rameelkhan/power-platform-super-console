import type { DataverseClient } from '../../dataverse/DataverseClient';
import { odataString } from '../../dataverse/DataverseClient';
import { base64ToBytes, base64ToUtf8, bytesToBase64, utf8ToBase64 } from '../../utils/encoding';
import { normalizeGuid } from '../../utils/guid';
import { MetadataService } from '../MetadataService';
import { RecordService } from '../RecordService';
import { resolveNavigation } from '../CloneService';
import { PortalService, enhancedComponentType, parseComponentContent, prefixed, type EditorModel, type PortalComponentDef, type PortalModel, type PortalRecord } from './PortalService';

/**
 * Creating, cloning, uploading and translating Power Pages content.
 *
 * Both data models are handled by substituting the prefix (adx_ / mspp_) and by checking the environment's metadata
 * before using a column, so a column that exists in only one model is simply skipped in the other.
 */

// ---------------- create specs ----------------

export interface CreateField {
  /** Column suffix without prefix. Use `alt` when the other model names it differently. */
  col: string;
  alt?: string[];
  label: string;
  kind: 'text' | 'choice' | 'lookup';
  required?: boolean;
  hint?: string;
  /** Lookup target table suffix (webpage, pagetemplate, publishingstate, websitelanguage). */
  lookup?: string;
  /** Pre-select the lookup row with this name (e.g. "Published"). */
  preferName?: string;
}

/** Components that can be created (not basic-form, advanced-form step or list startup scripts). */
export const CREATE_SPECS: Record<string, CreateField[]> = {
  webtemplate: [
    { col: 'name', label: 'Name', kind: 'text', required: true },
    { col: 'mimetype', label: 'MIME type', kind: 'text', hint: 'Optional, e.g. text/html. Leave empty for normal page templates.' },
  ],
  webpage: [
    { col: 'name', label: 'Name', kind: 'text', required: true },
    { col: 'partialurl', label: 'Partial URL', kind: 'text', required: true, hint: 'The last part of the address, e.g. contact-us' },
    { col: 'parentpageid', label: 'Parent page', kind: 'lookup', lookup: 'webpage', hint: 'Leave empty only for a root page.' },
    { col: 'pagetemplateid', label: 'Page template', kind: 'lookup', lookup: 'pagetemplate', required: true },
    { col: 'publishingstateid', label: 'Publishing state', kind: 'lookup', lookup: 'publishingstate', required: true, preferName: 'Published' },
  ],
  webfile: [
    { col: 'name', label: 'Name', kind: 'text', required: true },
    { col: 'partialurl', label: 'Partial URL', kind: 'text', required: true, hint: 'File name as it appears in the address, e.g. site.css' },
    { col: 'parentpageid', label: 'Parent page', kind: 'lookup', lookup: 'webpage', required: true },
    { col: 'publishingstateid', label: 'Publishing state', kind: 'lookup', lookup: 'publishingstate', preferName: 'Published' },
  ],
  contentsnippet: [
    { col: 'name', label: 'Name', kind: 'text', required: true },
    { col: 'type', label: 'Type', kind: 'choice' },
    { col: 'contentsnippetlanguageid', label: 'Language', kind: 'lookup', lookup: 'websitelanguage', hint: 'Needed only for multi-language sites.' },
  ],
  sitesetting: [
    { col: 'name', label: 'Name', kind: 'text', required: true },
    { col: 'value', label: 'Value', kind: 'text' },
  ],
};

export const isCreatable = (key: string) => key in CREATE_SPECS;
/** Components that can be cloned under a new name. */
export const CLONEABLE = new Set(['webtemplate', 'contentsnippet', 'sitesetting']);

export interface LookupOption { id: string; name: string }

/**
 * Is this web page the root page of its translation group? Every language of a page is a web page of its own
 * (the content pages point to the root); the page pickers list only the root, as the Portal Management app does.
 * `isroot` decides; without it, a page that points to a master / root page is a localized copy.
 */
export function isRootPageContent(content: Record<string, any> | undefined): boolean {
  const c = content ?? {};
  const get = (k: string) => c[k] ?? c[`mspp_${k}`] ?? c[`adx_${k}`];
  const isroot = get('isroot');
  if (isroot !== undefined && isroot !== null && isroot !== '') return isroot === true || isroot === 1 || /^(true|1)$/i.test(String(isroot));
  return !get('masterwebpageid');
}

export interface PreparedCreate {
  fields: (CreateField & { actualCol: string; options?: { value: number; label: string }[]; lookupOptions?: LookupOption[] })[];
}

async function resolvedCol(client: DataverseClient, model: PortalModel, table: string, f: CreateField): Promise<string | undefined> {
  const have = new Set((await MetadataService.getAttributes(client, table)).map((a) => a.LogicalName));
  return [f.col, ...(f.alt ?? [])].map((c) => prefixed(model, c)).find((c) => have.has(c));
}

async function choiceOptions(client: DataverseClient, table: string, column: string): Promise<{ value: number; label: string }[]> {
  try {
    const r = await client.get<{ OptionSet?: { Options?: { Value: number; Label?: { UserLocalizedLabel?: { Label?: string }; LocalizedLabels?: { Label: string }[] } }[] } }>(
      `EntityDefinitions(LogicalName=${odataString(table)})/Attributes(LogicalName=${odataString(column)})/Microsoft.Dynamics.CRM.PicklistAttributeMetadata?$select=LogicalName&$expand=OptionSet($select=Options)`,
    );
    return (r.OptionSet?.Options ?? []).map((o) => ({ value: o.Value, label: o.Label?.UserLocalizedLabel?.Label ?? o.Label?.LocalizedLabels?.[0]?.Label ?? String(o.Value) }));
  } catch {
    return [];
  }
}

async function lookupOptions(client: DataverseClient, model: PortalModel, tableSuffix: string, websiteId: string | undefined): Promise<LookupOption[]> {
  const table = prefixed(model, tableSuffix);
  try {
    const set = await MetadataService.entitySetName(client, table);
    const attrs = new Set((await MetadataService.getAttributes(client, table)).map((a) => a.LogicalName));
    const name = prefixed(model, 'name');
    const conds: string[] = [];
    if (websiteId && attrs.has(prefixed(model, 'websiteid'))) conds.push(`_${prefixed(model, 'websiteid')}_value eq ${normalizeGuid(websiteId)}`);
    // Only the root web page of each translation group, not its localized copies.
    if (tableSuffix === 'webpage' && attrs.has(prefixed(model, 'isroot'))) conds.push(`${prefixed(model, 'isroot')} eq true`);
    const filters = conds.length ? `&$filter=${encodeURIComponent(conds.join(' and '))}` : '';
    const rows = await client.getAll<Record<string, any>>(`${set}?$select=${table}id,${name}${filters}&$orderby=${name}`, { pageSize: 500, maxRecords: 2000 });
    return rows.map((r) => ({ id: String(r[`${table}id`]).toLowerCase(), name: String(r[name] ?? '(unnamed)') }));
  } catch {
    return [];
  }
}

export const PortalAuthoring = {
  /** Resolve the create form for a component: which columns exist here, plus choice and lookup options. */
  async prepareCreate(client: DataverseClient, model: EditorModel, comp: PortalComponentDef, websiteId: string | undefined): Promise<PreparedCreate> {
    if (model === 'enhanced') return EnhancedWebFiles.prepare(client, websiteId);
    const table = prefixed(model, comp.table);
    const fields: PreparedCreate['fields'] = [];
    for (const f of CREATE_SPECS[comp.key] ?? []) {
      const actualCol = await resolvedCol(client, model, table, f);
      if (!actualCol) continue;
      const out: PreparedCreate['fields'][number] = { ...f, actualCol };
      if (f.kind === 'choice') out.options = await choiceOptions(client, table, actualCol);
      if (f.kind === 'lookup' && f.lookup) out.lookupOptions = await lookupOptions(client, model, f.lookup, websiteId);
      fields.push(out);
    }
    return { fields };
  },

  /** Create a record. `values` holds text/choice values and lookup ids keyed by the resolved column. */
  async create(client: DataverseClient, model: EditorModel, comp: PortalComponentDef, websiteId: string | undefined, spec: PreparedCreate, values: Record<string, string>): Promise<string> {
    if (model === 'enhanced') return EnhancedWebFiles.create(client, websiteId, values);
    const table = prefixed(model, comp.table);
    const set = await MetadataService.entitySetName(client, table);
    const rels = await MetadataService.getManyToOne(client, table);
    const body: Record<string, unknown> = {};
    for (const f of spec.fields) {
      const v = (values[f.actualCol] ?? '').trim();
      if (!v) {
        if (f.required) throw new Error(`${f.label} is required.`);
        continue;
      }
      if (f.kind === 'lookup') {
        const targetTable = prefixed(model, f.lookup!);
        const nav = resolveNavigation(f.actualCol, targetTable, rels);
        if (!nav) throw new Error(`Cannot find the relationship for ${f.label}.`);
        body[`${nav}@odata.bind`] = `/${await MetadataService.entitySetName(client, targetTable)}(${normalizeGuid(v)})`;
      } else if (f.kind === 'choice') body[f.actualCol] = Number(v);
      else body[f.actualCol] = v;
    }
    if (comp.hasWebsite && websiteId) {
      const websiteTable = prefixed(model, 'website');
      const nav = resolveNavigation(prefixed(model, 'websiteid'), websiteTable, rels);
      if (!nav) throw new Error('Cannot find the website relationship for this component.');
      body[`${nav}@odata.bind`] = `/${await MetadataService.entitySetName(client, websiteTable)}(${normalizeGuid(websiteId)})`;
    }
    return client.create(set, body, { operation: `Create ${comp.label}` });
  },

  /** Copy a record under a new name, keeping every other writable value (lookups included). */
  async clone(client: DataverseClient, model: PortalModel, comp: PortalComponentDef, sourceId: string, newName: string): Promise<string> {
    const name = newName.trim();
    if (!name) throw new Error('Enter a name for the copy.');
    const table = prefixed(model, comp.table);
    const set = await MetadataService.entitySetName(client, table);
    const attrs = await MetadataService.getAttributes(client, table);
    const rels = await MetadataService.getManyToOne(client, table);
    const SKIP = /^(createdon|createdby|createdonbehalfby|modifiedon|modifiedby|modifiedonbehalfby|versionnumber|ownerid|owninguser|owningteam|owningbusinessunit|statecode|statuscode|importsequencenumber|overriddencreatedon|timezoneruleversionnumber|utcconversiontimezonecode|organizationid)/;
    const copyable = attrs.filter((a) => a.IsValidForCreate && !a.IsPrimaryId && !a.AttributeOf && !a.IsLogical && !SKIP.test(a.LogicalName) && !/^(Virtual|ManagedProperty|EntityName|Uniqueidentifier|Owner|Customer)$/.test(a.AttributeType));
    const plain = copyable.filter((a) => a.AttributeType !== 'Lookup');
    const lookups = copyable.filter((a) => a.AttributeType === 'Lookup');
    const select = [...plain.map((a) => a.LogicalName), ...lookups.map((a) => `_${a.LogicalName}_value`)];
    const src = await client.get<Record<string, any>>(`${set}(${normalizeGuid(sourceId)})?$select=${select.join(',')}`);
    const body: Record<string, unknown> = {};
    for (const a of plain) if (src[a.LogicalName] !== null && src[a.LogicalName] !== undefined) body[a.LogicalName] = src[a.LogicalName];
    for (const a of lookups) {
      const id = src[`_${a.LogicalName}_value`];
      if (!id) continue;
      const target = a.Targets?.[0];
      const nav = resolveNavigation(a.LogicalName, target, rels);
      if (!nav || !target) continue;
      body[`${nav}@odata.bind`] = `/${await MetadataService.entitySetName(client, target)}(${normalizeGuid(id)})`;
    }
    body[prefixed(model, 'name')] = name;
    return client.create(set, body, { operation: `Clone ${comp.label}` });
  },
};

// ---------------- web files ----------------

/** Only these are shown in the editor; every other file type is never rendered. */
export const RENDERABLE_EXT = /\.(css|js|txt)$/i;
export function isRenderableWebFile(filename: string | undefined, mimetype?: string): boolean {
  if (filename && RENDERABLE_EXT.test(filename)) return true;
  return !filename && /^(text\/(css|plain|javascript)|application\/(x-)?javascript)$/i.test(mimetype ?? '');
}

const MIME_BY_EXT: Record<string, string> = {
  css: 'text/css', js: 'application/javascript', txt: 'text/plain', json: 'application/json', html: 'text/html', htm: 'text/html', xml: 'application/xml', svg: 'image/svg+xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', pdf: 'application/pdf', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', eot: 'application/vnd.ms-fontobject', mp4: 'video/mp4', mp3: 'audio/mpeg', zip: 'application/zip',
};
export const mimeForFile = (filename: string, fallback?: string) => MIME_BY_EXT[filename.split('.').pop()?.toLowerCase() ?? ''] ?? (fallback || 'application/octet-stream');

export type WebFileStorage = 'attachment' | 'filecolumn';

export interface WebFileItem {
  /** annotation id (classic) or "column" (enhanced file column). */
  id: string;
  filename: string;
  mimetype: string;
  size: number;
  renderable: boolean;
  etag?: string;
}

export interface UploadFile { name: string; mimetype: string; base64: string; size: number }

/** Where a file-column web file lives: the enhanced data model's component row. */
const FILE_TABLE = 'powerpagecomponent';
const FILE_COL = 'filecontent';

export const WebFileService = {
  /**
   * adx_ and mspp_ (standard data model) keep a web file's content in a note (annotation) attached to the record.
   * The enhanced data model keeps it in the `filecontent` file column of the `powerpagecomponent` row.
   */
  async storage(_client: DataverseClient, model: EditorModel): Promise<WebFileStorage> {
    return model === 'enhanced' ? 'filecolumn' : 'attachment';
  },

  async items(client: DataverseClient, model: EditorModel, webFileId: string): Promise<{ storage: WebFileStorage; items: WebFileItem[] }> {
    const storage = await WebFileService.storage(client, model);
    if (storage === 'attachment') {
      const a = await PortalService.attachments(client, webFileId);
      return { storage, items: a.map((x) => ({ id: x.id, filename: x.filename, mimetype: x.mimetype, size: x.size, renderable: isRenderableWebFile(x.filename, x.mimetype), etag: x.etag })) };
    }
    const set = await MetadataService.entitySetName(client, FILE_TABLE);
    let name = '';
    const size = 0;
    try {
      // Only the file-name companion column is selected: asking for a column the table does not have fails the whole read.
      const r = await client.get<Record<string, any>>(`${set}(${normalizeGuid(webFileId)})?$select=${FILE_COL}_name`);
      name = r[`${FILE_COL}_name`] ?? '';
    } catch (e) {
      throw new Error(`Could not read the web file's content column: ${(e as Error).message}`);
    }
    // The size is not part of the record; it is known after the download.
    // No file stored yet: report no item, so the UI offers an upload.
    if (!name) return { storage, items: [] };
    return { storage, items: [{ id: 'column', filename: name, mimetype: mimeForFile(name), size, renderable: isRenderableWebFile(name) }] };
  },

  async readBase64(client: DataverseClient, _model: EditorModel, webFileId: string, item: WebFileItem): Promise<{ base64: string; etag?: string }> {
    if (item.id !== 'column') {
      const r = await client.get<{ documentbody?: string; '@odata.etag'?: string }>(`annotations(${normalizeGuid(item.id)})?$select=documentbody`);
      return { base64: r.documentbody ?? '', etag: r['@odata.etag'] };
    }
    const set = await MetadataService.entitySetName(client, FILE_TABLE);
    const res = await client.request({ method: 'GET', path: `${set}(${normalizeGuid(webFileId)})/${FILE_COL}/$value`, binaryResponse: true, operation: 'Download web file', timeoutMs: 300_000 });
    return { base64: res.bodyBase64 ?? '' };
  },

  async readText(client: DataverseClient, model: EditorModel, webFileId: string, item: WebFileItem): Promise<{ text: string; etag?: string }> {
    const r = await WebFileService.readBase64(client, model, webFileId, item);
    return { text: r.base64 ? base64ToUtf8(r.base64) : '', etag: r.etag };
  },

  /** Save edited text back to the stored file. */
  async saveText(client: DataverseClient, _model: EditorModel, webFileId: string, item: WebFileItem, text: string, etag?: string): Promise<string | undefined> {
    if (item.id !== 'column') return PortalService.saveAttachment(client, item.id, text, etag);
    await RecordService.uploadFile(client, FILE_TABLE, webFileId, FILE_COL, item.filename, utf8ToBase64(text));
    return undefined;
  },

  /** Put a chosen file into the web file: replaces the existing content, or stores the first one. */
  async upload(client: DataverseClient, model: EditorModel, webFileId: string, file: UploadFile, existing?: WebFileItem): Promise<void> {
    if (model === 'enhanced') {
      await RecordService.uploadFile(client, FILE_TABLE, webFileId, FILE_COL, file.name, file.base64);
      return;
    }
    if (existing && existing.id !== 'column') {
      await client.request({ method: 'PATCH', path: `annotations(${normalizeGuid(existing.id)})`, body: { filename: file.name, mimetype: file.mimetype, documentbody: file.base64, filesize: file.size }, headers: { 'If-Match': '*' }, operation: 'Replace web file content' });
      return;
    }
    const set = await MetadataService.entitySetName(client, prefixed(model, 'webfile'));
    await client.create('annotations', {
      subject: file.name,
      filename: file.name,
      mimetype: file.mimetype,
      documentbody: file.base64,
      isdocument: true,
      [`objectid_${prefixed(model, 'webfile')}@odata.bind`]: `/${set}(${normalizeGuid(webFileId)})`,
    }, { operation: 'Attach web file content' });
  },

  /** Create the web file record and upload its content; the new record is removed again if the upload fails. */
  async createWithFile(client: DataverseClient, model: EditorModel, comp: PortalComponentDef, websiteId: string | undefined, spec: PreparedCreate, values: Record<string, string>, file: UploadFile): Promise<string> {
    const id = model === 'enhanced' ? await EnhancedWebFiles.create(client, websiteId, values) : await PortalAuthoring.create(client, model, comp, websiteId, spec, values);
    try {
      await WebFileService.upload(client, model, id, file);
    } catch (e) {
      const set = await MetadataService.entitySetName(client, model === 'enhanced' ? FILE_TABLE : prefixed(model, 'webfile'));
      await client.delete(`${set}(${normalizeGuid(id)})`).catch(() => undefined);
      throw e;
    }
    return id;
  },
};

/** Creating a web file component in the enhanced data model. */
export const EnhancedWebFiles = {
  async options(client: DataverseClient, siteId: string | undefined, typeLabel: string, fallback: number): Promise<LookupOption[]> {
    const type = await enhancedComponentType(client, typeLabel, fallback);
    const f = [`powerpagecomponenttype eq ${type}`, ...(siteId ? [`_powerpagesiteid_value eq ${normalizeGuid(siteId)}`] : [])].join(' and ');
    const rows = await client.getAll<Record<string, any>>(`powerpagecomponents?$select=powerpagecomponentid,name,content&$filter=${encodeURIComponent(f)}&$orderby=name`, { pageSize: 500, maxRecords: 2000 });
    const keep = typeLabel === 'Web Page' ? rows.filter((r) => isRootPageContent(parseComponentContent(r.content))) : rows;
    return keep.map((r) => ({ id: String(r.powerpagecomponentid).toLowerCase(), name: String(r.name ?? '(unnamed)') }));
  },

  async prepare(client: DataverseClient, siteId: string | undefined): Promise<PreparedCreate> {
    const [pages, states] = await Promise.all([EnhancedWebFiles.options(client, siteId, 'Web Page', 2), EnhancedWebFiles.options(client, siteId, 'Publishing State', 1)]);
    return {
      fields: [
        { col: 'name', label: 'Name', kind: 'text', required: true, actualCol: 'name' },
        { col: 'partialurl', label: 'Partial URL', kind: 'text', required: true, hint: 'File name as it appears in the address, e.g. site.css', actualCol: 'partialurl' },
        { col: 'parentpageid', label: 'Parent page', kind: 'lookup', lookup: 'webpage', required: true, actualCol: 'parentpageid', lookupOptions: pages },
        { col: 'publishingstateid', label: 'Publishing state', kind: 'lookup', lookup: 'publishingstate', actualCol: 'publishingstateid', lookupOptions: states, preferName: 'Published' },
      ],
    };
  },

  async create(client: DataverseClient, siteId: string | undefined, values: Record<string, string>): Promise<string> {
    const name = (values.name ?? '').trim();
    const partialurl = (values.partialurl ?? '').trim();
    if (!name || !partialurl) throw new Error('Name and Partial URL are required.');
    if (!values.parentpageid) throw new Error('Parent page is required.');
    if (!siteId) throw new Error('Choose a site first.');
    const rels = await MetadataService.getManyToOne(client, FILE_TABLE);
    const nav = resolveNavigation('powerpagesiteid', 'powerpagesite', rels) ?? 'powerpagesiteid';
    const content: Record<string, string> = { partialurl, parentpageid: normalizeGuid(values.parentpageid) };
    if (values.publishingstateid) content.publishingstateid = normalizeGuid(values.publishingstateid);
    return client.create('powerpagecomponents', {
      name,
      powerpagecomponenttype: await enhancedComponentType(client, 'Web File', 3),
      content: JSON.stringify(content),
      [`${nav}@odata.bind`]: `/powerpagesites(${normalizeGuid(siteId)})`,
    }, { operation: 'Create web file' });
  },
};

export function bytesFromBase64(b64: string): Uint8Array {
  return base64ToBytes(b64);
}
export function base64FromBytes(b: Uint8Array): string {
  return bytesToBase64(b);
}

/** Read a browser File into the upload shape. */
export async function readUploadFile(f: File): Promise<UploadFile> {
  const bytes = new Uint8Array(await f.arrayBuffer());
  return { name: f.name, mimetype: mimeForFile(f.name, f.type), base64: bytesToBase64(bytes), size: bytes.length };
}

// ---------------- content snippet translation ----------------

export interface WebsiteLanguage { id: string; name: string; lcid?: number; code?: string }

/** Languages enabled on a website. Classic: website language → portal language. mspp_: the website language has the code itself. */
export async function websiteLanguages(client: DataverseClient, model: PortalModel, websiteId: string): Promise<WebsiteLanguage[]> {
  const wl = prefixed(model, 'websitelanguage');
  const wlSet = await MetadataService.entitySetName(client, wl);
  const wlAttrs = new Set((await MetadataService.getAttributes(client, wl)).map((a) => a.LogicalName));
  const link = prefixed(model, 'portallanguageid');
  const name = prefixed(model, 'name');
  const lcidCol = prefixed(model, 'lcid');
  const codeCol = prefixed(model, 'languagecode');
  const linked = wlAttrs.has(link);
  const sel = [`${wl}id`, ...[name, ...(linked ? [] : [lcidCol, codeCol])].filter((c) => wlAttrs.has(c)), ...(linked ? [`_${link}_value`] : [])].join(',');
  const rows = await client.getAll<Record<string, any>>(`${wlSet}?$select=${sel}&$filter=${encodeURIComponent(`_${prefixed(model, 'websiteid')}_value eq ${normalizeGuid(websiteId)}`)}`, { pageSize: 200, maxRecords: 500 });
  if (!linked) return rows.map((r) => ({ id: String(r[`${wl}id`]).toLowerCase(), name: String(r[name] ?? r[codeCol] ?? '(language)'), lcid: r[lcidCol] ? Number(r[lcidCol]) : undefined, code: r[codeCol] ?? undefined }));
  const pl = prefixed(model, 'portallanguage');
  const plSet = await MetadataService.entitySetName(client, pl);
  const plAttrs = new Set((await MetadataService.getAttributes(client, pl)).map((a) => a.LogicalName));
  const plSel = [`${pl}id`, ...(plAttrs.has(name) ? [name] : []), ...(plAttrs.has(lcidCol) ? [lcidCol] : []), ...(plAttrs.has(codeCol) ? [codeCol] : [])].join(',');
  const pls = await client.getAll<Record<string, any>>(`${plSet}?$select=${plSel}`, { pageSize: 500, maxRecords: 1000 });
  const byId = new Map(pls.map((p) => [String(p[`${pl}id`]).toLowerCase(), p]));
  return rows.map((r) => {
    const p = byId.get(String(r[`_${link}_value`] ?? '').toLowerCase());
    const lcid = p?.[lcidCol] !== undefined ? Number(p[lcidCol]) : undefined;
    return { id: String(r[`${wl}id`]).toLowerCase(), name: String(p?.[name] ?? r[name] ?? p?.[codeCol] ?? '(language)'), lcid, code: p?.[codeCol] };
  });
}

/** Name and code, so that two variants of one language can be told apart: "English (en-US)". */
export const languageLabel = (l: WebsiteLanguage) => (l.code && !l.name.toLowerCase().includes(l.code.toLowerCase()) ? `${l.name} (${l.code})` : l.name);

/** Records with the full label of their language. The names from Dataverse stay when the languages cannot be read. */
export async function labelLanguages(client: DataverseClient, model: PortalModel, websiteId: string, rows: PortalRecord[]): Promise<PortalRecord[]> {
  if (!rows.some((r) => r.languageId)) return rows;
  const known = new Map((await websiteLanguages(client, model, websiteId).catch(() => [])).map((l) => [l.id, l]));
  return rows.map((r) => {
    const l = r.languageId ? known.get(r.languageId) : undefined;
    return l ? { ...r, language: languageLabel(l), languageCode: l.code } : r;
  });
}

/** Translate plain text but leave Liquid tags / output ({{ … }}, {% … %}) untouched. */
export async function translateText(text: string, translate: (t: string) => Promise<string>): Promise<string> {
  const parts = text.split(/(\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\})/);
  const out: string[] = [];
  for (const part of parts) {
    if (!part.trim() || /^\{\{|^\{%/.test(part)) {
      out.push(part);
      continue;
    }
    const lead = /^\s*/.exec(part)![0];
    const trail = /\s*$/.exec(part)![0];
    out.push(lead + (await translate(part.trim())) + trail);
  }
  return out.join('');
}

/** Translate the text nodes of an HTML fragment; tags, attributes, scripts and styles are never changed. */
export async function translateHtml(html: string, translate: (t: string) => Promise<string>): Promise<string> {
  if (!/<[a-z!/][^>]*>/i.test(html)) return translateText(html, translate);
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const p = (n as Text).parentElement?.tagName;
    if (p === 'SCRIPT' || p === 'STYLE') continue;
    if ((n as Text).data.trim()) nodes.push(n as Text);
  }
  for (const n of nodes) n.data = await translateText(n.data, translate);
  return doc.body.innerHTML;
}

export const SnippetTranslation = {
  /** Find the snippet that already carries this name in the target language (so it is updated rather than duplicated). */
  async findExisting(client: DataverseClient, model: PortalModel, websiteId: string, name: string, languageId: string): Promise<string | undefined> {
    const t = prefixed(model, 'contentsnippet');
    const set = await MetadataService.entitySetName(client, t);
    const f = `_${prefixed(model, 'websiteid')}_value eq ${normalizeGuid(websiteId)} and ${prefixed(model, 'name')} eq ${odataString(name)} and _${prefixed(model, 'contentsnippetlanguageid')}_value eq ${normalizeGuid(languageId)}`;
    const r = await client.get<{ value: Record<string, any>[] }>(`${set}?$select=${t}id&$filter=${encodeURIComponent(f)}&$top=1`);
    return r.value[0] ? String(r.value[0][`${t}id`]).toLowerCase() : undefined;
  },

  /**
   * Save a translated snippet: same name, value in the target language, language set to the target.
   * Returns whether an existing translation was updated.
   */
  async save(client: DataverseClient, model: PortalModel, comp: PortalComponentDef, sourceId: string, websiteId: string, target: WebsiteLanguage, value: string): Promise<{ id: string; updated: boolean }> {
    const t = prefixed(model, 'contentsnippet');
    const set = await MetadataService.entitySetName(client, t);
    const source = await client.get<Record<string, any>>(`${set}(${normalizeGuid(sourceId)})?$select=${prefixed(model, 'name')}`);
    const name = String(source[prefixed(model, 'name')] ?? '');
    const existing = await SnippetTranslation.findExisting(client, model, websiteId, name, target.id);
    if (existing) {
      await client.request({ method: 'PATCH', path: `${set}(${existing})`, body: { [prefixed(model, 'value')]: value }, headers: { 'If-Match': '*' }, operation: 'Update translated snippet' });
      return { id: existing, updated: true };
    }
    // Clone keeps the type and every other detail; only the language and the value differ.
    const id = await PortalAuthoring.clone(client, model, comp, sourceId, name);
    const rels = await MetadataService.getManyToOne(client, t);
    const nav = resolveNavigation(prefixed(model, 'contentsnippetlanguageid'), prefixed(model, 'websitelanguage'), rels);
    if (!nav) throw new Error('Cannot find the language relationship on content snippets.');
    await client.request({
      method: 'PATCH',
      path: `${set}(${id})`,
      body: { [prefixed(model, 'value')]: value, [`${nav}@odata.bind`]: `/${await MetadataService.entitySetName(client, prefixed(model, 'websitelanguage'))}(${target.id})` },
      headers: { 'If-Match': '*' },
      operation: 'Set translated snippet language',
    });
    return { id, updated: false };
  },
};

// ---------------- presentable previews ----------------

export type PreviewKind = 'image' | 'video' | 'audio' | 'font' | 'pdf' | 'none';

/** What a non-text web file can be shown as (never edited, only replaced / downloaded). */
export function previewKind(filename?: string, mimetype?: string): PreviewKind {
  const ext = filename?.split('.').pop()?.toLowerCase() ?? '';
  const mime = (mimetype ?? '').toLowerCase();
  if (/^(png|jpe?g|gif|webp|bmp|svg|ico|avif|apng|cur)$/.test(ext) || mime.startsWith('image/')) return 'image';
  if (/^(mp4|webm|ogv|mov|m4v)$/.test(ext) || mime.startsWith('video/')) return 'video';
  if (/^(mp3|wav|ogg|oga|m4a|aac|flac)$/.test(ext) || mime.startsWith('audio/')) return 'audio';
  if (/^(woff2?|ttf|otf)$/.test(ext) || /font\/(woff2?|ttf|otf)/.test(mime)) return 'font';
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  return 'none';
}
