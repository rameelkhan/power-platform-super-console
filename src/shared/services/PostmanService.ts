import { z } from 'zod';
import type { ApiCollection, ApiFolder, ApiRequestDefinition, KeyValue } from '../types/collections';
import type { HttpMethod } from '../types/dataverse';
import { newId } from '../utils/guid';

const SUPPORTED_METHODS: HttpMethod[] = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'];
export const POSTMAN_V21_SCHEMA = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

const PostmanKV = z.object({ key: z.string().optional().nullable(), value: z.any().optional(), disabled: z.boolean().optional(), description: z.any().optional(), type: z.string().optional() }).passthrough();
const PostmanCollectionSchema = z
  .object({
    info: z.object({ name: z.string(), schema: z.string().optional(), description: z.any().optional(), _postman_id: z.string().optional() }).passthrough(),
    item: z.array(z.any()),
    variable: z.array(PostmanKV).optional(),
  })
  .passthrough();

export interface PostmanImportResult {
  collection: ApiCollection;
  warnings: string[];
}

function desc(d: unknown): string | undefined {
  if (!d) return undefined;
  if (typeof d === 'string') return d;
  if (typeof d === 'object' && d && 'content' in d) return String((d as { content: unknown }).content ?? '');
  return undefined;
}

function kv(list: any[] | undefined): KeyValue[] {
  return (list ?? [])
    .filter((x) => x && x.key)
    .map((x) => ({ id: newId(), key: String(x.key), value: x.value === undefined || x.value === null ? '' : String(x.value), enabled: !x.disabled, description: desc(x.description) }));
}

function decodeQueryText(v: string): string {
  try {
    return decodeURIComponent(v.replace(/\+/g, ' '));
  } catch {
    return v;
  }
}

/** The reverse of reading a query value: only what would change its meaning in a URL is encoded, so it stays readable. */
export const encodeQueryText = (v: string) => v.replace(/[%&#+]/g, encodeURIComponent);

/** Postman may leave out "raw" and only give the parts of the address. */
function urlFromParts(u: any): string {
  const join = (v: unknown, sep: string) => (Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : x?.value ?? '')).join(sep) : typeof v === 'string' ? v : '');
  const host = join(u.host, '.');
  const path = join(u.path, '/').replace(/^\//, '');
  const origin = `${u.protocol && host ? `${String(u.protocol).replace(/:?\/*$/, '')}://` : ''}${host}${u.port ? `:${u.port}` : ''}`;
  return origin && path ? `${origin.replace(/\/$/, '')}/${path}` : origin || path;
}

/** Split a raw URL into base + query entries (Postman v2.0 string URLs, or raw with query). */
export function splitUrl(raw: string): { base: string; query: KeyValue[] } {
  const idx = raw.indexOf('?');
  if (idx < 0) return { base: raw, query: [] };
  const base = raw.slice(0, idx);
  const query = raw
    .slice(idx + 1)
    .split('&')
    .filter(Boolean)
    .map((pair) => {
      const eq = pair.indexOf('=');
      const k = eq < 0 ? pair : pair.slice(0, eq);
      const v = eq < 0 ? '' : pair.slice(eq + 1);
      return { id: newId(), key: decodeQueryText(k), value: decodeQueryText(v), enabled: true };
    });
  return { base, query };
}

function importRequest(item: any, path: string, warnings: string[]): ApiRequestDefinition {
  const req = item.request ?? {};
  const name = item.name ?? 'Untitled request';
  const where = `${path}${name}`;
  const local: string[] = [];
  const extras: Record<string, unknown> = {};
  const reqObj = typeof req === 'string' ? { url: req, method: 'GET' } : req;

  let method = String(reqObj.method ?? 'GET').toUpperCase() as HttpMethod;
  if (!SUPPORTED_METHODS.includes(method)) {
    local.push(`Method ${method} is not supported by PPSC (Dataverse uses GET/POST/PATCH/PUT/DELETE). Imported as GET — review before sending.`);
    extras.originalMethod = method;
    method = 'GET';
  }

  let url = '';
  let query: KeyValue[] = [];
  if (typeof reqObj.url === 'string') {
    ({ base: url, query } = splitUrl(reqObj.url));
  } else if (reqObj.url && typeof reqObj.url === 'object') {
    const u = reqObj.url;
    const raw: string = u.raw || urlFromParts(u);
    url = splitUrl(raw).base;
    query = u.query?.length ? kv(u.query).map((q) => ({ ...q, value: decodeQueryText(q.value) })) : splitUrl(raw).query;
    if (u.variable?.length) {
      local.push('Path variables (:var) are not supported; they were kept in the URL text.');
      extras.urlVariables = u.variable;
    }
  }

  let body = '';
  let bodyMode: ApiRequestDefinition['bodyMode'] = 'none';
  let fileName: string | undefined;
  if (reqObj.body) {
    const b = reqObj.body;
    if (b.mode === 'raw') {
      body = b.raw ?? '';
      const lang = b.options?.raw?.language;
      bodyMode = lang && lang !== 'json' ? 'raw' : 'json';
    } else if (b.mode === 'file') {
      bodyMode = 'file';
      fileName = (typeof b.file === 'string' ? b.file : String(b.file?.src ?? '')).split(/[\\/]/).pop() || undefined;
      local.push('The file is not part of the collection: choose it on the Body tab before sending.');
      extras.body = b;
    } else if (b.mode) {
      local.push(`Body mode "${b.mode}" is not supported by PPSC; the body was preserved for export but is not sent.`);
      extras.body = b;
    }
  }
  if (reqObj.auth) {
    local.push('Request-level auth is not used — PPSC authenticates with your Dataverse session. Preserved for export.');
    extras.auth = reqObj.auth;
  }
  if (item.event?.length) {
    local.push('Pre-request/test scripts are never executed by PPSC. Preserved for export.');
    extras.event = item.event;
  }
  if (item.response?.length) {
    extras.response = item.response;
  }
  if (item.protocolProfileBehavior) extras.protocolProfileBehavior = item.protocolProfileBehavior;

  for (const w of local) warnings.push(`${where}: ${w}`);
  const now = new Date().toISOString();
  return {
    id: newId(),
    name,
    description: desc(reqObj.description) ?? desc(item.description),
    method,
    url,
    headers: kv(reqObj.header),
    query,
    body,
    bodyMode,
    fileName,
    postmanExtras: Object.keys(extras).length ? extras : undefined,
    warnings: local.length ? local : undefined,
    createdOn: now,
    modifiedOn: now,
  };
}

function importItems(items: any[], path: string, warnings: string[]): { folders: ApiFolder[]; requests: ApiRequestDefinition[] } {
  const folders: ApiFolder[] = [];
  const requests: ApiRequestDefinition[] = [];
  for (const item of items ?? []) {
    if (Array.isArray(item?.item)) {
      const sub = importItems(item.item, `${path}${item.name ?? 'Folder'}/`, warnings);
      if (item.auth || item.event?.length) warnings.push(`${path}${item.name}: folder-level auth/scripts are not supported and were ignored.`);
      folders.push({ id: newId(), name: item.name ?? 'Folder', description: desc(item.description), ...sub });
    } else if (item?.request !== undefined) {
      requests.push(importRequest(item, path, warnings));
    } else {
      warnings.push(`${path}${item?.name ?? '(unnamed)'}: unrecognised item skipped.`);
    }
  }
  return { folders, requests };
}

export function importPostmanCollection(json: string | unknown): PostmanImportResult {
  const data = typeof json === 'string' ? JSON.parse(json) : json;
  const parsed = PostmanCollectionSchema.safeParse(data);
  if (!parsed.success) {
    throw new Error(`Not a Postman collection: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  const c = parsed.data as any;
  const schema: string = c.info.schema ?? '';
  const version: ApiCollection['importedFrom'] = schema.includes('v2.0') ? 'postman-v2.0' : 'postman-v2.1';
  if (schema && !/v2\.[01]/.test(schema)) throw new Error(`Unsupported Postman schema "${schema}". Export as Collection v2.1.`);
  const warnings: string[] = [];
  const { folders, requests } = importItems(c.item, '', warnings);
  const extras: Record<string, unknown> = {};
  if (c.auth) {
    warnings.push('Collection-level auth is not used by PPSC (Dataverse session is used). Preserved for export.');
    extras.auth = c.auth;
  }
  if (c.event?.length) {
    warnings.push('Collection-level scripts are never executed by PPSC. Preserved for export.');
    extras.event = c.event;
  }
  const now = new Date().toISOString();
  return {
    collection: {
      id: newId(),
      name: c.info.name,
      description: desc(c.info.description),
      variables: kv(c.variable),
      folders,
      requests,
      importedFrom: version,
      importWarnings: warnings,
      postmanExtras: Object.keys(extras).length ? extras : undefined,
      createdOn: now,
      modifiedOn: now,
    },
    warnings,
  };
}

function exportKv(list: KeyValue[]) {
  return list.map((x) => ({ key: x.key, value: x.secret ? '' : x.value, ...(x.enabled ? {} : { disabled: true }), ...(x.description ? { description: x.description } : {}) }));
}

function exportRequest(r: ApiRequestDefinition): Record<string, unknown> {
  const extras = r.postmanExtras ?? {};
  const query = r.query.map((q) => ({ ...q, value: encodeQueryText(q.value) }));
  const enabledQuery = query.filter((q) => q.enabled);
  const raw = enabledQuery.length ? `${r.url}${r.url.includes('?') ? '&' : '?'}${enabledQuery.map((q) => `${q.key}=${q.value}`).join('&')}` : r.url;
  const request: Record<string, unknown> = {
    method: (extras.originalMethod as string) ?? r.method,
    header: exportKv(r.headers),
    url: { raw, ...(r.query.length ? { query: exportKv(query) } : {}), ...(extras.urlVariables ? { variable: extras.urlVariables } : {}) },
  };
  if (r.description) request.description = r.description;
  if (r.bodyMode === 'file') request.body = { mode: 'file', file: { src: r.fileName ?? '' } };
  else if (r.bodyMode !== 'none' && r.body) {
    request.body = { mode: 'raw', raw: r.body, options: { raw: { language: r.bodyMode === 'json' ? 'json' : 'text' } } };
  } else if (extras.body) request.body = extras.body;
  if (extras.auth) request.auth = extras.auth;
  const item: Record<string, unknown> = { name: r.name, request, response: extras.response ?? [] };
  if (extras.event) item.event = extras.event;
  if (extras.protocolProfileBehavior) item.protocolProfileBehavior = extras.protocolProfileBehavior;
  return item;
}

function exportFolder(f: ApiFolder): Record<string, unknown> {
  return {
    name: f.name,
    ...(f.description ? { description: f.description } : {}),
    item: [...f.folders.map(exportFolder), ...f.requests.map(exportRequest)],
  };
}

/** Export as Postman Collection v2.1 JSON. Secret variable values are blanked. */
export function exportPostmanCollection(c: ApiCollection): Record<string, unknown> {
  const out: Record<string, unknown> = {
    info: { _postman_id: c.id, name: c.name, ...(c.description ? { description: c.description } : {}), schema: POSTMAN_V21_SCHEMA },
    item: [...c.folders.map(exportFolder), ...c.requests.map(exportRequest)],
    variable: exportKv(c.variables),
  };
  if (c.postmanExtras?.auth) out.auth = c.postmanExtras.auth;
  if (c.postmanExtras?.event) out.event = c.postmanExtras.event;
  return out;
}
