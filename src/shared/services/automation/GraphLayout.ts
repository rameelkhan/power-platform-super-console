import type { DepGraph, DepNode, NodeType } from './DependencyIntelligenceService';
import type { Confidence } from './AutomationDiscoveryService';

/**
 * Layered ("left to right") layout of a dependency graph: the selected table is
 * the left-most column, each further column is one more hop. Pure and
 * deterministic so it can be tested without a browser.
 */
export interface LayoutNode { id: string; node: DepNode; depth: number; x: number; y: number; w: number; h: number }
export interface LayoutEdge { from: string; to: string; relation: string; confidence: Confidence; direct: boolean; x1: number; y1: number; x2: number; y2: number }
export interface GraphLayout { nodes: LayoutNode[]; edges: LayoutEdge[]; width: number; height: number; hidden: number }
export interface LayoutOptions { types?: NodeType[]; maxDepth?: number; colWidth?: number; rowHeight?: number; nodeWidth?: number; nodeHeight?: number; maxPerColumn?: number }

export const NODE_TYPE_ORDER: NodeType[] = ['table', 'form', 'webresource', 'step', 'plugintype', 'assembly', 'process', 'flow', 'customapi', 'component'];

export function layoutGraph(g: DepGraph, o: LayoutOptions = {}): GraphLayout {
  const colW = o.colWidth ?? 270, rowH = o.rowHeight ?? 46, w = o.nodeWidth ?? 210, h = o.nodeHeight ?? 34, max = o.maxPerColumn ?? 400;
  // BFS depth (shortest hops from the root); edges are followed forward only, like the dependency tree.
  const depth = new Map<string, number>([[g.root, 0]]);
  const q = [g.root];
  while (q.length) {
    const cur = q.shift()!;
    for (const e of g.edges) if (e.from === cur && !depth.has(e.to)) { depth.set(e.to, depth.get(cur)! + 1); q.push(e.to); }
  }
  const allowed = (n: DepNode) => n.id === g.root || !o.types?.length || o.types.includes(n.type);
  const visible = Array.from(depth.entries()).filter(([id, d]) => g.nodes.has(id) && allowed(g.nodes.get(id)!) && (o.maxDepth === undefined || d <= o.maxDepth));
  const byDepth = new Map<number, string[]>();
  for (const [id, d] of visible) byDepth.set(d, [...(byDepth.get(d) ?? []), id]);
  let hidden = 0;
  const nodes: LayoutNode[] = [];
  for (const [d, ids] of Array.from(byDepth.entries()).sort((a, b) => a[0] - b[0])) {
    ids.sort((a, b) => {
      const na = g.nodes.get(a)!, nb = g.nodes.get(b)!;
      return NODE_TYPE_ORDER.indexOf(na.type) - NODE_TYPE_ORDER.indexOf(nb.type) || na.label.localeCompare(nb.label);
    });
    if (ids.length > max) { hidden += ids.length - max; ids.length = max; }
    ids.forEach((id, i) => nodes.push({ id, node: g.nodes.get(id)!, depth: d, x: 16 + d * colW, y: 16 + i * rowH, w, h }));
  }
  const pos = new Map(nodes.map((n) => [n.id, n]));
  const edges: LayoutEdge[] = g.edges
    .filter((e) => pos.has(e.from) && pos.has(e.to))
    .map((e) => { const a = pos.get(e.from)!, b = pos.get(e.to)!; return { from: e.from, to: e.to, relation: e.relation, confidence: e.confidence, direct: e.direct, x1: a.x + a.w, y1: a.y + a.h / 2, x2: b.x, y2: b.y + b.h / 2 }; });
  return { nodes, edges, width: 32 + (Math.max(0, ...nodes.map((n) => n.depth)) + 1) * colW, height: 32 + Math.max(1, ...Array.from(byDepth.values()).map((v) => Math.min(v.length, max))) * rowH, hidden };
}

/** Node ids on the shortest path root → target (inclusive), used to highlight a selection. */
export function pathIds(g: DepGraph, target: string): string[] {
  const prev = new Map<string, string>();
  const seen = new Set([g.root]);
  const q = [g.root];
  while (q.length) {
    const cur = q.shift()!;
    if (cur === target) break;
    for (const e of g.edges) if (e.from === cur && !seen.has(e.to)) { seen.add(e.to); prev.set(e.to, cur); q.push(e.to); }
  }
  if (!seen.has(target)) return [];
  const out = [target];
  while (out[0] !== g.root) out.unshift(prev.get(out[0])!);
  return out;
}
