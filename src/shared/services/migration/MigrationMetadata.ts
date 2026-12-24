import type { DataverseClient } from '../../dataverse/DataverseClient';
import { odataString } from '../../dataverse/DataverseClient';
import type { AttributeMetadata, EntityMetadataSummary, ODataCollection, RelationshipMetadata } from '../../types/dataverse';
import { labelText } from '../../utils/format';
import { MetadataService } from '../MetadataService';
import type { AttributeCategory, AttributeInfo } from './types';

/**
 * Attribute classification for migration. The engine only writes columns the
 * Dataverse API accepts; everything else is either handled specially
 * (statecode/statuscode, createdon → overriddencreatedon, ownerid) or
 * excluded with a reason.
 */

export const LOOKUP_TYPES = new Set(['Lookup', 'Customer', 'Owner']);

/** Platform-managed columns that can never be written by the Web API. */
export const SYSTEM_READONLY = new Set([
  'createdon', 'createdby', 'modifiedon', 'modifiedby', 'createdonbehalfby', 'modifiedonbehalfby', 'versionnumber',
  'owningbusinessunit', 'owningteam', 'owninguser', 'timezoneruleversionnumber', 'utcconversiontimezonecode',
  'exchangerate', 'overriddencreatedon', 'importsequencenumber', 'traversedpath', 'processid', 'stageid',
]);

/** Columns handled by dedicated logic rather than the create/update payload. */
export const SPECIAL = new Set(['statecode', 'statuscode', 'createdon']);

export function attributeCategory(a: AttributeMetadata): { category: AttributeCategory; note?: string } {
  const typeName = a.AttributeTypeName?.Value ?? '';
  if (a.IsPrimaryId) return { category: 'primary-key', note: 'Primary key — handled by the GUID strategy.' };
  if (a.LogicalName === 'statecode' || a.LogicalName === 'statuscode') return { category: 'special', note: 'Status is applied in a separate request after create/update (when "Apply status" is on).' };
  if (a.LogicalName === 'createdon') return { category: 'special', note: 'Read-only. Can be preserved on create through overriddencreatedon.' };
  if (SYSTEM_READONLY.has(a.LogicalName)) return { category: 'system', note: 'System-managed — set by the platform.' };
  if (a.SourceType === 1) return { category: 'calculated', note: 'Calculated column — computed by Dataverse.' };
  if (a.SourceType === 2) return { category: 'rollup', note: 'Rollup column — computed by Dataverse.' };
  if (a.AttributeOf) return { category: 'virtual', note: `Derived from ${a.AttributeOf}.` };
  if (typeName === 'FileType' || typeName === 'ImageType') return { category: 'unsupported', note: 'File/image content is not migrated (binary upload is a separate API).' };
  if (a.AttributeType === 'PartyList') return { category: 'unsupported', note: 'Activity party lists are not migrated.' };
  if (a.AttributeType === 'Virtual' && typeName !== 'MultiSelectPicklistType') return { category: 'virtual', note: 'Virtual column.' };
  if (a.AttributeType === 'EntityName' || a.AttributeType === 'CalendarRules' || a.AttributeType === 'ManagedProperty') return { category: 'unsupported', note: `${a.AttributeType} columns cannot be written.` };
  if (a.IsValidForCreate === false && a.IsValidForUpdate === false) return { category: 'read-only', note: 'Not valid for create or update.' };
  return { category: 'writable' };
}

export function toAttributeInfo(a: AttributeMetadata): AttributeInfo {
  const c = attributeCategory(a);
  return {
    logicalName: a.LogicalName,
    displayName: labelText(a.DisplayName) || a.LogicalName,
    type: a.AttributeTypeName?.Value?.replace(/Type$/, '') || a.AttributeType,
    attributeType: a.AttributeType,
    targets: a.Targets,
    isPrimaryId: !!a.IsPrimaryId,
    isPrimaryName: !!a.IsPrimaryName,
    required: a.RequiredLevel?.Value,
    validForCreate: a.IsValidForCreate,
    validForUpdate: a.IsValidForUpdate,
    validForRead: a.IsValidForRead,
    sourceType: a.SourceType ?? null,
    ...(a.MaxLength ? { maxLength: a.MaxLength } : {}),
    category: c.category,
    note: c.note,
  };
}

/** Writable + readable, not system-managed: the default selection. */
export function isDefaultSelected(info: AttributeInfo): boolean {
  return info.category === 'writable' && info.validForRead !== false;
}

/** Readable columns the user may select (anything readable that is not a derived companion). */
export function isSelectable(info: AttributeInfo): boolean {
  return info.validForRead !== false && info.category !== 'virtual' && info.category !== 'unsupported' && info.category !== 'primary-key';
}

export function isLookupInfo(info: Pick<AttributeInfo, 'attributeType'>): boolean {
  return LOOKUP_TYPES.has(info.attributeType);
}

export interface AlternateKey {
  logicalName: string;
  displayName: string;
  keyAttributes: string[];
  status?: string;
}

const keyCache = new Map<string, Promise<AlternateKey[]>>();

export const MigrationMetadata = {
  entities(client: DataverseClient): Promise<EntityMetadataSummary[]> {
    return MetadataService.listEntities(client);
  },

  async entity(client: DataverseClient, logicalName: string): Promise<EntityMetadataSummary> {
    return MetadataService.getEntity(client, logicalName);
  },

  async attributes(client: DataverseClient, logicalName: string): Promise<AttributeInfo[]> {
    const attrs = await MetadataService.getAttributes(client, logicalName);
    return attrs.filter((a) => !a.AttributeOf || a.IsValidForRead !== false).map(toAttributeInfo);
  },

  async manyToOne(client: DataverseClient, logicalName: string): Promise<RelationshipMetadata[]> {
    return MetadataService.getManyToOne(client, logicalName);
  },

  alternateKeys(client: DataverseClient, logicalName: string): Promise<AlternateKey[]> {
    const k = `${client.env.id}|${logicalName}`;
    if (!keyCache.has(k)) {
      keyCache.set(
        k,
        client
          .get<ODataCollection<{ LogicalName: string; DisplayName?: any; KeyAttributes: string[]; EntityKeyIndexStatus?: string }>>(
            `EntityDefinitions(LogicalName=${odataString(logicalName)})/Keys?$select=LogicalName,DisplayName,KeyAttributes,EntityKeyIndexStatus`,
          )
          .then((r) => r.value.map((x) => ({ logicalName: x.LogicalName, displayName: labelText(x.DisplayName) || x.LogicalName, keyAttributes: x.KeyAttributes ?? [], status: x.EntityKeyIndexStatus })))
          .catch((e) => {
            keyCache.delete(k);
            throw e;
          }),
      );
    }
    return keyCache.get(k)!;
  },

  clearKeys() {
    keyCache.clear();
  },
};
