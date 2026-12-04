import type { DataverseClient } from '../../dataverse/DataverseClient';
import type { FilterCondition, FilterGroup, FilterOperator, TableConfig } from './types';

/**
 * FetchXML building, validation, attribute projection, counting and paging.
 *
 * Paging uses the FetchXML paging cookie returned by the Web API
 * (@Microsoft.Dynamics.CRM.fetchxmlpagingcookie) so arbitrarily large result
 * sets are streamed page by page — nothing is accumulated in memory here.
 */

export const NO_VALUE_OPERATORS = new Set<FilterOperator>(['null', 'not-null', 'today', 'yesterday', 'this-month', 'last-month', 'this-year']);

export const OPERATOR_LABELS: Record<FilterOperator, string> = {
  eq: 'Equals', ne: 'Does not equal', contains: 'Contains', 'not-contains': 'Does not contain', like: 'Like (%)', 'not-like': 'Not like (%)',
  'begins-with': 'Begins with', 'ends-with': 'Ends with', 'not-begin-with': 'Does not begin with', 'not-end-with': 'Does not end with',
  gt: 'Greater than', ge: 'Greater or equal', lt: 'Less than', le: 'Less or equal', null: 'Is null', 'not-null': 'Is not null',
  on: 'On (date)', 'on-or-after': 'On or after', 'on-or-before': 'On or before', 'last-x-days': 'Last X days', 'next-x-days': 'Next X days',
  today: 'Today', yesterday: 'Yesterday', 'this-month': 'This month', 'last-month': 'Last month', 'this-year': 'This year', in: 'In (comma list)',
};

export function escapeXml(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function conditionXml(c: FilterCondition, alias?: string): string {
  const entityAttr = alias ? ` entityname="${alias}"` : '';
  const attr = ` attribute="${escapeXml(c.attribute)}"`;
  const v = c.value ?? '';
  switch (c.operator) {
    case 'contains':
      return `<condition${entityAttr}${attr} operator="like" value="%${escapeXml(v)}%" />`;
    case 'not-contains':
      return `<condition${entityAttr}${attr} operator="not-like" value="%${escapeXml(v)}%" />`;
    case 'in': {
      const values = v.split(',').map((x) => x.trim()).filter(Boolean);
      return `<condition${entityAttr}${attr} operator="in">${values.map((x) => `<value>${escapeXml(x)}</value>`).join('')}</condition>`;
    }
    default:
      if (NO_VALUE_OPERATORS.has(c.operator)) return `<condition${entityAttr}${attr} operator="${c.operator}" />`;
      return `<condition${entityAttr}${attr} operator="${c.operator}" value="${escapeXml(v)}" />`;
  }
}

/**
 * Generate FetchXML from the dynamic filter builder. Related-table conditions
 * use an OUTER link-entity with an alias and `entityname` on the condition, so
 * they participate correctly in both AND and OR groups.
 */
export function buildFetchXml(
  table: Pick<TableConfig, 'logicalName' | 'primaryIdAttribute'>,
  attributes: string[],
  group: FilterGroup,
  pkOf: (entity: string) => string = (e) => `${e}id`,
): string {
  const attrs = Array.from(new Set([table.primaryIdAttribute, ...attributes]));
  const links = new Map<string, { lookup: string; entity: string; alias: string }>();
  for (const c of group.conditions) {
    if (!c.via) continue;
    const key = `${c.via.lookup}|${c.via.entity}`;
    if (!links.has(key)) links.set(key, { ...c.via, alias: `l${links.size + 1}` });
  }
  const valid = group.conditions.filter((c) => c.attribute && (NO_VALUE_OPERATORS.has(c.operator) || (c.value ?? '') !== ''));
  const conditions = valid.map((c) => conditionXml(c, c.via ? links.get(`${c.via.lookup}|${c.via.entity}`)!.alias : undefined));
  return [
    '<fetch>',
    `  <entity name="${escapeXml(table.logicalName)}">`,
    ...attrs.map((a) => `    <attribute name="${escapeXml(a)}" />`),
    `    <order attribute="${escapeXml(table.primaryIdAttribute)}" />`,
    conditions.length ? `    <filter type="${group.type}">\n${conditions.map((c) => `      ${c}`).join('\n')}\n    </filter>` : '',
    ...Array.from(links.values()).map((l) => `    <link-entity name="${escapeXml(l.entity)}" from="${escapeXml(pkOf(l.entity))}" to="${escapeXml(l.lookup)}" link-type="outer" alias="${l.alias}" />`),
    '  </entity>',
    '</fetch>',
  ].filter(Boolean).join('\n');
}

export interface FetchValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
  top?: number;
}

function parse(xml: string): Document {
  return new DOMParser().parseFromString(xml, 'application/xml');
}

function parseError(doc: Document): string | null {
  const err = doc.getElementsByTagName('parsererror')[0];
  return err ? (err.textContent ?? 'Invalid XML').trim().split('\n')[0] : null;
}

function rootEntity(doc: Document): Element | null {
  const fetch = doc.documentElement;
  if (!fetch || fetch.nodeName !== 'fetch') return null;
  return Array.from(fetch.children).find((c) => c.nodeName === 'entity') ?? null;
}

/** Structural validation (the server validates semantics on the count / preview call). */
export function validateFetchXml(xml: string, logicalName: string): FetchValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!xml.trim()) return { ok: false, errors: ['FetchXML is empty.'], warnings };
  const doc = parse(xml);
  const pe = parseError(doc);
  if (pe) return { ok: false, errors: [`XML parse error: ${pe}`], warnings };
  if (doc.documentElement.nodeName !== 'fetch') errors.push('Root element must be <fetch>.');
  const entity = rootEntity(doc);
  if (!entity) errors.push('<fetch> must contain an <entity> element.');
  else if (entity.getAttribute('name') !== logicalName) errors.push(`<entity name="${entity.getAttribute('name')}"> does not match the table "${logicalName}".`);
  const fetch = doc.documentElement;
  if (fetch.getAttribute('aggregate') === 'true') errors.push('Aggregate queries cannot be migrated. Remove aggregate="true".');
  const topAttr = fetch.getAttribute('top');
  const top = topAttr ? Number(topAttr) : undefined;
  if (topAttr && (!Number.isFinite(top) || top! <= 0)) errors.push('top must be a positive number.');
  if (topAttr) warnings.push(`top="${topAttr}" is applied as the record limit (paging attributes are managed by PPSC).`);
  if (fetch.getAttribute('page') || fetch.getAttribute('count') || fetch.getAttribute('paging-cookie')) warnings.push('page / count / paging-cookie are ignored: PPSC pages automatically.');
  if (entity && entity.getElementsByTagName('all-attributes').length) warnings.push('<all-attributes/> is replaced by the selected columns.');
  return { ok: errors.length === 0, errors, warnings, top };
}

/**
 * Project the selected columns onto a FetchXML query: removes every
 * <attribute>/<all-attributes> (root and link-entities, keeping filters and
 * orders), inserts the selected columns + primary key, guarantees a stable
 * order for paging and strips user paging attributes.
 */
export function applyAttributes(xml: string, attributes: string[], primaryId: string): { xml: string; top?: number } {
  const doc = parse(xml);
  const pe = parseError(doc);
  if (pe) throw new Error(`Invalid FetchXML: ${pe}`);
  const fetch = doc.documentElement;
  const entity = rootEntity(doc);
  if (!entity) throw new Error('FetchXML has no <entity> element.');
  for (const tag of ['attribute', 'all-attributes']) {
    for (const el of Array.from(fetch.getElementsByTagName(tag))) el.parentNode?.removeChild(el);
  }
  const first = entity.firstChild;
  for (const a of Array.from(new Set([primaryId, ...attributes]))) {
    const el = doc.createElement('attribute');
    el.setAttribute('name', a);
    entity.insertBefore(el, first);
  }
  const hasOrder = Array.from(entity.children).some((c) => c.nodeName === 'order');
  if (!hasOrder) {
    const o = doc.createElement('order');
    o.setAttribute('attribute', primaryId);
    entity.appendChild(o);
  }
  const topAttr = fetch.getAttribute('top');
  for (const a of ['top', 'page', 'count', 'paging-cookie', 'returntotalrecordcount']) fetch.removeAttribute(a);
  return { xml: new XMLSerializer().serializeToString(doc), top: topAttr ? Number(topAttr) : undefined };
}

/** Add page/count/paging-cookie to a (projected) FetchXML string. */
export function withPaging(xml: string, page: number, count: number, cookie?: string): string {
  const doc = parse(xml);
  const fetch = doc.documentElement;
  fetch.setAttribute('page', String(page));
  fetch.setAttribute('count', String(count));
  if (cookie) fetch.setAttribute('paging-cookie', cookie);
  else fetch.removeAttribute('paging-cookie');
  return new XMLSerializer().serializeToString(doc);
}

/**
 * The Web API returns `<cookie pagenumber="2" pagingcookie="%253ccookie...%253e" istracking="False" />`.
 * The inner pagingcookie is URL-encoded twice.
 */
export function parsePagingCookie(annotation: string | undefined | null): string | undefined {
  if (!annotation) return undefined;
  const doc = parse(annotation);
  const raw = doc.documentElement?.getAttribute('pagingcookie');
  if (!raw) return undefined;
  try {
    return decodeURIComponent(decodeURIComponent(raw));
  } catch {
    return undefined;
  }
}

/** Build an aggregate count query from a (projected) FetchXML. */
export function toCountFetch(xml: string, primaryId: string): string {
  const doc = parse(xml);
  const fetch = doc.documentElement;
  for (const a of ['top', 'page', 'count', 'paging-cookie']) fetch.removeAttribute(a);
  fetch.setAttribute('aggregate', 'true');
  for (const tag of ['attribute', 'all-attributes', 'order']) {
    for (const el of Array.from(fetch.getElementsByTagName(tag))) el.parentNode?.removeChild(el);
  }
  const entity = rootEntity(doc)!;
  const el = doc.createElement('attribute');
  el.setAttribute('name', primaryId);
  el.setAttribute('alias', 'ppsc_count');
  el.setAttribute('aggregate', 'countcolumn');
  if (fetch.getAttribute('distinct') === 'true') el.setAttribute('distinct', 'true');
  fetch.removeAttribute('distinct');
  entity.insertBefore(el, entity.firstChild);
  return new XMLSerializer().serializeToString(doc);
}

export interface FetchPage<T> {
  rows: T[];
  more: boolean;
  cookie?: string;
}

const PREFER = 'odata.include-annotations="*"';

export const FetchXmlService = {
  async page<T = Record<string, unknown>>(client: DataverseClient, entitySetName: string, xml: string, signal?: AbortSignal): Promise<FetchPage<T>> {
    const r = await client.request<{ value: T[]; '@Microsoft.Dynamics.CRM.morerecords'?: boolean; '@Microsoft.Dynamics.CRM.fetchxmlpagingcookie'?: string }>({
      method: 'GET',
      path: `${entitySetName}?fetchXml=${encodeURIComponent(xml)}`,
      headers: { Prefer: PREFER },
      signal,
      operation: `FetchXML ${entitySetName}`,
    });
    const d = r.data ?? { value: [] };
    return {
      rows: d.value ?? [],
      more: !!d['@Microsoft.Dynamics.CRM.morerecords'],
      cookie: parsePagingCookie(d['@Microsoft.Dynamics.CRM.fetchxmlpagingcookie']),
    };
  },

  /** Stream all pages (bounded by maxRecords). */
  async *pages<T = Record<string, unknown>>(
    client: DataverseClient,
    entitySetName: string,
    projectedXml: string,
    opts: { pageSize: number; maxRecords?: number; signal?: AbortSignal },
  ): AsyncGenerator<T[]> {
    const size = Math.max(1, Math.min(5000, opts.pageSize));
    let page = 1;
    let cookie: string | undefined;
    let total = 0;
    const max = opts.maxRecords && opts.maxRecords > 0 ? opts.maxRecords : Infinity;
    for (;;) {
      const count = Math.min(size, max - total);
      if (count <= 0) return;
      const p = await FetchXmlService.page<T>(client, entitySetName, withPaging(projectedXml, page, count, cookie), opts.signal);
      total += p.rows.length;
      if (p.rows.length) yield p.rows;
      if (!p.more || total >= max || !p.rows.length) return;
      page++;
      cookie = p.cookie;
    }
  },

  /** Count matching records (aggregate limit: 50,000 → returns { count: 50000, capped: true }). */
  async count(client: DataverseClient, entitySetName: string, projectedXml: string, primaryId: string): Promise<{ count: number; capped: boolean }> {
    try {
      const r = await client.get<{ value: { ppsc_count?: number }[] }>(`${entitySetName}?fetchXml=${encodeURIComponent(toCountFetch(projectedXml, primaryId))}`, { operation: `Count ${entitySetName}` });
      return { count: Number(r.value?.[0]?.ppsc_count ?? 0), capped: false };
    } catch (e) {
      if (/AggregateQueryRecordLimit|aggregate.*limit|50000/i.test((e as Error).message)) return { count: 50000, capped: true };
      throw e;
    }
  },
};
