import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import { normalizeGuid } from '../utils/guid';
import type {
  AttributeMetadata,
  EntityMetadataSummary,
  ODataCollection,
  RelationshipMetadata,
} from '../types/dataverse';

const ENTITY_SELECT = [
  'MetadataId', 'LogicalName', 'SchemaName', 'EntitySetName', 'LogicalCollectionName', 'PrimaryIdAttribute', 'PrimaryNameAttribute',
  'ObjectTypeCode', 'IsCustomEntity', 'IsActivity', 'DisplayName', 'DisplayCollectionName', 'IsAuditEnabled', 'OwnershipType',
  'IsManaged', 'IsCustomizable',
].join(',');

const ATTRIBUTE_SELECT = [
  'MetadataId', 'LogicalName', 'SchemaName', 'AttributeType', 'AttributeTypeName', 'DisplayName', 'Description', 'IsPrimaryId',
  'IsPrimaryName', 'IsValidForCreate', 'IsValidForUpdate', 'IsValidForRead', 'IsCustomAttribute', 'IsAuditEnabled', 'IsSecured',
  'AttributeOf', 'IsLogical', 'RequiredLevel', 'SourceType', 'IsManaged', 'IsCustomizable',
].join(',');

interface CacheEntry<T> { at: number; value: Promise<T> }
const TTL = 10 * 60 * 1000;
const cache = new Map<string, CacheEntry<unknown>>();

function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value as Promise<T>;
  const value = fn().catch((e) => {
    cache.delete(key);
    throw e;
  });
  cache.set(key, { at: Date.now(), value });
  return value;
}

export const MetadataService = {
  clearCache(envId?: string) {
    for (const k of Array.from(cache.keys())) if (!envId || k.startsWith(envId)) cache.delete(k);
  },

  listEntities(client: DataverseClient): Promise<EntityMetadataSummary[]> {
    return cached(`${client.env.id}|entities`, async () => {
      const r = await client.get<ODataCollection<EntityMetadataSummary>>(`EntityDefinitions?$select=${ENTITY_SELECT}`);
      return r.value.sort((a, b) => a.LogicalName.localeCompare(b.LogicalName));
    });
  },

  async getEntity(client: DataverseClient, logicalName: string): Promise<EntityMetadataSummary> {
    const list = await MetadataService.listEntities(client);
    const e = list.find((x) => x.LogicalName === logicalName);
    if (!e) throw new Error(`Table "${logicalName}" was not found in this environment.`);
    return e;
  },

  async entitySetName(client: DataverseClient, logicalName: string): Promise<string> {
    return (await MetadataService.getEntity(client, logicalName)).EntitySetName;
  },

  async entityByObjectTypeCode(client: DataverseClient, otc: number): Promise<EntityMetadataSummary | undefined> {
    return (await MetadataService.listEntities(client)).find((e) => e.ObjectTypeCode === otc);
  },

  /** Only the names of a table's columns: one small request, where `getAttributes` sends five. */
  attributeNames(client: DataverseClient, logicalName: string): Promise<Set<string>> {
    return cached(`${client.env.id}|attrnames|${logicalName}`, async () => {
      const r = await client.get<ODataCollection<{ LogicalName: string }>>(`EntityDefinitions(LogicalName=${odataString(logicalName)})/Attributes?$select=LogicalName`);
      return new Set(r.value.map((a) => a.LogicalName));
    });
  },

  getAttributes(client: DataverseClient, logicalName: string): Promise<AttributeMetadata[]> {
    return cached(`${client.env.id}|attrs|${logicalName}`, async () => {
      const base = `EntityDefinitions(LogicalName=${odataString(logicalName)})/Attributes`;
      const [all, lookups, strings, files, images] = await Promise.all([
        client.get<ODataCollection<AttributeMetadata>>(`${base}?$select=${ATTRIBUTE_SELECT}`),
        client.get<ODataCollection<AttributeMetadata>>(`${base}/Microsoft.Dynamics.CRM.LookupAttributeMetadata?$select=LogicalName,Targets`).catch(() => ({ value: [] })),
        client.get<ODataCollection<AttributeMetadata>>(`${base}/Microsoft.Dynamics.CRM.StringAttributeMetadata?$select=LogicalName,MaxLength,Format`).catch(() => ({ value: [] })),
        client.get<ODataCollection<AttributeMetadata>>(`${base}/Microsoft.Dynamics.CRM.FileAttributeMetadata?$select=LogicalName,MaxSizeInKB`).catch(() => ({ value: [] })),
        client.get<ODataCollection<AttributeMetadata>>(`${base}/Microsoft.Dynamics.CRM.ImageAttributeMetadata?$select=LogicalName,MaxSizeInKB`).catch(() => ({ value: [] })),
      ]);
      const extra = new Map<string, Partial<AttributeMetadata>>();
      for (const a of [...lookups.value, ...strings.value, ...files.value, ...images.value]) {
        extra.set(a.LogicalName, { ...(extra.get(a.LogicalName) ?? {}), ...a });
      }
      return all.value
        .map((a) => ({ ...a, ...(extra.get(a.LogicalName) ?? {}) }))
        .sort((a, b) => a.LogicalName.localeCompare(b.LogicalName));
    });
  },

  getManyToOne(client: DataverseClient, logicalName: string): Promise<RelationshipMetadata[]> {
    return cached(`${client.env.id}|m1|${logicalName}`, async () =>
      (await client.get<ODataCollection<RelationshipMetadata>>(
        `EntityDefinitions(LogicalName=${odataString(logicalName)})/ManyToOneRelationships?$select=MetadataId,SchemaName,ReferencedEntity,ReferencedAttribute,ReferencingEntity,ReferencingAttribute,ReferencingEntityNavigationPropertyName,ReferencedEntityNavigationPropertyName`,
      )).value,
    );
  },

  getOneToMany(client: DataverseClient, logicalName: string): Promise<RelationshipMetadata[]> {
    return cached(`${client.env.id}|1m|${logicalName}`, async () =>
      (await client.get<ODataCollection<RelationshipMetadata>>(
        `EntityDefinitions(LogicalName=${odataString(logicalName)})/OneToManyRelationships?$select=MetadataId,SchemaName,ReferencedEntity,ReferencedAttribute,ReferencingEntity,ReferencingAttribute,ReferencingEntityNavigationPropertyName,ReferencedEntityNavigationPropertyName`,
      )).value,
    );
  },

  getManyToMany(client: DataverseClient, logicalName: string): Promise<RelationshipMetadata[]> {
    return cached(`${client.env.id}|mm|${logicalName}`, async () =>
      (await client.get<ODataCollection<RelationshipMetadata>>(
        `EntityDefinitions(LogicalName=${odataString(logicalName)})/ManyToManyRelationships?$select=MetadataId,SchemaName,Entity1LogicalName,Entity2LogicalName,IntersectEntityName,Entity1NavigationPropertyName,Entity2NavigationPropertyName`,
      )).value,
    );
  },

  async getForms(client: DataverseClient, logicalName: string) {
    const r = await client.get<ODataCollection<{ formid: string; name: string; type: number; description?: string; isdefault?: boolean; formactivationstate?: number }>>(
      `systemforms?$select=formid,name,type,description,isdefault,formactivationstate&$filter=objecttypecode eq ${odataString(logicalName)}&$orderby=type,name`,
    );
    return r.value;
  },

  async getViews(client: DataverseClient, logicalName: string) {
    const r = await client.get<ODataCollection<{ savedqueryid: string; name: string; querytype: number; isdefault: boolean; isquickfindquery?: boolean }>>(
      `savedqueries?$select=savedqueryid,name,querytype,isdefault,isquickfindquery&$filter=returnedtypecode eq ${odataString(logicalName)} and statecode eq 0&$orderby=name`,
    );
    return r.value;
  },

  /** Languages provisioned in the org plus the base language. */
  languages(client: DataverseClient): Promise<{ base: number; provisioned: number[] }> {
    return cached(`${client.env.id}|langs`, async () => {
      const [prov, org] = await Promise.all([
        client.get<{ RetrieveProvisionedLanguages: number[] }>('RetrieveProvisionedLanguages()'),
        client.get<ODataCollection<{ languagecode: number }>>('organizations?$select=languagecode'),
      ]);
      const base = org.value[0]?.languagecode ?? 1033;
      const provisioned = Array.from(new Set([base, ...(prov.RetrieveProvisionedLanguages ?? [])])).sort((a, b) => (a === base ? -1 : b === base ? 1 : a - b));
      return { base, provisioned };
    });
  },

  /** Publish customizations for the given tables (and optionally web resources / global choices). */
  async publish(client: DataverseClient, parts: { entities?: string[]; webResourceIds?: string[]; optionSets?: string[]; appIds?: string[] }): Promise<void> {
    const xml = [
      '<importexportxml>',
      parts.entities?.length ? `<entities>${parts.entities.map((e) => `<entity>${e}</entity>`).join('')}</entities>` : '',
      parts.webResourceIds?.length ? `<webresources>${parts.webResourceIds.map((w) => `<webresource>{${normalizeGuid(w) || w}}</webresource>`).join('')}</webresources>` : '',
      parts.optionSets?.length ? `<optionsets>${parts.optionSets.map((o) => `<optionset>${o}</optionset>`).join('')}</optionsets>` : '',
      parts.appIds?.length ? `<appmodules>${parts.appIds.map((a) => `<appmodule>${normalizeGuid(a)}</appmodule>`).join('')}</appmodules>` : '',
      '</importexportxml>',
    ].join('');
    await client.action('PublishXml', { ParameterXml: xml }, { operation: 'PublishXml', timeoutMs: 300_000 });
  },
};
