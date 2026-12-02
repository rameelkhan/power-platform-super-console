import type { DataverseClient } from '../dataverse/DataverseClient';
import type { ApiRequestDefinition, KeyValue } from '../types/collections';
import type { DataverseEnvironment } from '../types/environment';
import type { DataverseResponse } from '../types/dataverse';
import { webApiRoot } from '../utils/url';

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

export function substitute(text: string, vars: Record<string, string>, unresolved?: Set<string>): string {
  return text.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (m, name: string) => {
    if (name in vars) return vars[name];
    unresolved?.add(name);
    return m;
  });
}

export function variablesMap(env: DataverseEnvironment, ...lists: (KeyValue[] | undefined)[]): Record<string, string> {
  const out = builtInVariables(env);
  for (const list of lists) for (const v of list ?? []) if (v.enabled && v.key) out[v.key] = v.value;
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
    .map((q) => `${encodeURIComponent(substitute(q.key, vars, unresolved)).replace(/%24/g, '$')}=${encodeQueryValue(substitute(q.value, vars, unresolved))}`);
  return parts.join('&');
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

export const PLAYGROUND_EXAMPLES: { group: string; name: string; method: ApiRequestDefinition['method']; url: string; body?: string; description: string }[] = [
  { group: 'Basics', name: 'WhoAmI', method: 'GET', url: 'WhoAmI', description: 'Returns the calling user, business unit and organization ids.' },
  { group: 'Basics', name: 'Top 10 accounts', method: 'GET', url: 'accounts?$select=name,accountnumber,_primarycontactid_value&$top=10&$orderby=name', description: 'Retrieve multiple with $select/$orderby/$top.' },
  { group: 'Basics', name: 'Filter contacts', method: 'GET', url: "contacts?$select=fullname,emailaddress1&$filter=contains(fullname,'a') and statecode eq 0&$count=true", description: 'OData $filter with $count.' },
  { group: 'Basics', name: 'Expand lookup', method: 'GET', url: 'accounts?$select=name&$expand=primarycontactid($select=fullname,emailaddress1)&$top=5', description: 'Single-valued navigation $expand.' },
  { group: 'Write', name: 'Create account', method: 'POST', url: 'accounts', body: '{\n  "name": "PPSC sample account"\n}', description: 'Create a record. Returns OData-EntityId header.' },
  { group: 'Write', name: 'Update account', method: 'PATCH', url: 'accounts(00000000-0000-0000-0000-000000000000)', body: '{\n  "telephone1": "555-0100"\n}', description: 'Update — add If-Match: * to avoid upsert.' },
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

export const WebApiPlaygroundService = {
  async send(client: DataverseClient, req: ApiRequestDefinition, vars: Record<string, string>, signal?: AbortSignal): Promise<{ response: DataverseResponse<unknown>; url: string; unresolved: string[] }> {
    const unresolved = new Set<string>();
    const url = resolveRequestUrl(req, client.env, vars, unresolved);
    const headers: Record<string, string> = {};
    for (const h of req.headers) if (h.enabled && h.key) headers[substitute(h.key, vars, unresolved)] = substitute(h.value, vars, unresolved);
    const body = req.bodyMode !== 'none' && req.method !== 'GET' && req.method !== 'DELETE' ? substitute(req.body, vars, unresolved) : undefined;
    if (unresolved.size) throw new Error(`Unresolved variables: ${Array.from(unresolved).map((v) => `{{${v}}}`).join(', ')}`);
    if (!headers.Prefer && !headers.prefer) headers.Prefer = 'odata.include-annotations="*"';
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
