import type { DataverseClient } from '../../dataverse/DataverseClient';
import { StorageKeys, StorageService } from '../../storage/StorageService';
import { labelText } from '../../utils/format';
import { newId } from '../../utils/guid';
import { toCsv } from '../../utils/csv';
import { MetadataService } from '../MetadataService';
import { analyzeDependencies } from './DependencyService';
import { effectiveFetchXml, sourceRecords } from './MigrationEngine';
import { FetchXmlService, validateFetchXml, withPaging } from './FetchXmlService';
import { defaultLookupRule, IdMap, LookupResolver } from './LookupResolutionService';
import { isDefaultSelected, isLookupInfo, MigrationMetadata } from './MigrationMetadata';
import {
  DEFAULT_OPERATION,
  DEFAULT_OPTIONS,
  MIGRATION_FORMAT,
  MIGRATION_SCHEMA_VERSION,
  type AttributeInfo,
  type MigrationFile,
  type MigrationMode,
  type MigrationPlan,
  type MigrationRecord,
  type MigrationReport,
  type TableConfig,
} from './types';

export const DRAFT_KEY = StorageKeys.migrationDraft;

export function newPlan(mode: MigrationMode = 'direct', name = 'New migration'): MigrationPlan {
  const at = new Date().toISOString();
  return { id: newId(), name, mode, tables: [], options: { ...DEFAULT_OPTIONS }, createdOn: at, modifiedOn: at };
}

/** Ensure there is one rule per (lookup column × referenced table) for the selected lookups. */
export function syncLookupRules(t: TableConfig, infos: AttributeInfo[]): TableConfig {
  const rules = [...t.lookupRules];
  for (const attr of t.attributes) {
    const info = infos.find((a) => a.logicalName === attr);
    if (!info || !isLookupInfo(info)) continue;
    for (const target of info.targets ?? []) {
      if (!rules.some((r) => r.attribute === attr && r.targetEntity === target)) rules.push(defaultLookupRule(attr, target, info.attributeType));
    }
  }
  return { ...t, lookupRules: rules.filter((r) => t.attributes.includes(r.attribute)) };
}

export async function createTableConfig(client: DataverseClient, logicalName: string, sequence: number): Promise<TableConfig> {
  const meta = await MetadataService.getEntity(client, logicalName);
  const infos = await MigrationMetadata.attributes(client, logicalName);
  const attributes = infos.filter(isDefaultSelected).map((a) => a.logicalName);
  const t: TableConfig = {
    logicalName,
    displayName: labelText(meta.DisplayName) || logicalName,
    entitySetName: meta.EntitySetName,
    primaryIdAttribute: meta.PrimaryIdAttribute,
    primaryNameAttribute: meta.PrimaryNameAttribute,
    sequence,
    skip: false,
    attributes,
    attributeInfo: infos,
    filter: { mode: 'builder', builder: { type: 'and', conditions: [] }, fetchXml: '' },
    lookupRules: [],
    operation: { ...DEFAULT_OPERATION },
    status: 'pending',
  };
  return syncLookupRules(t, infos);
}

/** Renumber sequences 1..n in the given order. */
export function resequence(tables: TableConfig[]): TableConfig[] {
  return tables.map((t, i) => ({ ...t, sequence: i + 1 }));
}

export function moveTable(tables: TableConfig[], from: number, to: number): TableConfig[] {
  const sorted = [...tables].sort((a, b) => a.sequence - b.sequence);
  const [m] = sorted.splice(from, 1);
  sorted.splice(to, 0, m);
  return resequence(sorted);
}

export function applyOrder(tables: TableConfig[], order: string[]): TableConfig[] {
  const pos = new Map(order.map((n, i) => [n, i]));
  return resequence([...tables].sort((a, b) => (pos.get(a.logicalName) ?? 1e9) - (pos.get(b.logicalName) ?? 1e9) || a.sequence - b.sequence));
}

// ---------------------------------------------------------------- draft persistence (no records, no tokens)

export const DraftService = {
  async load(): Promise<MigrationPlan | null> {
    return StorageService.get<MigrationPlan | null>(DRAFT_KEY, null);
  },
  async save(plan: MigrationPlan): Promise<void> {
    await StorageService.set(DRAFT_KEY, { ...plan, modifiedOn: new Date().toISOString() });
  },
  async clear(): Promise<void> {
    await StorageService.set(DRAFT_KEY, null);
  },
};

// ---------------------------------------------------------------- JSON export

export function fileHeader(plan: MigrationPlan, source?: DataverseClient | null): Omit<MigrationFile, 'tables'> {
  return {
    format: MIGRATION_FORMAT,
    schemaVersion: MIGRATION_SCHEMA_VERSION,
    migrationName: plan.name,
    exportedOn: new Date().toISOString(),
    tool: { name: 'Power Platform Super Console', version: typeof chrome !== 'undefined' && chrome.runtime?.getManifest ? chrome.runtime.getManifest().version : 'dev' },
    sourceEnvironment: source ? { name: source.env.name, url: source.env.url, organizationId: source.env.organizationId } : undefined,
    options: plan.options,
  };
}

function tableForFile(t: TableConfig): Omit<TableConfig, 'status'> {
  const { status: _s, ...rest } = t;
  return { ...rest, attributeInfo: (t.attributeInfo ?? []).filter((a) => t.attributes.includes(a.logicalName) || a.isPrimaryId) };
}

/** Plan template (configuration only, reusable across environments). */
export function exportPlanTemplate(plan: MigrationPlan, source?: DataverseClient | null): string {
  const file: MigrationFile = { ...fileHeader(plan, source), tables: [...plan.tables].sort((a, b) => a.sequence - b.sequence).map(tableForFile) } as MigrationFile;
  return JSON.stringify(file, null, 2);
}

/**
 * Export records per table (each table's own FetchXML + columns) as a
 * versioned migration file. The text is assembled from per-page string
 * chunks (Blob parts), so record objects are released page by page.
 */
export async function exportWithRecords(
  source: DataverseClient,
  plan: MigrationPlan,
  opts: { tables?: string[]; signal?: AbortSignal; onProgress?: (table: string, count: number) => void } = {},
): Promise<{ parts: string[]; counts: Record<string, number> }> {
  const header = fileHeader(plan, source);
  const parts: string[] = [JSON.stringify(header, null, 2).replace(/\n}$/, ',\n  "tables": [\n')];
  const counts: Record<string, number> = {};
  const tables = [...plan.tables].filter((t) => !t.skip && (!opts.tables?.length || opts.tables.includes(t.logicalName))).sort((a, b) => a.sequence - b.sequence);
  const resolver = new LookupResolver(source, source, new IdMap(), { signal: opts.signal });
  const records = sourceRecords(source, async (t) => new Map((t.attributeInfo ?? (await MigrationMetadata.attributes(source, t.logicalName))).map((a) => [a.logicalName, a])));
  for (let ti = 0; ti < tables.length; ti++) {
    const t = tables[ti];
    const meta = tableForFile(t);
    const head = JSON.stringify({ ...meta, sourceEntitySetName: t.entitySetName }, null, 2).replace(/\n}$/, ',\n  "records": [');
    parts.push((ti ? ',\n' : '') + head);
    let n = 0;
    for await (const page of records(t, { signal: opts.signal ?? new AbortController().signal })) {
      await resolver.enrich(page, t.lookupRules);
      parts.push(page.map((r: MigrationRecord) => (n++ ? ',\n    ' : '\n    ') + JSON.stringify(r)).join(''));
      opts.onProgress?.(t.logicalName, n);
    }
    counts[t.logicalName] = n;
    parts.push(`\n  ],\n  "recordCount": ${n}\n}`);
  }
  parts.push('\n  ]\n}\n');
  return { parts, counts };
}

/** Convert a validated file into an editable plan + its records. */
export function planFromFile(file: MigrationFile, mode: MigrationMode = 'import'): { plan: MigrationPlan; records: Map<string, MigrationRecord[]> } {
  const plan = newPlan(mode, file.migrationName);
  plan.options = { ...DEFAULT_OPTIONS, ...file.options };
  const records = new Map<string, MigrationRecord[]>();
  plan.tables = resequence(
    [...file.tables].sort((a, b) => a.sequence - b.sequence).map((t) => {
      const { records: recs, recordCount: _c, sourceEntitySetName: _s, ...cfg } = t;
      if (recs) records.set(t.logicalName, recs);
      return { ...cfg, entitySetName: undefined, status: 'pending' as const, operation: { ...DEFAULT_OPERATION, ...cfg.operation } };
    }),
  );
  return { plan, records };
}

// ---------------------------------------------------------------- preview / validation

export interface TablePreview {
  table: string;
  count?: { count: number; capped: boolean };
  countError?: string;
  fetchErrors: string[];
  fetchWarnings: string[];
  sample?: Record<string, unknown>[];
  missingInTarget: string[];
  notWritableInTarget: string[];
  requiredMissing: string[];
  tableMissingInTarget?: boolean;
  blocking: string[];
  warnings: string[];
}

export async function previewTable(t: TableConfig, source: DataverseClient | null, target: DataverseClient | null, opts: { sample?: number } = {}): Promise<TablePreview> {
  const p: TablePreview = { table: t.logicalName, fetchErrors: [], fetchWarnings: [], missingInTarget: [], notWritableInTarget: [], requiredMissing: [], blocking: [], warnings: [] };
  if (!t.attributes.length) p.blocking.push('No columns selected.');
  if (source) {
    try {
      const entities = await MetadataService.listEntities(source);
      const pkOf = (e: string) => entities.find((x) => x.LogicalName === e)?.PrimaryIdAttribute ?? `${e}id`;
      if (t.filter.mode === 'fetchxml') {
        const v = validateFetchXml(t.filter.fetchXml, t.logicalName);
        p.fetchErrors.push(...v.errors);
        p.fetchWarnings.push(...v.warnings);
      }
      if (!p.fetchErrors.length) {
        const { xml } = effectiveFetchXml(t, pkOf);
        const set = t.entitySetName ?? (await MetadataService.entitySetName(source, t.logicalName));
        p.count = await FetchXmlService.count(source, set, xml, t.primaryIdAttribute).catch((e) => {
          p.countError = (e as Error).message;
          return undefined;
        });
        if (opts.sample) {
          const page = await FetchXmlService.page<Record<string, unknown>>(source, set, withPaging(xml, 1, opts.sample));
          p.sample = page.rows;
        }
      }
    } catch (e) {
      p.fetchErrors.push((e as Error).message);
    }
    p.blocking.push(...p.fetchErrors.map((x) => `FetchXML: ${x}`));
    p.warnings.push(...p.fetchWarnings);
  }
  if (target) {
    try {
      const attrs = await MigrationMetadata.attributes(target, t.logicalName);
      const map = new Map(attrs.map((a) => [a.logicalName, a]));
      for (const a of t.attributes) {
        if (a === t.primaryIdAttribute || a === 'statecode' || a === 'statuscode' || a === 'createdon') continue;
        const ta = map.get(a);
        if (!ta) p.missingInTarget.push(a);
        else if (ta.category !== 'writable') p.notWritableInTarget.push(a);
      }
      for (const a of attrs) {
        if ((a.required === 'ApplicationRequired' || a.required === 'SystemRequired') && a.category === 'writable' && a.validForCreate !== false && !t.attributes.includes(a.logicalName) && a.logicalName !== 'ownerid') {
          p.requiredMissing.push(a.logicalName);
        }
      }
      if (p.missingInTarget.length) p.warnings.push(`Columns not in the target (ignored): ${p.missingInTarget.join(', ')}`);
      if (p.notWritableInTarget.length) p.warnings.push(`Columns not writable in the target (ignored): ${p.notWritableInTarget.join(', ')}`);
      if (p.requiredMissing.length) p.warnings.push(`Required target columns not selected (creates may fail): ${p.requiredMissing.join(', ')}`);
      if (t.operation.identity === 'upsert' && t.operation.upsertKey !== 'guid') {
        const keys = await MigrationMetadata.alternateKeys(target, t.logicalName);
        const key = keys.find((k) => k.logicalName === t.operation.upsertKey);
        if (!key) p.blocking.push(`Alternate key ${t.operation.upsertKey} does not exist in the target.`);
        else {
          const missing = key.keyAttributes.filter((k) => !t.attributes.includes(k));
          if (missing.length) p.blocking.push(`Alternate key columns must be selected: ${missing.join(', ')}`);
          if (key.status && key.status !== 'Active') p.blocking.push(`Alternate key ${key.logicalName} is ${key.status} in the target.`);
        }
      }
    } catch (e) {
      p.tableMissingInTarget = /not found/i.test((e as Error).message);
      p.blocking.push(p.tableMissingInTarget ? `Table ${t.logicalName} does not exist in the target.` : (e as Error).message);
    }
  }
  for (const r of t.lookupRules) {
    if (r.strategy === 'attribute' && !r.matchAttribute) p.blocking.push(`${r.attribute} → ${r.targetEntity}: choose a matching column.`);
    if (r.strategy === 'alternateKey' && !r.alternateKey) p.blocking.push(`${r.attribute} → ${r.targetEntity}: choose an alternate key.`);
  }
  if (t.operation.identity === 'new' && t.operation.onExisting !== 'update' && !t.operation.matchAttributes.length) {
    p.warnings.push('New-GUID strategy without duplicate-matching columns: every run creates new records.');
  }
  return p;
}

export function planWarnings(plan: MigrationPlan) {
  return analyzeDependencies(plan.tables);
}

// ---------------------------------------------------------------- reports

export function reportCsv(report: MigrationReport): string {
  return toCsv(
    report.logs.map((l) => ({
      timestamp: l.at,
      table: l.table,
      sourceId: l.sourceId,
      name: l.name ?? '',
      targetId: l.targetId ?? '',
      operation: l.operation,
      status: l.status,
      errorCode: l.errorCode ?? '',
      errorMessage: l.errorMessage ?? '',
      unresolvedLookups: (l.lookupIssues ?? []).map((i) => `${i.attribute}→${i.entity}:${i.reason}(${i.action})${i.detail ? ` ${i.detail}` : ''}`).join('; '),
    })),
  );
}

export function summaryCsv(report: MigrationReport): string {
  return toCsv(report.tables.map((t) => ({ table: t.table, status: t.status, retrieved: t.retrieved, created: t.created, updated: t.updated, skipped: t.skipped, failed: t.failed, unresolvedLookups: t.unresolvedLookups, error: t.error ?? '' })));
}

/** Report JSON without the failed record payloads (those go to the failed-records export). */
export function reportJson(report: MigrationReport): string {
  return JSON.stringify({ ...report, logs: report.logs.map(({ record: _r, ...l }) => l) }, null, 2);
}

/** Failed records as a re-importable migration file. */
export function failedRecordsFile(plan: MigrationPlan, report: MigrationReport): string {
  const byTable = new Map<string, MigrationRecord[]>();
  const seen = new Set<string>();
  for (const l of report.logs) {
    if (l.status !== 'failed' || !l.record || seen.has(`${l.table}|${l.sourceId}`)) continue;
    seen.add(`${l.table}|${l.sourceId}`);
    byTable.set(l.table, [...(byTable.get(l.table) ?? []), l.record]);
  }
  const file: MigrationFile = {
    ...fileHeader({ ...plan, name: `${plan.name} — failed records` }),
    sourceEnvironment: report.source,
    tables: plan.tables.filter((t) => byTable.has(t.logicalName)).map((t) => ({ ...tableForFile(t), records: byTable.get(t.logicalName), recordCount: byTable.get(t.logicalName)!.length })),
  } as MigrationFile;
  return JSON.stringify(file, null, 2);
}
