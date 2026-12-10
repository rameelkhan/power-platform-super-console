import type { DataverseClient } from '../../dataverse/DataverseClient';
import { normalizeGuid } from '../../utils/guid';
import { BusinessLogicControlService } from '../BusinessLogicControlService';
import type { DataverseUpdateExecutionOptions } from '../../types/dataverse';
import { MetadataService } from '../MetadataService';
import { FORMATTED, LOOKUP_LOGICAL, RecordService } from '../RecordService';
import { AttributeMetadataResolver } from './AttributeMetadataResolver';
import { AttributeValidationService } from './AttributeValidationService';
import type { ChangeEntry, ChangeSet, EditorAttribute, EditorValue, FileValue, LookupValue } from './types';

export interface InspectedRecord {
  entity: string;
  entitySet: string;
  id: string;
  primaryName: string;
  etag?: string;
  record: Record<string, any>;
  attributes: EditorAttribute[];
  /** target table logical name → entity set name (for @odata.bind) */
  entitySets: Record<string, string>;
}

const LOOKUP_KINDS = new Set(['lookup', 'customer', 'owner']);

const LOOKUP_VALUE_KINDS = new Set(['lookup', 'customer', 'owner']);

/**
 * Raw (stored) value of a column as returned by the Web API:
 *  - lookups → GUID from _x_value (never the display name)
 *  - choices → integer value
 *  - derived columns the Web API does not return (e.g. createdbyname,
 *    industrycodename, owneridtype) → resolved from the parent column's
 *    OData annotations (FormattedValue / lookuplogicalname).
 */
export function columnValue(attr: Pick<EditorAttribute, 'logicalName' | 'valueKind' | 'attributeOf'>, record: Record<string, any>): { raw: unknown; formatted?: string; derived?: string } {
  if (LOOKUP_VALUE_KINDS.has(attr.valueKind)) {
    const key = `_${attr.logicalName}_value`;
    return { raw: record[key] ?? null, formatted: record[`${key}${FORMATTED}`] };
  }
  const own = record[attr.logicalName];
  if (own !== undefined && own !== null) return { raw: own, formatted: record[`${attr.logicalName}${FORMATTED}`] };
  const parent = attr.attributeOf;
  if (parent) {
    const isLookupParent = `_${parent}_value` in record;
    const pKey = isLookupParent ? `_${parent}_value` : parent;
    const suffix = attr.logicalName.startsWith(parent) ? attr.logicalName.slice(parent.length) : '';
    if (suffix === 'name' || suffix === 'yominame') {
      const label = record[`${pKey}${FORMATTED}`];
      if (label !== undefined) return { raw: label, derived: `${parent} (display name)` };
    }
    if ((suffix === 'type' || suffix === 'idtype' || suffix === 'logicalname') && isLookupParent) {
      const t = record[`${pKey}${LOOKUP_LOGICAL}`];
      if (t !== undefined) return { raw: t, derived: `${parent} (target table)` };
    }
  }
  return { raw: own ?? null, formatted: record[`${attr.logicalName}${FORMATTED}`] };
}

/** Convert the server representation of a column into the editor representation. */
export function toEditorValue(attr: EditorAttribute, record: Record<string, any>): EditorValue {
  const k = attr.valueKind;
  if (LOOKUP_KINDS.has(k)) {
    const key = `_${attr.logicalName}_value`;
    const id = record[key];
    if (!id) return null;
    return { entity: record[`${key}${LOOKUP_LOGICAL}`] ?? attr.targets?.[0] ?? '', id: String(id).toLowerCase(), name: record[`${key}${FORMATTED}`] };
  }
  const raw = record[attr.logicalName];
  if (raw === undefined || raw === null) return null;
  switch (k) {
    case 'multichoice':
      return String(raw).split(',').filter(Boolean).map(Number);
    case 'date':
      if (attr.dateTimeBehavior === 'DateOnly') return String(raw).slice(0, 10);
      {
        const d = new Date(raw);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }
    case 'file':
    case 'image':
      return null; // binary content is never loaded into the change set
    default:
      return raw as EditorValue;
  }
}

/** Formatted / display text for any editor value. */
export function displayValue(attr: EditorAttribute, v: EditorValue): string {
  if (v === null || v === undefined || v === '') return '—';
  switch (attr.valueKind) {
    case 'boolean': return v ? attr.trueLabel ?? 'Yes' : attr.falseLabel ?? 'No';
    case 'choice':
    case 'state':
    case 'status': {
      const o = attr.options?.find((x) => x.value === v);
      return o ? `${o.label} (${v})` : String(v);
    }
    case 'multichoice':
      return (v as number[]).map((n) => attr.options?.find((o) => o.value === n)?.label ?? String(n)).join(', ');
    case 'lookup':
    case 'customer':
    case 'owner': {
      const l = v as LookupValue;
      return `${l.name ?? l.id} [${l.entity}]`;
    }
    case 'file':
    case 'image': {
      const f = v as FileValue;
      return `${f.fileName} (${Math.ceil(f.size / 1024)} KB)`;
    }
    case 'datetime':
      return new Date(String(v)).toLocaleString() + (attr.dateTimeBehavior === 'TimeZoneIndependent' ? ' (TZ independent)' : '');
    default:
      return String(v);
  }
}

function equal(a: EditorValue, b: EditorValue): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

// ---------- change set (pure, immutable) ----------

export function setProposed(cs: ChangeSet, attr: EditorAttribute, original: EditorValue, proposed: EditorValue): ChangeSet {
  const modified = !equal(original, proposed);
  const next = { ...cs };
  if (!modified) {
    delete next[attr.logicalName];
    return next;
  }
  const entry: ChangeEntry = {
    logicalName: attr.logicalName,
    kind: attr.kind,
    original,
    proposed,
    validation: AttributeValidationService.validate(attr, proposed),
    modified: true,
  };
  next[attr.logicalName] = entry;
  return next;
}

export function resetAttribute(cs: ChangeSet, logicalName: string): ChangeSet {
  const next = { ...cs };
  delete next[logicalName];
  return next;
}

/** Cross-field validation (state/status dependency). Returns entry-level errors. */
export function validateChangeSet(cs: ChangeSet, attrs: EditorAttribute[], record: Record<string, any>): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const e of Object.values(cs)) if (e.validation.error) errors[e.logicalName] = e.validation.error;
  const state = cs.statecode;
  const status = cs.statuscode;
  const statusAttr = attrs.find((a) => a.logicalName === 'statuscode');
  if (state && !status) errors.statecode = 'Changing Status also requires choosing a matching Status Reason.';
  if (status && statusAttr?.options) {
    const targetState = state ? (state.proposed as number) : record.statecode;
    const opt = statusAttr.options.find((o) => o.value === status.proposed);
    if (opt && opt.state !== undefined && opt.state !== targetState) {
      errors.statuscode = `Status Reason ${opt.label} belongs to state ${opt.state}, not ${targetState}.`;
    }
  }
  return errors;
}

export interface BuiltUpdate {
  payload: Record<string, unknown>;
  fileUploads: { column: string; file: FileValue }[];
  fileDeletes: string[];
}

/** Translate the change set into a Web API PATCH payload (+ separate file operations). */
export function buildUpdatePayload(cs: ChangeSet, attrs: EditorAttribute[], entitySets: Record<string, string>): BuiltUpdate {
  const byName = new Map(attrs.map((a) => [a.logicalName, a]));
  const payload: Record<string, unknown> = {};
  const fileUploads: BuiltUpdate['fileUploads'] = [];
  const fileDeletes: string[] = [];
  for (const e of Object.values(cs)) {
    const a = byName.get(e.logicalName);
    if (!a || !a.editable || !e.modified) continue;
    const v = e.proposed;
    switch (a.kind) {
      case 'lookup':
      case 'customer':
      case 'owner': {
        if (v === null) {
          const orig = e.original as LookupValue | null;
          const nav = orig ? a.navigationProperties?.[orig.entity] : Object.values(a.navigationProperties ?? {})[0];
          if (nav) payload[`${nav}@odata.bind`] = null;
        } else {
          const lv = v as LookupValue;
          const nav = a.navigationProperties?.[lv.entity];
          const set = entitySets[lv.entity];
          if (!nav || !set) throw new Error(`Cannot bind ${a.logicalName} to ${lv.entity}: navigation property or entity set unknown.`);
          payload[`${nav}@odata.bind`] = `/${set}(${normalizeGuid(lv.id)})`;
        }
        break;
      }
      case 'multichoice':
        payload[a.logicalName] = v === null || (Array.isArray(v) && !v.length) ? null : (v as number[]).join(',');
        break;
      case 'date': {
        if (v === null) payload[a.logicalName] = null;
        else if (a.dateTimeBehavior === 'DateOnly') payload[a.logicalName] = v;
        else {
          const [y, m, d] = String(v).split('-').map(Number);
          payload[a.logicalName] = new Date(y, m - 1, d).toISOString();
        }
        break;
      }
      case 'image':
        payload[a.logicalName] = v === null ? null : (v as FileValue).base64;
        break;
      case 'file':
        if (v === null) fileDeletes.push(a.logicalName);
        else fileUploads.push({ column: a.logicalName, file: v as FileValue });
        break;
      default:
        payload[a.logicalName] = v;
    }
  }
  return { payload, fileUploads, fileDeletes };
}

/** Attributes as they apply to a CREATE request (IsValidForCreate instead of IsValidForUpdate). */
export function forCreate(attrs: EditorAttribute[]): EditorAttribute[] {
  return attrs.map((a) => {
    const editable = !!a.createEditable;
    return { ...a, editable, kind: editable ? a.valueKind : 'readonly', readOnlyReason: editable ? undefined : a.createReadOnlyReason ?? a.readOnlyReason };
  });
}

/** Required columns (business required) that can be set on create but have no value in the change set. */
export function missingRequired(cs: ChangeSet, attrs: EditorAttribute[]): EditorAttribute[] {
  return attrs.filter((a) => a.editable && (a.requiredLevel === 'ApplicationRequired' || a.requiredLevel === 'SystemRequired') && !a.isPrimaryId && a.logicalName !== 'ownerid' && (cs[a.logicalName]?.proposed ?? null) === null);
}

export interface CreateOutcome {
  id: string;
  files: { column: string; ok: boolean; error?: string }[];
  executionHeaders?: Record<string, string>;
}

export const RecordEditorService = {
  /** Retrieve ALL readable columns (not just form-loaded) plus editor metadata. */
  async load(client: DataverseClient, entity: string, id: string): Promise<InspectedRecord> {
    const meta = await MetadataService.getEntity(client, entity);
    const [record, attributes, entities] = await Promise.all([
      client.get<Record<string, any>>(`${meta.EntitySetName}(${normalizeGuid(id)})`, { operation: `Inspect ${entity}` }),
      AttributeMetadataResolver.resolve(client, entity),
      MetadataService.listEntities(client),
    ]);
    return {
      entity,
      entitySet: meta.EntitySetName,
      id: normalizeGuid(id),
      primaryName: record[meta.PrimaryNameAttribute] ?? '',
      etag: record['@odata.etag'],
      record,
      attributes,
      entitySets: Object.fromEntries(entities.map((e) => [e.LogicalName, e.EntitySetName])),
    };
  },

  /** Table schema for creating a record: create-time editability, no record data. */
  async loadForCreate(client: DataverseClient, entity: string): Promise<InspectedRecord> {
    const meta = await MetadataService.getEntity(client, entity);
    const [attributes, entities] = await Promise.all([AttributeMetadataResolver.resolve(client, entity), MetadataService.listEntities(client)]);
    return {
      entity,
      entitySet: meta.EntitySetName,
      id: '',
      primaryName: '',
      record: {},
      attributes: forCreate(attributes),
      entitySets: Object.fromEntries(entities.map((e) => [e.LogicalName, e.EntitySetName])),
    };
  },

  /** POST the new record, then upload file columns (they have their own endpoint). */
  async create(client: DataverseClient, schema: InspectedRecord, built: BuiltUpdate, options?: DataverseUpdateExecutionOptions): Promise<CreateOutcome> {
    const { id, executionHeaders } = await BusinessLogicControlService.create(client, schema.entitySet, built.payload, options, { operation: `Create ${schema.entity}` });
    const files: CreateOutcome['files'] = [];
    for (const f of built.fileUploads) {
      try {
        await RecordService.uploadFile(client, schema.entity, id, f.column, f.file.fileName, f.file.base64);
        files.push({ column: f.column, ok: true });
      } catch (e) {
        files.push({ column: f.column, ok: false, error: (e as Error).message });
      }
    }
    return { id, files, executionHeaders };
  },

  /** Load image bytes for preview (data URL) — read only. */
  async imagePreview(client: DataverseClient, inspected: InspectedRecord, column: string): Promise<string | null> {
    try {
      const r = await client.request({ method: 'GET', path: `${inspected.entitySet}(${inspected.id})/${column}/$value?size=full`, binaryResponse: true, headers: { Accept: '*/*' } });
      return r.bodyBase64 ? `data:${r.headers['content-type'] ?? 'image/png'};base64,${r.bodyBase64}` : null;
    } catch {
      return null;
    }
  },
};
