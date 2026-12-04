import { isLookupInfo } from './MigrationMetadata';
import type { LookupRule, MigrationOptions, TableConfig } from './types';

/**
 * Relationship / dependency analysis for a migration plan.
 * It only RECOMMENDS an order — the user's sequence is never changed silently.
 */

export interface DependencyEdge {
  /** Table holding the lookup. */
  from: string;
  /** Referenced table. */
  to: string;
  attribute: string;
}

export interface DependencyWarning {
  kind: 'order' | 'cycle' | 'self';
  message: string;
  tables: string[];
}

export interface DependencyAnalysis {
  edges: DependencyEdge[];
  warnings: DependencyWarning[];
  cycles: string[][];
  recommendedOrder: string[];
  /** true when the user's order already satisfies every non-cyclic dependency. */
  orderOk: boolean;
}

function lookupTargets(t: TableConfig): { attribute: string; targets: string[] }[] {
  const out: { attribute: string; targets: string[] }[] = [];
  for (const attr of t.attributes) {
    const info = t.attributeInfo?.find((a) => a.logicalName === attr);
    const fromRules = t.lookupRules.filter((r) => r.attribute === attr).map((r) => r.targetEntity);
    if (info && !isLookupInfo(info) && !fromRules.length) continue;
    const targets = Array.from(new Set([...(info?.targets ?? []), ...fromRules]));
    if (targets.length) out.push({ attribute: attr, targets });
  }
  return out;
}

/** Tarjan's strongly connected components. */
function scc(nodes: string[], adj: Map<string, Set<string>>): string[][] {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const on = new Set<string>();
  const out: string[][] = [];
  const visit = (v: string) => {
    idx.set(v, index);
    low.set(v, index);
    index++;
    stack.push(v);
    on.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!idx.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
    }
    if (low.get(v) === idx.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        on.delete(w);
        comp.push(w);
      } while (w !== v);
      out.push(comp);
    }
  };
  for (const n of nodes) if (!idx.has(n)) visit(n);
  return out;
}

export function analyzeDependencies(tables: TableConfig[]): DependencyAnalysis {
  const active = tables.filter((t) => !t.skip);
  const names = new Set(active.map((t) => t.logicalName));
  const seq = new Map(active.map((t) => [t.logicalName, t.sequence]));
  const edges: DependencyEdge[] = [];
  for (const t of active) {
    for (const { attribute, targets } of lookupTargets(t)) {
      for (const to of targets) if (names.has(to)) edges.push({ from: t.logicalName, to, attribute });
    }
  }
  const warnings: DependencyWarning[] = [];
  // Parent must run before child: edge child→parent means parent first.
  const adj = new Map<string, Set<string>>();
  for (const e of edges) {
    if (e.from === e.to) continue;
    if (!adj.has(e.to)) adj.set(e.to, new Set());
    adj.get(e.to)!.add(e.from);
  }
  const comps = scc(Array.from(names), adj);
  const cycles = comps.filter((c) => c.length > 1);
  const compOf = new Map<string, number>();
  comps.forEach((c, i) => c.forEach((n) => compOf.set(n, i)));

  for (const e of edges) {
    if (e.from === e.to) {
      warnings.push({ kind: 'self', tables: [e.from], message: `${e.from}.${e.attribute} references its own table. Records that point to rows created later are resolved in the second (relink) pass.` });
      continue;
    }
    const inCycle = compOf.get(e.from) === compOf.get(e.to) && cycles.some((c) => c.includes(e.from));
    if (!inCycle && (seq.get(e.to) ?? 0) > (seq.get(e.from) ?? 0)) {
      warnings.push({ kind: 'order', tables: [e.from, e.to], message: `${e.from}.${e.attribute} references ${e.to}, but ${e.to} is scheduled after ${e.from}. Move ${e.to} earlier or rely on staged lookups.` });
    }
  }
  for (const c of cycles) {
    warnings.push({ kind: 'cycle', tables: c, message: `Circular relationship between ${c.join(' ↔ ')}. Use staged migration: create records first, then resolve the remaining lookups in the relink pass.` });
  }

  // Kahn's algorithm over the condensation, tie-break on the user's sequence.
  const compSeq = (i: number) => Math.min(...comps[i].map((n) => seq.get(n) ?? 0));
  const indeg = new Map<number, number>(comps.map((_, i) => [i, 0]));
  const cadj = new Map<number, Set<number>>();
  for (const [from, tos] of adj) {
    for (const to of tos) {
      const a = compOf.get(from)!;
      const b = compOf.get(to)!;
      if (a === b) continue;
      if (!cadj.has(a)) cadj.set(a, new Set());
      if (!cadj.get(a)!.has(b)) {
        cadj.get(a)!.add(b);
        indeg.set(b, (indeg.get(b) ?? 0) + 1);
      }
    }
  }
  const ready = comps.map((_, i) => i).filter((i) => indeg.get(i) === 0);
  const order: string[] = [];
  while (ready.length) {
    ready.sort((a, b) => compSeq(a) - compSeq(b));
    const i = ready.shift()!;
    order.push(...comps[i].sort((a, b) => (seq.get(a) ?? 0) - (seq.get(b) ?? 0)));
    for (const j of cadj.get(i) ?? []) {
      indeg.set(j, indeg.get(j)! - 1);
      if (indeg.get(j) === 0) ready.push(j);
    }
  }
  return { edges, warnings, cycles, recommendedOrder: order, orderOk: !warnings.some((w) => w.kind === 'order') };
}

/**
 * Whether a lookup is resolved in the second (relink) pass: explicitly
 * deferred, or (with auto-defer) pointing at the same table or a table that
 * runs later in the plan.
 */
export function isDeferred(rule: Pick<LookupRule, 'deferred' | 'targetEntity'>, table: TableConfig, plan: { tables: TableConfig[]; options: MigrationOptions }): boolean {
  if (!plan.options.stagedLookups) return false;
  if (rule.deferred) return true;
  if (!plan.options.autoDeferForwardReferences) return false;
  const target = plan.tables.find((t) => t.logicalName === rule.targetEntity && !t.skip);
  if (!target) return false;
  return target.logicalName === table.logicalName || target.sequence > table.sequence;
}
