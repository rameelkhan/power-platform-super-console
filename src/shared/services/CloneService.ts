import { odataString, type DataverseClient } from '../dataverse/DataverseClient';
import type { AttributeMetadata, RelationshipMetadata } from '../types/dataverse';
import { normalizeGuid } from '../utils/guid';
import { MetadataService } from './MetadataService';
import { FORMATTED, LOOKUP_LOGICAL } from './RecordService';

/** Columns that are never copied even if the platform reports them as valid for create. */
export const SYSTEM_MANAGED = new Set([
  'createdon', 'createdby', 'modifiedon', 'modifiedby', 'createdonbehalfby', 'modifiedonbehalfby', 'versionnumber',
  'overriddencreatedon', 'importsequencenumber', 'timezoneruleversionnumber', 'utcconversiontimezonecode',
  'owningbusinessunit', 'owningteam', 'owninguser', 'statecode', 'statuscode', 'processid', 'stageid', 'traversedpath',
  'exchangerate', 'entityimage', 'entityimageid', 'entityimage_url', 'entityimage_timestamp', 'msdyn_gdproptout',
]);

const NON_COPYABLE_TYPES = new Set(['Uniqueidentifier', 'Virtual', 'CalendarRules', 'ManagedProperty', 'EntityName', 'PartyList']);
const LOOKUP_TYPES = new Set(['Lookup', 'Customer', 'Owner']);

export interface CloneField {
  logicalName: string;
  displayName: string;
  type: string;
  value: unknown;
  formatted?: string;
  include: boolean;
  /** Present when the field is excluded by policy (cannot be included). */
  locked?: string;
  /** Date columns: how the value is entered and stored. */
  date?: 'day' | 'local' | 'wall-clock';
  lookup?: { entity: string; id: string; navigationProperty?: string; entitySet?: string };
}

export function classifyField(a: AttributeMetadata, record: Record<string, any>, primaryId: string): Omit<CloneField, 'lookup'> & { lookupEntity?: string } {
  const isLookup = LOOKUP_TYPES.has(a.AttributeType);
  const key = isLookup ? `_${a.LogicalName}_value` : a.LogicalName;
  const value = record[key] ?? null;
  const base = {
    logicalName: a.LogicalName,
    displayName: a.DisplayName?.UserLocalizedLabel?.Label ?? a.LogicalName,
    type: a.AttributeTypeName?.Value?.replace(/Type$/, '') ?? a.AttributeType,
    value,
    formatted: record[`${key}${FORMATTED}`],
    lookupEntity: isLookup ? record[`${key}${LOOKUP_LOGICAL}`] : undefined,
  };
  let locked: string | undefined;
  if (a.LogicalName === primaryId || a.IsPrimaryId) locked = 'Primary key — a new id is generated.';
  else if (SYSTEM_MANAGED.has(a.LogicalName)) locked = 'System-managed column.';
  else if (a.AttributeOf) locked = `Derived from ${a.AttributeOf}.`;
  else if (a.IsValidForCreate === false) locked = 'Not valid for create.';
  else if (a.AttributeTypeName?.Value === 'FileType' || a.AttributeTypeName?.Value === 'ImageType') locked = 'File/image data is not copied. Upload it separately (Form Data Filler → files).';
  else if (NON_COPYABLE_TYPES.has(a.AttributeType)) locked = `${a.AttributeType} columns cannot be set on create.`;
  const include = !locked && value !== null && value !== undefined;
  return { ...base, include, locked };
}

/** Build the Web API create payload from the selected fields. */
export function buildClonePayload(fields: CloneField[], overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const f of fields) {
    if (!f.include || f.locked) continue;
    if (f.lookup) {
      if (!f.lookup.navigationProperty || !f.lookup.entitySet) continue;
      payload[`${f.lookup.navigationProperty}@odata.bind`] = `/${f.lookup.entitySet}(${normalizeGuid(f.lookup.id)})`;
    } else if (f.value !== null && f.value !== undefined) {
      payload[f.logicalName] = f.value;
    }
  }
  return { ...payload, ...overrides };
}

export function resolveNavigation(attr: string, targetEntity: string | undefined, rels: RelationshipMetadata[]): string | undefined {
  const candidates = rels.filter((r) => r.ReferencingAttribute === attr);
  const exact = candidates.find((r) => r.ReferencedEntity === targetEntity);
  return (exact ?? (candidates.length === 1 ? candidates[0] : undefined))?.ReferencingEntityNavigationPropertyName;
}

export interface PreparedClone {
  entity: string;
  sourceId: string;
  primaryName: string;
  fields: CloneField[];
  childRelationships: RelationshipMetadata[];
}

export const CloneService = {
  async prepare(client: DataverseClient, entity: string, id: string): Promise<PreparedClone> {
    const meta = await MetadataService.getEntity(client, entity);
    const [record, attributes, m1, oneToMany, entities, dates] = await Promise.all([
      client.get<Record<string, any>>(`${meta.EntitySetName}(${normalizeGuid(id)})`),
      MetadataService.getAttributes(client, entity),
      MetadataService.getManyToOne(client, entity),
      MetadataService.getOneToMany(client, entity),
      MetadataService.listEntities(client),
      // Without it, override values of dates are typed as text.
      client.get<{ value: { LogicalName: string; Format?: string; DateTimeBehavior?: { Value: string } }[] }>(`EntityDefinitions(LogicalName=${odataString(entity)})/Attributes/Microsoft.Dynamics.CRM.DateTimeAttributeMetadata?$select=LogicalName,Format,DateTimeBehavior`).then((r) => r.value ?? []).catch(() => []),
    ]);
    const dateOf = new Map(dates.map((d): [string, CloneField['date']] => [d.LogicalName, d.DateTimeBehavior?.Value === 'DateOnly' || d.Format === 'DateOnly' ? 'day' : d.DateTimeBehavior?.Value === 'TimeZoneIndependent' ? 'wall-clock' : 'local']));
    const setOf = new Map(entities.map((e) => [e.LogicalName, e.EntitySetName]));
    const fields: CloneField[] = attributes
      .filter((a) => a.IsValidForRead !== false && !a.IsLogical)
      .map((a) => {
        const c = classifyField(a, record, meta.PrimaryIdAttribute);
        const { lookupEntity, ...rest } = c;
        const field: CloneField = { ...rest, date: dateOf.get(a.LogicalName) };
        if (LOOKUP_TYPES.has(a.AttributeType) && c.value) {
          field.lookup = {
            entity: lookupEntity ?? a.Targets?.[0] ?? '',
            id: String(c.value),
            navigationProperty: resolveNavigation(a.LogicalName, lookupEntity, m1),
            entitySet: lookupEntity ? setOf.get(lookupEntity) : undefined,
          };
          if (!field.lookup.navigationProperty || !field.lookup.entitySet) {
            field.include = false;
            field.locked = field.locked ?? 'Lookup navigation property could not be resolved.';
          }
        }
        return field;
      })
      .sort((a, b) => Number(!!a.locked) - Number(!!b.locked) || a.logicalName.localeCompare(b.logicalName));
    return {
      entity,
      sourceId: normalizeGuid(id),
      primaryName: record[meta.PrimaryNameAttribute] ?? '',
      fields,
      childRelationships: oneToMany.filter((r) => r.ReferencingEntity && r.ReferencingEntity !== entity && r.ReferencingEntityNavigationPropertyName),
    };
  },

  /** Create the clone, then (optionally) clone child records for selected 1:N relationships. */
  async execute(
    client: DataverseClient,
    prepared: PreparedClone,
    fields: CloneField[],
    opts: { overrides?: Record<string, unknown>; childRelationships?: RelationshipMetadata[]; maxChildren?: number; onProgress?: (m: string) => void } = {},
  ): Promise<{ newId: string; children: { relationship: string; created: number; failed: string[] }[] }> {
    const meta = await MetadataService.getEntity(client, prepared.entity);
    const payload = buildClonePayload(fields, opts.overrides);
    opts.onProgress?.('Creating record…');
    const newRecordId = await client.create(meta.EntitySetName, payload, { operation: `Clone ${prepared.entity}` });
    const children: { relationship: string; created: number; failed: string[] }[] = [];

    for (const rel of opts.childRelationships ?? []) {
      const childEntity = rel.ReferencingEntity!;
      const res = { relationship: rel.SchemaName, created: 0, failed: [] as string[] };
      try {
        const childMeta = await MetadataService.getEntity(client, childEntity);
        const list = await client.get<{ value: Record<string, any>[] }>(
          `${childMeta.EntitySetName}?$select=${childMeta.PrimaryIdAttribute}&$filter=_${rel.ReferencingAttribute}_value eq ${prepared.sourceId}&$top=${opts.maxChildren ?? 50}`,
        );
        for (const row of list.value) {
          const childId = row[childMeta.PrimaryIdAttribute];
          try {
            opts.onProgress?.(`Cloning ${childEntity} ${childId}…`);
            const prep = await CloneService.prepare(client, childEntity, childId);
            const childFields = prep.fields.map((f) => (f.logicalName === rel.ReferencingAttribute ? { ...f, include: false } : f));
            const childPayload = buildClonePayload(childFields, {
              [`${rel.ReferencingEntityNavigationPropertyName}@odata.bind`]: `/${meta.EntitySetName}(${newRecordId})`,
            });
            await client.create(childMeta.EntitySetName, childPayload, { operation: `Clone child ${childEntity}` });
            res.created++;
          } catch (e) {
            res.failed.push(`${childId}: ${(e as Error).message}`);
          }
        }
      } catch (e) {
        res.failed.push((e as Error).message);
      }
      children.push(res);
    }
    return { newId: newRecordId, children };
  },
};
