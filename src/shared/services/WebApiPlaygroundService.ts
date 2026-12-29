import type { DataverseClient } from '../dataverse/DataverseClient';
import { hasHeader, headerValue } from '../dataverse/DataverseClient';
import type { ApiRequestDefinition, KeyValue } from '../types/collections';
import type { DataverseEnvironment } from '../types/environment';
import type { DataverseResponse } from '../types/dataverse';
import { webApiRoot } from '../utils/url';
import { encodeQueryText, splitUrl } from './PostmanService';

export interface ODataOptions {
  select?: string;
  filter?: string;
  expand?: string;
  orderby?: string;
  top?: string;
  count?: boolean;
}

/** Built-in variables available in every request: {{baseUrl}}, {{webapiurl}}, {{apiVersion}}. */
export function builtInVariables(env: DataverseEnvironment): Record<string, string> {
  return {
    baseUrl: env.url,
    envUrl: env.url,
    url: env.url,
    webapiurl: webApiRoot(env.url, env.apiVersion),
    apiVersion: env.apiVersion,
    version: env.apiVersion.replace(/^v/, ''),
  };
}

/** Replaces {{name}}. A variable may use other variables (Postman's webapiurl is {{url}}/api/data/v{{version}}/). */
export function substitute(text: string, vars: Record<string, string>, unresolved?: Set<string>, depth = 0): string {
  return text.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (m, name: string) => {
    if (name in vars && depth < 5) return substitute(vars[name], vars, unresolved, depth + 1);
    unresolved?.add(name);
    return m;
  });
}

export function variablesMap(env: DataverseEnvironment, ...lists: (KeyValue[] | undefined)[]): Record<string, string> {
  const out = builtInVariables(env);
  for (const list of lists) for (const v of list ?? []) {
    // Imported collections often declare url or webapiurl without a value; that must not hide the built-in one.
    if (v.enabled && v.key && (v.value || !(v.key in out))) out[v.key] = v.value;
  }
  return out;
}

/**
 * Encode an OData query option value but keep characters that are legal and
 * meaningful in OData query syntax readable ($ = , ; ( ) ' / : @), so nested
 * $expand options like ($select=a,b) are not shown as %24select%3D.
 * Space, &, #, + and % stay encoded.
 */
export function encodeQueryValue(v: string): string {
  return encodeURIComponent(v).replace(/%(24|3D|2C|3B|2F|3A|40)/gi, (m) => decodeURIComponent(m));
}

export function buildQueryString(query: KeyValue[], vars: Record<string, string>, unresolved?: Set<string>): string {
  const parts = query
    .filter((q) => q.enabled && q.key)
    .map((q) => `${encodeURIComponent(substitute(q.key, vars, unresolved)).replace(/%24/g, '$').replace(/%40/g, '@')}=${encodeQueryValue(substitute(q.value, vars, unresolved))}`);
  return parts.join('&');
}

/** The request's URL as shown in the URL box: always with its enabled query parameters. */
export function fullRequestUrl(req: Pick<ApiRequestDefinition, 'url' | 'query'>): string {
  const q = req.query.filter((x) => x.enabled && x.key).map((x) => `${x.key}=${encodeQueryText(x.value)}`).join('&');
  return q ? `${req.url}${req.url.includes('?') ? '&' : '?'}${q}` : req.url;
}

/** Splits what was typed in the URL box into address and query parameters. Switched-off parameters are kept. */
export function parseRequestUrl(text: string, current: KeyValue[]): Pick<ApiRequestDefinition, 'url' | 'query'> {
  const off = current.filter((x) => !x.enabled);
  const { base, query } = splitUrl(text);
  // A variable that holds a whole piece of the query (accounts?{{options}}) only works inside the URL text.
  if (query.some((x) => !x.value && x.key.includes('{{'))) return { url: text, query: off };
  return { url: base, query: [...query.map((x) => ({ ...x, description: current.find((c) => c.enabled && c.key === x.key)?.description })), ...off] };
}

/** Saved requests, examples and history may hold the query in the URL text or as parameters; the editor shows both the same way. */
export function normalizeRequest(req: ApiRequestDefinition): ApiRequestDefinition {
  return req.url.includes('?') ? { ...req, ...parseRequestUrl(fullRequestUrl(req), req.query) } : req;
}

/** Resolve the final URL that will be sent (absolute). */
export function resolveRequestUrl(req: ApiRequestDefinition, env: DataverseEnvironment, vars: Record<string, string>, unresolved?: Set<string>): string {
  let url = substitute(req.url.trim(), vars, unresolved);
  if (!/^https?:\/\//i.test(url)) {
    url = url.startsWith('/') ? `${env.url}${url}` : `${webApiRoot(env.url, env.apiVersion)}${url}`;
  }
  const qs = buildQueryString(req.query, vars, unresolved);
  if (qs) url += (url.includes('?') ? '&' : '?') + qs;
  return url;
}

/** Turn the OData builder fields into query entries ($select, $filter, ...). */
export function odataToQuery(o: ODataOptions): KeyValue[] {
  const mk = (key: string, value: string): KeyValue => ({ id: key, key, value, enabled: true });
  const out: KeyValue[] = [];
  if (o.select) out.push(mk('$select', o.select));
  if (o.filter) out.push(mk('$filter', o.filter));
  if (o.expand) out.push(mk('$expand', o.expand));
  if (o.orderby) out.push(mk('$orderby', o.orderby));
  if (o.top) out.push(mk('$top', o.top));
  if (o.count) out.push(mk('$count', 'true'));
  return out;
}

export const PLAYGROUND_EXAMPLES: { group: string; name: string; method: ApiRequestDefinition['method']; url: string; body?: string; bodyMode?: ApiRequestDefinition['bodyMode']; description: string }[] = [
  { group: 'Basics', name: 'WhoAmI', method: 'GET', url: 'WhoAmI', description: 'Returns the calling user, business unit and organization ids.' },
  { group: 'Basics', name: 'Top 10 accounts', method: 'GET', url: 'accounts?$select=name,accountnumber,_primarycontactid_value&$top=10&$orderby=name', description: 'Retrieve multiple with $select/$orderby/$top.' },
  { group: 'Basics', name: 'Filter contacts', method: 'GET', url: "contacts?$select=fullname,emailaddress1&$filter=contains(fullname,'a') and statecode eq 0&$count=true", description: 'OData $filter with $count.' },
  { group: 'Basics', name: 'Expand lookup', method: 'GET', url: 'accounts?$select=name&$expand=primarycontactid($select=fullname,emailaddress1)&$top=5', description: 'Single-valued navigation $expand.' },
  { group: 'Write', name: 'Create account', method: 'POST', url: 'accounts', body: '{\n  "name": "PPSC sample account"\n}', description: 'Create a record. Returns OData-EntityId header.' },
  { group: 'Write', name: 'Update account', method: 'PATCH', url: 'accounts(00000000-0000-0000-0000-000000000000)', body: '{\n  "telephone1": "555-0100"\n}', description: 'Update — add If-Match: * to avoid upsert.' },
  { group: 'Write', name: 'Upload document (file column)', method: 'PATCH', url: 'accounts(00000000-0000-0000-0000-000000000000)/new_document', bodyMode: 'file', description: 'Uploads a file to a file or image column. Replace the table, record id and column logical name, then choose the file on the Body tab.' },
  { group: 'Write', name: 'Delete account', method: 'DELETE', url: 'accounts(00000000-0000-0000-0000-000000000000)', description: 'Delete a record (PPSC asks for confirmation).' },
  { group: 'Write', name: 'Associate (N:N)', method: 'POST', url: 'accounts(00000000-0000-0000-0000-000000000000)/contact_customer_accounts/$ref', body: '{\n  "@odata.id": "{{webapiurl}}contacts(00000000-0000-0000-0000-000000000000)"\n}', description: 'Associate records via a collection-valued navigation property.' },
  { group: 'Metadata', name: 'Table definitions', method: 'GET', url: 'EntityDefinitions?$select=LogicalName,EntitySetName,PrimaryIdAttribute&$filter=IsCustomEntity eq true', description: 'Custom tables.' },
  { group: 'Metadata', name: 'Columns of account', method: 'GET', url: "EntityDefinitions(LogicalName='account')/Attributes?$select=LogicalName,AttributeType,RequiredLevel", description: 'Column metadata.' },
  { group: 'Metadata', name: 'Global choices', method: 'GET', url: 'GlobalOptionSetDefinitions?$select=Name', description: 'Global option sets.' },
  { group: 'Metadata', name: '$metadata (CSDL)', method: 'GET', url: '$metadata', description: 'Full CSDL document (large).' },
  { group: 'Functions', name: 'RetrieveVersion', method: 'GET', url: 'RetrieveVersion()', description: 'Server version.' },
  { group: 'Functions', name: 'Provisioned languages', method: 'GET', url: 'RetrieveProvisionedLanguages()', description: 'Installed language packs.' },
  { group: 'Functions', name: 'FetchXML query', method: 'GET', url: `accounts?fetchXml=${encodeURIComponent('<fetch top="5"><entity name="account"><attribute name="name"/></entity></fetch>')}`, description: 'FetchXML via the fetchXml query parameter.' },
];

const CHUNK = 4 * 1024 * 1024;
/** Above this size a file goes in parts. The browser also limits how much one message inside an extension can carry. */
const SINGLE_LIMIT = 16 * 1024 * 1024;

const readBase64 = (b: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
  r.onerror = () => reject(r.error ?? new Error('The file could not be read.'));
  r.readAsDataURL(b);
});

type UploadRequest = { method: ApiRequestDefinition['method']; path: string; headers: Record<string, string>; identity?: ApiRequestDefinition['identity']; signal?: AbortSignal };

/**
 * Sends a file as the request body. PATCH on a file or image column goes in one request, or in parts when the file is
 * large or its name is not plain ASCII: a header cannot carry such a name (for example Arabic), the URL of a transfer in parts can.
 */
async function sendFile(client: DataverseClient, req: UploadRequest, file: File, onProgress?: (percent: number) => void): Promise<DataverseResponse<unknown>> {
  const given = headerValue(req.headers, 'x-ms-file-name');
  const name = given ?? file.name;
  const ascii = /^[\x20-\x7e]*$/.test(name);
  const common = { method: req.method, identity: req.identity, signal: req.signal, isWrite: true, noRetry: true, timeoutMs: 300_000, operation: `Playground ${req.method} file` };
  if (!ascii && req.method !== 'PATCH') throw new Error('A file name with characters outside English letters can only be sent with PATCH. Rename the file or use PATCH.');
  const type: Record<string, string> = hasHeader(req.headers, 'content-type') ? {} : { 'Content-Type': 'application/octet-stream' };
  if (req.method !== 'PATCH' || (ascii && file.size <= SINGLE_LIMIT)) {
    if (file.size > 32 * 1024 * 1024) throw new Error('Files over 32 MB can only be sent with PATCH to a file column.');
    return client.request({ ...common, path: req.path, headers: { ...req.headers, ...type, ...(given ? {} : { 'x-ms-file-name': name }) }, bodyBase64: await readBase64(file) });
  }
  const plain = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !/^(x-ms-file-name|x-ms-transfer-mode|content-range|content-type)$/i.test(k)));
  const nameInUrl = (url: string) => `${url}${url.includes('?') ? '&' : '?'}x-ms-file-name=${encodeURIComponent(name)}`;
  const start = await client.request({ ...common, path: nameInUrl(req.path), headers: { ...plain, 'x-ms-transfer-mode': 'chunked' } });
  const session = headerValue(start.headers, 'location');
  if (!session) throw new Error('Dataverse did not start an upload in parts. Check that the URL ends with the logical name of a file column, for example accounts(<id>)/new_document.');
  const size = Number(headerValue(start.headers, 'x-ms-chunk-size')) || CHUNK;
  let last: DataverseResponse<unknown> = start;
  for (let from = 0; from < file.size; from += size) {
    const to = Math.min(from + size, file.size);
    last = await client.request({
      ...common, path: ascii ? session : nameInUrl(session), bodyBase64: await readBase64(file.slice(from, to)),
      headers: { ...plain, 'Content-Type': 'application/octet-stream', 'Content-Range': `bytes ${from}-${to - 1}/${file.size}`, ...(ascii ? { 'x-ms-file-name': name } : {}) },
    });
    onProgress?.(Math.round((to / file.size) * 100));
  }
  return last;
}

export const WebApiPlaygroundService = {
  async send(client: DataverseClient, req: ApiRequestDefinition, vars: Record<string, string>, signal?: AbortSignal, upload: { file?: File | null; onProgress?: (percent: number) => void } = {}): Promise<{ response: DataverseResponse<unknown>; url: string; unresolved: string[] }> {
    const unresolved = new Set<string>();
    const url = resolveRequestUrl(req, client.env, vars, unresolved);
    const headers: Record<string, string> = {};
    for (const h of req.headers) if (h.enabled && h.key) headers[substitute(h.key, vars, unresolved)] = substitute(h.value, vars, unresolved);
    const asFile = req.bodyMode === 'file' && req.method !== 'GET' && req.method !== 'DELETE';
    const body = !asFile && req.bodyMode !== 'none' && req.method !== 'GET' && req.method !== 'DELETE' ? substitute(req.body, vars, unresolved) : undefined;
    if (unresolved.size) throw new Error(`Unresolved variables: ${Array.from(unresolved).map((v) => `{{${v}}}`).join(', ')}`);
    if (!headers.Prefer && !headers.prefer) headers.Prefer = 'odata.include-annotations="*"';
    if (asFile) {
      if (!upload.file) throw new Error('Choose the file to upload on the Body tab.');
      if (!upload.file.size) throw new Error('The chosen file is empty.');
      return { response: await sendFile(client, { method: req.method, path: url, headers, identity: req.identity, signal }, upload.file, upload.onProgress), url, unresolved: [] };
    }
    const response = await client.request({
      method: req.method,
      path: url,
      headers,
      rawBody: body,
      identity: req.identity,
      noRetry: req.method !== 'GET',
      signal,
      operation: `Playground ${req.method}`,
      isWrite: req.method !== 'GET',
    });
    return { response, url, unresolved: [] };
  },
};
