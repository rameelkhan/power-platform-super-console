import type { DataverseClient } from '../../dataverse/DataverseClient';
import type { ODataCollection } from '../../types/dataverse';
import { labelText } from '../../utils/format';

/** Generated files are always English (LCID 1033), falling back to the user's label when no English one exists. */
const en = (l?: Parameters<typeof labelText>[0]) => labelText(l, 1033);
import { ChoiceService } from '../ChoiceService';
import { MetadataService } from '../MetadataService';
import { SYSTEM_ATTRIBUTES, type GenChoice, type GenChoiceKind, type GenRelationship, type GenTable } from './CodeGenerationService';

const KIND: Record<string, GenChoiceKind> = { Picklist: 'Picklist', MultiSelectPicklist: 'MultiSelect', State: 'State', Status: 'Status', Boolean: 'Boolean' };

/** Retrieve everything the generator needs for one table, from live metadata. */
export async function loadGenTable(client: DataverseClient, logicalName: string): Promise<GenTable> {
  const [entity, attrs, sets, oneToMany, manyToOne, manyToMany] = await Promise.all([
    MetadataService.getEntity(client, logicalName),
    MetadataService.getAttributes(client, logicalName),
    ChoiceService.listForEntity(client, logicalName),
    MetadataService.getOneToMany(client, logicalName),
    MetadataService.getManyToOne(client, logicalName),
    MetadataService.getManyToMany(client, logicalName),
  ]);
  const choices: GenChoice[] = sets
    .filter((c) => c.attribute && c.options.length)
    .map((c) => ({
      attribute: c.attribute!,
      name: c.isGlobal ? c.globalName ?? c.name : c.name,
      isGlobal: c.isGlobal,
      kind: KIND[c.kind] ?? 'Picklist',
      options: c.options.map((o) => ({ value: o.value, label: o.label, labels: o.labels })),
    }));
  const relationships: GenRelationship[] = [
    ...oneToMany.map((r) => ({ kind: '1:N' as const, schemaName: r.SchemaName, referencingEntity: r.ReferencingEntity, referencingAttribute: r.ReferencingAttribute, referencedEntity: r.ReferencedEntity, referencedAttribute: r.ReferencedAttribute })),
    ...manyToOne.map((r) => ({ kind: 'N:1' as const, schemaName: r.SchemaName, referencingEntity: r.ReferencingEntity, referencingAttribute: r.ReferencingAttribute, referencedEntity: r.ReferencedEntity, referencedAttribute: r.ReferencedAttribute })),
    ...manyToMany.map((r) => ({ kind: 'N:N' as const, schemaName: r.SchemaName, entity1: r.Entity1LogicalName, entity2: r.Entity2LogicalName, intersectEntity: r.IntersectEntityName })),
  ];
  return {
    logicalName: entity.LogicalName,
    schemaName: entity.SchemaName ?? entity.LogicalName,
    displayName: en(entity.DisplayName),
    primaryId: entity.PrimaryIdAttribute,
    primaryName: entity.PrimaryNameAttribute,
    // Derived "…name"/"…yominame" companions and logical columns are not real, writable columns.
    attributes: attrs
      .filter((a) => !a.IsLogical && !a.AttributeOf)
      .map((a) => ({ logicalName: a.LogicalName, schemaName: a.SchemaName, typeName: a.AttributeTypeName?.Value?.replace(/Type$/, '') ?? a.AttributeType, displayName: en(a.DisplayName), isSystem: !a.IsCustomAttribute && SYSTEM_ATTRIBUTES.has(a.LogicalName) })),
    choices,
    relationships,
  };
}

// ---------------- solutions ----------------

export interface SolutionInfo { id: string; uniqueName: string; friendlyName: string; version: string; publisher: string; managed: boolean }
export interface SolutionTable {
  logicalName: string;
  displayName: string;
  /** 'owned' = root component with subcomponents; 'shell' = referenced only (rootcomponentbehavior 2), not owned by the solution. */
  membership: 'owned' | 'partial' | 'shell';
}

const BEHAVIOR_NOTE = ['Includes all subcomponents', 'Subcomponents not included (metadata is not fully in this solution)', 'Referenced as a shell only — the table belongs to another solution'];

export const SolutionMetadataService = {
  /** Unmanaged, visible solutions (managed ones cannot be edited, so they are not offered). */
  async listUnmanaged(client: DataverseClient): Promise<SolutionInfo[]> {
    const r = await client.get<ODataCollection<any>>(`solutions?$select=solutionid,uniquename,friendlyname,version,ismanaged&$expand=publisherid($select=friendlyname,customizationprefix)&$filter=isvisible eq true and ismanaged eq false&$orderby=friendlyname`);
    return r.value.map((s) => ({ id: s.solutionid, uniqueName: s.uniquename, friendlyName: s.friendlyname, version: s.version, publisher: s.publisherid?.friendlyname ?? '', managed: !!s.ismanaged }));
  },

  /** Tables that are components of the solution (componenttype 1), with how they are included. */
  async tables(client: DataverseClient, solutionId: string): Promise<SolutionTable[]> {
    const comps = await client.getAll<{ objectid: string; rootcomponentbehavior?: number | null }>(
      `solutioncomponents?$select=objectid,rootcomponentbehavior&$filter=_solutionid_value eq ${solutionId.replace(/[{}]/g, '')} and componenttype eq 1`,
    );
    const entities = await MetadataService.listEntities(client);
    const byId = new Map(entities.map((e) => [e.MetadataId.toLowerCase(), e]));
    const out: SolutionTable[] = [];
    for (const c of comps) {
      const e = byId.get(String(c.objectid).toLowerCase());
      if (!e) continue; // component no longer resolvable (deleted / not visible) — never guess a name
      const b = c.rootcomponentbehavior ?? 0;
      out.push({ logicalName: e.LogicalName, displayName: labelText(e.DisplayName), membership: b === 2 ? 'shell' : b === 1 ? 'partial' : 'owned' });
    }
    return out.sort((a, b) => a.logicalName.localeCompare(b.logicalName));
  },
  behaviorNote: (m: SolutionTable['membership']) => BEHAVIOR_NOTE[m === 'owned' ? 0 : m === 'partial' ? 1 : 2],
};
