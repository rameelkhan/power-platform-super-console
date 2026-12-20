/**
 * FetchXML → SQL, in the dialect the SQL Query tool reads back. Pure. A part of
 * the query that cannot be expressed stops the conversion: dropping a filter
 * would silently widen the result.
 */
import type { ODataContext } from '../fetchxml/FetchXmlODataConverter';
import { OPERATORS, parseFetchXml, type FxAttribute, type FxCondition, type FxFilter, type FxLink, type FxModel } from '../fetchxml/FetchXmlModel';
import { RESERVED_WORDS } from './parser';

export interface SqlConversion { output: string; warnings: string[]; error?: string }

const NUMERIC = new Set(['integer', 'bigint', 'decimal', 'double', 'money', 'picklist', 'state', 'status', 'boolean']);
const COMPARE: Record<string, string> = { eq: '=', ne: '<>', gt: '>', ge: '>=', lt: '<', le: '<=' };
/** Operators SQL words exclude NULL for, while FetchXML may not. */
const NEGATED = new Set(['ne', 'not-like', 'not-in', 'not-between']);
const DATE_PARTS = new Set(['day', 'week', 'month', 'quarter', 'year']);
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const ident = (s: string) => (/^[A-Za-z_]\w*$/.test(s) && !RESERVED_WORDS.has(s.toLowerCase()) ? s : `[${s.replace(/]/g, ']]')}]`);
const quote = (v: string) => `'${v.replace(/'/g, "''")}'`;
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Constructs the FetchXML model does not keep, or keeps with a different meaning. */
function blocking(xml: string, unsupported: string[]): string[] {
  const out = unsupported.filter((u) => u.includes('<') || u.includes('"valueof"'));
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  for (const l of Array.from(doc.getElementsByTagName('link-entity'))) {
    const type = l.getAttribute('link-type');
    if (type && type !== 'inner' && type !== 'outer') out.push(`link-type "${type}"`);
  }
  if (Array.from(doc.getElementsByTagName('attribute')).some((a) => a.hasAttribute('rowaggregate'))) out.push('rowaggregate');
  if (doc.documentElement.getAttribute('datasource')) out.push('datasource (retained / deleted rows)');
  return out;
}

interface Named { link: FxLink; alias: string; parent: string }

class Writer {
  warnings = new Set<string>();
  private joins: Named[] = [];

  constructor(private readonly m: FxModel, private readonly ctx?: ODataContext) {
    const used = new Set([m.entity.toLowerCase()]);
    const walk = (links: FxLink[], parent: string) => {
      for (const link of links) {
        if (!link.name || !link.from || !link.to) throw new Error(`link-entity "${link.name || '?'}" needs name, from and to to become a JOIN.`);
        const base = link.alias || link.name;
        let alias = base;
        for (let i = 2; used.has(alias.toLowerCase()); i++) alias = `${base}_${i}`;
        used.add(alias.toLowerCase());
        this.joins.push({ link, alias, parent });
        walk(link.links, alias);
      }
    };
    walk(m.links, m.entity);
  }

  private tableOf(alias: string): string {
    return this.joins.find((j) => j.alias === alias)?.link.name ?? this.m.entity;
  }

  /** Columns are qualified only when there is a join. */
  private col(alias: string, name: string): string {
    return this.joins.length ? `${ident(alias)}.${ident(name)}` : ident(name);
  }

  private aliasFor(entityname: string): string {
    const hit = this.joins.find((j) => j.link.alias === entityname) ?? this.joins.find((j) => j.link.name === entityname);
    if (!hit) throw new Error(`A condition or order refers to the unknown link "${entityname}".`);
    return hit.alias;
  }

  private typeOf(alias: string, attribute: string): string | undefined {
    return this.ctx?.attrType(this.tableOf(alias), attribute);
  }

  private literal(alias: string, attribute: string, value: string): string {
    const type = this.typeOf(alias, attribute)?.toLowerCase();
    const numeric = type ? NUMERIC.has(type) : true;
    return numeric && /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(value) ? value : quote(value);
  }

  private condition(c: FxCondition, defaultAlias: string): string {
    const alias = c.entityname ? this.aliasFor(c.entityname) : defaultAlias;
    const col = this.col(alias, c.attribute);
    const lit = (v: string) => this.literal(alias, c.attribute, v);
    const values = c.values ?? (c.value !== undefined ? [c.value] : []);
    const list = () => values.map(lit).join(', ');
    const one = () => {
      if (values.length !== 1) throw new Error(`Condition "${c.attribute} ${c.operator}" needs one value.`);
      return values[0];
    };
    const multi = this.typeOf(alias, c.attribute) === 'Virtual';
    const op = c.operator;

    if (op in COMPARE) {
      const v = one();
      if (DATE_ONLY.test(v) && this.typeOf(alias, c.attribute) === 'DateTime' && (op === 'eq' || op === 'ne')) {
        this.warnings.add(`${c.attribute}: in SQL a date without a time compares the whole day.`);
      }
      return `${col} ${COMPARE[op]} ${lit(v)}`;
    }
    switch (op) {
      case 'like': return `${col} LIKE ${quote(one())}`;
      case 'not-like': return `${col} NOT LIKE ${quote(one())}`;
      case 'begins-with': return `${col} LIKE ${quote(`${one()}%`)}`;
      case 'ends-with': return `${col} LIKE ${quote(`%${one()}`)}`;
      case 'not-begin-with': return `${col} NOT LIKE ${quote(`${one()}%`)}`;
      case 'not-end-with': return `${col} NOT LIKE ${quote(`%${one()}`)}`;
      case 'null': return `${col} IS NULL`;
      case 'not-null': return `${col} IS NOT NULL`;
      case 'in': if (!multi) return `${col} IN (${list()})`; break;
      case 'not-in': if (!multi) return `${col} NOT IN (${list()})`; break;
      case 'contain-values': return `${col} IN (${list()})`;
      case 'not-contain-values': return `${col} NOT IN (${list()})`;
      case 'between':
      case 'not-between':
        if (values.length !== 2) throw new Error(`Condition "${c.attribute} ${op}" needs two values.`);
        return `${col} ${op === 'between' ? '' : 'NOT '}BETWEEN ${lit(values[0])} AND ${lit(values[1])}`;
      case 'on': if (DATE_ONLY.test(one())) return `${col} = ${quote(one())}`; break;
      case 'on-or-after': if (DATE_ONLY.test(one())) return `${col} >= ${quote(one())}`; break;
      case 'on-or-before': if (DATE_ONLY.test(one())) return `${col} < ${quote(nextDay(one()))}`; break;
    }
    if (!/^[a-z][a-z0-9-]*$/.test(op)) throw new Error(`Unknown operator "${op}".`);
    if (!OPERATORS.some((o) => o.op === op)) this.warnings.add(`Operator "${op}" is passed through unchecked.`);
    this.warnings.add("FETCH_OP(column, 'operator', values…) is a PPSC extension for FetchXML operators SQL has no word for; SQL Query runs it, other SQL tools will not.");
    return `FETCH_OP(${[col, quote(op), ...values.map(lit)].join(', ')})`;
  }

  filter(f: FxFilter, alias: string, nested: boolean): string {
    const same = (a: FxCondition, b: FxCondition) => a.attribute === b.attribute && a.entityname === b.entityname;
    const guarded = (c: FxCondition) => f.type === 'and' && f.conditions.some((o) => o.operator === 'not-null' && same(o, c));
    // The SQL words already exclude NULL, so an explicit not-null beside them is redundant.
    const conditions = f.conditions.filter((c) => !(f.type === 'and' && c.operator === 'not-null' && f.conditions.some((o) => NEGATED.has(o.operator) && same(o, c))));
    for (const c of conditions) {
      if (NEGATED.has(c.operator) && !guarded(c)) {
        this.warnings.add(`${c.attribute}: SQL <> / NOT never matches empty values; the FetchXML condition may. Add "OR ${c.attribute} IS NULL" if you need them.`);
      }
    }
    const parts = [...conditions.map((c) => this.condition(c, alias)), ...f.filters.map((s) => this.filter(s, alias, true))].filter(Boolean);
    const text = parts.join(` ${f.type.toUpperCase()} `);
    return nested && parts.length > 1 ? `(${text})` : text;
  }

  private selectItem(a: FxAttribute, alias: string): string {
    const col = this.col(alias, a.name);
    let expr = col;
    if (a.aggregate) {
      const fn = a.aggregate === 'countcolumn' ? 'COUNT' : a.aggregate.toUpperCase();
      if (!['COUNT', 'SUM', 'AVG', 'MIN', 'MAX'].includes(fn)) throw new Error(`Aggregate "${a.aggregate}" has no SQL equivalent.`);
      expr = a.aggregate === 'count' ? 'COUNT(*)' : `${fn}(${a.distinct ? 'DISTINCT ' : ''}${col})`;
    } else if (a.dategrouping) {
      if (!DATE_PARTS.has(a.dategrouping)) throw new Error(`Date grouping "${a.dategrouping}" has no SQL equivalent.`);
      expr = `${a.dategrouping.toUpperCase()}(${col})`;
    }
    // Aliases the SQL translator generates for joined columns add nothing.
    const redundant = !a.alias || (!a.aggregate && !a.dategrouping && (a.alias === a.name || a.alias === `${alias}_${a.name}`));
    return redundant ? expr : `${expr} AS ${ident(a.alias!)}`;
  }

  write(): string {
    const m = this.m;
    const sources = [
      { alias: m.entity, all: m.allAttributes, attributes: m.attributes, orders: m.orders },
      ...this.joins.map((j) => ({ alias: j.alias, all: j.link.allAttributes, attributes: j.link.attributes, orders: j.link.orders })),
    ];
    const select: string[] = [];
    const group: string[] = [];
    for (const s of sources) {
      if (s.all && !m.aggregate) select.push(this.joins.length ? `${ident(s.alias)}.*` : '*');
      else {
        for (const a of s.attributes) {
          select.push(this.selectItem(a, s.alias));
          if (a.groupby) group.push(a.dategrouping ? `${a.dategrouping.toUpperCase()}(${this.col(s.alias, a.name)})` : this.col(s.alias, a.name));
        }
      }
    }
    if (!select.length) {
      select.push(this.col(m.entity, this.ctx?.primaryId(m.entity) ?? `${m.entity}id`));
      this.warnings.add('The query selects no columns; Dataverse returns the record id.');
    }

    const lines = [`SELECT ${m.distinct ? 'DISTINCT ' : ''}${m.top ? `TOP ${m.top} ` : ''}${select.join(', ')}`, `FROM ${ident(m.entity)}`];
    for (const j of this.joins) {
      const table = j.alias === j.link.name ? ident(j.link.name) : `${ident(j.link.name)} AS ${ident(j.alias)}`;
      let on = `${ident(j.alias)}.${ident(j.link.from)} = ${ident(j.parent)}.${ident(j.link.to)}`;
      const extra = this.filter(j.link.filter, j.alias, true);
      if (extra) on += ` AND ${extra}`;
      lines.push(`${j.link.linkType === 'outer' ? 'LEFT' : 'INNER'} JOIN ${table} ON ${on}`);
    }
    const where = this.filter(m.filter, m.entity, false);
    if (where) lines.push(`WHERE ${where}`);
    if (group.length) lines.push(`GROUP BY ${group.join(', ')}`);
    // Dataverse applies root orders first, then those inside link-entities.
    const orders = sources.flatMap((s) => s.orders.map((o) => {
      const by = o.alias ? ident(o.alias) : this.col(o.entityname ? this.aliasFor(o.entityname) : s.alias, o.attribute ?? '');
      return `${by}${o.descending ? ' DESC' : ''}`;
    }));
    if (orders.length) lines.push(`ORDER BY ${orders.join(', ')}`);
    if (m.count || m.page) this.warnings.add('count / page are paging settings, not part of the query, and were left out.');
    if (m.noLock || m.returnTotal) this.warnings.add('no-lock / returntotalrecordcount have no SQL equivalent and were left out.');
    return lines.join('\n');
  }
}

export function fetchXmlToSql(xml: string, ctx?: ODataContext): SqlConversion {
  const parsed = parseFetchXml(xml);
  if (parsed.error || !parsed.model) return { output: '', warnings: [], error: parsed.error ?? 'Invalid FetchXML.' };
  const blocked = blocking(xml, parsed.unsupported);
  if (blocked.length) return { output: '', warnings: [], error: `This query uses something SQL cannot express here: ${blocked.join(', ')}.` };
  try {
    const writer = new Writer(parsed.model, ctx);
    const output = writer.write();
    for (const u of parsed.unsupported) if (!/"ui(name|type)"/.test(u)) writer.warnings.add(`Ignored: ${u}.`);
    return { output, warnings: [...writer.warnings] };
  } catch (e) {
    return { output: '', warnings: [], error: (e as Error).message };
  }
}
