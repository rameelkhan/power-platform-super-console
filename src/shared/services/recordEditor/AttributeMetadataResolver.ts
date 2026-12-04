import type { DataverseClient } from '../../dataverse/DataverseClient';
import { odataString } from '../../dataverse/DataverseClient';
import type { AttributeMetadata, ODataCollection, RelationshipMetadata } from '../../types/dataverse';
import { ChoiceService, type ChoiceSet } from '../ChoiceService';
import { MetadataService } from '../MetadataService';
import type { DateTimeBehavior, EditorAttribute, EditorKind, RequiredLevel } from './types';

/** Columns maintained by the platform; never editable from the inspector. */
export const READONLY_SYSTEM_COLUMNS = new Set([
  'createdon', 'createdby', 'modifiedon', 'modifiedby', 'createdonbehalfby', 'modifiedonbehalfby', 'versionnumber',
  'overriddencreatedon', 'importsequencenumber', 'timezoneruleversionnumber', 'utcconversiontimezonecode',
  'owningbusinessunit', 'owningteam', 'owninguser', 'exchangerate', 'organizationid', 'traversedpath',
]);

const NON_EDITABLE_TYPES = new Set(['Uniqueidentifier', 'Virtual', 'CalendarRules', 'ManagedProperty', 'EntityName', 'PartyList']);

interface CastExtra {
  LogicalName: string;
  MinValue?: number;
  MaxValue?: number;
  Precision?: number;
  PrecisionSource?: number;
  Format?: string;
  MaxLength?: number;
  SourceType?: number;
  DateTimeBehavior?: { Value: DateTimeBehavior };
}

/** Pick the editor for a column from its metadata (ignores editability). */
export function editorKindFor(a: Pick<AttributeMetadata, 'AttributeType' | 'AttributeTypeName' | 'LogicalName'>, extra?: CastExtra): EditorKind {
  const tn = a.AttributeTypeName?.Value;
  if (tn === 'ImageType') return 'image';
  if (tn === 'FileType') return 'file';
  if (tn === 'MultiSelectPicklistType') return 'multichoice';
  switch (a.AttributeType) {
    case 'String': return 'text';
    case 'Memo': return 'memo';
    case 'Integer': return 'integer';
    case 'BigInt': return 'bigint';
    case 'Decimal': return 'decimal';
    case 'Double': return 'double';
    case 'Money': return 'money';
    case 'DateTime':
      return extra?.DateTimeBehavior?.Value === 'DateOnly' || extra?.Format === 'DateOnly' ? 'date' : 'datetime';
    case 'Boolean': return 'boolean';
    case 'Picklist': return 'choice';
    case 'State': return 'state';
    case 'Status': return 'status';
    case 'Lookup': return 'lookup';
    case 'Customer': return 'customer';
    case 'Owner': return 'owner';
    default: return 'readonly';
  }
}

/** Decide editability with a human-readable reason. Server remains authoritative. */
export function editability(a: AttributeMetadata, kind: EditorKind, extra?: CastExtra, op: 'update' | 'create' = 'update'): { editable: boolean; reason?: string } {
  if (a.IsPrimaryId) return { editable: false, reason: 'Primary key' };
  if (READONLY_SYSTEM_COLUMNS.has(a.LogicalName)) return { editable: false, reason: 'System-managed column' };
  if (a.AttributeOf) return { editable: false, reason: `Derived from ${a.AttributeOf}` };
  if (extra?.SourceType === 1) return { editable: false, reason: 'Calculated column' };
  if (extra?.SourceType === 2) return { editable: false, reason: 'Rollup column' };
  if (op === 'update' && a.IsValidForUpdate === false) return { editable: false, reason: 'Not valid for update' };
  if (op === 'create' && a.IsValidForCreate === false) return { editable: false, reason: 'Not valid for create' };
  if (NON_EDITABLE_TYPES.has(a.AttributeType) && kind !== 'image' && kind !== 'file' && kind !== 'multichoice') {
    return { editable: false, reason: `${a.AttributeType} columns cannot be ${op === 'create' ? 'set' : 'updated'}` };
  }
  if (kind === 'readonly') return { editable: false, reason: `Unsupported type ${a.AttributeTypeName?.Value ?? a.AttributeType}` };
  return { editable: true };
}

async function cast(client: DataverseClient, entity: string, type: string, withSource: string, without: string): Promise<CastExtra[]> {
  const base = `EntityDefinitions(LogicalName=${odataString(entity)})/Attributes/Microsoft.Dynamics.CRM.${type}`;
  try {
    return (await client.get<ODataCollection<CastExtra>>(`${base}?$select=${withSource}`)).value;
  } catch {
    try {
      return (await client.get<ODataCollection<CastExtra>>(`${base}?$select=${without}`)).value;
    } catch {
      return [];
    }
  }
}

function navMap(attr: string, rels: RelationshipMetadata[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rels) {
    if (r.ReferencingAttribute === attr && r.ReferencedEntity && r.ReferencingEntityNavigationPropertyName) {
      out[r.ReferencedEntity] = r.ReferencingEntityNavigationPropertyName;
    }
  }
  return out;
}

export function buildEditorAttribute(a: AttributeMetadata, extra: CastExtra | undefined, choice: ChoiceSet | undefined, rels: RelationshipMetadata[]): EditorAttribute {
  const valueKind = editorKindFor(a, extra);
  const ed = editability(a, valueKind, extra);
  const edCreate = editability(a, valueKind, extra, 'create');
  const attr: EditorAttribute = {
    logicalName: a.LogicalName,
    schemaName: a.SchemaName,
    displayName: a.DisplayName?.UserLocalizedLabel?.Label ?? '',
    attributeType: a.AttributeType,
    typeName: a.AttributeTypeName?.Value?.replace(/Type$/, '') ?? a.AttributeType,
    valueKind,
    kind: ed.editable ? valueKind : 'readonly',
    editable: ed.editable,
    readOnlyReason: ed.reason,
    createEditable: edCreate.editable,
    createReadOnlyReason: edCreate.reason,
    requiredLevel: (a.RequiredLevel?.Value as RequiredLevel) ?? 'None',
    isSecured: !!a.IsSecured,
    isPrimaryId: !!a.IsPrimaryId,
    isPrimaryName: !!a.IsPrimaryName,
    isCustom: !!a.IsCustomAttribute,
    attributeOf: a.AttributeOf ?? undefined,
    sourceType: extra?.SourceType,
    maxLength: extra?.MaxLength ?? a.MaxLength,
    format: extra?.Format ?? a.Format,
    minValue: extra?.MinValue,
    maxValue: extra?.MaxValue,
    precision: extra?.Precision,
    precisionSource: extra?.PrecisionSource,
    dateTimeBehavior: extra?.DateTimeBehavior?.Value,
    dateFormat: a.AttributeType === 'DateTime' ? (extra?.Format === 'DateOnly' ? 'DateOnly' : 'DateAndTime') : undefined,
    maxSizeInKB: a.MaxSizeInKB,
  };
  if (choice) {
    if (valueKind === 'boolean') {
      attr.falseLabel = choice.options.find((o) => o.value === 0)?.label ?? 'No';
      attr.trueLabel = choice.options.find((o) => o.value === 1)?.label ?? 'Yes';
    } else {
      attr.options = choice.options.map((o) => ({ value: o.value, label: o.label, state: o.state }));
      attr.isGlobalChoice = choice.isGlobal;
      attr.globalChoiceName = choice.globalName;
    }
  } else if (valueKind === 'boolean') {
    attr.trueLabel = 'Yes';
    attr.falseLabel = 'No';
  }
  if (valueKind === 'lookup' || valueKind === 'customer' || valueKind === 'owner') {
    attr.navigationProperties = navMap(a.LogicalName, rels);
    // Targets come from metadata; relationship metadata is the source of truth for bindable targets.
    const fromRels = Object.keys(attr.navigationProperties);
    attr.targets = (a.Targets?.length ? a.Targets : fromRels).filter((t) => fromRels.length === 0 || fromRels.includes(t));
    if (!fromRels.length) {
      const why = 'No single-valued navigation property found in relationship metadata';
      if (attr.editable) {
        attr.editable = false;
        attr.kind = 'readonly';
        attr.readOnlyReason = why;
      }
      if (attr.createEditable) {
        attr.createEditable = false;
        attr.createReadOnlyReason = why;
      }
    }
  }
  return attr;
}

/** Resolves every attribute of a table into an EditorAttribute (metadata driven, cached by MetadataService). */
export const AttributeMetadataResolver = {
  async resolve(client: DataverseClient, entity: string): Promise<EditorAttribute[]> {
    const [attrs, rels, choices, dt, int, dec, dbl, money, str, memo, pick] = await Promise.all([
      MetadataService.getAttributes(client, entity),
      MetadataService.getManyToOne(client, entity),
      ChoiceService.listForEntity(client, entity),
      cast(client, entity, 'DateTimeAttributeMetadata', 'LogicalName,Format,DateTimeBehavior,SourceType', 'LogicalName,Format,DateTimeBehavior'),
      cast(client, entity, 'IntegerAttributeMetadata', 'LogicalName,MinValue,MaxValue,Format,SourceType', 'LogicalName,MinValue,MaxValue,Format'),
      cast(client, entity, 'DecimalAttributeMetadata', 'LogicalName,MinValue,MaxValue,Precision,SourceType', 'LogicalName,MinValue,MaxValue,Precision'),
      cast(client, entity, 'DoubleAttributeMetadata', 'LogicalName,MinValue,MaxValue,Precision', 'LogicalName,MinValue,MaxValue,Precision'),
      cast(client, entity, 'MoneyAttributeMetadata', 'LogicalName,MinValue,MaxValue,Precision,PrecisionSource,SourceType', 'LogicalName,MinValue,MaxValue,Precision,PrecisionSource'),
      cast(client, entity, 'StringAttributeMetadata', 'LogicalName,MaxLength,Format,SourceType', 'LogicalName,MaxLength,Format'),
      cast(client, entity, 'MemoAttributeMetadata', 'LogicalName,MaxLength,Format', 'LogicalName,MaxLength'),
      cast(client, entity, 'PicklistAttributeMetadata', 'LogicalName,SourceType', 'LogicalName'),
    ]);
    const extra = new Map<string, CastExtra>();
    for (const e of [...dt, ...int, ...dec, ...dbl, ...money, ...str, ...memo, ...pick]) extra.set(e.LogicalName, { ...(extra.get(e.LogicalName) ?? {}), ...e });
    const choiceByAttr = new Map(choices.map((c) => [c.attribute!, c]));
    return attrs
      .filter((a) => a.IsValidForRead !== false)
      .map((a) => buildEditorAttribute(a, extra.get(a.LogicalName), choiceByAttr.get(a.LogicalName), rels))
      .sort((x, y) => x.logicalName.localeCompare(y.logicalName));
  },
};
