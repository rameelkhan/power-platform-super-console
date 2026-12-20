import type { DataverseClient } from '../../dataverse/DataverseClient';
import type { RelationshipMetadata } from '../../types/dataverse';
import { MetadataService } from '../MetadataService';
import {
  buildFetchXml, emptyFilter, emptyModel, parseFetchXml,
  type FxAttribute, type FxCondition, type FxFilter, type FxLink, type FxModel, type FxOrder,
} from './FetchXmlModel';

/**
 * FetchXML ⇄ Dataverse Web API (OData) query conversion.
 *
 * The conversion itself is pure and synchronous: everything it needs from the environment (entity set names,
 * column types, relationship navigation names) comes from an `ODataContext`, which `loadODataContext` fills
 * from metadata. Whatever cannot be converted faithfully is reported in `warnings` — never dropped silently.
 */

export interface ODataContext {
  entitySetOf(logical: string): string | undefined;
  logicalOfSet(set: string): string | undefined;
  primaryId(logical: string): string | undefined;
  /** AttributeType of a column (Lookup, Customer, Owner, String, Boolean, …). */
  attrType(entity: string, attr: string): string | undefined;
  manyToOne(entity: string): RelationshipMetadata[];
  oneToMany(entity: string): RelationshipMetadata[];
}

export interface Conversion {
  /** The converted query (`accounts?$select=…`, or FetchXML). */
  output: string;
  warnings: string[];
  /** Entity the query runs against. */
  entity?: string;
  /** Request headers worth sending with the query (page size, annotations). */
  headers?: Record<string, string>;
  error?: string;
}

const LOOKUP_TYPES = new Set(['lookup', 'customer', 'owner']);
const NUMERIC_TYPES = new Set(['integer', 'bigint', 'decimal', 'double', 'money', 'picklist', 'state', 'status', 'virtual', 'datetime', 'uniqueidentifier']);
const isLookup = (ctx: ODataContext, entity: string, attr: string) => LOOKUP_TYPES.has((ctx.attrType(entity, attr) ?? '').toLowerCase());
const GUID = /^\{?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}?$/i;
const DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
const NUMBER = /^-?\d+(\.\d+)?$/;

/** Web API property name for a column in $select / $filter / $orderby. */
function webName(ctx: ODataContext, entity: string, attr: string): string {
  return isLookup(ctx, entity, attr) ? `_${attr}_value` : attr;
}
/** Column logical name for a Web API property name. */
function logicalName(prop: string): string {
  const m = /^_(.+)_value$/.exec(prop);
  return m ? m[1] : prop;
}

const q = (v: string) => `'${v.replace(/'/g, "''")}'`;

function literal(ctx: ODataContext, entity: string, attr: string, v: string): string {
  const t = (ctx.attrType(entity, attr) ?? '').toLowerCase();
  if (t === 'boolean') return /^(1|true|yes)$/i.test(v) ? 'true' : 'false';
  if (LOOKUP_TYPES.has(t)) return v.replace(/[{}]/g, '').toLowerCase();
  if (t === 'string' || t === 'memo') return q(v);
  if (NUMERIC_TYPES.has(t)) return t === 'uniqueidentifier' ? v.replace(/[{}]/g, '').toLowerCase() : v;
  // Unknown column: infer from the value.
  if (GUID.test(v)) return v.replace(/[{}]/g, '').toLowerCase();
  if (NUMBER.test(v) || DATE.test(v) || /^(true|false)$/i.test(v)) return v.toLowerCase();
  return q(v);
}

const PASCAL = (op: string) => op.split('-').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('');
/** FetchXML operator → Web API query function name (Microsoft.Dynamics.CRM.<name>). */
const FN_RENAMES: Record<string, string> = { 'eq-userid': 'EqualUserId', 'ne-userid': 'NotEqualUserId', 'eq-businessid': 'EqualBusinessId', 'ne-businessid': 'NotEqualBusinessId', 'eq-userteams': 'EqualUserTeams', 'eq-useroruserteams': 'EqualUserOrUserTeams', 'eq-useroruserhierarchy': 'EqualUserOrUserHierarchy', 'eq-or-under': 'UnderOrEqual', 'eq-or-above': 'AboveOrEqual', 'last-seven-days': 'Last7Days', 'next-seven-days': 'Next7Days', 'contain-values': 'ContainValues', 'not-contain-values': 'DoesNotContainValues', 'olderthan-x-minutes': 'OlderThanXMinutes', 'olderthan-x-hours': 'OlderThanXHours', 'olderthan-x-days': 'OlderThanXDays', 'olderthan-x-weeks': 'OlderThanXWeeks', 'olderthan-x-months': 'OlderThanXMonths', 'olderthan-x-years': 'OlderThanXYears' };
const fnName = (op: string) => FN_RENAMES[op] ?? PASCAL(op);
const CMP: Record<string, string> = { eq: 'eq', ne: 'ne', neq: 'ne', gt: 'gt', ge: 'ge', lt: 'lt', le: 'le' };
const NO_VALUE_FN = new Set(['today', 'yesterday', 'tomorrow', 'this-week', 'last-week', 'next-week', 'this-month', 'last-month', 'next-month', 'this-year', 'last-year', 'next-year', 'last-seven-days', 'next-seven-days', 'this-fiscal-year', 'last-fiscal-year', 'next-fiscal-year', 'this-fiscal-period', 'last-fiscal-period', 'next-fiscal-period', 'eq-userid', 'ne-userid', 'eq-businessid', 'ne-businessid', 'eq-userteams', 'eq-useroruserteams', 'eq-useroruserhierarchy']);

// =====================================================================================
// FetchXML → OData
// =====================================================================================

function conditionToOData(ctx: ODataContext, entity: string, c: FxCondition, warnings: string[]): string {
  const attr = c.attribute;
  const prop = webName(ctx, entity, attr);
  const op = c.operator;
  const lit = (v: string) => literal(ctx, entity, attr, v);
  const vals = c.values ?? (c.value !== undefined ? [c.value] : []);
  if (c.entityname) warnings.push(`Condition on "${attr}" refers to link-entity "${c.entityname}" — conditions on joined tables cannot be expressed in the root $filter and were skipped.`);
  if (c.entityname) return '';
  if (CMP[op]) {
    if (c.value === undefined) { warnings.push(`Condition "${attr} ${op}" has no value — skipped.`); return ''; }
    return `${prop} ${CMP[op]} ${lit(c.value)}`;
  }
  switch (op) {
    case 'null': return `${prop} eq null`;
    case 'not-null': return `${prop} ne null`;
    case 'like':
    case 'not-like': {
      const raw = c.value ?? '';
      const lead = raw.startsWith('%'); const trail = raw.endsWith('%');
      const core = raw.replace(/^%+|%+$/g, '');
      if (/[%_]/.test(core)) warnings.push(`Wildcards inside "${raw}" are not supported by OData string functions; the inner part was used as a literal.`);
      const fn = lead && trail ? 'contains' : trail ? 'startswith' : lead ? 'endswith' : '';
      const expr = fn ? `${fn}(${prop},${q(core)})` : `${prop} eq ${q(core)}`;
      return op === 'not-like' ? `not ${fn ? expr : `(${expr})`}` : expr;
    }
    case 'begins-with': return `startswith(${prop},${q(c.value ?? '')})`;
    case 'not-begin-with': return `not startswith(${prop},${q(c.value ?? '')})`;
    case 'ends-with': return `endswith(${prop},${q(c.value ?? '')})`;
    case 'not-end-with': return `not endswith(${prop},${q(c.value ?? '')})`;
    case 'in':
    case 'not-in':
    case 'between':
    case 'not-between':
    case 'contain-values':
    case 'not-contain-values':
      return `Microsoft.Dynamics.CRM.${fnName(op)}(PropertyName=${q(prop)},PropertyValues=[${vals.map((v) => JSON.stringify(v.replace(/[{}]/g, ''))).join(',')}])`;
    default:
  }
  if (NO_VALUE_FN.has(op)) return `Microsoft.Dynamics.CRM.${fnName(op)}(PropertyName=${q(prop)})`;
  if (c.value !== undefined) {
    const numeric = /-x-/.test(op) || NUMBER.test(c.value);
    return `Microsoft.Dynamics.CRM.${fnName(op)}(PropertyName=${q(prop)},PropertyValue=${numeric ? c.value : q(c.value)})`;
  }
  if (vals.length) return `Microsoft.Dynamics.CRM.${fnName(op)}(PropertyName=${q(prop)},PropertyValues=[${vals.map((v) => JSON.stringify(v)).join(',')}])`;
  warnings.push(`Operator "${op}" on "${attr}" is not supported by the Web API conversion — skipped.`);
  return '';
}

function filterToOData(ctx: ODataContext, entity: string, f: FxFilter, warnings: string[]): string {
  const parts = [
    ...f.conditions.map((c) => conditionToOData(ctx, entity, c, warnings)),
    ...f.filters.map((s) => filterToOData(ctx, entity, s, warnings)),
  ].filter(Boolean);
  if (!parts.length) return '';
  if (parts.length === 1) return parts[0];
  return `(${parts.join(` ${f.type} `)})`;
}

const orderToOData = (ctx: ODataContext, entity: string, orders: FxOrder[]) =>
  orders.map((o) => `${o.alias ?? webName(ctx, entity, o.attribute ?? '')} ${o.descending ? 'desc' : 'asc'}`).join(',');

/** The navigation property for a link-entity, with the information needed to explain it. */
function navigationFor(ctx: ODataContext, parent: string, link: FxLink): { nav?: string; collection: boolean } {
  // N:1 — the parent holds the lookup (`to`) that points at the linked table's key (`from`).
  const m1 = ctx.manyToOne(parent).find((r) => r.ReferencedEntity === link.name && r.ReferencingAttribute === link.to);
  if (m1?.ReferencingEntityNavigationPropertyName) return { nav: m1.ReferencingEntityNavigationPropertyName, collection: false };
  // 1:N — the linked table holds the lookup (`from`) that points at the parent's key (`to`).
  const om = ctx.oneToMany(parent).find((r) => r.ReferencingEntity === link.name && r.ReferencingAttribute === link.from);
  if (om?.ReferencedEntityNavigationPropertyName) return { nav: om.ReferencedEntityNavigationPropertyName, collection: true };
  return { collection: false };
}

function expandToOData(ctx: ODataContext, parent: string, links: FxLink[], warnings: string[]): string {
  const items: string[] = [];
  for (const l of links) {
    const { nav, collection } = navigationFor(ctx, parent, l);
    if (!nav) {
      warnings.push(`link-entity "${l.name}" (from="${l.from}" to="${l.to}") has no matching relationship on "${parent}" — it may be an N:N link or an unrelated join, so it was not converted.`);
      continue;
    }
    if (l.linkType === 'inner') warnings.push(`link-entity "${l.alias ?? l.name}" is an inner join; $expand behaves like an outer join (parent rows without a match are still returned).`);
    if (l.filter.conditions.length || l.filter.filters.length) {
      if (!collection) warnings.push(`The filter inside link-entity "${l.alias ?? l.name}" is not supported by Dataverse on a single-valued $expand; it was kept but the server may reject it.`);
    }
    const opts: string[] = [];
    if (!l.allAttributes && l.attributes.length) opts.push(`$select=${l.attributes.map((a) => webName(ctx, l.name, a.name)).join(',')}`);
    const f = filterToOData(ctx, l.name, l.filter, warnings);
    if (f) opts.push(`$filter=${f}`);
    if (l.orders.length) opts.push(`$orderby=${orderToOData(ctx, l.name, l.orders)}`);
    if (l.links.length) { const inner = expandToOData(ctx, l.name, l.links, warnings); if (inner) opts.push(`$expand=${inner}`); }
    items.push(opts.length ? `${nav}(${opts.join(';')})` : nav);
  }
  return items.join(',');
}

function applyToOData(ctx: ODataContext, m: FxModel, warnings: string[]): string {
  const entity = m.entity;
  const filter = filterToOData(ctx, entity, m.filter, warnings);
  const group = m.attributes.filter((a) => a.groupby);
  const aggs = m.attributes.filter((a) => a.aggregate);
  const aggExpr = aggs.map((a) => {
    const alias = a.alias || `${a.aggregate}_${a.name}`;
    if (a.aggregate === 'count') return `$count as ${alias}`;
    const fn = a.aggregate === 'avg' ? 'average' : a.aggregate === 'countcolumn' ? (a.distinct ? 'countdistinct' : 'count') : a.aggregate!;
    if (a.aggregate === 'countcolumn' && !a.distinct) warnings.push(`countcolumn "${a.name}" counts non-null values; OData has no direct equivalent — use $count for all rows or add distinct="true".`);
    return `${webName(ctx, entity, a.name)} with ${fn} as ${alias}`;
  });
  for (const a of group) if (a.dategrouping) warnings.push(`dategrouping="${a.dategrouping}" on "${a.name}" has no OData equivalent; the column is grouped by its full value.`);
  const aggregate = `aggregate(${aggExpr.join(',')})`;
  const body = group.length ? `groupby((${group.map((a) => webName(ctx, entity, a.name)).join(',')}),${aggregate})` : aggregate;
  return filter ? `filter(${filter})/${body}` : body;
}

export function fetchXmlToOData(xml: string, ctx: ODataContext): Conversion {
  const parsed = parseFetchXml(xml);
  if (parsed.error || !parsed.model) return { output: '', warnings: [], error: parsed.error ?? 'Invalid FetchXML.' };
  const m = parsed.model;
  const warnings = parsed.unsupported.map((u) => `Ignored: ${u}.`);
  const set = ctx.entitySetOf(m.entity);
  if (!set) return { output: '', warnings, error: `Table "${m.entity}" was not found in this environment, so its entity set name is unknown.` };
  const opts: string[] = [];
  const headers: Record<string, string> = {};

  if (m.aggregate) {
    opts.push(`$apply=${applyToOData(ctx, m, warnings)}`);
  } else {
    if (!m.allAttributes && m.attributes.length) opts.push(`$select=${m.attributes.map((a) => webName(ctx, m.entity, a.name)).join(',')}`);
    const f = filterToOData(ctx, m.entity, m.filter, warnings);
    if (f) opts.push(`$filter=${f}`);
  }
  const orders = m.orders.filter((o) => !o.entityname);
  if (orders.length < m.orders.length) warnings.push('Ordering by a joined (link-entity) column has no OData equivalent and was left out of $orderby.');
  if (orders.length) opts.push(`$orderby=${orderToOData(ctx, m.entity, orders)}`);
  if (m.top) opts.push(`$top=${m.top}`);
  if (m.returnTotal && !m.aggregate) opts.push('$count=true');
  if (m.links.length) {
    const exp = expandToOData(ctx, m.entity, m.links, warnings);
    if (exp) opts.push(`$expand=${exp}`);
  }
  if (m.count && !m.top) headers.Prefer = `odata.maxpagesize=${m.count}`;
  if (m.page && m.page > 1) warnings.push(`page="${m.page}" cannot be requested directly in OData: follow @odata.nextLink from the first page instead.`);
  if (m.distinct) warnings.push('distinct="true" has no OData equivalent; duplicates are not removed.');
  if (m.noLock) warnings.push('no-lock="true" is ignored (not available in the Web API).');
  return { output: opts.length ? `${set}?${opts.join('&')}` : set, warnings, entity: m.entity, headers };
}

// =====================================================================================
// OData → FetchXML
// =====================================================================================

type Lit = { kind: 'string' | 'number' | 'bool' | 'null' | 'guid' | 'date' | 'raw'; v: string };
type Node =
  | { t: 'and' | 'or'; l: Node; r: Node }
  | { t: 'not'; e: Node }
  | { t: 'cmp'; attr: string; op: string; val: Lit }
  | { t: 'fn'; name: string; attr: string; val: Lit }
  | { t: 'crm'; name: string; args: Record<string, Lit | Lit[]> };

class ParseError extends Error {}

/** Recursive-descent parser for the subset of OData $filter that Dataverse supports. */
class FilterParser {
  private i = 0;
  constructor(private s: string) {}
  parse(): Node {
    const n = this.or();
    this.ws();
    if (this.i < this.s.length) throw new ParseError(`Unexpected "${this.s.slice(this.i, this.i + 12)}" in $filter.`);
    return n;
  }
  private ws() { while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++; }
  private peekWord(): string { this.ws(); const m = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(this.s.slice(this.i)); return m ? m[0] : ''; }
  private eatWord(w: string): boolean {
    this.ws();
    const m = new RegExp(`^${w}(?![A-Za-z0-9_.])`, 'i').exec(this.s.slice(this.i));
    if (m) { this.i += m[0].length; return true; }
    return false;
  }
  private or(): Node { let l = this.and(); while (this.eatWord('or')) l = { t: 'or', l, r: this.and() }; return l; }
  private and(): Node { let l = this.not(); while (this.eatWord('and')) l = { t: 'and', l, r: this.not() }; return l; }
  private not(): Node { if (this.eatWord('not')) return { t: 'not', e: this.not() }; return this.primary(); }
  private primary(): Node {
    this.ws();
    if (this.s[this.i] === '(') { this.i++; const n = this.or(); this.expect(')'); return n; }
    const word = this.peekWord();
    if (!word) throw new ParseError(`Expected a column name near "${this.s.slice(this.i, this.i + 12)}".`);
    this.i += word.length;
    this.ws();
    if (this.s[this.i] === '(') return this.call(word);
    // property path (navigation) — not representable on the root entity
    if (this.s[this.i] === '/') throw new ParseError(`Filtering on a related table ("${word}/…") is not supported; use $expand with a filter or add a link-entity manually.`);
    this.ws();
    const opM = /^(eq|ne|gt|ge|lt|le)(?![A-Za-z0-9_])/i.exec(this.s.slice(this.i));
    if (!opM) throw new ParseError(`Expected a comparison (eq, ne, gt, ge, lt, le) after "${word}".`);
    this.i += opM[0].length;
    return { t: 'cmp', attr: word, op: opM[1].toLowerCase(), val: this.lit() };
  }
  private expect(c: string) { this.ws(); if (this.s[this.i] !== c) throw new ParseError(`Expected "${c}" in $filter.`); this.i++; }
  private call(name: string): Node {
    this.expect('(');
    if (/^(contains|startswith|endswith)$/i.test(name)) {
      this.ws();
      const attr = this.peekWord();
      if (!attr) throw new ParseError(`${name}() must start with a column name.`);
      this.i += attr.length;
      this.expect(',');
      const val = this.lit();
      this.expect(')');
      return { t: 'fn', name: name.toLowerCase(), attr, val };
    }
    if (/^Microsoft\.Dynamics\.CRM\./i.test(name)) {
      const args: Record<string, Lit | Lit[]> = {};
      this.ws();
      while (this.s[this.i] !== ')') {
        this.ws();
        const key = this.peekWord();
        if (!key) throw new ParseError(`Bad argument list in ${name}.`);
        this.i += key.length;
        this.expect('=');
        this.ws();
        args[key] = this.s[this.i] === '[' ? this.list() : this.lit();
        this.ws();
        if (this.s[this.i] === ',') this.i++;
      }
      this.expect(')');
      return { t: 'crm', name: name.replace(/^Microsoft\.Dynamics\.CRM\./i, ''), args };
    }
    throw new ParseError(`Function "${name}" is not supported.`);
  }
  private list(): Lit[] {
    this.expect('[');
    const out: Lit[] = [];
    this.ws();
    while (this.s[this.i] !== ']') {
      out.push(this.lit());
      this.ws();
      if (this.s[this.i] === ',') this.i++;
      this.ws();
      if (this.i >= this.s.length) throw new ParseError('Unterminated list in $filter.');
    }
    this.i++;
    return out;
  }
  private lit(): Lit {
    this.ws();
    const c = this.s[this.i];
    if (c === "'") {
      let out = ''; this.i++;
      for (;;) {
        if (this.i >= this.s.length) throw new ParseError('Unterminated string literal.');
        if (this.s[this.i] === "'") { if (this.s[this.i + 1] === "'") { out += "'"; this.i += 2; continue; } this.i++; break; }
        out += this.s[this.i++];
      }
      return { kind: 'string', v: out };
    }
    if (c === '"') {
      let out = ''; this.i++;
      while (this.i < this.s.length && this.s[this.i] !== '"') { if (this.s[this.i] === '\\') this.i++; out += this.s[this.i++]; }
      this.i++;
      return { kind: 'string', v: out };
    }
    const m = /^[A-Za-z0-9_.:+\-{}]+/.exec(this.s.slice(this.i));
    if (!m) throw new ParseError(`Expected a value near "${this.s.slice(this.i, this.i + 12)}".`);
    this.i += m[0].length;
    const w = m[0];
    if (/^null$/i.test(w)) return { kind: 'null', v: '' };
    if (/^(true|false)$/i.test(w)) return { kind: 'bool', v: w.toLowerCase() };
    if (GUID.test(w)) return { kind: 'guid', v: w.replace(/[{}]/g, '').toLowerCase() };
    if (NUMBER.test(w)) return { kind: 'number', v: w };
    if (DATE.test(w)) return { kind: 'date', v: w };
    return { kind: 'raw', v: w };
  }
}

const fetchValue = (l: Lit): string => (l.kind === 'bool' ? (l.v === 'true' ? '1' : '0') : l.v);
const kebab = (name: string) => name.replace(/[A-Z]/g, (c, i) => (i ? '-' : '') + c.toLowerCase());
const CRM_FN_TO_OP: Record<string, string> = { EqualUserId: 'eq-userid', NotEqualUserId: 'ne-userid', EqualBusinessId: 'eq-businessid', NotEqualBusinessId: 'ne-businessid', EqualUserTeams: 'eq-userteams', EqualUserOrUserTeams: 'eq-useroruserteams', EqualUserOrUserHierarchy: 'eq-useroruserhierarchy', UnderOrEqual: 'eq-or-under', AboveOrEqual: 'eq-or-above', Last7Days: 'last-seven-days', OlderThanXMinutes: 'olderthan-x-minutes', OlderThanXHours: 'olderthan-x-hours', OlderThanXDays: 'olderthan-x-days', OlderThanXWeeks: 'olderthan-x-weeks', OlderThanXMonths: 'olderthan-x-months', OlderThanXYears: 'olderthan-x-years', Next7Days: 'next-seven-days', DoesNotContainValues: 'not-contain-values' };
const NEGATE: Record<string, string> = { eq: 'ne', ne: 'eq', gt: 'le', le: 'gt', ge: 'lt', lt: 'ge', null: 'not-null', 'not-null': 'null', like: 'not-like', 'not-like': 'like', in: 'not-in', 'not-in': 'in', between: 'not-between', 'not-between': 'between', 'begins-with': 'not-begin-with', 'not-begin-with': 'begins-with', 'ends-with': 'not-end-with', 'not-end-with': 'ends-with', 'contain-values': 'not-contain-values', 'not-contain-values': 'contain-values', 'eq-userid': 'ne-userid', 'ne-userid': 'eq-userid', 'eq-businessid': 'ne-businessid', 'ne-businessid': 'eq-businessid' };
const likeEscape = (v: string) => v.replace(/[%_[]/g, (c) => `[${c}]`);

type Leaf = Extract<Node, { t: 'cmp' | 'fn' | 'crm' }>;

function leafToCondition(n: Leaf, neg: boolean, warnings: string[]): FxCondition | null {
  const flip = (op: string): string | null => {
    if (!neg) return op;
    const f = NEGATE[op];
    if (!f) { warnings.push(`"not" applied to "${op}" cannot be expressed in FetchXML; the negation was dropped.`); return op; }
    return f;
  };
  if (n.t === 'cmp') {
    const attr = logicalName(n.attr);
    if (n.val.kind === 'null') {
      if (n.op === 'eq') return { attribute: attr, operator: flip('null')! };
      if (n.op === 'ne') return { attribute: attr, operator: flip('not-null')! };
      warnings.push(`"${n.attr} ${n.op} null" is not valid; skipped.`);
      return null;
    }
    return { attribute: attr, operator: flip(n.op)!, value: fetchValue(n.val) };
  }
  if (n.t === 'fn') {
    const attr = logicalName(n.attr);
    const v = n.val.v;
    if (n.name === 'contains') return { attribute: attr, operator: flip('like')!, value: `%${likeEscape(v)}%` };
    if (n.name === 'startswith') return { attribute: attr, operator: flip('begins-with')!, value: v };
    return { attribute: attr, operator: flip('ends-with')!, value: v };
  }
  // Microsoft.Dynamics.CRM.<Function>(PropertyName=…, PropertyValue(s)=…)
  const pn = n.args.PropertyName as Lit | undefined;
  if (!pn) { warnings.push(`${n.name}() has no PropertyName; skipped.`); return null; }
  const op = flip(CRM_FN_TO_OP[n.name] ?? kebab(n.name))!;
  const cond: FxCondition = { attribute: logicalName(pn.v), operator: op };
  const pv = n.args.PropertyValue as Lit | undefined;
  const pvs = n.args.PropertyValues as Lit[] | undefined;
  if (pv) cond.value = fetchValue(pv);
  if (pvs) cond.values = pvs.map(fetchValue);
  return cond;
}

function nodeToFilter(n: Node, neg: boolean, warnings: string[]): FxFilter {
  if (n.t === 'not') return nodeToFilter(n.e, !neg, warnings);
  if (n.t === 'and' || n.t === 'or') {
    const type = neg ? (n.t === 'and' ? 'or' : 'and') : n.t;
    const f = emptyFilter(type);
    const add = (c: Node) => {
      if (c.t === 'and' || c.t === 'or') {
        const effective = neg ? (c.t === 'and' ? 'or' : 'and') : c.t;
        if (effective === type) { add(c.l); add(c.r); } else f.filters.push(nodeToFilter(c, neg, warnings));
      } else if (c.t === 'not') {
        const inner = c.e;
        if (inner.t === 'and' || inner.t === 'or') f.filters.push(nodeToFilter(inner, !neg, warnings));
        else if (inner.t === 'not') f.filters.push(nodeToFilter(inner.e, neg, warnings));
        else { const cond = leafToCondition(inner as Leaf, !neg, warnings); if (cond) f.conditions.push(cond); }
      } else {
        const cond = leafToCondition(c as Leaf, neg, warnings);
        if (cond) f.conditions.push(cond);
      }
    };
    add(n.l); add(n.r);
    return f;
  }
  const f = emptyFilter('and');
  const c = leafToCondition(n as Leaf, neg, warnings);
  if (c) f.conditions.push(c);
  return f;
}

export function parseODataFilter(filter: string, warnings: string[]): FxFilter {
  return nodeToFilter(new FilterParser(filter).parse(), false, warnings);
}

/** Split on a separator that is outside quotes and brackets. */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0; let inStr = false; let cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "'") { inStr = !inStr; cur += c; continue; }
    if (!inStr) {
      if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (c === sep && depth === 0) { out.push(cur); cur = ''; continue; }
    }
    cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

function safeDecode(s: string): string {
  try { return decodeURIComponent(s.replace(/\+/g, '%2B')); } catch { return s; }
}

function parseOrderBy(s: string): FxOrder[] {
  return splitTop(s, ',').map((p) => {
    const [name, dir] = p.trim().split(/\s+/);
    return { attribute: logicalName(name), descending: /^desc$/i.test(dir ?? '') };
  });
}

function expandToLinks(ctx: ODataContext, parent: string, expand: string, warnings: string[]): FxLink[] {
  const links: FxLink[] = [];
  for (const item of splitTop(expand, ',')) {
    const m = /^([A-Za-z0-9_.]+)(?:\(([\s\S]*)\))?$/.exec(item);
    if (!m) { warnings.push(`Could not read $expand item "${item}".`); continue; }
    const nav = m[1];
    const o2m = ctx.oneToMany(parent).find((r) => r.ReferencedEntityNavigationPropertyName === nav);
    const m2o = ctx.manyToOne(parent).find((r) => r.ReferencingEntityNavigationPropertyName === nav);
    let link: FxLink;
    if (m2o) link = { name: m2o.ReferencedEntity!, from: m2o.ReferencedAttribute!, to: m2o.ReferencingAttribute!, alias: nav, linkType: 'outer', allAttributes: false, attributes: [], filter: emptyFilter(), orders: [], links: [] };
    else if (o2m) link = { name: o2m.ReferencingEntity!, from: o2m.ReferencingAttribute!, to: o2m.ReferencedAttribute!, alias: nav, linkType: 'outer', allAttributes: false, attributes: [], filter: emptyFilter(), orders: [], links: [] };
    else { warnings.push(`Navigation property "${nav}" was not found on "${parent}" (N:N relationships are not converted).`); continue; }
    let sawSelect = false;
    for (const opt of splitTop(m[2] ?? '', ';')) {
      const eq = opt.indexOf('=');
      const key = opt.slice(0, eq).trim().toLowerCase(); const val = opt.slice(eq + 1).trim();
      if (key === '$select') { sawSelect = true; link.attributes = splitTop(val, ',').map((a) => ({ name: logicalName(a) })); }
      else if (key === '$filter') { try { link.filter = parseODataFilter(val, warnings); } catch (e) { warnings.push(`$expand ${nav}: ${(e as Error).message}`); } }
      else if (key === '$orderby') link.orders = parseOrderBy(val);
      else if (key === '$expand') link.links = expandToLinks(ctx, link.name, val, warnings);
      else warnings.push(`$expand option "${key}" on "${nav}" is not supported.`);
    }
    if (!sawSelect) link.allAttributes = true;
    links.push(link);
  }
  return links;
}

/** `$apply` → aggregate model. Supports filter(...)/groupby((cols),aggregate(...)) and aggregate(...). */
function applyToModel(m: FxModel, apply: string, ctx: ODataContext, warnings: string[]) {
  m.aggregate = true;
  m.allAttributes = false;
  for (const step of splitTop(apply, '/')) {
    const sm = /^(\w+)\(([\s\S]*)\)$/.exec(step);
    if (!sm) { warnings.push(`Could not read $apply step "${step}".`); continue; }
    const [, kind, body] = sm;
    if (kind === 'filter') { try { m.filter = parseODataFilter(body, warnings); } catch (e) { warnings.push(`$apply filter: ${(e as Error).message}`); } }
    else if (kind === 'groupby') {
      const parts = splitTop(body, ',');
      const cols = /^\(([\s\S]*)\)$/.exec(parts[0] ?? '');
      for (const c of splitTop(cols?.[1] ?? '', ',')) m.attributes.push({ name: logicalName(c), alias: logicalName(c), groupby: true });
      const rest = parts.slice(1).join(',');
      if (rest) applyToModel2(m, rest, ctx, warnings);
    } else if (kind === 'aggregate') parseAggregates(m, body, ctx);
    else warnings.push(`$apply step "${kind}" is not supported.`);
  }
}
function applyToModel2(m: FxModel, rest: string, ctx: ODataContext, warnings: string[]) {
  const am = /^aggregate\(([\s\S]*)\)$/.exec(rest.trim());
  if (am) parseAggregates(m, am[1], ctx); else warnings.push(`Unsupported groupby transformation "${rest}".`);
}
function parseAggregates(m: FxModel, body: string, ctx: ODataContext) {
  const pk = ctx.primaryId(m.entity) ?? `${m.entity}id`;
  for (const a of splitTop(body, ',')) {
    const cm = /^\$count\s+as\s+(\S+)$/i.exec(a);
    if (cm) { m.attributes.push({ name: pk, alias: cm[1], aggregate: 'count' }); continue; }
    const wm = /^(\S+)\s+with\s+(\w+)\s+as\s+(\S+)$/i.exec(a);
    if (!wm) continue;
    const fn = wm[2].toLowerCase();
    const attr: FxAttribute = { name: logicalName(wm[1]), alias: wm[3], aggregate: fn === 'average' ? 'avg' : fn === 'countdistinct' ? 'countcolumn' : fn };
    if (fn === 'countdistinct') attr.distinct = true;
    m.attributes.push(attr);
  }
}

/** `GET https://org.crm.dynamics.com/api/data/v9.2/accounts?…` → `accounts?…` */
export function stripApiPrefix(input: string): string {
  const t = input.trim().replace(/^(GET|POST)\s+/i, '');
  const withApi = t.replace(/^.*?\/api\/data\/v\d+(\.\d+)?\//i, '');
  if (withApi !== t) return withApi;
  return t.replace(/^https?:\/\/[^/]+\//i, '').replace(/^\//, '');
}

export function oDataToFetchXml(input: string, ctx: ODataContext): Conversion {
  const warnings: string[] = [];
  let text = input.trim();
  if (!text) return { output: '', warnings, error: 'Paste a Web API URL such as accounts?$select=name&$top=10.' };
  // Accept a full URL, a path with /api/data/vX/, or just entityset?query. Also tolerate a leading "GET ".
  text = stripApiPrefix(text);
  const qIdx = text.indexOf('?');
  const path = qIdx >= 0 ? text.slice(0, qIdx) : text;
  const query = qIdx >= 0 ? text.slice(qIdx + 1) : '';
  const pm = /^([A-Za-z0-9_]+)(?:\(([^)]*)\))?(?:\/([A-Za-z0-9_.]+))?$/.exec(path.trim());
  if (!pm) return { output: '', warnings, error: `Could not read the entity set from "${path}".` };
  const [, set, key, nav] = pm;
  const entity = ctx.logicalOfSet(set) ?? (ctx.entitySetOf(set) ? set : undefined);
  if (!entity) return { output: '', warnings, error: `Entity set "${set}" was not found in this environment.` };
  if (nav) warnings.push(`The navigation segment "/${nav}" was ignored; query the related table directly.`);
  const m = emptyModel(entity);
  const params = new Map<string, string>();
  for (const part of query.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const k = safeDecode(eq >= 0 ? part.slice(0, eq) : part).trim().toLowerCase();
    params.set(k, safeDecode(eq >= 0 ? part.slice(eq + 1) : ''));
  }
  const apply = params.get('$apply');
  if (apply) applyToModel(m, apply, ctx, warnings);
  const sel = params.get('$select');
  if (!apply) {
    if (sel) m.attributes = splitTop(sel, ',').map((a) => ({ name: logicalName(a) }));
    else m.allAttributes = true;
  }
  if (key) {
    const pk = ctx.primaryId(entity) ?? `${entity}id`;
    m.filter = { type: 'and', conditions: [{ attribute: pk, operator: 'eq', value: key.replace(/[{}']/g, '') }], filters: [] };
  }
  const filter = params.get('$filter');
  if (filter) {
    try {
      const f = parseODataFilter(filter, warnings);
      m.filter = m.filter.conditions.length ? { type: 'and', conditions: [], filters: [m.filter, f] } : f;
    } catch (e) {
      return { output: '', warnings, entity, error: (e as Error).message };
    }
  }
  const order = params.get('$orderby');
  if (order) m.orders = parseOrderBy(order);
  const top = Number(params.get('$top'));
  if (top > 0) m.top = top;
  if (/^true$/i.test(params.get('$count') ?? '')) m.returnTotal = true;
  const expand = params.get('$expand');
  if (expand) m.links = expandToLinks(ctx, entity, expand, warnings);
  if (params.get('$skip')) warnings.push('$skip is not supported by FetchXML: use page/count (paging) instead.');
  if (params.get('$search')) warnings.push('$search (Dataverse search) has no FetchXML equivalent and was ignored.');
  for (const k of params.keys()) if (!['$select', '$filter', '$orderby', '$top', '$count', '$expand', '$apply', '$skip', '$search', '$format'].includes(k)) warnings.push(`Query option "${k}" was ignored.`);
  if (m.aggregate && m.orders.length) m.orders = m.orders.map((o) => ({ alias: o.attribute, descending: o.descending }));
  return { output: buildFetchXml(m), warnings, entity };
}

// =====================================================================================
// metadata context
// =====================================================================================

/** Load everything the converters need for the given tables (plus the tables they link to). */
export async function loadODataContext(client: DataverseClient, entities: string[]): Promise<ODataContext> {
  const list = await MetadataService.listEntities(client);
  const bySet = new Map(list.map((e) => [e.EntitySetName.toLowerCase(), e]));
  const byName = new Map(list.map((e) => [e.LogicalName.toLowerCase(), e]));
  const attrs = new Map<string, Map<string, string>>();
  const m1 = new Map<string, RelationshipMetadata[]>();
  const o2m = new Map<string, RelationshipMetadata[]>();
  const loaded = new Set<string>();
  const load = async (name: string) => {
    const n = name.toLowerCase();
    if (loaded.has(n) || !byName.has(n)) return;
    loaded.add(n);
    const [a, r1, rm] = await Promise.all([
      MetadataService.getAttributes(client, n).catch(() => []),
      MetadataService.getManyToOne(client, n).catch(() => []),
      MetadataService.getOneToMany(client, n).catch(() => []),
    ]);
    attrs.set(n, new Map(a.map((x) => [x.LogicalName.toLowerCase(), x.AttributeType])));
    m1.set(n, r1);
    o2m.set(n, rm);
  };
  await Promise.all(entities.map(load));
  return {
    entitySetOf: (l) => byName.get(l.toLowerCase())?.EntitySetName,
    logicalOfSet: (s) => bySet.get(s.toLowerCase())?.LogicalName,
    primaryId: (l) => byName.get(l.toLowerCase())?.PrimaryIdAttribute,
    attrType: (e, a) => attrs.get(e.toLowerCase())?.get(a.toLowerCase()),
    manyToOne: (e) => m1.get(e.toLowerCase()) ?? [],
    oneToMany: (e) => o2m.get(e.toLowerCase()) ?? [],
  };
}

/** Tables a FetchXML document touches (root + every link-entity), so their metadata can be preloaded. */
export function fetchXmlEntities(xml: string): string[] {
  const p = parseFetchXml(xml);
  if (!p.model) return [];
  const out = new Set<string>([p.model.entity]);
  const walk = (links: FxLink[]) => links.forEach((l) => { out.add(l.name); walk(l.links); });
  walk(p.model.links);
  return Array.from(out).filter(Boolean);
}

/** Tables an OData URL touches: its entity set's table and — through $expand — the related ones are loaded lazily by the root. */
export function oDataSetName(input: string): string {
  const text = stripApiPrefix(input);
  const m = /^([A-Za-z0-9_]+)/.exec(text);
  return m ? m[1] : '';
}

/** Resolve the logical name for an entity set from the cached entity list. */
export async function entityForSet(client: DataverseClient, set: string): Promise<string | undefined> {
  const list = await MetadataService.listEntities(client);
  return list.find((e) => e.EntitySetName.toLowerCase() === set.toLowerCase())?.LogicalName;
}
