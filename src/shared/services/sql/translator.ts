/**
 * SQL AST + metadata → an execution plan made of supported Dataverse operations
 * (FetchXML queries, Web API record writes). Nothing is executed here.
 */
import { OPERATORS, buildFetchXml, emptyFilter, emptyModel, type FxCondition, type FxFilter, type FxLink, type FxModel } from '../fetchxml/FetchXmlModel';
import { buildUpdatePayload, forCreate } from '../recordEditor/RecordEditorService';
import type { ChangeSet, EditorAttribute, EditorKind } from '../recordEditor/types';
import { SqlError } from './lexer';
import type { ColumnRef, CompareOp, DeleteStatement, Expr, InsertStatement, Literal, SelectStatement, Statement, UpdateStatement, ValueExpr } from './parser';
import { parseSql } from './parser';
import { column, readableColumns, type SqlSchema, type SqlTable } from './schema';
import { filterValue, isDateOnlyText, writeValue } from './values';

export const MAX_INSERT_ROWS = 500;
export const MAX_FETCH_TOP = 5000;
const MAX_LINKS = 15;
const MAX_CONDITIONS = 500;

export interface OutputColumn {
  header: string;
  /** Property of the Web API row that holds the value (lookups also use `_<key>_value`). */
  key: string;
  /** Column type, when the output is a stored column (not a count or date part). */
  kind?: EditorKind;
  /** Tables a lookup column can reference. */
  targets?: string[];
}

export interface SelectPlan {
  kind: 'select';
  table: string;
  entitySet: string;
  fetchXml: string;
  columns: OutputColumn[];
  /** TOP / LIMIT. */
  limit?: number;
  aggregate: boolean;
  entities: string[];
  warnings: string[];
}

export interface MetadataPlan {
  kind: 'metadata';
  source: 'entity' | 'attribute' | 'relationship';
  /** Table whose columns / relationships are listed. */
  table?: string;
  statement: SelectStatement;
  requests: string[];
  warnings: string[];
}

export interface WriteRecord { payload: Record<string, unknown> }

export interface InsertPlan {
  kind: 'insert';
  table: string;
  entitySet: string;
  records: WriteRecord[];
  warnings: string[];
}

export interface Assignment { attribute: EditorAttribute; value: unknown; target?: string }

export interface UpdatePlan {
  kind: 'update';
  table: string;
  entitySet: string;
  primaryId: string;
  /** Finds the records the statement applies to. */
  matchFetchXml: string;
  hasWhere: boolean;
  assignments: Assignment[];
  entitySets: Record<string, string>;
  /** Columns shown in the preview of matching records. */
  previewColumns: OutputColumn[];
  warnings: string[];
  /** Where the change comes from, for the request log. Default SQL. */
  source?: string;
}

export interface DeletePlan {
  kind: 'delete';
  table: string;
  entitySet: string;
  primaryId: string;
  matchFetchXml: string;
  hasWhere: boolean;
  previewColumns: OutputColumn[];
  warnings: string[];
  source?: string;
}

export type SqlPlan = SelectPlan | MetadataPlan | InsertPlan | UpdatePlan | DeletePlan;

interface Source {
  alias: string;
  /** Name used in FetchXML (link-entity alias); undefined for the root table. */
  link?: string;
  table: SqlTable;
  node?: FxLink;
}

class Scope {
  readonly sources: Source[] = [];
  find(ref: ColumnRef): { source: Source; attr: EditorAttribute } {
    if (ref.table) {
      const s = this.sources.find((x) => x.alias === ref.table);
      if (!s) throw new SqlError(`Unknown table or alias "${ref.table}".`, { pos: ref.pos });
      return { source: s, attr: column(s.table, ref.name, ref.pos) };
    }
    const hits = this.sources.filter((s) => s.table.attributes.has(ref.name));
    if (hits.length > 1) throw new SqlError(`Column "${ref.name}" is ambiguous: ${hits.map((h) => `${h.alias}.${ref.name}`).join(', ')}.`, { pos: ref.pos });
    const source = hits[0] ?? this.sources[0];
    return { source, attr: column(source.table, ref.name, ref.pos) };
  }
}

const INVERSE: Record<CompareOp, CompareOp> = { '=': '<>', '<>': '=', '<': '>=', '>=': '<', '>': '<=', '<=': '>' };
const FX_OP: Record<CompareOp, string> = { '=': 'eq', '<>': 'ne', '<': 'lt', '>': 'gt', '<=': 'le', '>=': 'ge' };

/** Build a FetchXML filter from a SQL condition; NOT is pushed down to the operators. */
function toFilter(expr: Expr, scope: Scope, root: Source, warnings: string[], negate = false): FxFilter {
  const filter = emptyFilter();
  if (expr.type === 'not') return toFilter(expr.item, scope, root, warnings, !negate);
  if (expr.type === 'and' || expr.type === 'or') {
    filter.type = (expr.type === 'or') !== negate ? 'or' : 'and';
    for (const item of expr.items) {
      const sub = toFilter(item, scope, root, warnings, negate);
      // Flatten single conditions and same-type groups to keep the FetchXML readable.
      if (sub.type === filter.type || sub.conditions.length + sub.filters.length === 1) {
        filter.conditions.push(...sub.conditions);
        filter.filters.push(...sub.filters);
      } else filter.filters.push(sub);
    }
    return filter;
  }

  const { source, attr } = scope.find(expr.column);
  const entityname = source === root ? undefined : source.link;
  const cond = (operator: string, extra: Partial<FxCondition> = {}): FxCondition => ({ attribute: attr.logicalName, operator, ...(entityname ? { entityname } : {}), ...extra });
  const multi = attr.valueKind === 'multichoice';
  /** SQL's "not equal / not in" never matches NULL; say so explicitly. */
  const excludingNull = (c: FxCondition) => filter.conditions.push(c, cond('not-null'));

  switch (expr.type) {
    case 'fetchop': {
      if (negate) throw new SqlError('NOT cannot be applied to FETCH_OP; use the opposite FetchXML operator.', { pos: expr.column.pos });
      const values = expr.values.map((v) => {
        if (v.kind === 'null') throw new SqlError('FETCH_OP values cannot be NULL.', { pos: v.pos });
        return v.value;
      });
      const arity = OPERATORS.find((o) => o.op === expr.operator)?.arity;
      const many = arity === 'many' || arity === 'two' || values.length > 1;
      filter.conditions.push(cond(expr.operator, !values.length ? {} : many ? { values } : { value: values[0] }));
      break;
    }
    case 'null':
      filter.conditions.push(cond(expr.not !== negate ? 'not-null' : 'null'));
      break;
    case 'compare': {
      if (expr.value.kind === 'column') {
        throw new SqlError('Not supported — comparing two columns in WHERE. Column-to-column conditions are only translated in JOIN … ON.', { pos: expr.value.pos, name: 'UnsupportedSql', hint: 'FetchXML offers condition valueof="…" for two columns of the same row: convert the query and edit it in FetchXML Builder.' });
      }
      const op = negate ? INVERSE[expr.op] : expr.op;
      const value = filterValue(attr, expr.value);
      if (multi) {
        if (op !== '=') throw new SqlError(`Multi-select column "${attr.logicalName}" supports =, IN and NOT IN only.`, { pos: expr.column.pos });
        filter.conditions.push(cond('eq', { value }));
      } else if ((attr.valueKind === 'datetime' || attr.valueKind === 'date') && isDateOnlyText(value) && (op === '=' || op === '<>')) {
        if (op === '=') {
          filter.conditions.push(cond('on', { value }));
          if (attr.valueKind === 'datetime') warnings.push(`${attr.logicalName} = '${value}' matches the whole day (in your Dataverse time zone), not only midnight.`);
        } else {
          // There is no "not on" operator: before the previous day or after the next one.
          const shift = (days: number) => new Date(Date.parse(`${value}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
          filter.type = 'or';
          filter.conditions.push(cond('on-or-before', { value: shift(-1) }), cond('on-or-after', { value: shift(1) }));
          warnings.push(`${attr.logicalName} <> '${value}' excludes that whole day.`);
        }
      } else {
        if ((op !== '=' && op !== '<>') && ['lookup', 'customer', 'owner', 'boolean'].includes(attr.valueKind)) {
          throw new SqlError(`Operator ${op} cannot be used on the ${attr.typeName} column "${attr.logicalName}".`, { pos: expr.column.pos });
        }
        if (op === '<>') excludingNull(cond('ne', { value }));
        else filter.conditions.push(cond(FX_OP[op], { value }));
      }
      break;
    }
    case 'in': {
      const not = expr.not !== negate;
      if (expr.values.some((v) => v.kind === 'null')) throw new SqlError('NULL inside IN (…) never matches. Add "OR column IS NULL" instead.', { pos: expr.column.pos });
      const values = expr.values.map((v) => filterValue(attr, v));
      if (multi) filter.conditions.push(cond(not ? 'not-contain-values' : 'contain-values', { values }));
      else if (not) excludingNull(cond('not-in', { values }));
      else filter.conditions.push(cond('in', { values }));
      break;
    }
    case 'between': {
      const not = expr.not !== negate;
      if (!['integer', 'bigint', 'decimal', 'double', 'money', 'date', 'datetime'].includes(attr.valueKind)) throw new SqlError(`BETWEEN works on numbers and dates; "${attr.logicalName}" is ${attr.typeName}.`, { pos: expr.column.pos });
      const values = [filterValue(attr, expr.from), filterValue(attr, expr.to)];
      if (not) excludingNull(cond('not-between', { values }));
      else filter.conditions.push(cond('between', { values }));
      break;
    }
    case 'like': {
      const not = expr.not !== negate;
      if (attr.valueKind !== 'text' && attr.valueKind !== 'memo') throw new SqlError(`LIKE works on text columns; "${attr.logicalName}" is ${attr.typeName}.`, { pos: expr.column.pos, hint: 'For choices compare the option value or label with =; for lookups JOIN the related table and use LIKE on its name column.' });
      if (expr.pattern.kind !== 'string') throw new SqlError('LIKE needs a text pattern in quotes.', { pos: expr.pattern.pos });
      const c = cond(not ? 'not-like' : 'like', { value: expr.pattern.value });
      if (not) excludingNull(c);
      else filter.conditions.push(c);
      break;
    }
  }
  return filter;
}

function countConditions(f: FxFilter): number {
  return f.conditions.length + f.filters.reduce((n, s) => n + countConditions(s), 0);
}

const safeName = (s: string) => {
  const v = s.replace(/[^A-Za-z0-9_]/g, '_');
  return /^[A-Za-z_]/.test(v) ? v : `_${v}`;
};

function unique(base: string, used: Set<string>): string {
  let v = base;
  for (let i = 2; used.has(v.toLowerCase()); i++) v = `${base}_${i}`;
  used.add(v.toLowerCase());
  return v;
}

function andAll(items: Expr[]): Expr[] {
  return items.flatMap((e) => (e.type === 'and' ? andAll(e.items) : [e]));
}

async function buildSources(s: SelectStatement, schema: SqlSchema, model: FxModel, warnings: string[]): Promise<Scope> {
  const scope = new Scope();
  const rootTable = await schema.table(s.from.name, s.from.pos);
  scope.sources.push({ alias: (s.from.alias ?? s.from.name).toLowerCase(), table: rootTable });
  model.entity = rootTable.entity.LogicalName;
  if (s.joins.length > MAX_LINKS) throw new SqlError(`Dataverse allows at most ${MAX_LINKS} joins in one query.`);
  const linkNames = new Set<string>();

  for (const join of s.joins) {
    const table = await schema.table(join.table.name, join.table.pos);
    const alias = (join.table.alias ?? join.table.name).toLowerCase();
    if (scope.sources.some((x) => x.alias === alias)) throw new SqlError(`Alias "${alias}" is used twice; give each joined table its own alias.`, { pos: join.table.pos });
    const link = unique(safeName(alias), linkNames);
    const node: FxLink = { name: table.entity.LogicalName, from: '', to: '', alias: link, linkType: join.type === 'left' ? 'outer' : 'inner', allAttributes: false, attributes: [], filter: emptyFilter(), orders: [], links: [] };
    const source: Source = { alias, link, table, node };
    scope.sources.push(source);

    const extra: Expr[] = [];
    let parent: Source | undefined;
    for (const e of andAll([join.on])) {
      if (e.type === 'compare' && e.value.kind === 'column') {
        const l = scope.find(e.column);
        const r = scope.find(e.value.ref);
        const [mine, other] = l.source === source ? [l, r] : [r, l];
        if (parent || e.op !== '=' || mine.source !== source || other.source === source) {
          throw new SqlError('JOIN … ON supports exactly one equality between the joined table and an earlier table (plus filters on the joined table).', { pos: e.column.pos, name: 'UnsupportedSql' });
        }
        parent = other.source;
        node.from = mine.attr.logicalName;
        node.to = other.attr.logicalName;
      } else extra.push(e);
    }
    if (!parent) throw new SqlError('JOIN … ON needs an equality between a column of each table, e.g. ON c.parentcustomerid = a.accountid.', { pos: join.table.pos });
    if (extra.length) {
      const only = new Scope();
      only.sources.push(source);
      // Within a link-entity filter the joined table is the local one, so no entityname is needed.
      node.filter = toFilter(extra.length === 1 ? extra[0] : { type: 'and', items: extra }, only, source, warnings);
    }
    (parent.node ? parent.node.links : model.links).push(node);
  }
  return scope;
}

const AGG_LABEL = (e: Extract<ValueExpr, { type: 'aggregate' }>) => (e.column ? `${e.fn}_${e.column.name}` : 'count');
const sameRef = (scope: Scope, a: ColumnRef, b: ColumnRef) => {
  const x = scope.find(a);
  const y = scope.find(b);
  return x.source === y.source && x.attr === y.attr;
};
const sameExpr = (scope: Scope, a: ValueExpr, b: ValueExpr): boolean => {
  if (a.type === 'column' && b.type === 'column') return sameRef(scope, a.ref, b.ref);
  if (a.type === 'datepart' && b.type === 'datepart') return a.part === b.part && sameRef(scope, a.ref, b.ref);
  if (a.type === 'aggregate' && b.type === 'aggregate') return a.fn === b.fn && a.distinct === b.distinct && (a.column && b.column ? sameRef(scope, a.column, b.column) : a.column === b.column);
  return false;
};

async function selectPlan(s: SelectStatement, schema: SqlSchema): Promise<SelectPlan> {
  const warnings: string[] = [];
  const model = emptyModel();
  const scope = await buildSources(s, schema, model, warnings);
  const root = scope.sources[0];
  const aggregate = s.groupBy.length > 0 || s.items.some((i) => i.type === 'aggregate' || i.type === 'datepart');
  model.aggregate = aggregate;
  model.distinct = s.distinct && !aggregate;
  if (s.where) model.filter = toFilter(s.where, scope, root, warnings);

  const columns: OutputColumn[] = [];
  const headers = new Set<string>();
  const aliases = new Set<string>(scope.sources.map((x) => x.link ?? '').filter(Boolean));
  const attrsOf = (src: Source) => (src.node ? src.node.attributes : model.attributes);
  const addColumn = (header: string, key: string, attr?: EditorAttribute) =>
    columns.push({ header: unique(header, headers), key, ...(attr ? { kind: attr.valueKind, ...(attr.targets ? { targets: attr.targets } : {}) } : {}) });

  /** Select a plain column; linked columns get an alias so the response key is predictable. */
  const plain = (src: Source, attr: EditorAttribute): string => {
    const list = attrsOf(src);
    const existing = list.find((a) => a.name === attr.logicalName && !a.aggregate && !a.groupby);
    if (existing) return existing.alias ?? existing.name;
    const alias = src.node ? unique(`${src.link}_${attr.logicalName}`, aliases) : undefined;
    list.push({ name: attr.logicalName, ...(alias ? { alias } : {}) });
    return alias ?? attr.logicalName;
  };

  /** Items with their FetchXML alias, so ORDER BY can refer to them in aggregate queries. */
  const selected: { expr: ValueExpr; alias: string; name?: string }[] = [];
  const addExpr = (expr: ValueExpr, name: string | undefined, output: boolean): string => {
    if (!aggregate) {
      if (expr.type !== 'column') throw new SqlError('Aggregates and date parts need an aggregate query.');
      const { source, attr } = scope.find(expr.ref);
      const key = plain(source, attr);
      if (output) addColumn(name ?? (source === root ? attr.logicalName : `${source.alias}.${attr.logicalName}`), key, attr);
      return key;
    }
    let src: Source;
    let attrName: string;
    const fx: { aggregate?: string; groupby?: boolean; dategrouping?: string; distinct?: boolean } = {};
    let header: string;
    /** The column whose type the result keeps. */
    let typed: EditorAttribute | undefined;
    if (expr.type === 'aggregate') {
      if (expr.column) {
        const { source, attr } = scope.find(expr.column);
        const numeric = ['integer', 'bigint', 'decimal', 'double', 'money'].includes(attr.valueKind);
        if ((expr.fn === 'sum' || expr.fn === 'avg') && !numeric) throw new SqlError(`${expr.fn.toUpperCase()} needs a numeric column; "${attr.logicalName}" is ${attr.typeName}.`, { pos: expr.column.pos });
        if ((expr.fn === 'min' || expr.fn === 'max') && !numeric && attr.valueKind !== 'date' && attr.valueKind !== 'datetime') throw new SqlError(`Dataverse supports ${expr.fn.toUpperCase()} on numbers and dates only; "${attr.logicalName}" is ${attr.typeName}.`, { pos: expr.column.pos, hint: `For the first value in order use SELECT TOP 1 ${attr.logicalName} … ORDER BY ${attr.logicalName}.` });
        src = source;
        attrName = attr.logicalName;
        if (expr.fn !== 'count') typed = attr;
      } else {
        src = root;
        attrName = root.table.entity.PrimaryIdAttribute;
      }
      fx.aggregate = expr.fn === 'count' ? (expr.column ? 'countcolumn' : 'count') : expr.fn;
      if (expr.distinct) fx.distinct = true;
      header = AGG_LABEL(expr);
    } else {
      const { source, attr } = scope.find(expr.ref);
      src = source;
      attrName = attr.logicalName;
      fx.groupby = true;
      if (expr.type === 'datepart') {
        if (attr.valueKind !== 'date' && attr.valueKind !== 'datetime') throw new SqlError(`${expr.part.toUpperCase()}() needs a date column.`, { pos: expr.ref.pos });
        fx.dategrouping = expr.part;
        header = `${expr.part}_${attr.logicalName}`;
      } else {
        header = source === root ? attr.logicalName : `${source.alias}.${attr.logicalName}`;
        typed = attr;
      }
    }
    const alias = unique(safeName(name ?? header), aliases);
    attrsOf(src).push({ name: attrName, alias, ...fx });
    if (output) addColumn(name ?? header, alias, typed);
    selected.push({ expr, alias, name });
    return alias;
  };

  for (const item of s.items) {
    if (item.type === 'star') {
      if (aggregate) throw new SqlError('SELECT * cannot be combined with aggregates or GROUP BY.', { pos: item.pos });
      const sources = item.table ? scope.sources.filter((x) => x.alias === item.table) : scope.sources;
      if (!sources.length) throw new SqlError(`Unknown table or alias "${item.table}".`, { pos: item.pos });
      for (const src of sources) {
        for (const attr of readableColumns(src.table)) {
          if (!src.node) {
            // The root uses <all-attributes/>; no need to list every column in the XML.
            model.allAttributes = true;
            addColumn(attr.logicalName, attr.logicalName, attr);
          } else addColumn(`${src.alias}.${attr.logicalName}`, plain(src, attr), attr);
        }
      }
    } else {
      if (aggregate && item.type !== 'aggregate' && !s.groupBy.some((g) => sameExpr(scope, g, item))) {
        const ref = item.ref;
        throw new SqlError(`Column "${ref.name}" must appear in GROUP BY or inside an aggregate function.`, { pos: ref.pos });
      }
      addExpr(item, item.alias, true);
    }
  }
  if (model.allAttributes) model.attributes = [];
  // Group-by columns that are not selected still have to be in the query.
  for (const g of s.groupBy) {
    if (g.type === 'aggregate') throw new SqlError('GROUP BY cannot contain an aggregate function.', { pos: g.pos });
    if (!selected.some((x) => sameExpr(scope, x.expr, g))) addExpr(g, undefined, false);
  }

  for (const o of s.orderBy) {
    // ORDER BY may name a SELECT alias.
    let expr = o.expr;
    if (expr.type === 'column' && !expr.ref.table) {
      const name = expr.ref.name;
      const aliased = s.items.find((i) => i.type !== 'star' && i.alias?.toLowerCase() === name);
      if (aliased && aliased.type !== 'star') expr = aliased;
    }
    if (aggregate) {
      const hit = selected.find((x) => sameExpr(scope, x.expr, expr));
      if (!hit) throw new SqlError('In an aggregate query, ORDER BY must use a grouped column or an aggregate from the SELECT list.');
      model.orders.push({ alias: hit.alias, descending: o.descending });
    } else {
      if (expr.type !== 'column') throw new SqlError('ORDER BY supports columns and SELECT aliases.');
      const { source, attr } = scope.find(expr.ref);
      if (s.distinct && !model.allAttributes && !attrsOf(source).some((a) => a.name === attr.logicalName)) throw new SqlError('With DISTINCT, ORDER BY columns must appear in the SELECT list.', { pos: expr.ref.pos });
      model.orders.push({ attribute: attr.logicalName, descending: o.descending, ...(source === root ? {} : { entityname: source.link }) });
      if (['choice', 'state', 'status', 'lookup', 'customer', 'owner'].includes(attr.valueKind)) warnings.push(`Dataverse sorts ${attr.logicalName} by its label, not by the stored value.`);
    }
  }

  if (s.top && !aggregate && s.top <= MAX_FETCH_TOP) model.top = s.top;
  if (countConditions(model.filter) + s.joins.length > MAX_CONDITIONS) throw new SqlError(`Dataverse allows at most ${MAX_CONDITIONS} conditions and joins in one query.`);
  if (aggregate) warnings.push('Dataverse aggregates at most 50,000 rows and returns an error above that: filter the data if you hit it.');
  if (s.joins.length && s.items.some((i) => i.type === 'star')) warnings.push('SELECT * with joins returns every column of every joined table; list columns for faster queries.');

  return {
    kind: 'select',
    table: root.table.entity.LogicalName,
    entitySet: root.table.entity.EntitySetName,
    fetchXml: buildFetchXml(model),
    columns,
    limit: s.top,
    aggregate,
    entities: [...new Set(scope.sources.map((x) => x.table.entity.LogicalName))],
    warnings,
  };
}

function metadataPlan(s: SelectStatement): MetadataPlan {
  const name = s.from.name;
  const source = name === 'entity' ? 'entity' : name === 'attribute' ? 'attribute' : name === 'relationship' || name === 'lookup' ? 'relationship' : undefined;
  if (!source) throw new SqlError(`Unknown metadata table "metadata.${name}". Available: metadata.entity, metadata.attribute, metadata.relationship.`, { pos: s.from.pos });
  if (s.joins.length || s.groupBy.length || s.distinct || s.items.some((i) => i.type !== 'star' && i.type !== 'column')) throw new SqlError('Metadata queries support columns, WHERE, ORDER BY and TOP only.', { pos: s.from.pos, name: 'UnsupportedSql' });
  let table: string | undefined;
  if (source !== 'entity') {
    const eq = (s.where ? andAll([s.where]) : []).find((e) => e.type === 'compare' && e.op === '=' && e.column.name === 'entitylogicalname' && e.value.kind === 'string');
    if (eq?.type === 'compare' && eq.value.kind !== 'column') table = eq.value.value.toLowerCase();
    if (!table) throw new SqlError(`metadata.${name} needs a table filter: WHERE entitylogicalname = 'account' (combined with AND).`, { pos: s.from.pos });
    if (!/^[a-z_][a-z0-9_]*$/.test(table)) throw new SqlError('Invalid table logical name.', { pos: s.from.pos });
  }
  const requests = source === 'entity'
    ? ['GET EntityDefinitions']
    : source === 'attribute'
      ? [`GET EntityDefinitions(LogicalName='${table}')/Attributes`]
      : [`GET EntityDefinitions(LogicalName='${table}')/ManyToOneRelationships`, `GET EntityDefinitions(LogicalName='${table}')/OneToManyRelationships`];
  return { kind: 'metadata', source, table, statement: s, requests, warnings: ['Metadata queries are filtered and sorted in PPSC after the metadata API returns.'] };
}

const LOOKUP_KINDS = new Set(['lookup', 'customer', 'owner']);

/** Resolve column = value pairs, pairing polymorphic lookups with their `<column>type` pseudo-column. */
function assignments(table: SqlTable, pairs: { column: ColumnRef; value: Literal }[], op: 'create' | 'update', warnings: string[]): Assignment[] {
  const name = table.entity.LogicalName;
  const types = new Map<string, Literal>();
  const rest: typeof pairs = [];
  const seen = new Set<string>();
  for (const p of pairs) {
    if (p.column.table && p.column.table !== name) throw new SqlError(`Unknown table "${p.column.table}".`, { pos: p.column.pos });
    if (seen.has(p.column.name)) throw new SqlError(`Column "${p.column.name}" is assigned twice.`, { pos: p.column.pos });
    seen.add(p.column.name);
    const base = p.column.name.endsWith('type') ? table.attributes.get(p.column.name.slice(0, -4)) : undefined;
    if (base && LOOKUP_KINDS.has(base.valueKind) && !table.attributes.has(p.column.name)) types.set(base.logicalName, p.value);
    else rest.push(p);
  }
  const attrs = [...table.attributes.values()];
  const usable = new Map((op === 'create' ? forCreate(attrs) : attrs).map((a) => [a.logicalName, a]));
  const out = rest.map(({ column: ref, value }): Assignment => {
    const a = usable.get(column(table, ref.name, ref.pos).logicalName)!;
    const primaryOnCreate = op === 'create' && a.isPrimaryId;
    if (!a.editable && !primaryOnCreate) throw new SqlError(`Column "${a.logicalName}" cannot be ${op === 'create' ? 'set on create' : 'updated'}: ${a.readOnlyReason}.`, { pos: ref.pos });
    const v = primaryOnCreate ? filterValue(a, value) : writeValue(a, value, warnings);
    let target: string | undefined;
    if (LOOKUP_KINDS.has(a.valueKind) && v !== null) {
      const given = types.get(a.logicalName)?.value.toLowerCase();
      if (given && !a.targets?.includes(given)) throw new SqlError(`"${a.logicalName}" cannot reference "${given}". Allowed: ${a.targets?.join(', ')}.`, { pos: ref.pos });
      target = given ?? (a.targets?.length === 1 ? a.targets[0] : undefined);
      if (!target) throw new SqlError(`"${a.logicalName}" can reference several tables (${a.targets?.join(', ')}). Add the column ${a.logicalName}type with the table name, e.g. ${a.logicalName}type = '${a.targets?.[0]}'.`, { pos: ref.pos });
    }
    return { attribute: primaryOnCreate ? { ...a, editable: true, kind: 'text' } : a, value: v, target };
  });
  for (const t of types.keys()) if (!out.some((x) => x.attribute.logicalName === t)) throw new SqlError(`${t}type was given without ${t}.`);
  return out;
}

/** Web API body for one record, built by the record editor's payload builder. */
export function recordPayload(list: Assignment[], entitySets: Record<string, string>, originalTargets: Record<string, string | undefined> = {}, create = false): Record<string, unknown> {
  const changes: ChangeSet = {};
  for (const { attribute: a, value, target } of list) {
    if (create && value === null) continue;
    const lookup = LOOKUP_KINDS.has(a.valueKind);
    const original = lookup && originalTargets[a.logicalName] ? { entity: originalTargets[a.logicalName]!, id: '' } : null;
    const proposed = lookup && value !== null ? { entity: target!, id: value as string } : value;
    changes[a.logicalName] = { logicalName: a.logicalName, original, proposed, modified: true } as ChangeSet[string];
  }
  // 'date' conversion for DateTime-behaviour columns is handled by the shared builder.
  return buildUpdatePayload(changes, list.map((x) => x.attribute), entitySets).payload;
}

async function entitySetMap(schema: SqlSchema): Promise<Record<string, string>> {
  return Object.fromEntries((await schema.tables()).map((e) => [e.LogicalName, e.EntitySetName]));
}

async function insertPlan(s: InsertStatement, schema: SqlSchema): Promise<InsertPlan> {
  const table = await schema.table(s.table.name, s.table.pos);
  if (s.rows.length > MAX_INSERT_ROWS) throw new SqlError(`INSERT is limited to ${MAX_INSERT_ROWS} rows per statement.`, { hint: 'Use the Data Migrator or Create / Update from JSON for larger loads.' });
  const warnings: string[] = [];
  const sets = await entitySetMap(schema);
  const records = s.rows.map((row) => ({
    payload: recordPayload(assignments(table, s.columns.map((c, i) => ({ column: c, value: row[i] })), 'create', warnings), sets, {}, true),
  }));
  return { kind: 'insert', table: table.entity.LogicalName, entitySet: table.entity.EntitySetName, records, warnings: [...new Set(warnings)] };
}

/** The query that finds the records an UPDATE / DELETE applies to. */
function matchQuery(table: SqlTable, tableRefName: string, where: Expr | undefined, extraColumns: string[], warnings: string[]) {
  const model = emptyModel(table.entity.LogicalName);
  const scope = new Scope();
  const root: Source = { alias: tableRefName, table };
  scope.sources.push(root);
  if (where) model.filter = toFilter(where, scope, root, warnings);
  const primaryId = table.entity.PrimaryIdAttribute;
  const name = table.entity.PrimaryNameAttribute;
  const cols = [...new Set([primaryId, ...(table.attributes.has(name) ? [name] : []), ...extraColumns])];
  model.attributes = cols.map((c) => ({ name: c }));
  model.orders = [{ attribute: primaryId, descending: false }];
  if (where && !countConditions(model.filter)) throw new SqlError('The WHERE clause produced no conditions; refusing to run it against every record.');
  if (countConditions(model.filter) > MAX_CONDITIONS) throw new SqlError(`Dataverse allows at most ${MAX_CONDITIONS} conditions in one query.`);
  return { matchFetchXml: buildFetchXml(model), primaryId, previewColumns: cols.map((c) => ({ header: c, key: c })) };
}

async function updatePlan(s: UpdateStatement, schema: SqlSchema): Promise<UpdatePlan> {
  const table = await schema.table(s.table.name, s.table.pos);
  const warnings: string[] = [];
  const list = assignments(table, s.set, 'update', warnings);
  const match = matchQuery(table, s.table.name, s.where, list.map((x) => x.attribute.logicalName), warnings);
  return {
    kind: 'update',
    table: table.entity.LogicalName,
    entitySet: table.entity.EntitySetName,
    hasWhere: !!s.where,
    assignments: list,
    entitySets: await entitySetMap(schema),
    ...match,
    warnings,
  };
}

async function deletePlan(s: DeleteStatement, schema: SqlSchema): Promise<DeletePlan> {
  const table = await schema.table(s.table.name, s.table.pos);
  const warnings: string[] = [];
  const match = matchQuery(table, s.table.name, s.where, [], warnings);
  return { kind: 'delete', table: table.entity.LogicalName, entitySet: table.entity.EntitySetName, hasWhere: !!s.where, ...match, warnings };
}

export async function translate(statement: Statement, schema: SqlSchema): Promise<SqlPlan> {
  const table = statement.kind === 'select' ? statement.from : statement.table;
  if (table.schema === 'metadata') {
    if (statement.kind !== 'select') throw new SqlError('Metadata is read-only here: only SELECT can be used on metadata.* tables.', { pos: table.pos });
    return metadataPlan(statement);
  }
  if (table.schema && table.schema !== 'dbo') throw new SqlError(`Unknown schema "${table.schema}". Use a table logical name, or metadata.entity / metadata.attribute / metadata.relationship.`, { pos: table.pos });
  switch (statement.kind) {
    case 'select': return selectPlan(statement, schema);
    case 'insert': return insertPlan(statement, schema);
    case 'update': return updatePlan(statement, schema);
    case 'delete': return deletePlan(statement, schema);
  }
}

export async function translateSql(sql: string, schema: SqlSchema): Promise<SqlPlan> {
  return translate(parseSql(sql), schema);
}
