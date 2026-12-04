import { FORMATTED, LOOKUP_LOGICAL } from '../RecordService';
import { normalizeGuid } from '../../utils/guid';
import { isLookupInfo } from './MigrationMetadata';
import type { AttributeInfo, MigrationRecord, TableConfig } from './types';

/**
 * Convert a Web API row (FetchXML result with include-annotations="*") into
 * the environment-neutral MigrationRecord used by direct migration and JSON.
 *
 * - Lookups arrive as `_x_value` + lookuplogicalname / formatted annotations;
 *   they become { id, entity, name } references (the actual referenced table
 *   is taken from the annotation, so Customer / Owner / polymorphic lookups
 *   keep their real type).
 * - statecode / statuscode are kept separately (applied after the write).
 * - Everything else is copied as-is (multi-select choices are "1,2" strings).
 */
export function toMigrationRecord(row: Record<string, any>, table: Pick<TableConfig, 'primaryIdAttribute' | 'attributes'>, infos: Map<string, AttributeInfo>): MigrationRecord {
  const id = normalizeGuid(String(row[table.primaryIdAttribute] ?? ''));
  const rec: MigrationRecord = { id, values: {}, lookups: {} };
  for (const attr of table.attributes) {
    if (attr === table.primaryIdAttribute) continue;
    const info = infos.get(attr);
    if (attr === 'statecode' || attr === 'statuscode') {
      if (row[attr] !== undefined && row[attr] !== null) rec.state = { ...(rec.state ?? {}), [attr]: Number(row[attr]) };
      continue;
    }
    if (info && isLookupInfo(info)) {
      const key = `_${attr}_value`;
      const v = row[key];
      if (v === undefined) continue;
      rec.lookups[attr] = v === null
        ? null
        : { id: normalizeGuid(String(v)), entity: row[`${key}${LOOKUP_LOGICAL}`] ?? info.targets?.[0] ?? '', name: row[`${key}${FORMATTED}`] ?? undefined };
      continue;
    }
    if (attr in row) rec.values[attr] = row[attr];
  }
  return rec;
}

/** Attribute names to request in FetchXML for the configured selection. */
export function fetchAttributes(table: Pick<TableConfig, 'attributes'>): string[] {
  return table.attributes;
}
