import type { DataverseClient } from '../../dataverse/DataverseClient';
import { toCsv } from '../../utils/csv';
import { MetadataService } from '../MetadataService';
import { classifyFlow, friendly, type AutomationDiscovery, type Confidence } from './AutomationDiscoveryService';

export type NodeType = 'table' | 'step' | 'plugintype' | 'assembly' | 'process' | 'flow' | 'form' | 'webresource' | 'customapi' | 'component';

export interface DepNode { id: string; type: NodeType; label: string; detail?: string; meta?: Record<string, unknown> }
export interface DepEdge {
  from: string; to: string; relation: string;
  /** confirmed = read from metadata; inferred = pattern match that Dataverse metadata does not guarantee. */
  confidence: Confidence;
  /** true when the target is one hop from the selected table. */
  direct: boolean;
  /** Where the relationship comes from, for transparency. */
  source: string;
}
export interface DepGraph { root: string; nodes: Map<string, DepNode>; edges: DepEdge[]; notes: string[] }

/** Dataverse solution component type codes we can name; anything else stays numeric. */
export const COMPONENT_TYPES: Record<number, string> = {
  1: 'Table', 2: 'Column', 9: 'Choice', 10: 'Relationship', 14: 'Table key', 20: 'Security role', 24: 'Form (legacy)', 26: 'View', 29: 'Process', 31: 'Report', 36: 'Email template', 59: 'Chart',
  60: 'Form', 61: 'Web resource', 62: 'Site map', 65: 'Hierarchy rule', 66: 'Custom control', 68: 'Custom control default config', 80: 'Model-driven app', 90: 'Plug-in type', 91: 'Plug-in assembly', 92: 'Plug-in step', 93: 'Step image',
  300: 'Canvas app', 371: 'Connector', 372: 'Connector', 380: 'Environment variable definition', 381: 'Environment variable value', 400: 'AI project type', 401: 'AI project', 402: 'AI configuration', 430: 'Entity analytics',
};

const nid = (type: NodeType, id: string) => `${type}:${id}`;

export function buildDependencyGraph(d: AutomationDiscovery, extra: { dependencies?: { type: number; id: string }[]; relatedFlowsByEntity?: boolean } = {}): DepGraph {
  const nodes = new Map<string, DepNode>();
  const edges: DepEdge[] = [];
  const notes: string[] = [];
  const add = (n: DepNode) => { if (!nodes.has(n.id)) nodes.set(n.id, n); return n.id; };
  const link = (from: string, to: string, relation: string, source: string, confidence: Confidence = 'confirmed', direct = from === root) => {
    if (!edges.some((e) => e.from === from && e.to === to && e.relation === relation)) edges.push({ from, to, relation, confidence, direct, source });
  };
  const root = add({ id: nid('table', d.entity), type: 'table', label: d.entity, detail: d.entityDisplay });

  const pluginTypeNode = (typeName: string | undefined, id: string | undefined, assembly: string, assemblyId?: string) => {
    if (!id) return undefined;
    const t = add({ id: nid('plugintype', id), type: 'plugintype', label: typeName || id });
    if (assemblyId) {
      const a = add({ id: nid('assembly', assemblyId), type: 'assembly', label: assembly || assemblyId });
      link(t, a, 'is in assembly', 'plugintype._pluginassemblyid_value');
    }
    return t;
  };

  for (const s of d.steps.items) {
    const n = add({ id: nid('step', s.id), type: 'step', label: s.name, detail: `${s.message} · ${s.stage} · ${s.mode}${s.state === 'Disabled' ? ' · disabled' : ''}`, meta: { ...s } });
    link(root, n, 'step registered on', 'sdkmessageprocessingstep.sdkmessagefilterid');
    const t = pluginTypeNode(s.pluginType, s.pluginTypeId, s.assembly, s.assemblyId);
    if (t) link(n, t, 'runs plug-in type', 'sdkmessageprocessingstep.plugintypeid');
  }
  for (const p of d.processes.items) {
    const n = add({ id: nid('process', p.id), type: 'process', label: p.name, detail: `${p.category}${p.mode !== '—' ? ` · ${p.mode}` : ''} · ${p.state}`, meta: { ...p } });
    link(root, n, `${p.category.toLowerCase()} on`, 'workflow.primaryentity');
  }
  for (const f of d.flows.items) {
    const n = add({ id: nid('flow', f.id), type: 'flow', label: f.name, detail: `${f.relation === 'trigger' ? `Trigger: ${f.triggerMessage}` : f.relation === 'action' ? 'Acts on the table' : 'Mentioned in definition'} · ${f.state}`, meta: { ...f } });
    link(root, n, f.relation === 'trigger' ? 'triggered by changes to' : f.relation === 'action' ? 'reads/writes' : 'mentions', f.relation === 'mention' ? 'workflow.clientdata (text match)' : 'workflow.clientdata (parsed)', f.confidence);
  }
  const forms = new Map<string, string>();
  for (const l of d.formLibraries.items) {
    const fid = forms.get(l.formId) ?? add({ id: nid('form', l.formId), type: 'form', label: l.form, detail: 'Form' });
    forms.set(l.formId, fid);
    link(root, fid, 'has form', 'systemform.objecttypecode');
    const w = add({ id: nid('webresource', l.name), type: 'webresource', label: l.name, detail: l.displayName, meta: { webResourceId: l.webResourceId } });
    link(fid, w, 'loads library', 'systemform.formxml (formLibraries)', 'confirmed', false);
  }
  for (const a of d.customApis.items) {
    const n = add({ id: nid('customapi', a.id), type: 'customapi', label: a.uniqueName, detail: `${a.isFunction ? 'Function' : 'Action'} · ${a.binding}${a.relation === 'parameter' ? ' · uses table as a parameter' : ''}`, meta: { ...a } });
    link(root, n, a.relation === 'bound' ? 'bound API' : 'API parameter references', a.relation === 'bound' ? 'customapi.boundentitylogicalname' : 'customapirequestparameter.logicalentityname');
    const t = pluginTypeNode(a.pluginType, a.pluginTypeId, '', undefined);
    if (t) link(n, t, 'implemented by', 'customapi.plugintypeid', 'confirmed', false);
  }
  // Related tables, and flows that trigger on them (indirect).
  const seenRelated = new Set<string>();
  for (const r of d.relationships.items) {
    if (!r.relatedEntity || r.relatedEntity === d.entity) continue;
    const rt = add({ id: nid('table', r.relatedEntity), type: 'table', label: r.relatedEntity, detail: `${r.kind} via ${r.schemaName}` });
    link(root, rt, `${r.kind} relationship`, 'EntityDefinitions relationships');
    if (seenRelated.has(r.relatedEntity)) continue;
    seenRelated.add(r.relatedEntity);
    if (extra.relatedFlowsByEntity !== false) {
      for (const f of d.allFlows) {
        const c = classifyFlow(f, r.relatedEntity);
        if (c?.relation !== 'trigger') continue; // only confirmed triggers on the related table
        if (d.flows.items.some((x) => x.id === f.id && x.relation === 'trigger')) continue;
        const fn = add({ id: nid('flow', f.id), type: 'flow', label: f.name, detail: `Trigger: ${f.triggerMessage} on ${r.relatedEntity} · ${f.state}`, meta: { ...c } });
        link(rt, fn, 'triggered by changes to', 'workflow.clientdata (parsed)', 'confirmed', false);
      }
    }
  }
  // Dataverse's own dependency records (confirmed).
  for (const dep of extra.dependencies ?? []) {
    const type: NodeType = dep.type === 29 ? 'process' : dep.type === 60 ? 'form' : dep.type === 61 ? 'webresource' : dep.type === 92 ? 'step' : dep.type === 91 ? 'assembly' : dep.type === 90 ? 'plugintype' : 'component';
    const id = type === 'component' ? nid('component', `${dep.type}:${dep.id}`) : nid(type, dep.id);
    const existing = nodes.get(id) ?? (type === 'webresource' ? undefined : undefined);
    const n = existing ? id : add({ id, type, label: `${COMPONENT_TYPES[dep.type] ?? `Component type ${dep.type}`} ${dep.id.slice(0, 8)}…`, detail: COMPONENT_TYPES[dep.type] ?? `type ${dep.type}`, meta: { componentType: dep.type, objectId: dep.id } });
    link(root, n, 'depends on table (Dataverse dependency)', 'RetrieveDependentComponents');
  }
  if (!extra.dependencies) notes.push('Dataverse dependency records (RetrieveDependentComponents) were not loaded.');
  notes.push('Hops marked "confirmed" are read from metadata. "Inferred" hops come from text matches inside flow definitions and are not guaranteed by Dataverse.');
  notes.push('Coverage is limited to what the signed-in user can read; components outside Dataverse (for example flows outside solutions) are not discoverable here.');
  return { root, nodes, edges, notes };
}

export interface TreeNode { node: DepNode; via?: DepEdge; children: TreeNode[] }

/** Expand outgoing edges into a tree. Cycles are cut and each node is expanded at most once per path. */
export function buildTree(g: DepGraph, maxDepth = 6): TreeNode {
  const build = (id: string, via: DepEdge | undefined, path: Set<string>, depth: number): TreeNode => {
    const node = g.nodes.get(id)!;
    const kids = depth >= maxDepth ? [] : g.edges.filter((e) => e.from === id && !path.has(e.to)).map((e) => build(e.to, e, new Set([...path, e.to]), depth + 1));
    return { node, via, children: kids };
  };
  return build(g.root, undefined, new Set([g.root]), 0);
}

/** Shortest relationship chain from the root to a node, e.g. adv_approval → Custom API → Plug-in type. */
export function chainTo(g: DepGraph, target: string): string[] {
  const prev = new Map<string, string>();
  const q = [g.root];
  const seen = new Set([g.root]);
  while (q.length) {
    const cur = q.shift()!;
    if (cur === target) break;
    for (const e of g.edges) if (e.from === cur && !seen.has(e.to)) { seen.add(e.to); prev.set(e.to, cur); q.push(e.to); }
  }
  if (!seen.has(target)) return [];
  const out = [target];
  while (out[0] !== g.root) out.unshift(prev.get(out[0])!);
  return out.map((id) => g.nodes.get(id)?.label ?? id);
}

export function exportDependencies(g: DepGraph): { json: unknown; csv: string } {
  const label = (id: string) => g.nodes.get(id);
  const rows = g.edges.map((e) => ({
    from_type: label(e.from)?.type, from: label(e.from)?.label, relation: e.relation, to_type: label(e.to)?.type, to: label(e.to)?.label,
    confidence: e.confidence, direct: e.direct ? 'direct' : 'indirect', source: e.source, chain: chainTo(g, e.to).join(' → '),
  }));
  return {
    json: { root: g.root, generatedAt: new Date().toISOString(), notes: g.notes, nodes: Array.from(g.nodes.values()).map(({ meta: _m, ...n }) => n), edges: g.edges.map((e) => ({ ...e, fromLabel: label(e.from)?.label, toLabel: label(e.to)?.label, chain: chainTo(g, e.to) })) },
    csv: toCsv(rows),
  };
}

export const DependencyIntelligenceService = {
  /** Confirmed dependency records for the table, via the supported RetrieveDependentComponents function. */
  async loadDependencies(client: DataverseClient, entity: string): Promise<{ items: { type: number; id: string }[]; error?: string }> {
    try {
      const meta = await MetadataService.getEntity(client, entity);
      const r = await client.get<{ value: { dependentcomponenttype: number; dependentcomponentobjectid: string }[] }>(`RetrieveDependentComponents(ObjectId=${meta.MetadataId},ComponentType=1)`);
      return { items: (r.value ?? []).map((d) => ({ type: d.dependentcomponenttype, id: String(d.dependentcomponentobjectid).toLowerCase() })) };
    } catch (e) {
      return { items: [], error: friendly(e) };
    }
  },
};
