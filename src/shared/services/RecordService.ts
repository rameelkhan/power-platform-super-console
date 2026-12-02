import type { DataverseClient } from '../dataverse/DataverseClient';
import type { AttributeMetadata } from '../types/dataverse';
import { normalizeGuid } from '../utils/guid';
import { MetadataService } from './MetadataService';

export const FORMATTED = '@OData.Community.Display.V1.FormattedValue';
export const LOOKUP_LOGICAL = '@Microsoft.Dynamics.CRM.lookuplogicalname';
export const NAV_PROPERTY = '@Microsoft.Dynamics.CRM.associatednavigationproperty';

export interface AttributeValueRow {
  logicalName: string;
  displayName: string;
  type: string;
  rawValue: unknown;
  formattedValue?: string;
  lookupEntity?: string;
  lookupId?: string;
  isNull: boolean;
  source: 'form' | 'dataverse' | 'both' | 'metadata';
  isSecured?: boolean;
  isValidForRead?: boolean;
}

/**
 * Map a Web API record (with include-annotations="*") into attribute rows.
 * Lookups arrive as _x_value with annotations; everything else by logical name.
 */
export function recordToRows(record: Record<string, unknown>, attributes: AttributeMetadata[]): AttributeValueRow[] {
  const rows: AttributeValueRow[] = [];
  for (const a of attributes) {
    if (a.AttributeOf || a.IsValidForRead === false) continue;
    const isLookup = ['Lookup', 'Customer', 'Owner'].includes(a.AttributeType);
    const key = isLookup ? `_${a.LogicalName}_value` : a.LogicalName;
    const raw = record[key];
    rows.push({
      logicalName: a.LogicalName,
      displayName: a.DisplayName?.UserLocalizedLabel?.Label ?? '',
      type: a.AttributeTypeName?.Value?.replace(/Type$/, '') ?? a.AttributeType,
      rawValue: raw === undefined ? null : raw,
      formattedValue: (record[`${key}${FORMATTED}`] as string | undefined) ?? undefined,
      lookupEntity: isLookup ? (record[`${key}${LOOKUP_LOGICAL}`] as string | undefined) : undefined,
      lookupId: isLookup && raw ? String(raw) : undefined,
      isNull: raw === null || raw === undefined,
      source: key in record ? 'dataverse' : 'metadata',
      isSecured: a.IsSecured,
    });
  }
  return rows;
}

export const RecordService = {
  async retrieve(client: DataverseClient, entityLogicalName: string, id: string, select?: string[]): Promise<Record<string, unknown>> {
    const set = await MetadataService.entitySetName(client, entityLogicalName);
    const q = select?.length ? `?$select=${select.join(',')}` : '';
    return client.get<Record<string, unknown>>(`${set}(${normalizeGuid(id)})${q}`, { operation: `Retrieve ${entityLogicalName}` });
  },

  async exists(client: DataverseClient, entityLogicalName: string, id: string): Promise<boolean> {
    const e = await MetadataService.getEntity(client, entityLogicalName);
    try {
      await client.get(`${e.EntitySetName}(${normalizeGuid(id)})?$select=${e.PrimaryIdAttribute}`);
      return true;
    } catch (err: any) {
      if (err?.status === 404) return false;
      throw err;
    }
  },

  async create(client: DataverseClient, entityLogicalName: string, data: Record<string, unknown>): Promise<string> {
    const set = await MetadataService.entitySetName(client, entityLogicalName);
    return client.create(set, data, { operation: `Create ${entityLogicalName}` });
  },

  async update(client: DataverseClient, entityLogicalName: string, id: string, data: Record<string, unknown>): Promise<void> {
    const set = await MetadataService.entitySetName(client, entityLogicalName);
    await client.patch(`${set}(${normalizeGuid(id)})`, data, { operation: `Update ${entityLogicalName}`, headers: { 'If-Match': '*' } });
  },

  async remove(client: DataverseClient, entityLogicalName: string, id: string): Promise<void> {
    const set = await MetadataService.entitySetName(client, entityLogicalName);
    await client.delete(`${set}(${normalizeGuid(id)})`, { operation: `Delete ${entityLogicalName}` });
  },

  /** All readable attributes of a record with formatted values, merged with metadata. */
  async allAttributes(client: DataverseClient, entityLogicalName: string, id: string): Promise<AttributeValueRow[]> {
    const [record, attributes] = await Promise.all([
      RecordService.retrieve(client, entityLogicalName, id),
      MetadataService.getAttributes(client, entityLogicalName),
    ]);
    return recordToRows(record, attributes);
  },

  /** Upload a file to a file/image column (single request, up to 128 MB). */
  async uploadFile(client: DataverseClient, entityLogicalName: string, id: string, column: string, fileName: string, base64: string): Promise<void> {
    const set = await MetadataService.entitySetName(client, entityLogicalName);
    await client.request({
      method: 'PATCH',
      path: `${set}(${normalizeGuid(id)})/${column}`,
      bodyBase64: base64,
      headers: { 'Content-Type': 'application/octet-stream', 'x-ms-file-name': fileName },
      operation: `Upload file to ${entityLogicalName}.${column}`,
      timeoutMs: 300_000,
      noRetry: true,
    });
  },

  async randomRecord(client: DataverseClient, entityLogicalName: string): Promise<{ id: string; name: string } | null> {
    const e = await MetadataService.getEntity(client, entityLogicalName);
    const r = await client.get<{ value: Record<string, any>[] }>(`${e.EntitySetName}?$select=${e.PrimaryIdAttribute},${e.PrimaryNameAttribute}&$top=25`);
    if (!r.value.length) return null;
    const row = r.value[Math.floor(Math.random() * r.value.length)];
    return { id: row[e.PrimaryIdAttribute], name: row[e.PrimaryNameAttribute] ?? row[e.PrimaryIdAttribute] };
  },
};
