import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import { describeError } from '../dataverse/errors';
import type { AttributeMetadata, EntityMetadataSummary, ODataCollection } from '../types/dataverse';
import { labelText } from '../utils/format';
import { MetadataService } from './MetadataService';

/**
 * AuditingManagerService — enables/disables auditing on tables and columns
 * using the supported metadata pattern:
 *
 *   1. GET the full, current definition (typed cast for columns),
 *   2. change ONLY IsAuditEnabled.Value,
 *   3. PUT the whole definition back with MSCRM.MergeLabels: true
 *      (PUT replaces the definition; merge-labels keeps other languages),
 *   4. optionally PublishXml for the touched tables,
 *   5. re-read the definition and report success only when the platform
 *      returns the requested value.
 *
 * Table-level and column-level auditing are independent: a column change
 * never touches the table definition and vice versa.
 */

export interface AuditOrgSettings {
  organizationId: string;
  isAuditEnabled: boolean;
  isUserAccessAuditEnabled: boolean;
  isReadAuditEnabled: boolean;
  retentionDays: number | null;
}

export interface AuditTableRow {
  logicalName: string;
  displayName: string;
  metadataId: string;
  isCustom: boolean;
  isManaged: boolean;
  auditEnabled: boolean;
  /** IsAuditEnabled.CanBeChanged (managed property). */
  canChange: boolean;
  isCustomizable: boolean;
}

export interface AuditAttributeRow {
  logicalName: string;
  displayName: string;
  metadataId: string;
  /** Friendly Dataverse type (AttributeTypeName without the "Type" suffix). */
  dataType: string;
  attributeType: string;
  isPrimaryId: boolean;
  isPrimaryName: boolean;
  isCustom: boolean;
  isManaged: boolean;
  auditEnabled: boolean;
  canChange: boolean;
  /** Reason the column cannot be changed (null = changeable). */
  restriction: string | null;
}

export type AuditTarget = { kind: 'table'; table: string } | { kind: 'attribute'; table: string; attribute: string };

export interface AuditChangeResult {
  target: AuditTarget;
  requested: boolean;
  ok: boolean;
  /** true when the value was already as requested (no PUT sent). */
  unchanged?: boolean;
  /** Value re-read from the server after the update. */
  verifiedValue?: boolean;
  error?: string;
  errorCode?: string;
}

/** Companion / derived columns that are not independently auditable. */
export function isAuditableAttribute(a: AttributeMetadata): boolean {
  // Name/yomi/type companions of lookups, choices, money etc. carry AttributeOf.
  if (a.AttributeOf) return false;
  // NOTE: Do NOT exclude by AttributeType. Multi-select choices are reported as
  // AttributeType "Virtual" (AttributeTypeName MultiSelectPicklistType) and
  // Lookup / Customer / Owner are regular auditable columns. Columns whose
  // audit flag is locked stay visible and are marked as not changeable.
  return true;
}

export function friendlyType(a: Pick<AttributeMetadata, 'AttributeType' | 'AttributeTypeName'>): string {
  const n = a.AttributeTypeName?.Value?.replace(/Type$/, '');
  return n || a.AttributeType;
}

export function attributeRestriction(a: AttributeMetadata): string | null {
  if (!a.IsAuditEnabled) return 'Auditing is not available for this column.';
  if (a.IsAuditEnabled.CanBeChanged === false) return 'Auditing cannot be changed for this column (managed property locked).';
  if (a.IsCustomizable && a.IsCustomizable.Value === false) return 'Column is not customizable.';
  return null;
}

export function toAttributeRow(a: AttributeMetadata): AuditAttributeRow {
  const restriction = attributeRestriction(a);
  return {
    logicalName: a.LogicalName,
    displayName: labelText(a.DisplayName) || a.LogicalName,
    metadataId: a.MetadataId,
    dataType: friendlyType(a),
    attributeType: a.AttributeType,
    isPrimaryId: !!a.IsPrimaryId,
    isPrimaryName: !!a.IsPrimaryName,
    isCustom: !!a.IsCustomAttribute,
    isManaged: !!a.IsManaged,
    auditEnabled: !!a.IsAuditEnabled?.Value,
    canChange: restriction === null,
    restriction,
  };
}

export function toTableRow(e: EntityMetadataSummary): AuditTableRow {
  return {
    logicalName: e.LogicalName,
    displayName: labelText(e.DisplayName) || e.LogicalName,
    metadataId: e.MetadataId,
    isCustom: !!e.IsCustomEntity,
    isManaged: !!e.IsManaged,
    auditEnabled: !!e.IsAuditEnabled?.Value,
    canChange: e.IsAuditEnabled?.CanBeChanged !== false,
    isCustomizable: e.IsCustomizable?.Value !== false,
  };
}

/** Remove OData annotations that must not be sent back in a PUT. */
export function stripForPut<T extends Record<string, unknown>>(def: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(def)) {
    if (k === '@odata.context' || k === '@odata.etag' || k === '@odata.id' || k === '@odata.editLink') continue;
    if (k.includes('@') && k !== '@odata.type') continue;
    out[k] = v;
  }
  return out as T;
}

/** Set IsAuditEnabled.Value while preserving CanBeChanged / ManagedPropertyLogicalName. */
export function withAudit<T extends Record<string, unknown>>(def: T, enabled: boolean): T {
  const current = (def.IsAuditEnabled as Record<string, unknown> | undefined) ?? { CanBeChanged: true, ManagedPropertyLogicalName: 'canmodifyauditsettings' };
  return { ...def, IsAuditEnabled: { ...current, Value: enabled } };
}

function headers(solution?: string): Record<string, string> {
  const h: Record<string, string> = { 'MSCRM.MergeLabels': 'true', 'Consistency': 'Strong' };
  if (solution?.trim()) h['MSCRM.SolutionUniqueName'] = solution.trim();
  return h;
}

const entityPath = (table: string) => `EntityDefinitions(LogicalName=${odataString(table)})`;
const attributePath = (table: string, attr: string) => `${entityPath(table)}/Attributes(LogicalName=${odataString(attr)})`;

export const AuditingManagerService = {
  async orgSettings(client: DataverseClient): Promise<AuditOrgSettings> {
    const r = await client.get<ODataCollection<any>>('organizations?$select=organizationid,isauditenabled,isuseraccessauditenabled,isreadauditenabled,auditretentionperiodv2');
    const o = r.value[0] ?? {};
    return {
      organizationId: o.organizationid,
      isAuditEnabled: !!o.isauditenabled,
      isUserAccessAuditEnabled: !!o.isuseraccessauditenabled,
      isReadAuditEnabled: !!o.isreadauditenabled,
      retentionDays: o.auditretentionperiodv2 ?? null,
    };
  },

  /** Organization-level prerequisite: without it no table/column audit is recorded. */
  async setOrgAuditing(client: DataverseClient, organizationId: string, enabled: boolean): Promise<void> {
    await client.patch(`organizations(${organizationId})`, { isauditenabled: enabled }, { operation: `${enabled ? 'Enable' : 'Disable'} organization auditing`, headers: { 'If-Match': '*' } });
  },

  async listTables(client: DataverseClient, force = false): Promise<AuditTableRow[]> {
    if (force) MetadataService.clearCache(client.env.id);
    return (await MetadataService.listEntities(client)).map(toTableRow);
  },

  async listAttributes(client: DataverseClient, table: string, force = false): Promise<AuditAttributeRow[]> {
    if (force) MetadataService.clearCache(client.env.id);
    const attrs = await MetadataService.getAttributes(client, table);
    return attrs.filter(isAuditableAttribute).map(toAttributeRow).sort((a, b) => Number(b.isPrimaryId) - Number(a.isPrimaryId) || Number(b.isPrimaryName) - Number(a.isPrimaryName) || a.logicalName.localeCompare(b.logicalName));
  },

  /** Read the current table audit flag directly from the server (no cache). */
  async readTableAudit(client: DataverseClient, table: string): Promise<boolean> {
    const r = await client.get<{ IsAuditEnabled?: { Value: boolean } }>(`${entityPath(table)}?$select=IsAuditEnabled`, { headers: { 'Consistency': 'Strong' } });
    return !!r.IsAuditEnabled?.Value;
  },

  /** Read current column audit flags directly from the server (no cache). */
  async readAttributeAudit(client: DataverseClient, table: string): Promise<Map<string, boolean>> {
    const r = await client.get<ODataCollection<{ LogicalName: string; IsAuditEnabled?: { Value: boolean } }>>(`${entityPath(table)}/Attributes?$select=LogicalName,IsAuditEnabled`, { headers: { 'Consistency': 'Strong' } });
    return new Map(r.value.map((a) => [a.LogicalName, !!a.IsAuditEnabled?.Value]));
  },

  async setTableAudit(client: DataverseClient, table: string, enabled: boolean, opts: { solution?: string } = {}): Promise<AuditChangeResult> {
    const target: AuditTarget = { kind: 'table', table };
    try {
      const def = await client.get<Record<string, any>>(entityPath(table), { headers: { 'Consistency': 'Strong' } });
      if (def.IsAuditEnabled?.CanBeChanged === false) {
        return { target, requested: enabled, ok: false, error: 'IsAuditEnabled cannot be changed for this table (managed property locked by the publisher).' };
      }
      if (!!def.IsAuditEnabled?.Value === enabled) return { target, requested: enabled, ok: true, unchanged: true, verifiedValue: enabled };
      await client.put(entityPath(table), withAudit(stripForPut(def), enabled), { headers: headers(opts.solution), operation: `${enabled ? 'Enable' : 'Disable'} auditing · ${table}` });
      const verified = await AuditingManagerService.readTableAudit(client, table);
      return verified === enabled
        ? { target, requested: enabled, ok: true, verifiedValue: verified }
        : { target, requested: enabled, ok: false, verifiedValue: verified, error: 'The update was accepted but the re-read value does not match. Publish customizations and refresh.' };
    } catch (e) {
      const d = describeError(e);
      return { target, requested: enabled, ok: false, error: d.message, errorCode: d.title };
    }
  },

  /**
   * Update one column. The definition is retrieved through its typed cast
   * (e.g. LookupAttributeMetadata, MultiSelectPicklistAttributeMetadata) so the
   * PUT carries every derived property and nothing unrelated is reset.
   */
  async setAttributeAudit(client: DataverseClient, table: string, attribute: string, enabled: boolean, opts: { solution?: string; verify?: boolean } = {}): Promise<AuditChangeResult> {
    const target: AuditTarget = { kind: 'attribute', table, attribute };
    try {
      const base = await client.get<Record<string, any>>(attributePath(table, attribute), { headers: { 'Consistency': 'Strong' } });
      const type = String(base['@odata.type'] ?? '').replace(/^#/, '');
      const def = type && type !== 'Microsoft.Dynamics.CRM.AttributeMetadata'
        ? await client.get<Record<string, any>>(`${attributePath(table, attribute)}/${type}`, { headers: { 'Consistency': 'Strong' } })
        : base;
      if (!def.IsAuditEnabled) return { target, requested: enabled, ok: false, error: 'Auditing is not available for this column.' };
      if (def.IsAuditEnabled.CanBeChanged === false) {
        return { target, requested: enabled, ok: false, error: 'IsAuditEnabled cannot be changed for this column (managed property locked).' };
      }
      if (!!def.IsAuditEnabled.Value === enabled) return { target, requested: enabled, ok: true, unchanged: true, verifiedValue: enabled };
      const body = withAudit(stripForPut(def), enabled);
      if (type) body['@odata.type'] = `Microsoft.Dynamics.CRM.${type.replace('Microsoft.Dynamics.CRM.', '')}`;
      await client.put(attributePath(table, attribute), body, { headers: headers(opts.solution), operation: `${enabled ? 'Enable' : 'Disable'} auditing · ${table}.${attribute}` });
      if (opts.verify === false) return { target, requested: enabled, ok: true };
      const check = await client.get<{ IsAuditEnabled?: { Value: boolean } }>(`${attributePath(table, attribute)}?$select=IsAuditEnabled`, { headers: { 'Consistency': 'Strong' } });
      const verified = !!check.IsAuditEnabled?.Value;
      return verified === enabled
        ? { target, requested: enabled, ok: true, verifiedValue: verified }
        : { target, requested: enabled, ok: false, verifiedValue: verified, error: 'The update was accepted but the re-read value does not match. Publish customizations and refresh.' };
    } catch (e) {
      const d = describeError(e);
      return { target, requested: enabled, ok: false, error: d.message, errorCode: d.title };
    }
  },

  /**
   * Apply a list of changes sequentially (metadata writes take a lock per table;
   * running them in parallel causes 'customization lock' errors), then publish.
   */
  async apply(
    client: DataverseClient,
    changes: { target: AuditTarget; enabled: boolean }[],
    opts: { solution?: string; publish?: boolean; onProgress?: (done: number, total: number, last: AuditChangeResult) => void; signal?: AbortSignal } = {},
  ): Promise<{ results: AuditChangeResult[]; published?: boolean; publishError?: string }> {
    const results: AuditChangeResult[] = [];
    for (const c of changes) {
      if (opts.signal?.aborted) break;
      const r = c.target.kind === 'table'
        ? await AuditingManagerService.setTableAudit(client, c.target.table, c.enabled, opts)
        : await AuditingManagerService.setAttributeAudit(client, c.target.table, c.target.attribute, c.enabled, opts);
      results.push(r);
      opts.onProgress?.(results.length, changes.length, r);
    }
    const tables = Array.from(new Set(results.filter((r) => r.ok && !r.unchanged).map((r) => r.target.table)));
    let published: boolean | undefined;
    let publishError: string | undefined;
    if (opts.publish !== false && tables.length) {
      try {
        await MetadataService.publish(client, { entities: tables });
        published = true;
      } catch (e) {
        published = false;
        publishError = describeError(e).message;
      }
    }
    MetadataService.clearCache(client.env.id);
    return { results, published, publishError };
  },
};
