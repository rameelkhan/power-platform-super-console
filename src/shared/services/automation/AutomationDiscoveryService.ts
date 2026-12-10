import type { DataverseClient } from '../../dataverse/DataverseClient';
import { odataString } from '../../dataverse/DataverseClient';
import { MetadataService } from '../MetadataService';

/**
 * Discovery of everything that runs against a table. Each source is read
 * independently so a missing privilege or an unavailable table degrades to a
 * per-source error instead of failing the whole exploration.
 */

export type Confidence = 'confirmed' | 'inferred';

export interface Sourced<T> { items: T[]; error?: string }

export interface PluginImage { id: string; name: string; entityAlias: string; type: string; attributes: string }
export interface PluginStep {
  id: string; name: string; message: string; primaryEntity: string; secondaryEntity: string;
  stage: string; mode: 'Synchronous' | 'Asynchronous'; rank: number; filteringAttributes: string[];
  deployment: string; state: 'Enabled' | 'Disabled'; assembly: string; assemblyId?: string; pluginType: string; pluginTypeId?: string;
  /** Presence only — secure configuration values are never read. */
  hasSecureConfig: boolean; hasUnsecureConfig: boolean; managed: boolean; images: PluginImage[];
}
export interface ProcessInfo {
  id: string; name: string; uniqueName?: string; category: string; categoryCode: number; primaryEntity: string; mode: string; state: string; status: string;
  scope: string; owner?: string; managed: boolean; triggers: string[]; modifiedOn?: string;
}
export interface FlowInfo {
  id: string; name: string; state: string; owner?: string; modifiedOn?: string; managed: boolean;
  relation: 'trigger' | 'action' | 'mention';
  confidence: Confidence;
  triggerEntity?: string; triggerMessage?: string; triggerScope?: string; filteringAttributes: string[]; conditions: string[];
  actionEntities: string[]; connectionReferences: string[];
  why: string;
}
export interface FormEventHandler { form: string; formId: string; event: string; attribute?: string; functionName: string; library: string; enabled: boolean; passExecutionContext: boolean; parameters?: string; order: number }
export interface FormLibrary { form: string; formId: string; name: string; displayName?: string; webResourceId?: string }
export interface CustomApiInfo {
  id: string; uniqueName: string; name: string; boundEntity?: string; binding: 'Global' | 'Entity' | 'EntityCollection'; isFunction: boolean; isPrivate: boolean;
  pluginType?: string; pluginTypeId?: string; state: string; relation: 'bound' | 'parameter';
  requestParameters: { name: string; type: string; entity?: string; optional: boolean }[];
  responseProperties: { name: string; type: string; entity?: string }[];
}
export interface RelationshipInfo { kind: '1:N' | 'N:1' | 'N:N'; schemaName: string; relatedEntity: string; attribute?: string; intersect?: string }

export interface AutomationDiscovery {
  entity: string; entityDisplay: string; primaryId: string; primaryName: string; objectTypeCode: number; entitySet: string;
  steps: Sourced<PluginStep>; processes: Sourced<ProcessInfo>; flows: Sourced<FlowInfo>;
  formLibraries: Sourced<FormLibrary>; formHandlers: Sourced<FormEventHandler>;
  customApis: Sourced<CustomApiInfo>; relationships: Sourced<RelationshipInfo>;
  coverageNotes: string[];
  /** All cloud flows read from Dataverse (kept so related tables can be resolved without re-querying). */
  allFlows: FlowSummary[];
}

export const STAGES: Record<number, string> = { 10: 'Pre-validation', 20: 'Pre-operation', 40: 'Post-operation', 30: 'Main operation' };
const CATEGORY: Record<number, string> = { 0: 'Workflow', 1: 'Dialog', 2: 'Business rule', 3: 'Action', 4: 'Business process flow', 5: 'Cloud flow', 6: 'Desktop flow', 7: 'AI flow' };
const API_BINDING = ['Global', 'Entity', 'EntityCollection'] as const;
const PARAM_TYPES = ['Boolean', 'DateTime', 'Decimal', 'Entity', 'EntityCollection', 'EntityReference', 'Float', 'Integer', 'Money', 'Picklist', 'String', 'StringArray', 'Guid'];

const clean = (g: string | undefined | null) => (g ?? '').replace(/[{}]/g, '').toLowerCase();
const chunk = <T,>(a: T[], n: number) => { const o: T[][] = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };

/** Retrieve rows whose lookup/id column is in a set of ids, in URL-safe chunks. */
async function byIds<T>(client: DataverseClient, set: string, select: string, column: string, ids: string[], extra = ''): Promise<T[]> {
  const out: T[] = [];
  for (const part of chunk(Array.from(new Set(ids.filter(Boolean))), 15)) {
    const filter = part.map((id) => `${column} eq ${id}`).join(' or ');
    out.push(...(await client.getAll<T>(`${set}?$select=${select}&$filter=(${filter})${extra}`, { pageSize: 500, maxRecords: 5000 })));
  }
  return out;
}

async function source<T>(fn: () => Promise<T[]>): Promise<Sourced<T>> {
  try { return { items: await fn() }; } catch (e) { return { items: [], error: friendly(e) }; }
}
export function friendly(e: unknown): string {
  const m = (e as Error)?.message ?? String(e);
  if (/403|prv|privilege|access is denied|not have/i.test(m)) return `Access denied — the signed-in user lacks permission to read this data. (${m.slice(0, 160)})`;
  if (/0x80060888|not found|does not exist|Resource not found/i.test(m)) return `Not available in this environment. (${m.slice(0, 160)})`;
  return m.slice(0, 300);
}

// ---------------- pure parsers (exported for tests) ----------------

export function parseFormEvents(formxml: string, form: string, formId: string): { libraries: FormLibrary[]; handlers: FormEventHandler[] } {
  const doc = new DOMParser().parseFromString(formxml || '<form/>', 'text/xml');
  const libraries = Array.from(doc.getElementsByTagName('Library')).map((l) => ({ form, formId, name: l.getAttribute('name') ?? '' })).filter((l) => l.name);
  const handlers: FormEventHandler[] = [];
  for (const ev of Array.from(doc.getElementsByTagName('event'))) {
    const hs = Array.from(ev.getElementsByTagName('Handler'));
    hs.forEach((h, i) => handlers.push({
      form, formId, event: ev.getAttribute('name') ?? '', attribute: ev.getAttribute('attribute') ?? undefined,
      functionName: h.getAttribute('functionName') ?? '', library: h.getAttribute('libraryName') ?? '',
      enabled: h.getAttribute('enabled') !== 'false', passExecutionContext: h.getAttribute('passExecutionContext') === 'true',
      parameters: h.getAttribute('parameters') || undefined, order: i + 1,
    }));
  }
  return { libraries, handlers };
}

export interface FlowSummary { id: string; name: string; state: string; owner?: string; modifiedOn?: string; managed: boolean; triggerEntity?: string; triggerMessage?: string; triggerScope?: string; filteringAttributes: string[]; conditions: string[]; actionEntities: string[]; connectionReferences: string[]; text: string }

const FLOW_MESSAGES: Record<string, string> = { '1': 'Create', '2': 'Delete', '3': 'Update', '4': 'Create or Update', '5': 'Create or Delete', '6': 'Update or Delete', '7': 'Create, Update or Delete' };
const FLOW_SCOPES: Record<string, string> = { '1': 'Business unit', '2': 'Parent: child business unit', '3': 'Organization', '4': 'User' };

/** Read the structure of a cloud flow's `clientdata` JSON. Returns undefined when it cannot be parsed. */
export function summarizeFlow(row: { workflowid: string; name: string; statecode?: number; clientdata?: string | null; modifiedon?: string; ismanaged?: boolean; _ownerid_value?: string; '_ownerid_value@OData.Community.Display.V1.FormattedValue'?: string }): FlowSummary {
  const s: FlowSummary = { id: clean(row.workflowid), name: row.name, state: row.statecode === 1 ? 'On' : 'Off', owner: row['_ownerid_value@OData.Community.Display.V1.FormattedValue'], modifiedOn: row.modifiedon, managed: !!row.ismanaged, filteringAttributes: [], conditions: [], actionEntities: [], connectionReferences: [], text: row.clientdata ?? '' };
  let data: any;
  try { data = row.clientdata ? JSON.parse(row.clientdata) : undefined; } catch { return s; }
  const props = data?.properties ?? data;
  for (const [k, v] of Object.entries<any>(props?.connectionReferences ?? {})) s.connectionReferences.push(v?.connection?.connectionReferenceLogicalName ?? v?.api?.name ?? k);
  const def = props?.definition ?? {};
  for (const t of Object.values<any>(def.triggers ?? {})) {
    const p = t?.inputs?.parameters ?? {};
    const entity = p['subscriptionRequest/entityname'];
    if (entity) {
      s.triggerEntity = String(entity);
      s.triggerMessage = FLOW_MESSAGES[String(p['subscriptionRequest/message'])] ?? String(p['subscriptionRequest/message'] ?? '');
      s.triggerScope = FLOW_SCOPES[String(p['subscriptionRequest/scope'])] ?? undefined;
      const fa = p['subscriptionRequest/filteringattributes'];
      if (fa) s.filteringAttributes = String(fa).split(',').map((x) => x.trim()).filter(Boolean);
      if (p['subscriptionRequest/filterexpression']) s.conditions.push(`OData filter: ${p['subscriptionRequest/filterexpression']}`);
    }
    for (const c of t?.runtimeConfiguration?.conditions ?? []) if (c?.expression) s.conditions.push(String(c.expression));
  }
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    const p = node.inputs?.parameters;
    if (p && typeof p === 'object' && p.entityName && typeof p.entityName === 'string') s.actionEntities.push(p.entityName);
    for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v);
  };
  walk(def.actions);
  s.actionEntities = Array.from(new Set(s.actionEntities));
  return s;
}

/** How a flow relates to a table: confirmed trigger, confirmed action target, or only a textual mention (inferred). */
export function classifyFlow(f: FlowSummary, entity: string): FlowInfo | null {
  const base = { id: f.id, name: f.name, state: f.state, owner: f.owner, modifiedOn: f.modifiedOn, managed: f.managed, triggerEntity: f.triggerEntity, triggerMessage: f.triggerMessage, triggerScope: f.triggerScope, filteringAttributes: f.filteringAttributes, conditions: f.conditions, actionEntities: f.actionEntities, connectionReferences: f.connectionReferences };
  if (f.triggerEntity === entity) return { ...base, relation: 'trigger', confidence: 'confirmed', why: `Dataverse trigger "${f.triggerMessage}" on ${entity}.` };
  if (f.actionEntities.includes(entity)) return { ...base, relation: 'action', confidence: 'confirmed', why: `An action reads or writes ${entity}.` };
  if (f.text && new RegExp(`(^|[^a-z0-9_])${entity}([^a-z0-9_]|$)`, 'i').test(f.text)) return { ...base, relation: 'mention', confidence: 'inferred', why: `The flow definition mentions "${entity}" in text (for example an expression); not a confirmed trigger or action target.` };
  return null;
}

// ---------------- discovery ----------------

export type SourceId = 'steps' | 'processes' | 'flows' | 'forms' | 'customApis' | 'relationships';
export const SOURCE_IDS: SourceId[] = ['relationships', 'steps', 'processes', 'flows', 'forms', 'customApis'];
export const SOURCE_LABEL: Record<SourceId, string> = { steps: 'Plug-in steps', processes: 'Workflows & processes', flows: 'Power Automate flows', forms: 'JavaScript / form events', customApis: 'Custom APIs / actions', relationships: 'Relationships' };

const FORM_NOTE = 'Form events come from the published form XML. Ribbon/command-bar JavaScript is not read (classic RibbonDiffXml is not exposed through the Web API in a reliable way).';

async function loadSteps(client: DataverseClient, entity: string): Promise<Sourced<PluginStep>> {
  return source<PluginStep>(async () => {
      const rows = await client.getAll<any>(
        `sdkmessageprocessingsteps?$select=sdkmessageprocessingstepid,name,stage,mode,rank,filteringattributes,statecode,supporteddeployment,ismanaged,configuration,_sdkmessageprocessingstepsecureconfigid_value,_plugintypeid_value&$expand=sdkmessageid($select=name),sdkmessagefilterid($select=primaryobjecttypecode,secondaryobjecttypecode)&$filter=sdkmessagefilterid/primaryobjecttypecode eq ${odataString(entity)}`,
        { pageSize: 500, maxRecords: 5000 },
      );
      const typeIds = rows.map((r) => r._plugintypeid_value).filter(Boolean);
      const types = await byIds<any>(client, 'plugintypes', 'plugintypeid,typename,friendlyname,_pluginassemblyid_value', 'plugintypeid', typeIds).catch(() => []);
      const asmIds = types.map((t) => t._pluginassemblyid_value).filter(Boolean);
      const asms = await byIds<any>(client, 'pluginassemblies', 'pluginassemblyid,name,version', 'pluginassemblyid', asmIds).catch(() => []);
      const images = await byIds<any>(client, 'sdkmessageprocessingstepimages', 'sdkmessageprocessingstepimageid,name,entityalias,imagetype,attributes,_sdkmessageprocessingstepid_value', '_sdkmessageprocessingstepid_value', rows.map((r) => r.sdkmessageprocessingstepid)).catch(() => []);
      const tById = new Map(types.map((t) => [clean(t.plugintypeid), t]));
      const aById = new Map(asms.map((a) => [clean(a.pluginassemblyid), a]));
      return rows.map((r): PluginStep => {
        const t = tById.get(clean(r._plugintypeid_value));
        const a = t ? aById.get(clean(t._pluginassemblyid_value)) : undefined;
        return {
          id: clean(r.sdkmessageprocessingstepid), name: r.name, message: r.sdkmessageid?.name ?? '', primaryEntity: r.sdkmessagefilterid?.primaryobjecttypecode ?? entity,
          secondaryEntity: r.sdkmessagefilterid?.secondaryobjecttypecode && r.sdkmessagefilterid.secondaryobjecttypecode !== 'none' ? r.sdkmessagefilterid.secondaryobjecttypecode : '',
          stage: STAGES[r.stage] ?? String(r.stage), mode: r.mode === 1 ? 'Asynchronous' : 'Synchronous', rank: r.rank, filteringAttributes: r.filteringattributes ? String(r.filteringattributes).split(',') : [],
          deployment: ['Server', 'Offline', 'Both'][r.supporteddeployment] ?? 'Server', state: r.statecode === 0 ? 'Enabled' : 'Disabled',
          assembly: a ? `${a.name} (${a.version})` : '', assemblyId: a ? clean(a.pluginassemblyid) : undefined, pluginType: t?.typename ?? '', pluginTypeId: t ? clean(t.plugintypeid) : undefined,
          hasSecureConfig: !!r._sdkmessageprocessingstepsecureconfigid_value, hasUnsecureConfig: !!r.configuration, managed: !!r.ismanaged,
          images: images.filter((i) => clean(i._sdkmessageprocessingstepid_value) === clean(r.sdkmessageprocessingstepid)).map((i) => ({ id: clean(i.sdkmessageprocessingstepimageid), name: i.name, entityAlias: i.entityalias, type: ['PreImage', 'PostImage', 'Both'][i.imagetype] ?? String(i.imagetype), attributes: i.attributes ?? '(all)' })),
        };
      }).sort((a, b) => a.message.localeCompare(b.message) || a.rank - b.rank);
    });
}

async function loadProcesses(client: DataverseClient, entity: string): Promise<Sourced<ProcessInfo>> {
  return source<ProcessInfo>(async () => {
      const rows = await client.getAll<any>(
        `workflows?$select=workflowid,name,uniquename,category,mode,statecode,statuscode,scope,ismanaged,modifiedon,triggeroncreate,triggerondelete,triggeronupdateattributelist,primaryentity,_ownerid_value&$filter=primaryentity eq ${odataString(entity)} and type eq 1`,
        { pageSize: 500, maxRecords: 5000 },
      );
      return rows.map((r): ProcessInfo => {
        const triggers: string[] = [];
        if (r.triggeroncreate) triggers.push('On create');
        if (r.triggerondelete) triggers.push('On delete');
        if (r.triggeronupdateattributelist) triggers.push(`On update of: ${r.triggeronupdateattributelist}`);
        return {
          id: clean(r.workflowid), name: r.name, uniqueName: r.uniquename ?? undefined, category: CATEGORY[r.category] ?? `Category ${r.category}`, categoryCode: r.category, primaryEntity: r.primaryentity,
          mode: r.category === 0 ? (r.mode === 1 ? 'Real-time' : 'Background') : '—', state: ['Draft', 'Activated', 'Suspended'][r.statecode] ?? String(r.statecode), status: r['statuscode@OData.Community.Display.V1.FormattedValue'] ?? String(r.statuscode),
          scope: ({ 1: 'User', 2: 'Business unit', 3: 'Parent: child BU', 4: 'Organization' } as Record<number, string>)[r.scope] ?? String(r.scope), owner: r['_ownerid_value@OData.Community.Display.V1.FormattedValue'], managed: !!r.ismanaged, triggers, modifiedOn: r.modifiedon,
        };
      }).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
    });
}

async function loadFlows(client: DataverseClient, entity: string): Promise<{ flows: Sourced<FlowInfo>; allFlows: FlowSummary[] }> {
    let allFlows: FlowSummary[] = [];
    const flows = await source<FlowInfo>(async () => {
      const rows = await client.getAll<any>(`workflows?$select=workflowid,name,statecode,clientdata,modifiedon,ismanaged,_ownerid_value&$filter=category eq 5`, { pageSize: 200, maxRecords: 5000 });
      allFlows = rows.map(summarizeFlow);
      return allFlows.map((f) => classifyFlow(f, entity)).filter((f): f is FlowInfo => !!f).sort((a, b) => (a.confidence === b.confidence ? a.name.localeCompare(b.name) : a.confidence === 'confirmed' ? -1 : 1));
    });
  return { flows, allFlows };
}

async function loadForms(client: DataverseClient, entity: string): Promise<{ formLibraries: Sourced<FormLibrary>; formHandlers: Sourced<FormEventHandler> }> {
    let forms: { formid: string; name: string; type: number; formxml: string }[] = [];
    const formsSrc = await source<any>(async () => (forms = await client.getAll<any>(`systemforms?$select=formid,name,type,formxml,formactivationstate&$filter=objecttypecode eq ${odataString(entity)}`, { pageSize: 200, maxRecords: 2000 })));
    const parsedForms = forms.map((f) => parseFormEvents(f.formxml, f.name, clean(f.formid)));
    const libs = parsedForms.flatMap((p) => p.libraries);
    const wrNames = Array.from(new Set(libs.map((l) => l.name)));
    let wr: any[] = [];
    if (wrNames.length) {
      wr = await (async () => {
        const out: any[] = [];
        for (const part of chunk(wrNames, 10)) out.push(...(await client.getAll<any>(`webresourceset?$select=webresourceid,name,displayname,webresourcetype&$filter=(${part.map((n) => `name eq ${odataString(n)}`).join(' or ')})`, { pageSize: 200, maxRecords: 1000 }).catch(() => [])));
        return out;
      })();
    }
    const wrByName = new Map(wr.map((w) => [w.name, w]));
    const formLibraries: Sourced<FormLibrary> = { items: libs.map((l) => ({ ...l, displayName: wrByName.get(l.name)?.displayname, webResourceId: wrByName.get(l.name) ? clean(wrByName.get(l.name).webresourceid) : undefined })), error: formsSrc.error };
    const formHandlers: Sourced<FormEventHandler> = { items: parsedForms.flatMap((p) => p.handlers), error: formsSrc.error };
  return { formLibraries, formHandlers };
}

async function loadCustomApis(client: DataverseClient, entity: string): Promise<Sourced<CustomApiInfo>> {
  return source<CustomApiInfo>(async () => {
      const bound = await client.getAll<any>(`customapis?$select=customapiid,uniquename,name,displayname,boundentitylogicalname,bindingtype,isfunction,isprivate,statecode,_plugintypeid_value&$filter=boundentitylogicalname eq ${odataString(entity)}`, { pageSize: 200, maxRecords: 1000 });
      const refParams = await client.getAll<any>(`customapirequestparameters?$select=customapirequestparameterid,_customapiid_value&$filter=logicalentityname eq ${odataString(entity)}`, { pageSize: 200, maxRecords: 1000 }).catch(() => []);
      const boundIds = new Set(bound.map((b) => clean(b.customapiid)));
      const extraIds = Array.from(new Set(refParams.map((p) => clean(p._customapiid_value)))).filter((id) => !boundIds.has(id));
      const extra = extraIds.length ? await byIds<any>(client, 'customapis', 'customapiid,uniquename,name,displayname,boundentitylogicalname,bindingtype,isfunction,isprivate,statecode,_plugintypeid_value', 'customapiid', extraIds).catch(() => []) : [];
      const all = [...bound.map((b) => ({ r: b, relation: 'bound' as const })), ...extra.map((r) => ({ r, relation: 'parameter' as const }))];
      const ids = all.map((a) => a.r.customapiid);
      const reqs = await byIds<any>(client, 'customapirequestparameters', 'uniquename,type,logicalentityname,isoptional,_customapiid_value', '_customapiid_value', ids).catch(() => []);
      const resps = await byIds<any>(client, 'customapiresponseproperties', 'uniquename,type,logicalentityname,_customapiid_value', '_customapiid_value', ids).catch(() => []);
      const ptypes = await byIds<any>(client, 'plugintypes', 'plugintypeid,typename', 'plugintypeid', all.map((a) => a.r._plugintypeid_value)).catch(() => []);
      const ptById = new Map(ptypes.map((p) => [clean(p.plugintypeid), p.typename]));
      return all.map(({ r, relation }): CustomApiInfo => ({
        id: clean(r.customapiid), uniqueName: r.uniquename, name: r.displayname || r.name, boundEntity: r.boundentitylogicalname ?? undefined, binding: API_BINDING[r.bindingtype] ?? 'Global', isFunction: !!r.isfunction, isPrivate: !!r.isprivate,
        pluginType: ptById.get(clean(r._plugintypeid_value)), pluginTypeId: r._plugintypeid_value ? clean(r._plugintypeid_value) : undefined, state: r.statecode === 0 ? 'Active' : 'Inactive', relation,
        requestParameters: reqs.filter((p) => clean(p._customapiid_value) === clean(r.customapiid)).map((p) => ({ name: p.uniquename, type: PARAM_TYPES[p.type] ?? String(p.type), entity: p.logicalentityname ?? undefined, optional: !!p.isoptional })),
        responseProperties: resps.filter((p) => clean(p._customapiid_value) === clean(r.customapiid)).map((p) => ({ name: p.uniquename, type: PARAM_TYPES[p.type] ?? String(p.type), entity: p.logicalentityname ?? undefined })),
      }));
    });
}

async function loadRelationships(client: DataverseClient, entity: string): Promise<Sourced<RelationshipInfo>> {
  return source<RelationshipInfo>(async () => {
      const [om, mo, mm] = await Promise.all([MetadataService.getOneToMany(client, entity), MetadataService.getManyToOne(client, entity), MetadataService.getManyToMany(client, entity)]);
      return [
        ...om.map((r): RelationshipInfo => ({ kind: '1:N', schemaName: r.SchemaName, relatedEntity: r.ReferencingEntity ?? '', attribute: r.ReferencingAttribute })),
        ...mo.map((r): RelationshipInfo => ({ kind: 'N:1', schemaName: r.SchemaName, relatedEntity: r.ReferencedEntity ?? '', attribute: r.ReferencingAttribute })),
        ...mm.map((r): RelationshipInfo => ({ kind: 'N:N', schemaName: r.SchemaName, relatedEntity: r.Entity1LogicalName === entity ? r.Entity2LogicalName ?? '' : r.Entity1LogicalName ?? '', intersect: r.IntersectEntityName })),
      ];
    });
}

const empty = <T,>(): Sourced<T> => ({ items: [] });

/** Copy ONLY the fields that belong to `id` from `loaded` into `base` (safe when several sources load in parallel). */
export function mergeSource(base: AutomationDiscovery, loaded: AutomationDiscovery, id: SourceId): AutomationDiscovery {
  switch (id) {
    case 'steps': return { ...base, steps: loaded.steps };
    case 'processes': return { ...base, processes: loaded.processes };
    case 'flows': return { ...base, flows: loaded.flows, allFlows: loaded.allFlows };
    case 'forms': return { ...base, formLibraries: loaded.formLibraries, formHandlers: loaded.formHandlers, coverageNotes: Array.from(new Set([...base.coverageNotes, ...loaded.coverageNotes])) };
    case 'customApis': return { ...base, customApis: loaded.customApis };
    case 'relationships': return { ...base, relationships: loaded.relationships };
  }
}

/** The error (if any) a source reported once loaded. */
export function sourceError(d: AutomationDiscovery, id: SourceId): string | undefined {
  return ({ steps: d.steps.error, processes: d.processes.error, flows: d.flows.error, forms: d.formHandlers.error ?? d.formLibraries.error, customApis: d.customApis.error, relationships: d.relationships.error })[id];
}

export const AutomationDiscoveryService = {
  /** Table metadata only — every source starts empty and is read on demand with `load`. */
  async start(client: DataverseClient, entity: string): Promise<AutomationDiscovery> {
    const meta = await MetadataService.getEntity(client, entity);
    return {
      entity, entityDisplay: meta.DisplayName?.UserLocalizedLabel?.Label ?? entity, primaryId: meta.PrimaryIdAttribute, primaryName: meta.PrimaryNameAttribute, objectTypeCode: meta.ObjectTypeCode, entitySet: meta.EntitySetName,
      steps: empty(), processes: empty(), flows: empty(), formLibraries: empty(), formHandlers: empty(), customApis: empty(), relationships: empty(), allFlows: [],
      coverageNotes: [
        'Plug-ins, processes, forms and Custom APIs are read from Dataverse tables and are complete for what the signed-in user may read.',
        'Cloud flows are read from the Dataverse `workflow` table (solution-aware flows only). Flows outside solutions, or in other environments, are not visible here, so this is not a tenant-wide inventory.',
      ],
    };
  },

  /** Read ONE source and return a new discovery with it filled in (the others are untouched). */
  async load(client: DataverseClient, d: AutomationDiscovery, id: SourceId): Promise<AutomationDiscovery> {
    switch (id) {
      case 'steps': return { ...d, steps: await loadSteps(client, d.entity) };
      case 'processes': return { ...d, processes: await loadProcesses(client, d.entity) };
      case 'flows': { const r = await loadFlows(client, d.entity); return { ...d, flows: r.flows, allFlows: r.allFlows }; }
      case 'forms': { const r = await loadForms(client, d.entity); return { ...d, ...r, coverageNotes: d.coverageNotes.includes(FORM_NOTE) ? d.coverageNotes : [...d.coverageNotes, FORM_NOTE] }; }
      case 'customApis': return { ...d, customApis: await loadCustomApis(client, d.entity) };
      case 'relationships': return { ...d, relationships: await loadRelationships(client, d.entity) };
    }
  },

  /** Everything at once (the original behaviour; used by tests and "Load all"). */
  async discover(client: DataverseClient, entity: string, onProgress?: (msg: string) => void, only: SourceId[] = SOURCE_IDS): Promise<AutomationDiscovery> {
    let d = await AutomationDiscoveryService.start(client, entity);
    for (const id of only) {
      onProgress?.(`${SOURCE_LABEL[id]}…`);
      d = await AutomationDiscoveryService.load(client, d, id);
    }
    return d;
  },
};
