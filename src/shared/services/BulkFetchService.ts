import type { DataverseClient } from '../dataverse/DataverseClient';
import { MetadataService } from './MetadataService';
import { AttributeValidationService } from './recordEditor/AttributeValidationService';
import type { EditorAttribute, EditorValue, LookupValue } from './recordEditor/types';
import { parseFetchXml, validateXml, type FxFilter, type FxLink, type FxModel } from './fetchxml/FetchXmlModel';
import type { DeletePlan, UpdatePlan } from './sql/translator';
import type { DmlPreview } from './sql/engine';

export interface BulkAssignment { attribute: EditorAttribute; value: EditorValue }

const NOT_IN_BULK = new Set(['file', 'image', 'readonly']);
const LOOKUPS = new Set(['lookup', 'customer', 'owner']);

/** Columns that one PATCH per record can set to the same value. */
export const bulkColumns = (attrs: EditorAttribute[]) => attrs.filter((a) => a.editable && !a.isPrimaryId && !NOT_IN_BULK.has(a.kind)).sort((a, b) => (a.displayName || a.logicalName).localeCompare(b.displayName || b.logicalName));

const conditions = (f: FxFilter): number => f.conditions.length + f.filters.reduce((n, x) => n + conditions(x), 0);
const linkNarrows = (l: FxLink): boolean => l.linkType !== 'outer' && (conditions(l.filter) > 0 || l.links.some(linkNarrows));
/** True when conditions limit the main table's records. A filter inside an outer join does not. `top` alone does not either: which records it picks is arbitrary. */
export const hasFilter = (m: FxModel): boolean => conditions(m.filter) > 0 || m.links.some(linkNarrows);

/**
 * The query to run: the filters, joins, order and `top` exactly as written, but only the columns the change needs.
 * Works on the XML itself, so parts PPSC's builder does not model are kept.
 */
export function selectionXml(xml: string, primaryId: string, columns: string[]): string {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const fetch = doc.documentElement;
  const entity = Array.from(fetch.children).find((c) => c.tagName === 'entity')!;
  for (const tag of ['attribute', 'all-attributes']) for (const el of Array.from(entity.getElementsByTagName(tag))) el.parentNode!.removeChild(el);
  // `count` and `page` are page size and page: every matching record is meant, not one page of them.
  for (const a of ['count', 'page', 'paging-cookie', 'returntotalrecordcount']) fetch.removeAttribute(a);
  const first = entity.firstChild;
  for (const name of [...new Set([primaryId, ...columns])]) {
    const el = doc.createElement('attribute');
    el.setAttribute('name', name);
    entity.insertBefore(el, first);
  }
  // Paging needs a fixed order. With `top` the author's order decides which records are meant, so nothing is added.
  if (!fetch.getAttribute('top') && !entity.getElementsByTagName('order').length) {
    const o = doc.createElement('order');
    o.setAttribute('attribute', primaryId);
    entity.appendChild(o);
  }
  return new XMLSerializer().serializeToString(doc);
}

/** Problems with the chosen values, by column. State and status reason depend on each other. Pure. */
export function assignmentProblems(list: BulkAssignment[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { attribute: a, value } of list) {
    const e = AttributeValidationService.validate(a, value).error;
    if (e) out[a.logicalName] = e;
  }
  const state = list.find((x) => x.attribute.logicalName === 'statecode');
  const status = list.find((x) => x.attribute.logicalName === 'statuscode');
  if (state && !status) out.statecode ??= 'Add Status Reason too: a status needs a matching reason.';
  const option = status?.attribute.options?.find((o) => o.value === status.value);
  if (state && option?.state !== undefined && option.state !== state.value) out.statuscode ??= 'This reason does not belong to the chosen Status.';
  return out;
}

export const BulkFetchService = {
  /** Turn a FetchXML selection into the same change plan SQL Query runs. Reads metadata only. */
  async plan(client: DataverseClient, xml: string, change: { kind: 'delete' } | { kind: 'update'; assignments: BulkAssignment[] }): Promise<UpdatePlan | DeletePlan> {
    const issues = validateXml(xml).filter((i) => i.level === 'error');
    if (issues.length) throw new Error(issues.map((i) => i.message).join(' '));
    const { model } = parseFetchXml(xml);
    if (!model) throw new Error('The FetchXML could not be read.');
    if (model.aggregate) throw new Error('An aggregate query returns totals, not records. Remove aggregate="true" and the grouping.');
    const e = await MetadataService.getEntity(client, model.entity);
    if (change.kind === 'update') {
      if (!change.assignments.length) throw new Error('Choose at least one column to change.');
      const problems = Object.entries(assignmentProblems(change.assignments));
      if (problems.length) throw new Error(problems.map(([c, m]) => `${c}: ${m}`).join(' '));
    }
    const columns = [...(e.PrimaryNameAttribute ? [e.PrimaryNameAttribute] : []), ...(change.kind === 'update' ? change.assignments.map((a) => a.attribute.logicalName) : [])];
    const warnings: string[] = [];
    if (model.count) warnings.push(`count="${model.count}" is only a page size. Every matching record is included; use top="${model.count}" to limit them.`);
    if (model.top && !model.orders.length) warnings.push(`top="${model.top}" without an order: Dataverse decides which records those are.`);
    const base = {
      table: e.LogicalName, entitySet: e.EntitySetName, primaryId: e.PrimaryIdAttribute, matchFetchXml: selectionXml(xml, e.PrimaryIdAttribute, columns), hasWhere: hasFilter(model),
      previewColumns: [...new Set([e.PrimaryIdAttribute, ...columns])].map((c) => ({ header: c, key: c })), warnings, source: 'FetchXML bulk',
    };
    if (change.kind === 'delete') return { kind: 'delete', ...base };
    const entitySets = Object.fromEntries((await MetadataService.listEntities(client)).map((x) => [x.LogicalName, x.EntitySetName]));
    return {
      kind: 'update', ...base, entitySets,
      assignments: change.assignments.map(({ attribute, value }) => {
        if (!LOOKUPS.has(attribute.valueKind) || value === null) return { attribute, value };
        const l = value as LookupValue;
        return { attribute, value: l.id, target: l.entity };
      }),
    };
  },
};

/** A join can return a record several times; it must be changed once. Pure. */
export function uniqueTargets(p: DmlPreview): DmlPreview {
  const seen = new Set<string>();
  const targets = p.targets.filter((t) => !seen.has(t.id) && !!seen.add(t.id));
  return { ...p, targets, count: targets.length };
}

export function onlyTargets(p: DmlPreview, ids: ReadonlySet<string>): DmlPreview {
  const targets = p.targets.filter((t) => ids.has(t.id));
  return { ...p, targets, count: targets.length };
}
