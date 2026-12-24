import type { DataverseClient } from '../../dataverse/DataverseClient';
import { headerValue } from '../../dataverse/DataverseClient';
import { DataverseError, describeError } from '../../dataverse/errors';
import type { DataverseUpdateExecutionOptions, EntityMetadataSummary, RelationshipMetadata } from '../../types/dataverse';
import { normalizeGuid } from '../../utils/guid';
import { resolveNavigation } from '../CloneService';
import { MetadataService } from '../MetadataService';
import { isDeferred } from './DependencyService';
import { applyAttributes, buildFetchXml, FetchXmlService } from './FetchXmlService';
import { IdMap, literal, LookupResolver } from './LookupResolutionService';
import { isLookupInfo, MigrationMetadata } from './MigrationMetadata';
import { toMigrationRecord } from './RecordMapper';
import type {
  AttributeInfo,
  EnvironmentRef,
  LookupIssue,
  LookupReference,
  LookupRule,
  MigrationPlan,
  MigrationRecord,
  MigrationReport,
  RecordLog,
  RecordOperation,
  RecordStatus,
  TableConfig,
  TableRunSummary,
} from './types';

/**
 * Migration execution engine.
 *
 * Records flow page by page: source page → normalise → capture lookup match
 * values → existence check in the target → per-record payload (lookups
 * resolved) → write with bounded parallelism → log. Only the current page,
 * the source→target GUID map and failed records are kept in memory.
 *
 * All writes go through DataverseClient (read-only mode, origin guard, 429 /
 * Retry-After handling, operation log). Record writes use PATCH so the
 * operation-scoped business-logic suppression headers stay valid:
 *   create with GUID  → PATCH set(id)  + If-None-Match: *   (never updates)
 *   update            → PATCH set(id)  + If-Match: *        (never creates)
 *   upsert            → PATCH set(id | alternate key)       (creates or updates)
 *   create, new GUID  → POST set                             (Dataverse assigns the id)
 */

export class RunController {
  private abort = new AbortController();
  private pausedFlag = false;
  private waiters: (() => void)[] = [];
  cancelReason?: string;

  get signal() {
    return this.abort.signal;
  }
  get paused() {
    return this.pausedFlag;
  }
  get cancelled() {
    return this.abort.signal.aborted;
  }
  pause() {
    this.pausedFlag = true;
  }
  resume() {
    this.pausedFlag = false;
    this.waiters.splice(0).forEach((w) => w());
  }
  cancel(reason = 'Cancelled by user') {
    this.cancelReason = reason;
    this.abort.abort();
    this.resume();
  }
  async checkpoint() {
    while (this.pausedFlag && !this.cancelled) await new Promise<void>((r) => this.waiters.push(r));
  }
}

export type RecordSource = (table: TableConfig, ctx: { signal: AbortSignal }) => AsyncIterable<MigrationRecord[]>;

export interface EngineEvents {
  onTable?: (summary: TableRunSummary) => void;
  onLog?: (log: RecordLog) => void;
  onPhase?: (message: string) => void;
}

/** A target record that the table itself does not show although its id is taken. */
export type HiddenRecord = { status: 'repaired'; message: string } | { status: 'blocked'; code: string; message: string };

export interface RunOptions {
  plan: MigrationPlan;
  target: DataverseClient;
  /** Source client (direct mode). Optional for JSON import. */
  source?: DataverseClient | null;
  /** Override where records come from (JSON import, retry). Defaults to the source FetchXML. */
  records?: RecordSource;
  dryRun?: boolean;
  /** Dry run: max records per table. */
  dryRunLimit?: number;
  /** Only run these tables (single-table execution). */
  onlyTables?: string[];
  controller?: RunController;
  events?: EngineEvents;
  /** Reuse a GUID map from an earlier run (retry). */
  idMap?: IdMap;
  maxLogEntries?: number;
  /** Called with the ids of a page that the target table does not show, before they are created (never in a dry run). */
  adoptHidden?: (table: TableConfig, missing: string[]) => Promise<Map<string, HiddenRecord>>;
  /** Tables whose records make no sense without this parent table: a record whose parent is not in the target is skipped with a clear reason. */
  requiredParents?: Map<string, string>;
}

interface TargetTableContext {
  meta: EntityMetadataSummary;
  attrs: Map<string, AttributeInfo>;
  m1: RelationshipMetadata[];
  setOf: Map<string, string>;
}

interface DeferredLink {
  table: string;
  sourceId: string;
  targetId: string;
  attribute: string;
  ref: LookupReference;
  rule: LookupRule;
}

const nowIso = () => new Date().toISOString();

export function sortedTables(plan: MigrationPlan, only?: string[]): TableConfig[] {
  return [...plan.tables]
    .filter((t) => !only?.length || only.includes(t.logicalName))
    .sort((a, b) => a.sequence - b.sequence);
}

/** FetchXML used to read the table from the source (selected columns projected). */
export function effectiveFetchXml(t: TableConfig, pkOf?: (e: string) => string): { xml: string; top?: number } {
  const base = t.filter.mode === 'fetchxml' && t.filter.fetchXml.trim() ? t.filter.fetchXml : buildFetchXml(t, t.attributes, t.filter.builder, pkOf);
  return applyAttributes(base, t.attributes, t.primaryIdAttribute);
}

export function sourceRecords(source: DataverseClient, infosOf: (t: TableConfig) => Promise<Map<string, AttributeInfo>>): RecordSource {
  return async function* (t, { signal }) {
    const entities = await MetadataService.listEntities(source);
    const pkOf = (e: string) => entities.find((x) => x.LogicalName === e)?.PrimaryIdAttribute ?? `${e}id`;
    const set = t.entitySetName ?? (await MetadataService.entitySetName(source, t.logicalName));
    const { xml, top } = effectiveFetchXml(t, pkOf);
    const max = [t.operation.maxRecords || Infinity, top ?? Infinity].reduce((a, b) => Math.min(a, b));
    const infos = await infosOf(t);
    for await (const rows of FetchXmlService.pages<Record<string, unknown>>(source, set, xml, { pageSize: t.operation.pageSize, maxRecords: Number.isFinite(max) ? max : 0, signal })) {
      yield rows.map((r) => toMigrationRecord(r, t, infos));
    }
  };
}

export function arrayRecords(map: Map<string, MigrationRecord[]>, pageSize = 250): RecordSource {
  return async function* (t) {
    const list = map.get(t.logicalName) ?? [];
    const size = Math.max(1, t.operation.pageSize || pageSize);
    for (let i = 0; i < list.length; i += size) yield list.slice(i, i + size);
  };
}

async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>, controller: RunController) {
  let i = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (i < items.length && !controller.cancelled) {
      const item = items[i++];
      await controller.checkpoint();
      if (controller.cancelled) return;
      await fn(item);
    }
  });
  await Promise.all(workers);
}

function errorParts(e: unknown): { code?: string; message: string } {
  if (e instanceof DataverseError) return { code: e.code ?? `HTTP ${e.status}`, message: e.message };
  const d = describeError(e);
  return { code: d.title, message: d.message };
}

function keySegment(keyAttrs: string[], values: Record<string, unknown>): string | null {
  const parts: string[] = [];
  for (const k of keyAttrs) {
    const v = values[k];
    if (v === undefined || v === null || v === '') return null;
    parts.push(`${k}=${literal(v)}`);
  }
  return parts.join(',');
}

export class MigrationEngine {
  readonly report: MigrationReport;
  readonly idMap: IdMap;
  private readonly controller: RunController;
  private readonly resolver: LookupResolver;
  private readonly deferred: DeferredLink[] = [];
  private readonly targetCtx = new Map<string, TargetTableContext>();
  private readonly sourceInfos = new Map<string, Map<string, AttributeInfo>>();
  private readonly maxLogs: number;

  constructor(private readonly o: RunOptions) {
    this.controller = o.controller ?? new RunController();
    this.idMap = o.idMap ?? new IdMap();
    this.resolver = new LookupResolver(o.target, o.source ?? null, this.idMap, { dryRun: o.dryRun, signal: this.controller.signal });
    this.maxLogs = o.maxLogEntries ?? 20_000;
    const ref = (c?: DataverseClient | null): EnvironmentRef | undefined => (c ? { name: c.env.name, url: c.env.url, organizationId: c.env.organizationId } : undefined);
    this.report = {
      planName: o.plan.name,
      mode: o.plan.mode,
      dryRun: !!o.dryRun,
      source: ref(o.source),
      target: ref(o.target),
      startedAt: nowIso(),
      tables: [],
      logs: [],
    };
  }

  get runController() {
    return this.controller;
  }

  private log(entry: Omit<RecordLog, 'at'>) {
    const full: RecordLog = { at: nowIso(), ...entry };
    if (full.status !== 'failed') delete full.record;
    if (this.report.logs.length < this.maxLogs || full.status === 'failed') this.report.logs.push(full);
    else this.report.logTruncated = true;
    this.o.events?.onLog?.(full);
  }

  private async sourceInfoMap(t: TableConfig): Promise<Map<string, AttributeInfo>> {
    if (this.sourceInfos.has(t.logicalName)) return this.sourceInfos.get(t.logicalName)!;
    let list: AttributeInfo[] = t.attributeInfo ?? [];
    if (this.o.source) {
      try {
        list = await MigrationMetadata.attributes(this.o.source, t.logicalName);
      } catch {
        /* fall back to the snapshot */
      }
    }
    const m = new Map(list.map((a) => [a.logicalName, a]));
    this.sourceInfos.set(t.logicalName, m);
    return m;
  }

  private async target(t: string): Promise<TargetTableContext> {
    if (!this.targetCtx.has(t)) {
      const [meta, attrs, m1, entities] = await Promise.all([
        MetadataService.getEntity(this.o.target, t),
        MigrationMetadata.attributes(this.o.target, t),
        MetadataService.getManyToOne(this.o.target, t),
        MetadataService.listEntities(this.o.target),
      ]);
      this.targetCtx.set(t, { meta, attrs: new Map(attrs.map((a) => [a.logicalName, a])), m1, setOf: new Map(entities.map((e) => [e.LogicalName, e.EntitySetName])) });
    }
    return this.targetCtx.get(t)!;
  }

  private execution(t: TableConfig): DataverseUpdateExecutionOptions | undefined {
    if (!t.operation.bypassCustomLogic && !t.operation.suppressFlows) return undefined;
    return {
      bypassBusinessLogicExecution: { customSync: t.operation.bypassCustomLogic, customAsync: t.operation.bypassCustomLogic },
      suppressCallbackRegistrationExpanderJob: t.operation.suppressFlows,
      concurrencyBehavior: 'default',
    };
  }

  /** Run the plan (or selected tables), then the relink pass. */
  async run(): Promise<MigrationReport> {
    const started = Date.now();
    const tables = sortedTables(this.o.plan, this.o.onlyTables);
    const records = this.o.records ?? (this.o.source ? sourceRecords(this.o.source, (t) => this.sourceInfoMap(t)) : null);
    if (!records) throw new Error('No record source: connect a source environment or load a JSON file.');

    for (const t of tables) {
      const summary: TableRunSummary = { table: t.logicalName, status: 'pending', retrieved: 0, created: 0, updated: 0, skipped: 0, failed: 0, unresolvedLookups: 0 };
      this.report.tables.push(summary);
      if (t.skip) {
        summary.status = 'skipped';
        this.o.events?.onTable?.({ ...summary });
        continue;
      }
      if (this.controller.cancelled) {
        summary.status = 'cancelled';
        this.o.events?.onTable?.({ ...summary });
        continue;
      }
      await this.runTable(t, summary, records);
      if (this.controller.cancelled && summary.status === 'running') summary.status = 'cancelled';
      this.o.events?.onTable?.({ ...summary });
    }

    if (!this.o.dryRun && this.deferred.length && !this.controller.cancelled) await this.relinkPass();
    this.report.finishedAt = nowIso();
    this.report.durationMs = Date.now() - started;
    return this.report;
  }

  private async runTable(t: TableConfig, s: TableRunSummary, records: RecordSource) {
    s.status = 'running';
    s.startedAt = nowIso();
    this.o.events?.onTable?.({ ...s });
    try {
      const tc = await this.target(t.logicalName);
      const infos = await this.sourceInfoMap(t);
      const rulesFor = (attr: string) => t.lookupRules.filter((r) => r.attribute === attr);
      let keyAttrs: string[] | null = null;
      if (t.operation.identity === 'upsert' && t.operation.upsertKey !== 'guid') {
        const keys = await MigrationMetadata.alternateKeys(this.o.target, t.logicalName);
        keyAttrs = keys.find((k) => k.logicalName === t.operation.upsertKey)?.keyAttributes ?? null;
        if (!keyAttrs?.length) throw new Error(`Alternate key "${t.operation.upsertKey}" does not exist on ${t.logicalName} in the target.`);
      }
      let processed = 0;
      for await (const page of records(t, { signal: this.controller.signal })) {
        if (this.controller.cancelled) break;
        let batch = page;
        if (this.o.dryRun && this.o.dryRunLimit) {
          const room = this.o.dryRunLimit - processed;
          if (room <= 0) break;
          batch = page.slice(0, room);
        }
        processed += batch.length;
        s.retrieved += batch.length;
        this.o.events?.onPhase?.(`${t.logicalName}: resolving ${batch.length} record(s)…`);
        if (this.o.records === undefined || this.o.source) await this.resolver.enrich(batch, t.lookupRules).catch(() => undefined);
        const existing = await this.existing(t, tc, batch);
        const missing = batch.filter((r) => r.id && !existing.has(r.id)).map((r) => r.id);
        // If this check itself fails, carry on: the create then reports the server's own reason.
        const hidden = this.o.adoptHidden && !this.o.dryRun && missing.length ? await this.o.adoptHidden(t, missing).catch(() => new Map<string, HiddenRecord>()) : new Map<string, HiddenRecord>();
        await pool(batch, this.o.dryRun ? 8 : t.operation.parallelism, (rec) => this.processRecord(t, tc, s, rec, existing, rulesFor, infos, keyAttrs, hidden.get(rec.id)), this.controller);
        this.o.events?.onTable?.({ ...s });
        if (this.controller.cancelled) break;
      }
      s.status = this.controller.cancelled ? 'cancelled' : s.failed ? 'completed-with-errors' : 'completed';
    } catch (e) {
      if (this.controller.cancelled) s.status = 'cancelled';
      else {
        s.status = 'failed';
        s.error = errorParts(e).message;
        if (this.o.plan.options.failFast) this.controller.cancel(`Table ${t.logicalName} failed: ${s.error}`);
      }
    }
    s.finishedAt = nowIso();
  }

  /** Map sourceId → existing target id for the page. */
  private async existing(t: TableConfig, tc: TargetTableContext, page: MigrationRecord[]): Promise<Map<string, string | string[]>> {
    const out = new Map<string, string | string[]>();
    const { identity } = t.operation;
    if (identity === 'preserve' || (identity === 'upsert' && t.operation.upsertKey === 'guid')) {
      const ids = page.map((r) => r.id).filter(Boolean);
      for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50);
        const filter = `Microsoft.Dynamics.CRM.In(PropertyName=${literal(tc.meta.PrimaryIdAttribute)},PropertyValues=[${chunk.map((x) => literal(x)).join(',')}])`;
        const rows = await this.o.target.getAll<Record<string, unknown>>(`${tc.meta.EntitySetName}?$select=${tc.meta.PrimaryIdAttribute}&$filter=${encodeURIComponent(filter)}`, { pageSize: 500, signal: this.controller.signal });
        for (const r of rows) {
          const id = normalizeGuid(String(r[tc.meta.PrimaryIdAttribute]));
          out.set(id, id);
        }
      }
    } else if (identity === 'new') {
      for (const r of page) {
        const mapped = this.idMap.get(t.logicalName, r.id);
        if (mapped) {
          out.set(r.id, mapped);
          continue;
        }
        if (!t.operation.matchAttributes.length) continue;
        const conds: string[] = [];
        let complete = true;
        for (const a of t.operation.matchAttributes) {
          const v = r.values[a];
          if (v === undefined || v === null || v === '') complete = false;
          else conds.push(`${a} eq ${literal(v)}`);
        }
        if (!complete) continue;
        const res = await this.o.target.get<{ value: Record<string, unknown>[] }>(`${tc.meta.EntitySetName}?$select=${tc.meta.PrimaryIdAttribute}&$filter=${encodeURIComponent(conds.join(' and '))}&$top=2`, { signal: this.controller.signal });
        if (res.value.length === 1) out.set(r.id, normalizeGuid(String(res.value[0][tc.meta.PrimaryIdAttribute])));
        else if (res.value.length > 1) out.set(r.id, res.value.map((x) => normalizeGuid(String(x[tc.meta.PrimaryIdAttribute]))));
      }
    }
    return out;
  }

  /** Columns that can be sent for the operation, validated against TARGET metadata. */
  private writable(tc: TargetTableContext, attr: string, op: 'create' | 'update'): boolean {
    const a = tc.attrs.get(attr);
    if (!a || a.category !== 'writable') return false;
    return op === 'create' ? a.validForCreate !== false : a.validForUpdate !== false;
  }

  private async buildPayload(
    t: TableConfig,
    tc: TargetTableContext,
    rec: MigrationRecord,
    op: 'create' | 'update',
    rulesFor: (attr: string) => LookupRule[],
    infos: Map<string, AttributeInfo>,
  ): Promise<{ payload: Record<string, unknown>; issues: LookupIssue[]; skip?: string; fail?: string; deferred: Omit<DeferredLink, 'targetId'>[] }> {
    const payload: Record<string, unknown> = {};
    const issues: LookupIssue[] = [];
    const deferred: Omit<DeferredLink, 'targetId'>[] = [];
    for (const [attr, v] of Object.entries(rec.values)) {
      if (attr === 'createdon') {
        if (op === 'create' && t.operation.preserveCreatedOn && v && tc.attrs.get('overriddencreatedon')?.validForCreate !== false && tc.attrs.has('overriddencreatedon')) payload.overriddencreatedon = v;
        continue;
      }
      if (this.writable(tc, attr, op)) payload[attr] = v;
    }
    for (const [attr, ref] of Object.entries(rec.lookups)) {
      const info = tc.attrs.get(attr);
      if (!info || !isLookupInfo(info) || !this.writable(tc, attr, op)) continue;
      if (ref === null) {
        if (op === 'update') {
          const nav = resolveNavigation(attr, info.targets?.[0], tc.m1) ?? (attr === 'ownerid' ? 'ownerid' : undefined);
          if (nav && attr !== 'ownerid') payload[`${nav}@odata.bind`] = null;
        }
        continue;
      }
      const rule = rulesFor(attr).find((r) => r.targetEntity === ref.entity) ?? rulesFor(attr)[0];
      if (!rule) {
        issues.push({ attribute: attr, entity: ref.entity, sourceId: ref.id, name: ref.name, reason: 'error', detail: 'No lookup rule configured.', action: 'omit' });
        continue;
      }
      if (isDeferred({ ...rule, targetEntity: ref.entity }, t, this.o.plan)) {
        deferred.push({ table: t.logicalName, sourceId: rec.id, attribute: attr, ref, rule });
        continue;
      }
      const res = await this.resolver.resolve(ref, rule, { ownerLookup: info.attributeType === 'Owner' });
      if (res.status === 'resolved') {
        const nav = resolveNavigation(attr, ref.entity, tc.m1) ?? (info.attributeType === 'Owner' ? 'ownerid' : undefined);
        const set = tc.setOf.get(ref.entity);
        if (!nav || !set) {
          issues.push({ attribute: attr, entity: ref.entity, sourceId: ref.id, name: ref.name, reason: 'error', detail: `No navigation property for ${attr} → ${ref.entity} in the target.`, action: 'fail' });
          return { payload, issues, deferred, fail: `Cannot bind ${attr} → ${ref.entity}: navigation property not found in the target.` };
        }
        payload[`${nav}@odata.bind`] = `/${set}(${res.id})`;
        continue;
      }
      const reason = res.status === 'multiple' ? 'multiple' : res.status === 'missing' ? 'missing' : 'error';
      const action = reason === 'multiple' ? rule.onMultiple : rule.onUnresolved;
      issues.push({ attribute: attr, entity: ref.entity, sourceId: ref.id, name: ref.name, reason, detail: res.detail, action });
      if (action === 'fail') return { payload, issues, deferred, fail: `Lookup ${attr} (${ref.entity} ${ref.name ?? ref.id}): ${res.detail}` };
      if (action === 'skip-record') return { payload, issues, deferred, skip: `Lookup ${attr} unresolved: ${res.detail}` };
      if (action === 'null' && op === 'update' && attr !== 'ownerid') {
        const nav = resolveNavigation(attr, ref.entity, tc.m1);
        if (nav) payload[`${nav}@odata.bind`] = null;
      }
    }
    void infos;
    return { payload, issues, deferred };
  }

  private async processRecord(
    t: TableConfig,
    tc: TargetTableContext,
    s: TableRunSummary,
    rec: MigrationRecord,
    existing: Map<string, string | string[]>,
    rulesFor: (attr: string) => LookupRule[],
    infos: Map<string, AttributeInfo>,
    keyAttrs: string[] | null,
    hidden?: HiddenRecord,
  ) {
    const set = tc.meta.EntitySetName;
    const { identity, onExisting } = t.operation;
    const found = existing.get(rec.id);
    const exec = this.execution(t);
    const dry = !!this.o.dryRun;
    let op: RecordOperation = 'none';
    let targetId: string | undefined;
    let issues: LookupIssue[] = [];
    const finish = (status: RecordStatus, extra: Partial<RecordLog> = {}) => {
      if (status === 'success') {
        if (op === 'create') s.created++;
        else if (op === 'update' || op === 'upsert' || op === 'repair') s.updated++;
      } else if (status === 'would-create') s.created++;
      else if (status === 'would-update') s.updated++;
      else if (status === 'skipped' || status === 'would-skip') s.skipped++;
      else if (status === 'failed') s.failed++;
      if (issues.length) s.unresolvedLookups += issues.length;
      this.log({ table: t.logicalName, sourceId: rec.id, name: rec.values[t.primaryNameAttribute] ? String(rec.values[t.primaryNameAttribute]) : undefined, targetId, operation: op, status, lookupIssues: issues.length ? issues : undefined, record: status === 'failed' ? rec : undefined, ...extra });
      if (status === 'failed' && this.o.plan.options.failFast && !dry) this.controller.cancel(`Fail-fast: ${t.logicalName} ${rec.id} failed.`);
    };

    try {
      if (hidden) {
        op = 'repair';
        targetId = rec.id;
        if (hidden.status === 'blocked') return finish('failed', { errorCode: hidden.code, errorMessage: hidden.message });
        this.idMap.set(t.logicalName, rec.id, rec.id);
        return finish('success', { errorMessage: hidden.message });
      }
      // ---- decide operation
      let mode: 'create-with-id' | 'create-new' | 'update' | 'upsert-id' | 'upsert-key';
      if (Array.isArray(found)) {
        op = 'none';
        return finish('failed', { errorCode: 'DuplicateMatch', errorMessage: `${found.length} target records match ${t.operation.matchAttributes.join(', ')}; refusing to choose one.` });
      }
      if (identity === 'upsert') {
        mode = keyAttrs ? 'upsert-key' : 'upsert-id';
        op = keyAttrs ? 'upsert' : found ? 'update' : 'create';
      } else if (found) {
        if (onExisting === 'skip') {
          op = 'skip';
          targetId = found;
          this.idMap.set(t.logicalName, rec.id, found);
          return finish(dry ? 'would-skip' : 'skipped', { errorMessage: 'Target record exists — skipped.' });
        }
        if (onExisting === 'conflict') {
          op = 'none';
          targetId = found;
          return finish('failed', { errorCode: 'Conflict', errorMessage: 'A target record with the same identity already exists (conflict policy).' });
        }
        mode = 'update';
        op = 'update';
        targetId = found;
      } else {
        mode = identity === 'preserve' ? 'create-with-id' : 'create-new';
        op = 'create';
      }

      const writeOp: 'create' | 'update' = op === 'update' ? 'update' : 'create';
      const built = await this.buildPayload(t, tc, rec, writeOp, rulesFor, infos);
      issues = built.issues;
      const parent = this.o.requiredParents?.get(t.logicalName);
      const orphan = parent ? issues.find((i) => i.entity === parent) : undefined;
      if (orphan) {
        op = 'skip';
        return finish(dry ? 'would-skip' : 'skipped', { errorCode: 'ParentMissing', errorMessage: `Its ${parent} “${orphan.name ?? orphan.sourceId}” is not in the target.` });
      }
      if (built.fail) return finish('failed', { errorCode: 'LookupUnresolved', errorMessage: built.fail });
      if (built.skip) {
        op = 'skip';
        return finish(dry ? 'would-skip' : 'skipped', { errorMessage: built.skip });
      }
      const payload = built.payload;
      const long = Object.entries(payload).find(([k, v]) => typeof v === 'string' && v.length > (tc.attrs.get(k)?.maxLength ?? Infinity));
      if (long) return finish('failed', { errorCode: 'TooLong', errorMessage: `${long[0]} has ${(long[1] as string).length} characters; the target allows ${tc.attrs.get(long[0])!.maxLength}.` });

      if (dry) {
        if (op === 'create' || mode === 'create-with-id') this.idMap.plan(t.logicalName, rec.id);
        targetId = targetId ?? (mode === 'create-with-id' || mode === 'upsert-id' ? rec.id : undefined);
        return finish(op === 'update' ? 'would-update' : op === 'upsert' ? 'would-update' : 'would-create');
      }

      // ---- write
      const opName = `Migrate ${t.logicalName}`;
      if (mode === 'create-new') {
        const r = await this.o.target.request({ method: 'POST', path: set, body: payload, operation: `${opName} (create)`, signal: this.controller.signal });
        targetId = extractId(headerValue(r.headers, 'odata-entityid'));
        if (!targetId) throw new Error('Record was created but the response did not include its id.');
      } else if (mode === 'create-with-id') {
        targetId = rec.id;
        await this.o.target.request({ method: 'PATCH', path: `${set}(${rec.id})`, body: payload, headers: { 'If-None-Match': '*' }, execution: exec, operation: `${opName} (create, preserve GUID)`, signal: this.controller.signal });
      } else if (mode === 'update') {
        await this.o.target.request({ method: 'PATCH', path: `${set}(${targetId})`, body: payload, headers: { 'If-Match': '*' }, execution: exec, operation: `${opName} (update)`, signal: this.controller.signal });
      } else if (mode === 'upsert-id') {
        targetId = rec.id;
        await this.o.target.request({ method: 'PATCH', path: `${set}(${rec.id})`, body: payload, execution: exec, operation: `${opName} (upsert)`, signal: this.controller.signal });
      } else {
        const seg = keySegment(keyAttrs!, rec.values);
        if (!seg) return finish('failed', { errorCode: 'MissingKey', errorMessage: `Alternate key columns ${keyAttrs!.join(', ')} must be selected and have values.` });
        const keyPayload = { ...payload };
        for (const k of keyAttrs!) delete keyPayload[k];
        const r = await this.o.target.request({ method: 'PATCH', path: `${set}(${seg})`, body: keyPayload, execution: exec, operation: `${opName} (upsert by key)`, signal: this.controller.signal });
        targetId = extractId(headerValue(r.headers, 'odata-entityid'));
      }
      if (targetId) this.idMap.set(t.logicalName, rec.id, targetId);
      for (const d of built.deferred) if (targetId) this.deferred.push({ ...d, targetId });
      finish('success');

      // ---- status (separate request; statecode/statuscode cannot always be set on create)
      if (t.operation.applyState && rec.state && targetId && (tc.attrs.has('statecode') || tc.attrs.has('statuscode'))) {
        try {
          const body: Record<string, number> = {};
          if (rec.state.statecode !== undefined) body.statecode = rec.state.statecode;
          if (rec.state.statuscode !== undefined) body.statuscode = rec.state.statuscode;
          await this.o.target.request({ method: 'PATCH', path: `${set}(${targetId})`, body, headers: { 'If-Match': '*' }, execution: exec, operation: `${opName} (status)`, signal: this.controller.signal });
        } catch (e) {
          const ep = errorParts(e);
          s.failed++;
          this.log({ table: t.logicalName, sourceId: rec.id, targetId, operation: 'state', status: 'failed', errorCode: ep.code, errorMessage: `Record written, status not applied: ${ep.message}`, record: rec });
        }
      }
    } catch (e) {
      if (this.controller.cancelled && !(e instanceof DataverseError)) return;
      const ep = errorParts(e);
      if (e instanceof DataverseError && e.status === 412 && op === 'create') {
        return finish('failed', { errorCode: 'Conflict', errorMessage: `A record with this id already exists in the target, but ${t.logicalName} does not show it. Dataverse said: ${ep.message}` });
      }
      finish('failed', { errorCode: ep.code, errorMessage: ep.message });
    }
  }

  /** Second pass: resolve deferred (forward / circular / self) lookups and PATCH them. */
  private async relinkPass() {
    this.o.events?.onPhase?.(`Relink pass: ${this.deferred.length} deferred lookup(s)…`);
    const stats = { attempted: 0, succeeded: 0, failed: 0 };
    const byRecord = new Map<string, DeferredLink[]>();
    for (const d of this.deferred) {
      const k = `${d.table}|${d.targetId}`;
      byRecord.set(k, [...(byRecord.get(k) ?? []), d]);
    }
    const groups = Array.from(byRecord.values());
    await pool(groups, 4, async (links) => {
      const { table, targetId, sourceId } = links[0];
      const tc = await this.target(table);
      const tcfg = this.o.plan.tables.find((x) => x.logicalName === table)!;
      const payload: Record<string, unknown> = {};
      const issues: LookupIssue[] = [];
      let fail: string | undefined;
      for (const l of links) {
        const res = await this.resolver.resolve(l.ref, l.rule, { ownerLookup: tc.attrs.get(l.attribute)?.attributeType === 'Owner' });
        if (res.status === 'resolved') {
          const nav = resolveNavigation(l.attribute, l.ref.entity, tc.m1);
          const set = tc.setOf.get(l.ref.entity);
          if (nav && set) payload[`${nav}@odata.bind`] = `/${set}(${res.id})`;
          else fail = `No navigation property for ${l.attribute} → ${l.ref.entity}.`;
        } else {
          const reason = res.status === 'multiple' ? 'multiple' : res.status === 'missing' ? 'missing' : 'error';
          const action = reason === 'multiple' ? l.rule.onMultiple : l.rule.onUnresolved;
          issues.push({ attribute: l.attribute, entity: l.ref.entity, sourceId: l.ref.id, name: l.ref.name, reason, detail: res.detail, action });
          if (action === 'fail') fail = `Lookup ${l.attribute}: ${res.detail}`;
        }
      }
      const summary = this.report.tables.find((x) => x.table === table);
      if (summary) summary.unresolvedLookups += issues.length;
      if (!Object.keys(payload).length && !fail) {
        if (issues.length) this.log({ table, sourceId, targetId, operation: 'relink', status: 'skipped', lookupIssues: issues, errorMessage: 'No deferred lookup could be resolved.' });
        return;
      }
      stats.attempted++;
      try {
        if (fail) throw new Error(fail);
        await this.o.target.request({ method: 'PATCH', path: `${tc.meta.EntitySetName}(${targetId})`, body: payload, headers: { 'If-Match': '*' }, execution: this.execution(tcfg), operation: `Migrate ${table} (relink)`, signal: this.controller.signal });
        stats.succeeded++;
        this.log({ table, sourceId, targetId, operation: 'relink', status: 'success', lookupIssues: issues.length ? issues : undefined });
      } catch (e) {
        stats.failed++;
        if (summary) summary.failed++;
        const ep = errorParts(e);
        this.log({ table, sourceId, targetId, operation: 'relink', status: 'failed', errorCode: ep.code, errorMessage: ep.message, lookupIssues: issues.length ? issues : undefined });
      }
    }, this.controller);
    this.report.relinkPass = stats;
  }
}

function extractId(entityIdHeader: string | undefined): string | undefined {
  const m = (entityIdHeader ?? '').match(/\(([0-9a-f-]{36})\)\s*$/i);
  return m ? m[1].toLowerCase() : undefined;
}

/** Retry: run the failed records of a report again (record data is kept for failures). */
export function failedRecords(report: MigrationReport): Map<string, MigrationRecord[]> {
  const m = new Map<string, MigrationRecord[]>();
  const seen = new Set<string>();
  for (const l of report.logs) {
    if (l.status !== 'failed' || !l.record) continue;
    const k = `${l.table}|${l.sourceId}`;
    if (seen.has(k)) continue;
    seen.add(k);
    m.set(l.table, [...(m.get(l.table) ?? []), l.record]);
  }
  return m;
}
