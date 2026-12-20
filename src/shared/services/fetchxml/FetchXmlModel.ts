/**
 * Pure FetchXML model: build, parse, validate, format. No Dataverse access.
 * Parsing never drops information silently: anything the visual model cannot
 * represent is reported in `unsupported`, and the UI keeps the raw XML.
 */
export const OPERATORS: { op: string; label: string; arity: 'none' | 'one' | 'many' | 'two' }[] = [
  { op: 'eq', label: 'equals', arity: 'one' }, { op: 'ne', label: 'does not equal', arity: 'one' },
  { op: 'gt', label: 'greater than', arity: 'one' }, { op: 'ge', label: 'greater or equal', arity: 'one' },
  { op: 'lt', label: 'less than', arity: 'one' }, { op: 'le', label: 'less or equal', arity: 'one' },
  { op: 'like', label: 'like', arity: 'one' }, { op: 'not-like', label: 'not like', arity: 'one' },
  { op: 'begins-with', label: 'begins with', arity: 'one' }, { op: 'ends-with', label: 'ends with', arity: 'one' },
  { op: 'in', label: 'in', arity: 'many' }, { op: 'not-in', label: 'not in', arity: 'many' },
  { op: 'between', label: 'between', arity: 'two' }, { op: 'not-between', label: 'not between', arity: 'two' },
  { op: 'null', label: 'is null', arity: 'none' }, { op: 'not-null', label: 'is not null', arity: 'none' },
  { op: 'today', label: 'today', arity: 'none' }, { op: 'yesterday', label: 'yesterday', arity: 'none' }, { op: 'tomorrow', label: 'tomorrow', arity: 'none' },
  { op: 'this-week', label: 'this week', arity: 'none' }, { op: 'last-week', label: 'last week', arity: 'none' }, { op: 'next-week', label: 'next week', arity: 'none' },
  { op: 'this-month', label: 'this month', arity: 'none' }, { op: 'last-month', label: 'last month', arity: 'none' }, { op: 'next-month', label: 'next month', arity: 'none' },
  { op: 'this-year', label: 'this year', arity: 'none' }, { op: 'last-year', label: 'last year', arity: 'none' }, { op: 'next-year', label: 'next year', arity: 'none' },
  { op: 'last-x-days', label: 'last X days', arity: 'one' }, { op: 'next-x-days', label: 'next X days', arity: 'one' },
  { op: 'last-x-weeks', label: 'last X weeks', arity: 'one' }, { op: 'next-x-weeks', label: 'next X weeks', arity: 'one' },
  { op: 'last-x-months', label: 'last X months', arity: 'one' }, { op: 'next-x-months', label: 'next X months', arity: 'one' },
  { op: 'last-x-years', label: 'last X years', arity: 'one' }, { op: 'next-x-years', label: 'next X years', arity: 'one' },
  { op: 'olderthan-x-days', label: 'older than X days', arity: 'one' }, { op: 'olderthan-x-months', label: 'older than X months', arity: 'one' },
  { op: 'on', label: 'on', arity: 'one' }, { op: 'on-or-before', label: 'on or before', arity: 'one' }, { op: 'on-or-after', label: 'on or after', arity: 'one' },
  { op: 'eq-userid', label: 'equals current user', arity: 'none' }, { op: 'ne-userid', label: 'not current user', arity: 'none' },
  { op: 'eq-businessid', label: 'equals current business unit', arity: 'none' },
  { op: 'contain-values', label: 'contains values', arity: 'many' }, { op: 'not-contain-values', label: 'does not contain values', arity: 'many' },
];
const OP_MAP = new Map(OPERATORS.map((o) => [o.op, o]));
export const AGGREGATES = ['count', 'countcolumn', 'sum', 'avg', 'min', 'max'] as const;
export const DATE_GROUPINGS = ['day', 'week', 'month', 'quarter', 'year', 'fiscal-period', 'fiscal-year'] as const;

export interface FxCondition { attribute: string; operator: string; value?: string; values?: string[]; entityname?: string }
export interface FxFilter { type: 'and' | 'or'; conditions: FxCondition[]; filters: FxFilter[] }
export interface FxAttribute { name: string; alias?: string; aggregate?: string; groupby?: boolean; dategrouping?: string; distinct?: boolean }
export interface FxOrder { attribute?: string; alias?: string; descending: boolean; /** Link-entity alias, to order by a joined column. */ entityname?: string }
export interface FxLink { name: string; from: string; to: string; alias?: string; linkType: 'inner' | 'outer'; allAttributes: boolean; attributes: FxAttribute[]; filter: FxFilter; orders: FxOrder[]; links: FxLink[] }
export interface FxModel {
  entity: string; distinct: boolean; aggregate: boolean; noLock: boolean; returnTotal: boolean;
  top?: number; count?: number; page?: number;
  allAttributes: boolean; attributes: FxAttribute[]; filter: FxFilter; orders: FxOrder[]; links: FxLink[];
}

export const emptyFilter = (type: 'and' | 'or' = 'and'): FxFilter => ({ type, conditions: [], filters: [] });
export const emptyModel = (entity = ''): FxModel => ({ entity, distinct: false, aggregate: false, noLock: false, returnTotal: false, allAttributes: false, attributes: [], filter: emptyFilter(), orders: [], links: [] });

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function attrXml(a: FxAttribute, pad: string): string {
  const p = [`name="${esc(a.name)}"`];
  if (a.alias) p.push(`alias="${esc(a.alias)}"`);
  if (a.aggregate) p.push(`aggregate="${a.aggregate}"`);
  if (a.groupby) p.push('groupby="true"');
  if (a.dategrouping) p.push(`dategrouping="${a.dategrouping}"`);
  if (a.distinct) p.push('distinct="true"');
  return `${pad}<attribute ${p.join(' ')} />`;
}
function orderXml(o: FxOrder, pad: string): string {
  if (o.alias) return `${pad}<order alias="${esc(o.alias)}" descending="${o.descending}" />`;
  const link = o.entityname ? `entityname="${esc(o.entityname)}" ` : '';
  return `${pad}<order ${link}attribute="${esc(o.attribute ?? '')}" descending="${o.descending}" />`;
}
function filterXml(f: FxFilter, pad: string): string[] {
  if (!f.conditions.length && !f.filters.length) return [];
  const out = [`${pad}<filter type="${f.type}">`];
  for (const c of f.conditions) {
    const base = `attribute="${esc(c.attribute)}" operator="${esc(c.operator)}"${c.entityname ? ` entityname="${esc(c.entityname)}"` : ''}`;
    const ar = OP_MAP.get(c.operator)?.arity;
    if (c.values?.length && ar !== 'none') out.push(`${pad}  <condition ${base}>`, ...c.values.map((v) => `${pad}    <value>${esc(v)}</value>`), `${pad}  </condition>`);
    else if (c.value !== undefined && ar !== 'none') out.push(`${pad}  <condition ${base} value="${esc(c.value)}" />`);
    else out.push(`${pad}  <condition ${base} />`);
  }
  for (const sub of f.filters) out.push(...filterXml(sub, pad + '  '));
  out.push(`${pad}</filter>`);
  return out;
}
function linkXml(l: FxLink, pad: string): string[] {
  const p = [`name="${esc(l.name)}"`, `from="${esc(l.from)}"`, `to="${esc(l.to)}"`, `link-type="${l.linkType}"`];
  if (l.alias) p.push(`alias="${esc(l.alias)}"`);
  const body: string[] = [];
  if (l.allAttributes) body.push(`${pad}  <all-attributes />`);
  body.push(...l.attributes.map((a) => attrXml(a, pad + '  ')));
  body.push(...l.orders.map((o) => orderXml(o, pad + '  ')));
  body.push(...filterXml(l.filter, pad + '  '));
  for (const c of l.links) body.push(...linkXml(c, pad + '  '));
  return body.length ? [`${pad}<link-entity ${p.join(' ')}>`, ...body, `${pad}</link-entity>`] : [`${pad}<link-entity ${p.join(' ')} />`];
}

export function buildFetchXml(m: FxModel): string {
  const p: string[] = ['version="1.0"', 'mapping="logical"'];
  if (m.aggregate) p.push('aggregate="true"');
  if (m.distinct) p.push('distinct="true"');
  if (m.noLock) p.push('no-lock="true"');
  if (m.returnTotal) p.push('returntotalrecordcount="true"');
  if (m.top) p.push(`top="${m.top}"`);
  if (m.count) p.push(`count="${m.count}"`);
  if (m.page) p.push(`page="${m.page}"`);
  const body: string[] = [];
  if (m.allAttributes && !m.aggregate) body.push('    <all-attributes />');
  body.push(...m.attributes.map((a) => attrXml(a, '    ')));
  body.push(...m.orders.map((o) => orderXml(o, '    ')));
  body.push(...filterXml(m.filter, '    '));
  for (const l of m.links) body.push(...linkXml(l, '    '));
  return ['<fetch ' + p.join(' ') + '>', `  <entity name="${esc(m.entity)}">`, ...body, '  </entity>', '</fetch>'].join('\n');
}

// ---------------- parse ----------------

export interface ParseResult { model?: FxModel; unsupported: string[]; error?: string }
const KNOWN_FETCH = new Set(['version', 'mapping', 'aggregate', 'distinct', 'no-lock', 'returntotalrecordcount', 'top', 'count', 'page', 'paging-cookie', 'output-format', 'latematerialize']);
const KNOWN_LINK = new Set(['name', 'from', 'to', 'link-type', 'alias', 'intersect', 'visible']);
const kids = (e: Element, tag: string) => Array.from(e.children).filter((c) => c.tagName === tag);

function parseFilter(el: Element | undefined, unsupported: string[], where: string): FxFilter {
  const f = emptyFilter(el?.getAttribute('type') === 'or' ? 'or' : 'and');
  if (!el) return f;
  for (const c of Array.from(el.children)) {
    if (c.tagName === 'condition') {
      const values = kids(c, 'value').map((v) => v.textContent ?? '');
      const cond: FxCondition = { attribute: c.getAttribute('attribute') ?? '', operator: c.getAttribute('operator') ?? 'eq' };
      if (c.getAttribute('value') !== null) cond.value = c.getAttribute('value')!;
      if (values.length) cond.values = values;
      if (c.getAttribute('entityname')) cond.entityname = c.getAttribute('entityname')!;
      for (const a of Array.from(c.attributes)) if (!['attribute', 'operator', 'value', 'entityname'].includes(a.name)) unsupported.push(`${where} condition attribute "${a.name}"`);
      f.conditions.push(cond);
    } else if (c.tagName === 'filter') f.filters.push(parseFilter(c, unsupported, where));
    else unsupported.push(`${where} <${c.tagName}>`);
  }
  return f;
}
function parseAttr(a: Element): FxAttribute {
  const r: FxAttribute = { name: a.getAttribute('name') ?? '' };
  for (const k of ['alias', 'aggregate', 'dategrouping'] as const) if (a.getAttribute(k)) r[k] = a.getAttribute(k)!;
  if (a.getAttribute('groupby') === 'true') r.groupby = true;
  if (a.getAttribute('distinct') === 'true') r.distinct = true;
  return r;
}
function parseOrder(o: Element): FxOrder { return { attribute: o.getAttribute('attribute') ?? undefined, alias: o.getAttribute('alias') ?? undefined, descending: o.getAttribute('descending') === 'true', ...(o.getAttribute('entityname') ? { entityname: o.getAttribute('entityname')! } : {}) }; }
function parseLink(el: Element, unsupported: string[]): FxLink {
  const name = el.getAttribute('name') ?? '';
  for (const a of Array.from(el.attributes)) if (!KNOWN_LINK.has(a.name)) unsupported.push(`link-entity "${name}" attribute "${a.name}"`);
  const l: FxLink = { name, from: el.getAttribute('from') ?? '', to: el.getAttribute('to') ?? '', alias: el.getAttribute('alias') ?? undefined, linkType: el.getAttribute('link-type') === 'outer' ? 'outer' : 'inner', allAttributes: false, attributes: [], filter: emptyFilter(), orders: [], links: [] };
  for (const c of Array.from(el.children)) {
    if (c.tagName === 'all-attributes') l.allAttributes = true;
    else if (c.tagName === 'attribute') l.attributes.push(parseAttr(c));
    else if (c.tagName === 'order') l.orders.push(parseOrder(c));
    else if (c.tagName === 'filter') l.filter = parseFilter(c, unsupported, `link-entity "${name}"`);
    else if (c.tagName === 'link-entity') l.links.push(parseLink(c, unsupported));
    else unsupported.push(`link-entity "${name}" <${c.tagName}>`);
  }
  return l;
}

export function parseFetchXml(xml: string): ParseResult {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const err = doc.getElementsByTagName('parsererror')[0];
  if (err) return { unsupported: [], error: (err.textContent ?? 'Invalid XML').split('\n')[0].slice(0, 300) };
  const fetch = doc.documentElement;
  if (fetch.tagName !== 'fetch') return { unsupported: [], error: `Root element must be <fetch>, found <${fetch.tagName}>.` };
  const unsupported: string[] = [];
  const ents = kids(fetch, 'entity');
  if (ents.length !== 1) return { unsupported, error: ents.length ? 'A fetch may contain only one <entity>.' : 'Missing <entity name="…"> element.' };
  for (const a of Array.from(fetch.attributes)) if (!KNOWN_FETCH.has(a.name)) unsupported.push(`fetch attribute "${a.name}"`);
  for (const c of Array.from(fetch.children)) if (c.tagName !== 'entity') unsupported.push(`<${c.tagName}> under fetch`);
  const e = ents[0];
  const m = emptyModel(e.getAttribute('name') ?? '');
  m.distinct = fetch.getAttribute('distinct') === 'true';
  m.aggregate = fetch.getAttribute('aggregate') === 'true';
  m.noLock = fetch.getAttribute('no-lock') === 'true';
  m.returnTotal = fetch.getAttribute('returntotalrecordcount') === 'true';
  for (const k of ['top', 'count', 'page'] as const) { const n = Number(fetch.getAttribute(k)); if (n > 0) m[k] = n; }
  if (fetch.getAttribute('paging-cookie')) unsupported.push('fetch attribute "paging-cookie" (managed by the tester)');
  for (const c of Array.from(e.children)) {
    if (c.tagName === 'all-attributes') m.allAttributes = true;
    else if (c.tagName === 'attribute') m.attributes.push(parseAttr(c));
    else if (c.tagName === 'order') m.orders.push(parseOrder(c));
    else if (c.tagName === 'filter') {
      if (m.filter.conditions.length || m.filter.filters.length) { m.filter = { type: 'and', conditions: [], filters: [m.filter, parseFilter(c, unsupported, 'entity')] }; } else m.filter = parseFilter(c, unsupported, 'entity');
    } else if (c.tagName === 'link-entity') m.links.push(parseLink(c, unsupported));
    else unsupported.push(`entity <${c.tagName}>`);
  }
  return { model: m, unsupported };
}

// ---------------- validate ----------------

export interface Issue { level: 'error' | 'warning'; message: string }

export function validateModel(m: FxModel): Issue[] {
  const out: Issue[] = [];
  const err = (message: string) => out.push({ level: 'error', message });
  const warn = (message: string) => out.push({ level: 'warning', message });
  if (!m.entity) err('Choose a table (entity name is required).');
  if (m.top && (m.count || m.page)) err('`top` cannot be combined with `count`/`page` paging.');
  if (m.top && m.top > 5000) warn('`top` above 5000 is capped by Dataverse; use paging for larger sets.');
  if (m.aggregate) {
    if (m.allAttributes) err('`all-attributes` cannot be used with aggregate queries.');
    if (m.top) err('`top` is not supported in aggregate queries.');
    if (m.attributes.some((a) => !a.aggregate && !a.groupby)) err('In an aggregate query every attribute needs an aggregate function or groupby.');
    if (m.attributes.some((a) => (a.aggregate || a.groupby) && !a.alias && a.aggregate)) err('Aggregate attributes need an alias.');
    if (m.attributes.some((a) => a.dategrouping && !a.groupby)) err('`dategrouping` requires groupby="true".');
    if (m.returnTotal) warn('returntotalrecordcount has no effect on aggregate queries.');
    if (m.page || m.count) warn('Aggregate queries do not support paging; results are limited to 50,000 aggregated records.');
  } else if (m.attributes.some((a) => a.aggregate || a.groupby || a.dategrouping)) err('aggregate/groupby/dategrouping require the query to be an aggregate query.');
  if (m.distinct && m.orders.length && m.orders.some((o) => o.attribute && !o.entityname && !m.attributes.some((a) => a.name === o.attribute))) warn('With `distinct`, ordering by a column that is not selected can make Dataverse reject the query.');
  const checkFilter = (f: FxFilter, where: string) => {
    for (const c of f.conditions) {
      const op = OP_MAP.get(c.operator);
      if (!c.attribute) err(`${where}: a condition has no attribute.`);
      if (!op) { warn(`${where}: unknown operator "${c.operator}" on ${c.attribute} (sent as-is).`); continue; }
      if (op.arity === 'one' && (c.value === undefined || c.value === '')) err(`${where}: "${c.attribute} ${c.operator}" needs a value.`);
      if (op.arity === 'many' && !c.values?.length) err(`${where}: "${c.attribute} ${c.operator}" needs at least one value.`);
      if (op.arity === 'two' && c.values?.length !== 2) err(`${where}: "${c.attribute} ${c.operator}" needs exactly two values.`);
      if (/-x-/.test(c.operator) || c.operator.startsWith('olderthan-x')) if (c.value && !/^\d+$/.test(c.value)) err(`${where}: "${c.operator}" needs a whole number.`);
    }
    f.filters.forEach((s) => checkFilter(s, where));
  };
  checkFilter(m.filter, 'filter');
  const checkLinks = (links: FxLink[], aliases: Set<string>) => {
    for (const l of links) {
      if (!l.name || !l.from || !l.to) err(`link-entity "${l.name || '?'}" needs name, from and to.`);
      if (l.alias) { if (aliases.has(l.alias.toLowerCase())) err(`Duplicate link-entity alias "${l.alias}".`); aliases.add(l.alias.toLowerCase()); }
      checkFilter(l.filter, `link-entity ${l.alias || l.name}`);
      checkLinks(l.links, aliases);
    }
  };
  checkLinks(m.links, new Set());
  return out;
}

export function validateXml(xml: string): Issue[] {
  const p = parseFetchXml(xml);
  if (p.error) return [{ level: 'error', message: p.error }];
  return [...validateModel(p.model!), ...p.unsupported.map((u) => ({ level: 'warning' as const, message: `Not representable in the visual builder (kept in the XML): ${u}.` }))];
}

/** Re-indent any well-formed XML. */
export function formatXml(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Cannot format invalid XML.');
  const lines: string[] = [];
  const walk = (n: Element, depth: number) => {
    const pad = '  '.repeat(depth);
    const attrs = Array.from(n.attributes).map((a) => ` ${a.name}="${esc(a.value)}"`).join('');
    const el = Array.from(n.children);
    const text = el.length ? '' : (n.textContent ?? '').trim();
    if (!el.length && !text) lines.push(`${pad}<${n.tagName}${attrs} />`);
    else if (!el.length) lines.push(`${pad}<${n.tagName}${attrs}>${esc(text).replace(/&quot;/g, '"')}</${n.tagName}>`);
    else { lines.push(`${pad}<${n.tagName}${attrs}>`); el.forEach((c) => walk(c, depth + 1)); lines.push(`${pad}</${n.tagName}>`); }
  };
  walk(doc.documentElement, 0);
  return lines.join('\n');
}
