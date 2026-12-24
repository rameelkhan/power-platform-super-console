import type { DataverseClient } from '../../dataverse/DataverseClient';
import { DataverseError, describeError } from '../../dataverse/errors';
import { normalizeGuid } from '../../utils/guid';
import { MetadataService } from '../MetadataService';
import { MigrationMetadata } from './MigrationMetadata';
import type { LookupReference, LookupRule, MigrationRecord } from './types';

/**
 * Lookup Mapping Engine.
 *
 * Resolves a source lookup reference ({ id, entity, name, match }) to a
 * target record. Order of evaluation:
 *   1. records migrated in this run (source → target GUID map),
 *   2. same GUID in the target (strategy 'guid' or tryGuidFirst),
 *   3. the configured strategy: primary name, a configurable column, or an
 *      alternate key — always requiring EXACTLY one match.
 * Zero matches → 'missing'; more than one → 'multiple'. The engine never picks
 * one of several candidates.
 */

export type Resolution =
  | { status: 'resolved'; id: string; entity: string; via: 'map' | 'guid' | 'name' | 'attribute' | 'alternateKey' | 'planned' }
  | { status: 'missing'; detail: string }
  | { status: 'multiple'; count: number; detail: string }
  | { status: 'error'; detail: string };

/** Source → target GUID map shared by all tables of one run. */
export class IdMap {
  private m = new Map<string, string>();
  private planned = new Set<string>();
  static key(entity: string, id: string) {
    return `${entity}|${normalizeGuid(id)}`;
  }
  set(entity: string, sourceId: string, targetId: string) {
    this.m.set(IdMap.key(entity, sourceId), normalizeGuid(targetId));
  }
  get(entity: string, sourceId: string): string | undefined {
    return this.m.get(IdMap.key(entity, sourceId));
  }
  /** Dry run: a record that WOULD be created in this run. */
  plan(entity: string, sourceId: string) {
    this.planned.add(IdMap.key(entity, sourceId));
  }
  isPlanned(entity: string, sourceId: string) {
    return this.planned.has(IdMap.key(entity, sourceId));
  }
  get size() {
    return this.m.size;
  }
  entries() {
    return Array.from(this.m.entries()).map(([k, target]) => {
      const [entity, source] = k.split('|');
      return { entity, source, target };
    });
  }
}

export function literal(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  const s = String(v);
  return `'${s.replace(/'/g, "''")}'`;
}

/** Sensible default rule per referenced table. */
export function defaultLookupRule(attribute: string, targetEntity: string, attributeType?: string): LookupRule {
  const base: LookupRule = { attribute, targetEntity, strategy: 'name', tryGuidFirst: true, onUnresolved: 'omit', onMultiple: 'fail' };
  if (targetEntity === 'systemuser') Object.assign(base, { strategy: 'attribute', matchAttribute: 'domainname' });
  else if (targetEntity === 'team') Object.assign(base, { strategy: 'name', matchAttribute: 'name' });
  else if (targetEntity === 'transactioncurrency') Object.assign(base, { strategy: 'attribute', matchAttribute: 'isocurrencycode' });
  // Never silently re-own a record to the importing user.
  if (attributeType === 'Owner' || attribute === 'ownerid') base.onUnresolved = 'fail';
  return base;
}

/** Columns whose values must be captured from the source for a rule. */
export function matchColumns(rule: LookupRule, keyAttributes?: string[]): string[] {
  if (rule.strategy === 'attribute' && rule.matchAttribute) return [rule.matchAttribute];
  if (rule.strategy === 'alternateKey') return keyAttributes ?? [];
  return [];
}

const IN_CHUNK = 50;

export class LookupResolver {
  private cache = new Map<string, Promise<Resolution>>();
  private keyCache = new Map<string, string[]>();
  private sourceMatch = new Map<string, Record<string, unknown>>();

  constructor(
    private readonly target: DataverseClient,
    private readonly source: DataverseClient | null,
    readonly idMap: IdMap,
    private readonly opts: { dryRun?: boolean; signal?: AbortSignal } = {},
  ) {}

  private async keyAttributes(rule: LookupRule, client: DataverseClient): Promise<string[]> {
    if (rule.strategy !== 'alternateKey' || !rule.alternateKey) return [];
    const k = `${client.env.id}|${rule.targetEntity}|${rule.alternateKey}`;
    if (!this.keyCache.has(k)) {
      const keys = await MigrationMetadata.alternateKeys(client, rule.targetEntity);
      this.keyCache.set(k, keys.find((x) => x.logicalName === rule.alternateKey)?.keyAttributes ?? []);
    }
    return this.keyCache.get(k)!;
  }

  /**
   * Capture match-column values of referenced records from the SOURCE (needed
   * for 'attribute' / 'alternateKey' strategies and stored in JSON exports).
   */
  async enrich(records: MigrationRecord[], rules: LookupRule[]): Promise<void> {
    if (!this.source) return;
    const byEntity = new Map<string, { cols: Set<string>; ids: Set<string> }>();
    for (const rule of rules) {
      const cols = matchColumns(rule, await this.keyAttributes(rule, this.source));
      if (!cols.length) continue;
      for (const r of records) {
        const ref = r.lookups[rule.attribute];
        if (!ref || ref.entity !== rule.targetEntity) continue;
        const e = byEntity.get(ref.entity) ?? { cols: new Set<string>(), ids: new Set<string>() };
        cols.forEach((c) => e.cols.add(c));
        e.ids.add(ref.id);
        byEntity.set(ref.entity, e);
      }
    }
    for (const [entity, { cols, ids }] of byEntity) {
      const meta = await MetadataService.getEntity(this.source, entity);
      const missing = Array.from(ids).filter((id) => Array.from(cols).some((c) => !(c in (this.sourceMatch.get(IdMap.key(entity, id)) ?? {}))));
      for (let i = 0; i < missing.length; i += IN_CHUNK) {
        const chunk = missing.slice(i, i + IN_CHUNK);
        const filter = `Microsoft.Dynamics.CRM.In(PropertyName=${literal(meta.PrimaryIdAttribute)},PropertyValues=[${chunk.map((x) => literal(x)).join(',')}])`;
        const rows = await this.source.getAll<Record<string, unknown>>(
          `${meta.EntitySetName}?$select=${[meta.PrimaryIdAttribute, ...cols].join(',')}&$filter=${encodeURIComponent(filter)}`,
          { pageSize: 500, signal: this.opts.signal },
        );
        for (const row of rows) {
          const id = normalizeGuid(String(row[meta.PrimaryIdAttribute]));
          const prev = this.sourceMatch.get(IdMap.key(entity, id)) ?? {};
          const vals: Record<string, unknown> = { ...prev };
          for (const c of cols) vals[c] = row[c] ?? row[`_${c}_value`] ?? null;
          this.sourceMatch.set(IdMap.key(entity, id), vals);
        }
      }
    }
    for (const rule of rules) {
      for (const r of records) {
        const ref = r.lookups[rule.attribute];
        if (!ref || ref.entity !== rule.targetEntity) continue;
        const m = this.sourceMatch.get(IdMap.key(ref.entity, ref.id));
        if (m) ref.match = { ...(ref.match ?? {}), ...m };
      }
    }
  }

  async resolve(ref: LookupReference, rule: LookupRule, opts: { ownerLookup?: boolean } = {}): Promise<Resolution> {
    const mapped = this.idMap.get(ref.entity, ref.id);
    if (mapped) return { status: 'resolved', id: mapped, entity: ref.entity, via: 'map' };
    if (this.opts.dryRun && this.idMap.isPlanned(ref.entity, ref.id)) return { status: 'resolved', id: ref.id, entity: ref.entity, via: 'planned' };
    const ck = `${ref.entity}|${ref.id}|${rule.strategy}|${rule.matchAttribute ?? ''}|${rule.alternateKey ?? ''}|${rule.tryGuidFirst}|${opts.ownerLookup ? 'o' : ''}|${JSON.stringify(ref.match ?? {})}|${ref.name ?? ''}`;
    if (!this.cache.has(ck)) this.cache.set(ck, this.doResolve(ref, rule, opts));
    return this.cache.get(ck)!;
  }

  private async doResolve(ref: LookupReference, rule: LookupRule, opts: { ownerLookup?: boolean }): Promise<Resolution> {
    try {
      const meta = await MetadataService.getEntity(this.target, ref.entity);
      if (rule.strategy === 'guid' || rule.tryGuidFirst) {
        const exists = await this.byGuid(meta.EntitySetName, meta.PrimaryIdAttribute, ref.id);
        if (exists) return { status: 'resolved', id: ref.id, entity: ref.entity, via: 'guid' };
        if (rule.strategy === 'guid') return { status: 'missing', detail: `No ${ref.entity} with id ${ref.id} in the target.` };
      }
      const conds: string[] = [];
      let via: 'name' | 'attribute' | 'alternateKey' = 'name';
      if (rule.strategy === 'name') {
        const nameAttr = rule.matchAttribute || meta.PrimaryNameAttribute;
        if (!ref.name) return { status: 'missing', detail: `The source reference has no name to match on ${ref.entity}.${nameAttr}.` };
        conds.push(`${nameAttr} eq ${literal(ref.name)}`);
      } else if (rule.strategy === 'attribute') {
        if (!rule.matchAttribute) return { status: 'error', detail: 'No matching column configured.' };
        const v = ref.match?.[rule.matchAttribute];
        if (v === undefined || v === null || v === '') return { status: 'missing', detail: `The source ${ref.entity} record has no value for ${rule.matchAttribute}.` };
        conds.push(`${rule.matchAttribute} eq ${literal(v)}`);
        via = 'attribute';
      } else if (rule.strategy === 'alternateKey') {
        const keyAttrs = await this.keyAttributes(rule, this.target);
        if (!keyAttrs.length) return { status: 'error', detail: `Alternate key "${rule.alternateKey}" was not found on ${ref.entity} in the target.` };
        for (const k of keyAttrs) {
          const v = ref.match?.[k];
          if (v === undefined || v === null || v === '') return { status: 'missing', detail: `The source ${ref.entity} record has no value for key column ${k}.` };
          conds.push(`${k} eq ${literal(v)}`);
        }
        via = 'alternateKey';
      }
      // Ownership can only be assigned to owner teams (0) or Entra security group teams (2).
      if (opts.ownerLookup && ref.entity === 'team') conds.push('(teamtype eq 0 or teamtype eq 2)');
      const r = await this.target.get<{ value: Record<string, unknown>[] }>(
        `${meta.EntitySetName}?$select=${meta.PrimaryIdAttribute}&$filter=${encodeURIComponent(conds.join(' and '))}&$top=2`,
        { signal: this.opts.signal, operation: `Resolve ${ref.entity}` },
      );
      if (r.value.length === 1) return { status: 'resolved', id: normalizeGuid(String(r.value[0][meta.PrimaryIdAttribute])), entity: ref.entity, via };
      if (r.value.length > 1) return { status: 'multiple', count: r.value.length, detail: `More than one ${ref.entity} matches ${conds.join(' and ')}.` };
      return { status: 'missing', detail: `No ${ref.entity} matches ${conds.join(' and ')}.` };
    } catch (e) {
      return { status: 'error', detail: describeError(e).message };
    }
  }

  private async byGuid(set: string, pk: string, id: string): Promise<boolean> {
    try {
      await this.target.get(`${set}(${normalizeGuid(id)})?$select=${pk}`, { signal: this.opts.signal, operation: `Lookup by GUID ${set}` });
      return true;
    } catch (e) {
      if (!(e instanceof DataverseError)) throw e;
      if (e.status === 404) return false;
      if (e.status !== 400 && e.status !== 500) throw e;
      // Virtual tables (mspp_) answer a missing id with a general error instead of 404: ask again with a filter.
      const r = await this.target.get<{ value: unknown[] }>(`${set}?$select=${pk}&$filter=${encodeURIComponent(`${pk} eq ${normalizeGuid(id)}`)}&$top=1`, { signal: this.opts.signal, operation: `Lookup by GUID ${set}` }).catch(() => { throw e; });
      return r.value.length > 0;
    }
  }
}
