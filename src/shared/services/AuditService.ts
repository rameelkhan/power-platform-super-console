import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import type { ODataCollection } from '../types/dataverse';
import { normalizeGuid } from '../utils/guid';
import { MetadataService } from './MetadataService';
import { FORMATTED, LOOKUP_LOGICAL } from './RecordService';

export const AUDIT_OPERATIONS: Record<number, string> = { 1: 'Create', 2: 'Update', 3: 'Delete', 4: 'Access', 5: 'Upsert', 115: 'Archive', 116: 'Retain', 117: 'UnRetain' };

export interface AuditChange {
  attribute: string;
  oldValue: unknown;
  newValue: unknown;
  oldFormatted?: string;
  newFormatted?: string;
  lookupEntity?: string;
  /** Table of each side: a customer or owner lookup can change table. */
  oldLookupEntity?: string;
  newLookupEntity?: string;
}

export interface AuditEntry {
  auditId: string;
  createdOn: string;
  operation: number;
  operationLabel: string;
  action: number;
  actionLabel: string;
  userId?: string;
  userName?: string;
  transactionId?: string;
  objectId?: string;
  objectType?: string;
  objectName?: string;
  callingUserName?: string;
  changes: AuditChange[];
  detailType?: string;
}

function attrName(key: string): string {
  const m = key.match(/^_(.+)_value$/);
  return m ? m[1] : key;
}

function isDataKey(k: string) {
  return !k.includes('@') && !k.startsWith('@');
}

/** Diff OldValue/NewValue entity payloads of an AttributeAuditDetail. */
export function diffAuditValues(oldV: Record<string, any> | null | undefined, newV: Record<string, any> | null | undefined): AuditChange[] {
  const o = oldV ?? {};
  const n = newV ?? {};
  const keys = Array.from(new Set([...Object.keys(o), ...Object.keys(n)])).filter(isDataKey);
  return keys
    .filter((k) => !/^(versionnumber|modifiedon|modifiedby|_modifiedby_value)$/.test(k) || JSON.stringify(o[k]) !== JSON.stringify(n[k]))
    .map((k) => ({
      attribute: attrName(k),
      oldValue: k in o ? o[k] : null,
      newValue: k in n ? n[k] : null,
      oldFormatted: o[`${k}${FORMATTED}`],
      newFormatted: n[`${k}${FORMATTED}`],
      lookupEntity: n[`${k}${LOOKUP_LOGICAL}`] ?? o[`${k}${LOOKUP_LOGICAL}`],
      oldLookupEntity: o[`${k}${LOOKUP_LOGICAL}`],
      newLookupEntity: n[`${k}${LOOKUP_LOGICAL}`],
    }))
    .sort((a, b) => a.attribute.localeCompare(b.attribute));
}

/** Parse audit.changedata (JSON format used by current Dataverse). */
export function parseChangeData(changedata: string | null | undefined): AuditChange[] {
  if (!changedata) return [];
  try {
    const parsed = JSON.parse(changedata);
    const list: any[] = parsed?.changedAttributes ?? [];
    return list.map((c) => ({ attribute: c.logicalName, oldValue: c.oldValue ?? null, newValue: c.newValue ?? null }));
  } catch {
    return [{ attribute: '(raw)', oldValue: null, newValue: changedata }];
  }
}

function mapAuditRecord(r: Record<string, any>): Omit<AuditEntry, 'changes'> {
  return {
    auditId: r.auditid,
    createdOn: r.createdon,
    operation: r.operation,
    operationLabel: r[`operation${FORMATTED}`] ?? AUDIT_OPERATIONS[r.operation] ?? String(r.operation),
    action: r.action,
    actionLabel: r[`action${FORMATTED}`] ?? String(r.action),
    userId: r._userid_value,
    userName: r[`_userid_value${FORMATTED}`],
    callingUserName: r[`_callinguserid_value${FORMATTED}`],
    transactionId: r.transactionid,
    objectId: r._objectid_value,
    objectType: r.objecttypecode,
    objectName: r[`_objectid_value${FORMATTED}`],
  };
}

export interface AuditQuery {
  entity?: string;
  recordId?: string;
  /** ISO, included. */
  from?: string;
  /** ISO, not included. */
  before?: string;
  userId?: string;
  operation?: number;
  pageSize?: number;
}

export function buildAuditFilter(q: AuditQuery): string {
  const f: string[] = [];
  if (q.entity) f.push(`objecttypecode eq ${odataString(q.entity)}`);
  if (q.recordId) f.push(`_objectid_value eq ${normalizeGuid(q.recordId)}`);
  if (q.from) f.push(`createdon ge ${new Date(q.from).toISOString()}`);
  if (q.before) f.push(`createdon lt ${new Date(q.before).toISOString()}`);
  if (q.userId) f.push(`_userid_value eq ${normalizeGuid(q.userId)}`);
  if (q.operation) f.push(`operation eq ${q.operation}`);
  return f.join(' and ');
}

export const AuditService = {
  /** Full change history of one record via the documented RetrieveRecordChangeHistory function. */
  async recordHistory(client: DataverseClient, entity: string, id: string): Promise<AuditEntry[]> {
    const set = await MetadataService.entitySetName(client, entity);
    const target = encodeURIComponent(JSON.stringify({ '@odata.id': `${set}(${normalizeGuid(id)})` }));
    const r = await client.get<any>(`RetrieveRecordChangeHistory(Target=@t)?@t=${target}`, { operation: 'RetrieveRecordChangeHistory' });
    const details: any[] = r?.AuditDetailCollection?.AuditDetails ?? [];
    return details
      .map((d) => ({
        ...mapAuditRecord(d.AuditRecord ?? {}),
        detailType: String(d['@odata.type'] ?? '').replace('#Microsoft.Dynamics.CRM.', ''),
        changes: diffAuditValues(d.OldValue, d.NewValue),
      }))
      .sort((a, b) => b.createdOn.localeCompare(a.createdOn));
  },

  /** Page through the audit table with filters (entity-level / cross-record review). */
  async query(client: DataverseClient, q: AuditQuery, nextLink?: string): Promise<{ entries: AuditEntry[]; nextLink?: string }> {
    const filter = buildAuditFilter(q);
    const path =
      nextLink ??
      `audits?$select=auditid,createdon,action,operation,objecttypecode,_objectid_value,_userid_value,_callinguserid_value,transactionid,changedata,attributemask` +
        `${filter ? `&$filter=${encodeURIComponent(filter)}` : ''}&$orderby=createdon desc`;
    const page = await client.getPage<Record<string, any>>(path, q.pageSize ?? 100);
    return {
      entries: page.value.map((r) => ({ ...mapAuditRecord(r), changes: parseChangeData(r.changedata) })),
      nextLink: page['@odata.nextLink'],
    };
  },

  async configuration(client: DataverseClient, entity?: string) {
    const org = await client.get<ODataCollection<any>>('organizations?$select=isauditenabled,auditretentionperiodv2,isuseraccessauditenabled,isreadauditenabled');
    const result: {
      orgAuditEnabled: boolean;
      retentionDays: number | null;
      userAccessAudit: boolean;
      readAudit: boolean;
      entityAuditEnabled?: boolean;
      attributes?: { logicalName: string; displayName: string; auditEnabled: boolean }[];
    } = {
      orgAuditEnabled: !!org.value[0]?.isauditenabled,
      retentionDays: org.value[0]?.auditretentionperiodv2 ?? null,
      userAccessAudit: !!org.value[0]?.isuseraccessauditenabled,
      readAudit: !!org.value[0]?.isreadauditenabled,
    };
    if (entity) {
      const e = await MetadataService.getEntity(client, entity);
      result.entityAuditEnabled = !!e.IsAuditEnabled?.Value;
      const attrs = await MetadataService.getAttributes(client, entity);
      result.attributes = attrs
        .filter((a) => !a.AttributeOf)
        .map((a) => ({ logicalName: a.LogicalName, displayName: a.DisplayName?.UserLocalizedLabel?.Label ?? '', auditEnabled: !!a.IsAuditEnabled?.Value }));
    }
    return result;
  },

  /**
   * Delete ALL audit history of one record using the documented
   * DeleteRecordChangeHistory action. Requires the "Delete Audit Partitions /
   * Delete record change history" privilege. This deletes — it never rewrites.
   */
  async deleteRecordHistory(client: DataverseClient, entity: string, id: string): Promise<number | undefined> {
    const e = await MetadataService.getEntity(client, entity);
    const r = await client.action<{ DeletedEntriesCount?: number }>('DeleteRecordChangeHistory', {
      Target: { '@odata.type': `Microsoft.Dynamics.CRM.${entity}`, [e.PrimaryIdAttribute]: normalizeGuid(id) },
    }, { operation: `DeleteRecordChangeHistory ${entity}` });
    return r?.DeletedEntriesCount;
  },
};
