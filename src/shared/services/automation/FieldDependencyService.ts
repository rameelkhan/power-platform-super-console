import type { DataverseClient } from '../../dataverse/DataverseClient';
import { odataString } from '../../dataverse/DataverseClient';
import { MetadataService } from '../MetadataService';
import { labelText } from '../../utils/format';
import { classifyFlow, friendly, type AutomationDiscovery, type Confidence } from './AutomationDiscoveryService';
import { COMPONENT_TYPES } from './DependencyIntelligenceService';

/**
 * "Where is this column used?" across components.
 *
 * Confirmed sources: Dataverse's own dependency records (RetrieveDependentComponents),
 * form definitions (controls / event attributes), view definitions (columns, filters, sorts),
 * plug-in step filtering attributes and images, flow trigger filters, lookup relationships.
 * Inferred sources: text matches in flow definitions and form handler parameters.
 * NOT covered (Dataverse does not expose them as dependencies): JavaScript code bodies,
 * C# plug-in code, Power Fx, and flows outside solutions.
 */

export type FieldComponentKind = 'form' | 'view' | 'process' | 'chart' | 'column' | 'relationship' | 'step' | 'image' | 'flow' | 'handler' | 'component';

export interface FieldDependencyRow {
  id: string;
  kind: FieldComponentKind;
  /** Component type label (Form, View, Business rule, Plug-in step…). */
  type: string;
  name: string;
  /** How the component uses the column. */
  usage: string;
  confidence: Confidence;
  /** Where PPSC read this from. */
  source: string;
  detail?: string;
  meta?: Record<string, unknown>;
}

export interface FieldDependencySourceStatus { source: string; ok: boolean; count: number; error?: string }
export interface FieldDependencyResult {
  entity: string; attribute: string; displayName: string; attributeId: string;
  rows: FieldDependencyRow[]; sources: FieldDependencySourceStatus[]; notes: string[];
}

const clean = (g: string | undefined | null) => (g ?? '').replace(/[{}]/g, '').toLowerCase();
const re = (name: string) => new RegExp(`(^|[^a-z0-9_])_?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(_value)?([^a-z0-9_]|$)`, 'i');
const PROCESS_CATEGORY: Record<number, string> = { 0: 'Workflow', 1: 'Dialog', 2: 'Business rule', 3: 'Action', 4: 'Business process flow', 5: 'Cloud flow', 6: 'Desktop flow', 7: 'AI flow' };

/** Controls (and where they sit) in a systemform's formxml that are bound to the column. Pure. */
export function formUsage(formxml: string, attribute: string): string[] {
  const doc = new DOMParser().parseFromString(formxml || '<form/>', 'text/xml');
  const out: string[] = [];
  for (const c of Array.from(doc.getElementsByTagName('control'))) {
    if ((c.getAttribute('datafieldname') ?? '').toLowerCase() !== attribute) continue;
    let tab = '', section = '';
    for (let p: Element | null = c.parentElement; p; p = p.parentElement) {
      if (!section && p.tagName === 'section') section = p.getElementsByTagName('label')[0]?.getAttribute('description') ?? p.getAttribute('name') ?? '';
      if (p.tagName === 'tab') { tab = p.getElementsByTagName('label')[0]?.getAttribute('description') ?? p.getAttribute('name') ?? ''; break; }
    }
    const inHeader = !!c.closest?.('header');
    out.push(`${inHeader ? 'header' : [tab, section].filter(Boolean).join(' › ') || 'form'}${c.getAttribute('disabled') === 'true' ? ' (read-only)' : ''}`);
  }
  for (const ev of Array.from(doc.getElementsByTagName('event'))) if ((ev.getAttribute('attribute') ?? '').toLowerCase() === attribute) out.push(`${ev.getAttribute('name')} event handler(s)`);
  return Array.from(new Set(out));
}

/** How a view uses the column (shown in the grid, filtered on, sorted by). Pure. */
export function viewUsage(fetchxml: string, layoutxml: string, attribute: string): string[] {
  const out: string[] = [];
  const parse = (x: string) => new DOMParser().parseFromString(x || '<x/>', 'text/xml');
  const f = parse(fetchxml);
  for (const a of Array.from(f.getElementsByTagName('attribute'))) if ((a.getAttribute('name') ?? '').toLowerCase() === attribute) out.push('selected');
  for (const c of Array.from(f.getElementsByTagName('condition'))) if ((c.getAttribute('attribute') ?? '').toLowerCase() === attribute) out.push(`filter (${c.getAttribute('operator')})`);
  for (const o of Array.from(f.getElementsByTagName('order'))) if ((o.getAttribute('attribute') ?? '').toLowerCase() === attribute) out.push('sorted by');
  const l = parse(layoutxml);
  for (const c of Array.from(l.getElementsByTagName('cell'))) if ((c.getAttribute('name') ?? '').toLowerCase() === attribute) out.push('column in grid');
  return Array.from(new Set(out));
}

async function sourceRun<T>(status: FieldDependencySourceStatus[], name: string, fn: () => Promise<T[]>, into: T[]) {
  try {
    const r = await fn();
    into.push(...r);
    status.push({ source: name, ok: true, count: r.length });
  } catch (e) {
    status.push({ source: name, ok: false, count: 0, error: friendly(e) });
  }
}

export const FieldDependencyService = {
  async analyze(client: DataverseClient, d: AutomationDiscovery, attribute: string, onProgress?: (m: string) => void): Promise<FieldDependencyResult> {
    const entity = d.entity;
    const attrs = await MetadataService.getAttributes(client, entity);
    const attr = attrs.find((a) => a.LogicalName === attribute);
    if (!attr) throw new Error(`Column "${attribute}" was not found on ${entity}.`);
    const rows: FieldDependencyRow[] = [];
    const sources: FieldDependencySourceStatus[] = [];
    const add = (r: Omit<FieldDependencyRow, 'id'>) => { const id = `${r.kind}|${r.name}|${r.usage}|${r.source}`; if (!rows.some((x) => x.id === id)) rows.push({ ...r, id }); };
    const attrById = new Map(attrs.map((a) => [clean(a.MetadataId), a]));

    // 1) Dataverse's own dependency records for the column.
    onProgress?.('Dependency records…');
    await sourceRun(sources, 'Dataverse dependency records (RetrieveDependentComponents)', async () => {
      const r = await client.get<{ value: { dependentcomponenttype: number; dependentcomponentobjectid: string; dependencytype?: number }[] }>(`RetrieveDependentComponents(ObjectId=${clean(attr.MetadataId)},ComponentType=2)`);
      const deps = (r.value ?? []).map((x) => ({ type: x.dependentcomponenttype, id: clean(x.dependentcomponentobjectid) }));
      const ids = (t: number) => deps.filter((x) => x.type === t).map((x) => x.id);
      const names = new Map<string, string>();
      const resolve = async (type: number, set: string, idCol: string, nameCol: string, extra = '') => {
        const list = ids(type);
        for (let i = 0; i < list.length; i += 15) {
          const part = list.slice(i, i + 15);
          const rs = await client.getAll<any>(`${set}?$select=${idCol},${nameCol}${extra}&$filter=${part.map((id) => `${idCol} eq ${id}`).join(' or ')}`);
          for (const x of rs) names.set(`${type}:${clean(x[idCol])}`, x[nameCol] + (extra && x.category !== undefined ? ` (${PROCESS_CATEGORY[x.category] ?? ''})` : ''));
        }
      };
      await Promise.allSettled([
        resolve(26, 'savedqueries', 'savedqueryid', 'name'), resolve(60, 'systemforms', 'formid', 'name'), resolve(59, 'savedqueryvisualizations', 'savedqueryvisualizationid', 'name'),
        resolve(29, 'workflows', 'workflowid', 'name', ',category'), resolve(92, 'sdkmessageprocessingsteps', 'sdkmessageprocessingstepid', 'name'),
      ]);
      for (const dep of deps) {
        const key = `${dep.type}:${dep.id}`;
        const kind: FieldComponentKind = dep.type === 26 ? 'view' : dep.type === 60 ? 'form' : dep.type === 29 ? 'process' : dep.type === 59 ? 'chart' : dep.type === 2 ? 'column' : dep.type === 10 ? 'relationship' : dep.type === 92 ? 'step' : 'component';
        const colName = dep.type === 2 ? attrById.get(dep.id) : undefined;
        add({
          kind, type: COMPONENT_TYPES[dep.type] ?? `Component type ${dep.type}`,
          name: colName ? `${entity}.${colName.LogicalName}` : names.get(key) ?? `${dep.id}`,
          usage: kind === 'column' ? 'calculated / rollup column uses it' : 'Dataverse records a dependency on this column',
          confidence: 'confirmed', source: 'RetrieveDependentComponents', meta: { componentType: dep.type, objectId: dep.id },
        });
      }
      return deps;
    }, []);

    // 2) Forms of the table: which controls show the column.
    onProgress?.('Forms…');
    await sourceRun(sources, 'Form definitions (systemform.formxml)', async () => {
      const forms = await client.getAll<{ formid: string; name: string; type: number; formxml?: string }>(`systemforms?$select=formid,name,type,formxml&$filter=objecttypecode eq ${odataString(entity)}`, { pageSize: 200, maxRecords: 500 });
      let n = 0;
      for (const f of forms) {
        const u = formUsage(f.formxml ?? '', attribute);
        if (u.length) { n++; add({ kind: 'form', type: `Form (${({ 2: 'Main', 7: 'Quick create', 6: 'Quick view', 11: 'Card' } as Record<number, string>)[f.type] ?? `type ${f.type}`})`, name: f.name, usage: u.join('; '), confidence: 'confirmed', source: 'systemform.formxml', meta: { formId: f.formid } }); }
      }
      return Array.from({ length: n });
    }, []);

    // 3) Views of the table: columns, filters, sorts.
    onProgress?.('Views…');
    await sourceRun(sources, 'View definitions (savedquery fetchxml / layoutxml)', async () => {
      const views = await client.getAll<{ savedqueryid: string; name: string; querytype: number; fetchxml?: string; layoutxml?: string }>(`savedqueries?$select=savedqueryid,name,querytype,fetchxml,layoutxml&$filter=returnedtypecode eq ${odataString(entity)}`, { pageSize: 200, maxRecords: 1000 });
      let n = 0;
      for (const v of views) {
        const u = viewUsage(v.fetchxml ?? '', v.layoutxml ?? '', attribute);
        if (u.length) { n++; add({ kind: 'view', type: 'View', name: v.name, usage: u.join(', '), confidence: 'confirmed', source: 'savedquery.fetchxml / layoutxml', meta: { viewId: v.savedqueryid, queryType: v.querytype } }); }
      }
      return Array.from({ length: n });
    }, []);

    // 4) Plug-in steps and images (from the discovery already loaded).
    for (const s of d.steps.items) {
      if (s.filteringAttributes.map((x) => x.toLowerCase()).includes(attribute)) add({ kind: 'step', type: 'Plug-in step', name: s.name, usage: `filtering attribute of ${s.message} (${s.stage}, ${s.mode})`, confidence: 'confirmed', source: 'sdkmessageprocessingstep.filteringattributes', detail: `${s.pluginType} · ${s.assembly}`, meta: { stepId: s.id, state: s.state } });
      for (const im of s.images) if (im.attributes.split(',').map((x) => x.trim().toLowerCase()).includes(attribute)) add({ kind: 'image', type: 'Plug-in step image', name: `${s.name} → ${im.name}`, usage: `${im.type} image includes the column`, confidence: 'confirmed', source: 'sdkmessageprocessingstepimage.attributes', meta: { stepId: s.id } });
    }
    sources.push({ source: 'Plug-in steps and images (discovery)', ok: !d.steps.error, count: rows.filter((r) => r.kind === 'step' || r.kind === 'image').length, error: d.steps.error });

    // 5) Form event handlers.
    for (const h of d.formHandlers.items) {
      if ((h.attribute ?? '').toLowerCase() === attribute) add({ kind: 'handler', type: 'Form script (onchange)', name: `${h.functionName} · ${h.library}`, usage: `${h.event} handler on form "${h.form}"`, confidence: 'confirmed', source: 'systemform.formxml (events)', meta: { form: h.form, enabled: h.enabled } });
      else if (h.parameters && re(attribute).test(h.parameters)) add({ kind: 'handler', type: 'Form script', name: `${h.functionName} · ${h.library}`, usage: `handler parameters mention the column (${h.event}, form "${h.form}")`, confidence: 'inferred', source: 'systemform.formxml (handler parameters)' });
    }
    sources.push({ source: 'Form event handlers (discovery)', ok: !d.formHandlers.error, count: rows.filter((r) => r.kind === 'handler').length, error: d.formHandlers.error });

    // 6) Cloud flows touching the table.
    for (const f of d.allFlows) {
      const c = classifyFlow(f, entity);
      if (!c) continue;
      if (f.triggerEntity === entity && f.filteringAttributes.map((x) => x.toLowerCase()).includes(attribute)) add({ kind: 'flow', type: 'Cloud flow', name: f.name, usage: `trigger filtering attribute (${f.triggerMessage})`, confidence: 'confirmed', source: 'workflow.clientdata (subscriptionRequest/filteringattributes)', meta: { flowId: f.id, state: f.state } });
      else if (f.text && re(attribute).test(f.text)) add({ kind: 'flow', type: 'Cloud flow', name: f.name, usage: 'the flow definition mentions the column name', confidence: 'inferred', source: 'workflow.clientdata (text match)', detail: c.why, meta: { flowId: f.id, state: f.state } });
    }
    sources.push({ source: 'Cloud flows (discovery)', ok: !d.flows.error, count: rows.filter((r) => r.kind === 'flow').length, error: d.flows.error });

    // 7) Lookup relationships that use the column.
    for (const r of d.relationships.items) if (r.attribute === attribute) add({ kind: 'relationship', type: 'Relationship', name: r.schemaName, usage: `${r.kind} relationship to ${r.relatedEntity} uses this column`, confidence: 'confirmed', source: 'EntityDefinitions relationships' });

    const order: FieldComponentKind[] = ['form', 'view', 'process', 'chart', 'column', 'relationship', 'step', 'image', 'handler', 'flow', 'component'];
    rows.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name));
    return {
      entity, attribute, displayName: labelText(attr.DisplayName), attributeId: clean(attr.MetadataId), rows, sources,
      notes: [
        'Not covered: code inside JavaScript web resources, plug-in assemblies and Power Fx; flows outside solutions. Search those with the JavaScript Manager or your source repository.',
        `Plug-in steps without filtering attributes run on every change and are not listed per column (${d.steps.items.filter((s) => !s.filteringAttributes.length && /Update/i.test(s.message)).length} such Update step(s) on ${entity}).`,
        'Business rules and classic workflows are listed only when Dataverse records a dependency; their definitions are not text-searched.',
      ],
    };
  },
};
