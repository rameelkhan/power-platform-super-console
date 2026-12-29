import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import { DataverseError, describeError } from '../dataverse/errors';
import type { Label, ODataCollection } from '../types/dataverse';
import { labelText } from '../utils/format';
import { normalizeGuid } from '../utils/guid';
import { stripForPut } from './AuditingManagerService';
import { MetadataService } from './MetadataService';

/**
 * PolymorphicLookupService — create multi-table (polymorphic) lookup columns,
 * add or remove the tables they reference, edit their properties and delete
 * them, using the documented Web API operations:
 *
 *   create         POST CreatePolymorphicLookupAttribute
 *   add target     POST RelationshipDefinitions  (OneToManyRelationshipMetadata whose
 *                  Lookup.SchemaName equals the existing lookup's SchemaName)
 *   remove target  DELETE RelationshipDefinitions(<MetadataId>)
 *   edit           GET full LookupAttributeMetadata → PUT with MSCRM.MergeLabels: true
 *   delete column  remove every relationship (the last removal drops the column);
 *                  a remaining attribute is deleted explicitly
 *
 * Eligibility is checked with CanBeReferencing / GetValidReferencedEntities.
 * Every change is verified by re-reading the relationships.
 */

export type CascadeDelete = 'RemoveLink' | 'Restrict' | 'Cascade';

export interface LookupTarget {
  relationshipId: string;
  schemaName: string;
  referencedEntity: string;
  referencedAttribute?: string;
  navigationProperty?: string;
  isManaged: boolean;
  isCustom: boolean;
  cascadeDelete?: string;
}

export interface LookupColumn {
  logicalName: string;
  schemaName: string;
  displayName: string;
  description: string;
  attributeType: string;
  requiredLevel: string;
  isCustom: boolean;
  isManaged: boolean;
  targets: LookupTarget[];
  isPolymorphic: boolean;
  /** Can tables be added/removed? */
  editable: boolean;
  reason?: string;
}

export interface SolutionInfo {
  uniqueName: string;
  friendlyName: string;
  prefix: string;
}

export interface NewLookupDefinition {
  table: string;
  schemaName: string;
  displayName: string;
  description?: string;
  requiredLevel?: 'None' | 'Recommended' | 'ApplicationRequired';
  targets: { entity: string; relationshipSchemaName: string; cascadeDelete: CascadeDelete }[];
  languageCode?: number;
  solution?: string;
}

const SCHEMA_RE = /^[A-Za-z][A-Za-z0-9_]{0,99}$/;
export const validSchemaName = (name: string) => SCHEMA_RE.test(name);

export function label(text: string, languageCode = 1033): Label & { '@odata.type': string } {
  return {
    '@odata.type': 'Microsoft.Dynamics.CRM.Label',
    LocalizedLabels: [{ '@odata.type': 'Microsoft.Dynamics.CRM.LocalizedLabel', Label: text, LanguageCode: languageCode } as never],
  } as Label & { '@odata.type': string };
}

export function cascade(del: CascadeDelete) {
  return { Assign: 'NoCascade', Share: 'NoCascade', Unshare: 'NoCascade', Reparent: 'NoCascade', Merge: 'NoCascade', Delete: del };
}

/** Suggested relationship schema name: <prefix>_<table>_<target>[_<lookup>] (unique within the set). */
export function suggestRelationshipName(prefix: string, table: string, target: string, lookupSchema: string, taken: Set<string> = new Set()): string {
  const stripPrefix = (n: string) => n.replace(/^[a-z0-9]+_/i, '');
  const base = `${prefix}_${stripPrefix(table)}_${stripPrefix(target)}_${stripPrefix(lookupSchema).toLowerCase()}`.slice(0, 95);
  let name = base;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base}${i}`;
  return name;
}

export interface DefinitionIssue {
  field: string;
  message: string;
}

/** Validate a new lookup definition (before any request is sent). */
export function validateNewLookup(def: NewLookupDefinition, prefix: string, existing: { attributes: string[]; relationships: string[] }): DefinitionIssue[] {
  const issues: DefinitionIssue[] = [];
  const pre = `${prefix.toLowerCase()}_`;
  if (!def.table) issues.push({ field: 'table', message: 'Choose the table that gets the lookup column.' });
  if (!prefix) return [...issues, { field: 'solution', message: 'Choose a solution in the toolbar: its publisher prefix starts all names.' }];
  if (!SCHEMA_RE.test(def.schemaName)) issues.push({ field: 'schemaName', message: 'Schema name: letters, digits and underscores, starting with a letter.' });
  else if (!def.schemaName.toLowerCase().startsWith(pre)) issues.push({ field: 'schemaName', message: `Schema name must start with the publisher prefix "${pre}".` });
  if (existing.attributes.includes(def.schemaName.toLowerCase())) issues.push({ field: 'schemaName', message: `A column ${def.schemaName.toLowerCase()} already exists on ${def.table}.` });
  if (!def.displayName.trim()) issues.push({ field: 'displayName', message: 'Display name is required.' });
  if (def.targets.length < 1) issues.push({ field: 'targets', message: 'Add at least one referenced table.' });
  const seenT = new Set<string>();
  const seenR = new Set<string>();
  for (const t of def.targets) {
    if (seenT.has(t.entity)) issues.push({ field: 'targets', message: `${t.entity} is listed twice.` });
    seenT.add(t.entity);
    const rn = t.relationshipSchemaName.toLowerCase();
    if (!SCHEMA_RE.test(t.relationshipSchemaName)) issues.push({ field: 'targets', message: `Relationship name "${t.relationshipSchemaName}" is invalid.` });
    else if (!rn.startsWith(pre)) issues.push({ field: 'targets', message: `Relationship ${t.relationshipSchemaName} must start with "${pre}".` });
    if (seenR.has(rn) || existing.relationships.includes(rn)) issues.push({ field: 'targets', message: `Relationship ${t.relationshipSchemaName} already exists.` });
    seenR.add(rn);
  }
  const parental = def.targets.filter((t) => t.cascadeDelete === 'Cascade').length;
  if (parental > 0 && def.targets.length > 1) issues.push({ field: 'targets', message: 'Cascade delete (parental) is not allowed on a multi-table lookup. Use Remove link or Restrict.' });
  return issues;
}

function headers(solution?: string): Record<string, string> {
  const h: Record<string, string> = { 'Consistency': 'Strong' };
  if (solution?.trim()) h['MSCRM.SolutionUniqueName'] = solution.trim();
  return h;
}

const entityPath = (t: string) => `EntityDefinitions(LogicalName=${odataString(t)})`;

/** RelationshipDefinitions key — refuses anything that is not a plain id (never builds an empty key). */
function relationshipKey(id: string): string {
  const v = normalizeGuid(id) || id.trim();
  if (!/^[0-9A-Za-z-]+$/.test(v)) throw new Error(`Invalid relationship id "${id}".`);
  return `RelationshipDefinitions(${v})`;
}

interface RawRelationship {
  MetadataId: string;
  SchemaName: string;
  ReferencedEntity: string;
  ReferencedAttribute?: string;
  ReferencingAttribute: string;
  ReferencingEntityNavigationPropertyName?: string;
  IsManaged?: boolean;
  IsCustomRelationship?: boolean;
  CascadeConfiguration?: { Delete?: string };
}

export const PolymorphicLookupService = {
  /** Unmanaged, visible solutions with their publisher prefix (empty when it cannot be read; never guessed). */
  async solutions(client: DataverseClient): Promise<SolutionInfo[]> {
    const r = await client.get<ODataCollection<{ uniquename: string; friendlyname: string; publisherid?: { customizationprefix?: string } }>>(
      'solutions?$select=uniquename,friendlyname&$expand=publisherid($select=customizationprefix)&$filter=ismanaged eq false and isvisible eq true&$orderby=friendlyname',
    );
    return r.value.map((s) => ({ uniqueName: s.uniquename, friendlyName: s.friendlyname, prefix: s.publisherid?.customizationprefix ?? '' }));
  },

  /** Tables that can be referenced by a lookup on `table`. */
  async validTargets(client: DataverseClient, table: string): Promise<string[]> {
    try {
      const r = await client.get<{ EntityNames: string[] }>(`GetValidReferencedEntities(ReferencingEntityName=${odataString(table)})`);
      return (r.EntityNames ?? []).slice().sort();
    } catch {
      return (await MetadataService.listEntities(client)).map((e) => e.LogicalName);
    }
  },

  async canBeReferencing(client: DataverseClient, table: string): Promise<boolean> {
    try {
      const r = await client.action<{ CanBeReferencing: boolean }>('CanBeReferencing', { EntityName: table }, { isWrite: false });
      return !!r?.CanBeReferencing;
    } catch {
      return true; // let the create call report the real error
    }
  },

  async canBeReferenced(client: DataverseClient, table: string): Promise<boolean> {
    try {
      const r = await client.action<{ CanBeReferenced: boolean }>('CanBeReferenced', { EntityName: table }, { isWrite: false });
      return !!r?.CanBeReferenced;
    } catch {
      return true;
    }
  },

  /** Lookup columns of a table with their referenced tables (from N:1 relationships, no cache). */
  async listLookups(client: DataverseClient, table: string): Promise<LookupColumn[]> {
    const [attrs, rels] = await Promise.all([
      client.get<ODataCollection<{ LogicalName: string; SchemaName: string; AttributeType: string; DisplayName?: Label; Description?: Label; RequiredLevel?: { Value: string }; IsCustomAttribute?: boolean; IsManaged?: boolean; AttributeOf?: string | null }>>(
        `${entityPath(table)}/Attributes?$select=LogicalName,SchemaName,AttributeType,DisplayName,Description,RequiredLevel,IsCustomAttribute,IsManaged,AttributeOf&$filter=AttributeType eq Microsoft.Dynamics.CRM.AttributeTypeCode'Lookup' or AttributeType eq Microsoft.Dynamics.CRM.AttributeTypeCode'Customer' or AttributeType eq Microsoft.Dynamics.CRM.AttributeTypeCode'Owner'`,
        { headers: { 'Consistency': 'Strong' } },
      ),
      PolymorphicLookupService.relationships(client, table),
    ]);
    return attrs.value
      .filter((a) => !a.AttributeOf)
      .map((a) => {
        const targets = rels
          .filter((r) => r.ReferencingAttribute === a.LogicalName)
          .map((r) => ({
            relationshipId: r.MetadataId,
            schemaName: r.SchemaName,
            referencedEntity: r.ReferencedEntity,
            referencedAttribute: r.ReferencedAttribute,
            navigationProperty: r.ReferencingEntityNavigationPropertyName,
            isManaged: !!r.IsManaged,
            isCustom: !!r.IsCustomRelationship,
            cascadeDelete: r.CascadeConfiguration?.Delete,
          }))
          .sort((x, y) => x.referencedEntity.localeCompare(y.referencedEntity));
        let reason: string | undefined;
        if (a.AttributeType !== 'Lookup') reason = `${a.AttributeType} lookups have a fixed set of tables.`;
        else if (!a.IsCustomAttribute) reason = 'System lookup — its tables are defined by the platform.';
        else if (a.IsManaged) reason = 'Managed column — change it in the source (unmanaged) environment.';
        return {
          logicalName: a.LogicalName,
          schemaName: a.SchemaName,
          displayName: labelText(a.DisplayName) || a.LogicalName,
          description: labelText(a.Description),
          attributeType: a.AttributeType,
          requiredLevel: a.RequiredLevel?.Value ?? 'None',
          isCustom: !!a.IsCustomAttribute,
          isManaged: !!a.IsManaged,
          targets,
          isPolymorphic: targets.length > 1 || a.AttributeType !== 'Lookup',
          editable: !reason,
          reason,
        };
      })
      .sort((x, y) => Number(y.isPolymorphic) - Number(x.isPolymorphic) || x.logicalName.localeCompare(y.logicalName));
  },

  async relationships(client: DataverseClient, table: string): Promise<RawRelationship[]> {
    const r = await client.get<ODataCollection<RawRelationship>>(
      `${entityPath(table)}/ManyToOneRelationships?$select=MetadataId,SchemaName,ReferencedEntity,ReferencedAttribute,ReferencingAttribute,ReferencingEntityNavigationPropertyName,IsManaged,IsCustomRelationship,CascadeConfiguration`,
      { headers: { 'Consistency': 'Strong' } },
    );
    return r.value;
  },

  /** All relationship schema names in the org (lower case) — uniqueness check. */
  async relationshipNames(client: DataverseClient): Promise<string[]> {
    const r = await client.get<ODataCollection<{ SchemaName: string }>>('RelationshipDefinitions?$select=SchemaName');
    return r.value.map((x) => x.SchemaName.toLowerCase());
  },

  async create(client: DataverseClient, def: NewLookupDefinition): Promise<{ attributeId?: string; relationshipIds: string[] }> {
    const lang = def.languageCode ?? 1033;
    const body = {
      OneToManyRelationships: def.targets.map((t) => ({
        SchemaName: t.relationshipSchemaName,
        ReferencedEntity: t.entity,
        ReferencingEntity: def.table,
        CascadeConfiguration: cascade(t.cascadeDelete),
      })),
      Lookup: {
        '@odata.type': 'Microsoft.Dynamics.CRM.ComplexLookupAttributeMetadata',
        AttributeType: 'Lookup',
        AttributeTypeName: { Value: 'LookupType' },
        SchemaName: def.schemaName,
        DisplayName: label(def.displayName, lang),
        Description: label(def.description ?? '', lang),
        RequiredLevel: { Value: def.requiredLevel ?? 'None', CanBeChanged: true, ManagedPropertyLogicalName: 'canmodifyrequirementlevelsettings' },
      },
      ...(def.solution ? { SolutionUniqueName: def.solution } : {}),
    };
    const r = await client.action<{ AttributeId?: string; RelationshipIds?: string[] }>('CreatePolymorphicLookupAttribute', body, {
      headers: { 'Consistency': 'Strong' },
      operation: `Create multi-table lookup ${def.table}.${def.schemaName}`,
      timeoutMs: 300_000,
      noRetry: true,
    });
    MetadataService.clearCache(client.env.id);
    return { attributeId: r?.AttributeId, relationshipIds: r?.RelationshipIds ?? [] };
  },

  async addTarget(
    client: DataverseClient,
    table: string,
    lookup: Pick<LookupColumn, 'logicalName' | 'schemaName' | 'displayName'>,
    target: { entity: string; relationshipSchemaName: string; cascadeDelete: CascadeDelete },
    opts: { solution?: string; languageCode?: number } = {},
  ): Promise<LookupTarget> {
    const meta = await MetadataService.getEntity(client, target.entity);
    const body = {
      '@odata.type': 'Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata',
      SchemaName: target.relationshipSchemaName,
      ReferencedEntity: target.entity,
      ReferencedAttribute: meta.PrimaryIdAttribute,
      ReferencingEntity: table,
      CascadeConfiguration: cascade(target.cascadeDelete),
      Lookup: {
        '@odata.type': 'Microsoft.Dynamics.CRM.LookupAttributeMetadata',
        AttributeType: 'Lookup',
        AttributeTypeName: { Value: 'LookupType' },
        SchemaName: lookup.schemaName,
        DisplayName: label(lookup.displayName, opts.languageCode ?? 1033),
      },
    };
    await client.post('RelationshipDefinitions', body, { headers: headers(opts.solution), operation: `Add ${target.entity} to ${table}.${lookup.logicalName}`, timeoutMs: 300_000, noRetry: true });
    MetadataService.clearCache(client.env.id);
    const after = (await PolymorphicLookupService.listLookups(client, table)).find((l) => l.logicalName === lookup.logicalName);
    const added = after?.targets.find((t) => t.referencedEntity === target.entity);
    if (!added) throw new Error(`The relationship was accepted, but ${target.entity} is not listed as a target of ${lookup.logicalName} yet. Refresh and check the relationship ${target.relationshipSchemaName}.`);
    return added;
  },

  async removeTarget(client: DataverseClient, table: string, lookup: LookupColumn, target: LookupTarget): Promise<void> {
    if (target.isManaged) throw new Error(`Relationship ${target.schemaName} is managed and cannot be deleted here.`);
    if (lookup.targets.length <= 1) throw new Error('This is the last table of the lookup. Delete the column instead.');
    await client.delete(relationshipKey(target.relationshipId), { headers: { 'Consistency': 'Strong' }, operation: `Remove ${target.referencedEntity} from ${table}.${lookup.logicalName}`, timeoutMs: 300_000 });
    MetadataService.clearCache(client.env.id);
    const after = (await PolymorphicLookupService.listLookups(client, table)).find((l) => l.logicalName === lookup.logicalName);
    if (after?.targets.some((t) => t.relationshipId === target.relationshipId)) throw new Error('The delete was accepted, but the relationship is still listed. Refresh and check again.');
  },

  /** Edit display name, description and required level (full definition PUT, other properties untouched). */
  async updateLookup(client: DataverseClient, table: string, logicalName: string, patch: { displayName?: string; description?: string; requiredLevel?: string; languageCode?: number; solution?: string }): Promise<void> {
    const path = `${entityPath(table)}/Attributes(LogicalName=${odataString(logicalName)})/Microsoft.Dynamics.CRM.LookupAttributeMetadata`;
    const def = stripForPut(await client.get<Record<string, any>>(path, { headers: { 'Consistency': 'Strong' } }));
    const lang = patch.languageCode ?? 1033;
    if (patch.displayName !== undefined) def.DisplayName = label(patch.displayName, lang);
    if (patch.description !== undefined) def.Description = label(patch.description, lang);
    if (patch.requiredLevel !== undefined) def.RequiredLevel = { ...(def.RequiredLevel ?? {}), Value: patch.requiredLevel };
    def['@odata.type'] = 'Microsoft.Dynamics.CRM.LookupAttributeMetadata';
    await client.put(`${entityPath(table)}/Attributes(LogicalName=${odataString(logicalName)})`, def, {
      headers: { ...headers(patch.solution), 'MSCRM.MergeLabels': 'true' },
      operation: `Update lookup ${table}.${logicalName}`,
    });
    MetadataService.clearCache(client.env.id);
  },

  /**
   * Delete the whole lookup column: remove each relationship (unmanaged only);
   * Dataverse drops the column with its last relationship. If the column is
   * still there afterwards, it is deleted explicitly.
   */
  async deleteLookup(client: DataverseClient, table: string, lookup: LookupColumn, onProgress?: (msg: string) => void): Promise<void> {
    if (!lookup.editable) throw new Error(lookup.reason ?? 'This lookup cannot be deleted here.');
    if (lookup.targets.some((t) => t.isManaged)) throw new Error('One or more relationships are managed; the column cannot be deleted here.');
    for (const t of lookup.targets) {
      onProgress?.(`Deleting relationship ${t.schemaName}…`);
      try {
        await client.delete(relationshipKey(t.relationshipId), { headers: { 'Consistency': 'Strong' }, operation: `Delete relationship ${t.schemaName}`, timeoutMs: 300_000 });
      } catch (e) {
        if (!(e instanceof DataverseError && e.status === 404)) throw e;
      }
    }
    try {
      await client.get(`${entityPath(table)}/Attributes(LogicalName=${odataString(lookup.logicalName)})?$select=MetadataId`, { headers: { 'Consistency': 'Strong' } });
      onProgress?.('Deleting column…');
      await client.delete(`${entityPath(table)}/Attributes(LogicalName=${odataString(lookup.logicalName)})`, { headers: { 'Consistency': 'Strong' }, operation: `Delete column ${table}.${lookup.logicalName}`, timeoutMs: 300_000 });
    } catch (e) {
      if (!(e instanceof DataverseError && e.status === 404)) throw e;
    }
    MetadataService.clearCache(client.env.id);
  },

  async publish(client: DataverseClient, tables: string[]): Promise<string | null> {
    try {
      await MetadataService.publish(client, { entities: Array.from(new Set(tables.filter(Boolean))) });
      return null;
    } catch (e) {
      return describeError(e).message;
    }
  },
};
