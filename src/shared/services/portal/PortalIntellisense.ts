/**
 * IntelliSense knowledge for Power Pages code: Liquid, FetchXML inside Liquid, and the portal Web API (`/_api/…`).
 * Pure functions that return plain suggestions; the editor layer turns them into Monaco items. Table, column and record
 * names come from the environment through `PortalIntel`, so they are always the real ones.
 */

export type SuggestionKind = 'keyword' | 'function' | 'variable' | 'class' | 'field' | 'snippet' | 'value' | 'module';

export interface Suggestion {
  label: string;
  kind: SuggestionKind;
  detail?: string;
  documentation?: string;
  /** Text to insert when it differs from the label; `snippet` marks Monaco snippet syntax ($1, ${2:text}). */
  insertText?: string;
  snippet?: boolean;
  sortText?: string;
}

export interface IntelTable { name: string; set: string; display?: string }
export interface IntelColumn { name: string; type: string; display?: string; lookup?: boolean }
export type NameKind = 'snippet' | 'webtemplate' | 'sitesetting' | 'weblinkset' | 'sitemarker';

export interface PortalIntel {
  tables(): Promise<IntelTable[]>;
  columns(table: string): Promise<IntelColumn[]>;
  names(kind: NameKind): Promise<string[]>;
}

// ---------------- Liquid vocabulary ----------------

const T = (label: string, documentation: string, insertText?: string): Suggestion => ({ label, kind: 'keyword', detail: 'Liquid tag', documentation, insertText, snippet: !!insertText });

export const LIQUID_TAGS: Suggestion[] = [
  T('if', 'Run the block when the condition is true.', "if ${1:condition} %}\n  $0\n{% endif"),
  T('elsif', 'Another condition after if.'),
  T('else', 'Fallback branch.'),
  T('unless', 'Run the block when the condition is false.', "unless ${1:condition} %}\n  $0\n{% endunless"),
  T('case', 'Switch on a value.', "case ${1:variable} %}\n  {% when ${2:value} %}\n    $0\n{% endcase"),
  T('for', 'Loop over a collection.', "for ${1:item} in ${2:collection} %}\n  $0\n{% endfor"),
  T('assign', 'Create a variable.', "assign ${1:name} = ${2:value}"),
  T('capture', 'Capture rendered output into a variable.', "capture ${1:name} %}\n  $0\n{% endcapture"),
  T('include', 'Render another web template by name.', "include '${1:web template name}'"),
  T('extends', 'Use another web template as the layout.', "extends '${1:layout name}'"),
  T('block', 'Define an overridable block.', "block ${1:name} %}\n  $0\n{% endblock"),
  T('fetchxml', 'Run a FetchXML query; results are in the variable.', "fetchxml ${1:query} %}\n<fetch>\n  <entity name=\"${2:account}\">\n    <attribute name=\"${3:name}\" />\n  </entity>\n</fetch>\n{% endfetchxml"),
  T('entitylist', 'Render a list (table permissions apply).', "entitylist id: ${1:name}"),
  T('entityform', 'Render a basic form.', "entityform name: '${1:form name}'"),
  T('webform', 'Render an advanced form.', "webform name: '${1:form name}'"),
  T('editable', 'Make a snippet or page field editable inline.', "editable ${1:snippets['name']} type: 'html'"),
  T('chart', 'Render a chart.', "chart id: ${1:chart id} viewid: ${2:view id}"),
  T('powerbi', 'Embed a Power BI report.', "powerbi authentication_type:\"${1:AAD}\" path:\"${2:report url}\""),
  T('substitution', 'Render without output caching.', "substitution %}\n  $0\n{% endsubstitution"),
  T('codecomponent', 'Render a code component.', "codecomponent name: ${1:name}"),
  T('raw', 'Output without Liquid processing.', "raw %}\n  $0\n{% endraw"),
  T('comment', 'Not rendered.', "comment %}\n  $0\n{% endcomment"),
  T('tablerow', 'Loop and wrap in table cells.', "tablerow ${1:item} in ${2:collection} cols:${3:2} %}\n  $0\n{% endtablerow"),
  T('cycle', 'Alternate between values.', "cycle '${1:a}', '${2:b}'"),
  T('endif', 'Close if.'), T('endunless', 'Close unless.'), T('endcase', 'Close case.'), T('endfor', 'Close for.'),
  T('endcapture', 'Close capture.'), T('endblock', 'Close block.'), T('endfetchxml', 'Close fetchxml.'), T('endraw', 'Close raw.'),
  T('endcomment', 'Close comment.'), T('endsubstitution', 'Close substitution.'), T('when', 'A case branch.'), T('break', 'Leave the loop.'), T('continue', 'Skip to the next loop item.'),
];

const F = (label: string, documentation: string, insertText?: string): Suggestion => ({ label, kind: 'function', detail: 'Liquid filter', documentation, insertText, snippet: !!insertText });

export const LIQUID_FILTERS: Suggestion[] = [
  F('default', 'Value to use when empty.', "default: ${1:''}"), F('escape', 'HTML-encode.'), F('escape_once', 'HTML-encode once.'), F('strip_html', 'Remove HTML tags.'),
  F('truncate', 'Shorten text.', 'truncate: ${1:100}'), F('truncatewords', 'Shorten to a number of words.', 'truncatewords: ${1:20}'), F('upcase', 'UPPERCASE.'), F('downcase', 'lowercase.'), F('capitalize', 'Capitalize.'),
  F('append', 'Add text at the end.', "append: '${1:text}'"), F('prepend', 'Add text at the start.', "prepend: '${1:text}'"), F('replace', 'Replace text.', "replace: '${1:from}', '${2:to}'"), F('remove', 'Remove text.', "remove: '${1:text}'"),
  F('split', 'Split into an array.', "split: '${1:,}'"), F('join', 'Join an array.', "join: '${1:, }'"), F('first', 'First item.'), F('last', 'Last item.'), F('size', 'Length or item count.'), F('sort', 'Sort an array.'), F('reverse', 'Reverse an array.'), F('map', 'Pick a property from each item.', "map: '${1:property}'"),
  F('date', 'Format a date.', "date: '${1:yyyy-MM-dd}'"), F('date_to_iso8601', 'ISO 8601 date.'), F('plus', 'Add.', 'plus: ${1:1}'), F('minus', 'Subtract.', 'minus: ${1:1}'), F('times', 'Multiply.', 'times: ${1:2}'), F('divided_by', 'Divide.', 'divided_by: ${1:2}'), F('round', 'Round.'), F('ceil', 'Round up.'), F('floor', 'Round down.'),
  F('url_encode', 'URL-encode.'), F('url_escape', 'URL-escape.'), F('newline_to_br', 'Line breaks to <br>.'), F('markdown', 'Markdown to HTML.'), F('currency', 'Format as currency.'), F('money', 'Format a money value.'), F('batch', 'Group into batches.', 'batch: ${1:3}'),
  F('current_language', 'Current website language.'), F('liquid_filter', 'Apply a Liquid filter.'), F('where', 'Filter items by property.', "where: '${1:property}', ${2:value}"), F('group_by', 'Group by a property.', "group_by: '${1:property}'"),
];

const O = (label: string, documentation: string): Suggestion => ({ label, kind: 'variable', detail: 'Liquid object', documentation });

export const LIQUID_OBJECTS: Suggestion[] = [
  O('user', 'The signed-in portal user (contact). Null when anonymous.'), O('page', 'The current web page.'), O('request', 'The current request: url, path, params.'), O('website', 'The current website.'),
  O('params', 'Query string and form parameters.'), O('snippets', 'Content snippets by name: snippets["Name"].'), O('settings', 'Site settings by name: settings["Name"].'), O('weblinks', 'Web link sets by name.'),
  O('sitemarkers', 'Site markers by name: sitemarkers["Home"].url.'), O('entities', 'Records by table and id: entities.account[id].'), O('now', 'The current date and time.'), O('sitesettings', 'Site settings.'),
  O('forloop', 'Loop information: index, first, last, length.'), O('tablerowloop', 'Table-row loop information.'), O('language', 'Current language.'), O('website_languages', 'Languages of the website.'), O('searchindex', 'Portal search.'),
];

export const LIQUID_MEMBERS: Record<string, Suggestion[]> = {
  user: ['id', 'fullname', 'firstname', 'lastname', 'emailaddress1', 'roles', 'basic_roles', 'user_roles', 'contactid', 'parentcustomerid', 'telephone1'].map((m) => ({ label: m, kind: 'field' as const, detail: 'user' })),
  page: ['title', 'url', 'id', 'name', 'parent', 'children', 'breadcrumbs', 'languages', 'editable', 'description', 'summary', 'adx_copy', 'adx_summary'].map((m) => ({ label: m, kind: 'field' as const, detail: 'page' })),
  request: ['url', 'path', 'path_and_query', 'query', 'params', 'user_agent'].map((m) => ({ label: m, kind: 'field' as const, detail: 'request' })),
  website: ['id', 'name', 'languages', 'sign_in_url', 'sign_out_url', 'selected_language'].map((m) => ({ label: m, kind: 'field' as const, detail: 'website' })),
  forloop: ['index', 'index0', 'first', 'last', 'length', 'rindex', 'rindex0'].map((m) => ({ label: m, kind: 'field' as const, detail: 'forloop' })),
};

const DOCS = new Map<string, string>([...LIQUID_TAGS, ...LIQUID_FILTERS, ...LIQUID_OBJECTS].map((s) => [s.label, `**${s.detail}** — ${s.documentation ?? ''}`]));
/** Hover text for a word in a Liquid template, if it is Liquid vocabulary. */
export const hoverFor = (word: string): string | undefined => DOCS.get(word);

// ---------------- context detection ----------------

const inside = (text: string, open: string, close: string) => text.lastIndexOf(open) > text.lastIndexOf(close);

/** Which table the cursor is in, from the open `<entity>` / `<link-entity>` elements before it. */
export function currentFetchEntity(xmlBefore: string): { entity?: string; parent?: string } {
  const stack: string[] = [];
  for (const m of xmlBefore.matchAll(/<(link-entity|entity)\b([^>]*?)(\/?)>|<\/(link-entity|entity)>/g)) {
    if (m[4]) { stack.pop(); continue; }
    if (m[3]) continue;
    const name = /\bname\s*=\s*["']([^"']*)["']/.exec(m[2])?.[1];
    stack.push(name ?? '');
  }
  return { entity: stack[stack.length - 1] || undefined, parent: stack[stack.length - 2] || undefined };
}

const tableItems = (tables: IntelTable[]): Suggestion[] => tables.map((t) => ({ label: t.name, kind: 'class', detail: t.display ?? t.set, documentation: `Entity set: ${t.set}`, sortText: `0_${t.name}` }));
const columnItems = (cols: IntelColumn[]): Suggestion[] => cols.map((c) => ({ label: c.name, kind: 'field', detail: `${c.type}${c.display ? ` · ${c.display}` : ''}`, sortText: `0_${c.name}` }));

/** Suggestions inside FetchXML (a `{% fetchxml %}` block or a plain fetch document). */
export async function fetchXmlSuggestions(xmlBefore: string, intel?: PortalIntel): Promise<Suggestion[]> {
  if (!intel) return [];
  const tail = xmlBefore.slice(-400);
  if (/<(?:link-)?entity\b[^>]*\bname\s*=\s*["'][\w]*$/.test(tail)) return tableItems(await intel.tables());
  const cur = currentFetchEntity(xmlBefore);
  const attr = /<(?:attribute|order|condition|filter)\b[^>]*?\b(?:name|attribute)\s*=\s*["']([\w]*)$/.exec(tail);
  if (attr && cur.entity) return columnItems(await intel.columns(cur.entity));
  const link = /<link-entity\b[^>]*?\b(from|to)\s*=\s*["']([\w]*)$/.exec(tail);
  if (link) {
    // `from` is a column of the linked table, `to` a column of the one that contains it.
    const linkName = /<link-entity\b[^>]*\bname\s*=\s*["']([\w]+)["'][^>]*$/.exec(tail)?.[1];
    const table = link[1] === 'from' ? linkName : cur.entity;
    if (table) return columnItems(await intel.columns(table));
  }
  return [];
}

/** Suggestions for Liquid / HTML text before the cursor. */
export async function liquidSuggestions(before: string, intel?: PortalIntel): Promise<Suggestion[]> {
  if (!inside(before, '{%', '%}') && !inside(before, '{{', '}}') && inside(before, '{% fetchxml', '{% endfetchxml')) {
    return fetchXmlSuggestions(before.slice(before.lastIndexOf('{% fetchxml')), intel);
  }
  const names = async (kind: NameKind): Promise<Suggestion[]> => (intel ? (await intel.names(kind)).map((n) => ({ label: n, kind: 'value' as const, detail: kind, insertText: n })) : []);
  const line = before.slice(before.lastIndexOf('\n') + 1);
  if (/\bsnippets\s*\[\s*['"][^'"]*$/.test(line)) return names('snippet');
  if (/\bsettings\s*\[\s*['"][^'"]*$/.test(line)) return names('sitesetting');
  if (/\bweblinks\s*\[\s*['"][^'"]*$/.test(line)) return names('weblinkset');
  if (/\bsitemarkers\s*\[\s*['"][^'"]*$/.test(line)) return names('sitemarker');
  if (/\{%-?\s*(?:include|extends)\s+['"][^'"]*$/.test(line)) return names('webtemplate');
  const inTag = inside(before, '{%', '%}');
  const inOut = inside(before, '{{', '}}');
  if (!inTag && !inOut) return [];
  if (/\|\s*\w*$/.test(line)) return LIQUID_FILTERS;
  const member = /\b(\w+)\.(\w*)$/.exec(line);
  if (member && LIQUID_MEMBERS[member[1]]) return LIQUID_MEMBERS[member[1]];
  if (inTag && /\{%-?\s*\w*$/.test(line)) return LIQUID_TAGS;
  return [...LIQUID_OBJECTS, ...(inTag ? LIQUID_TAGS.filter((t) => /^(and|or|contains|in)$/.test(t.label)) : [])];
}

/** Suggestions for portal Web API URLs inside JavaScript: `/_api/<set>?$select=<columns>`. */
export async function webApiSuggestions(lineBefore: string, intel?: PortalIntel): Promise<Suggestion[]> {
  if (!intel) return [];
  if (/\/_api\/\w*$/.test(lineBefore)) {
    return (await intel.tables()).map((t) => ({ label: t.set, kind: 'class' as const, detail: `${t.name}${t.display ? ` · ${t.display}` : ''}`, sortText: `0_${t.set}` }));
  }
  const q = /\/_api\/(\w+)(?:\([^)]*\))?[^'"`]*?\$(select|orderby|filter|expand)=([^&'"`]*)$/.exec(lineBefore);
  if (!q) return [];
  const set = q[1];
  const table = (await intel.tables()).find((t) => t.set === set);
  if (!table) return [];
  const cols = await intel.columns(table.name);
  const out: Suggestion[] = columnItems(cols);
  // Lookup values are read and filtered as _name_value.
  for (const c of cols) if (c.lookup) out.push({ label: `_${c.name}_value`, kind: 'field', detail: `${c.display ?? c.name} (lookup value)`, sortText: `1_${c.name}` });
  return out;
}

// ---------------- typings for JavaScript ----------------

/** Ambient declarations for the Power Pages client API and jQuery (loose, so nothing valid is flagged). */
export const PORTAL_TYPINGS = `
interface PortalAjaxOptions {
  type?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' | string;
  url: string;
  data?: any;
  dataType?: string;
  contentType?: string;
  headers?: Record<string, string>;
  /** Called with the response body, status text and the XHR. For a create, the new record id is in xhr.getResponseHeader('entityid'). */
  success?: (data: any, textStatus: string, xhr: any) => void;
  error?: (xhr: any, textStatus: string, errorThrown: string) => void;
  [key: string]: any;
}
interface JQueryDeferredLike<T = any> { done(cb: (v: T) => void): JQueryDeferredLike<T>; fail(cb: (...a: any[]) => void): JQueryDeferredLike<T>; then(ok?: (v: T) => any, fail?: (...a: any[]) => any): JQueryDeferredLike<any>; always(cb: (...a: any[]) => void): JQueryDeferredLike<T>; resolve(v?: T): any; reject(...a: any[]): any; promise(): JQueryDeferredLike<T>; }
/** Portal Web API helper: adds the anti-forgery token and calls /_api/. Requires the Web API site settings and table permissions. */
declare namespace webapi { function safeAjax(options: PortalAjaxOptions): JQueryDeferredLike; }
/** Portal shell helpers. */
declare const shell: { getTokenDeferred(): JQueryDeferredLike<string>; ajaxSafePost(options: PortalAjaxOptions): JQueryDeferredLike; [key: string]: any };
/** Basic-form and advanced-form client validation (ASP.NET validators). */
declare var Page_Validators: any[];
declare var Page_IsValid: boolean;
declare function Page_ClientValidate(validationGroup?: string): boolean;
declare function ValidatorEnable(validator: any, enable: boolean): void;
declare function ValidatorValidate(validator: any, validationGroup?: string, event?: Event): void;
declare function ValidatorUpdateIsValid(): void;
declare function ValidatorOnLoad(): void;
declare function WebForm_DoPostBackWithOptions(options: any): void;
declare function entityFormClientValidate(): boolean;
interface JQuery { [method: string]: any }
interface JQueryStatic {
  (selector: string | Element | Document | Window | Function | JQuery, context?: any): JQuery;
  ajax(options: any): JQueryDeferredLike;
  get(url: string, data?: any, success?: any, dataType?: string): JQueryDeferredLike;
  post(url: string, data?: any, success?: any, dataType?: string): JQueryDeferredLike;
  getJSON(url: string, data?: any, success?: any): JQueryDeferredLike;
  Deferred<T = any>(): JQueryDeferredLike<T>;
  when(...deferreds: any[]): JQueryDeferredLike;
  each(collection: any, cb: (indexOrKey: any, value: any) => any): any;
  extend(...objects: any[]): any;
  isEmptyObject(o: any): boolean;
  map(arr: any, cb: (value: any, index: number) => any): any[];
  fn: any;
  [key: string]: any;
}
declare const $: JQueryStatic;
declare const jQuery: JQueryStatic;
`;
