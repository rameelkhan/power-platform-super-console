/** Maximum size of file and image columns. The maker portal locks it once the column exists; the Web API does not. */
import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import { RequestAbortedError, describeError } from '../dataverse/errors';
import { labelText } from '../utils/format';
import { stripForPut } from './AuditingManagerService';
import { MetadataService } from './MetadataService';

export type SizedType = 'File' | 'Image';
export interface SizedColumn { key: string; table: string; tableName: string; column: string; displayName: string; type: SizedType; sizeKB: number; /** Image columns only: false means that only the thumbnail is stored. */ fullImage?: boolean; managed: boolean; locked?: string }
export interface SizeResult { column: SizedColumn; ok: boolean; message?: string }

type Row = Record<string, any>;

/** Limits documented by Microsoft, in KB. */
export const MAX_KB: Record<SizedType, number> = { File: 10_485_760, Image: 30_720 };
/** Forms and apps cannot upload or download larger files, whatever the column allows. */
export const APP_LIMIT_KB = 131_072;

const STRONG = { Consistency: 'Strong' };
const cast = (type: SizedType) => `Microsoft.Dynamics.CRM.${type}AttributeMetadata`;
const path = (c: Pick<SizedColumn, 'table' | 'column'>) => `EntityDefinitions(LogicalName=${odataString(c.table)})/Attributes(LogicalName=${odataString(c.column)})`;
const lockedReason = (a: Row) => (a.IsCustomizable?.Value === false ? 'The publisher of this column does not allow changes.' : undefined);

export function formatKB(kb: number): string {
  const [n, unit] = kb >= 1_048_576 ? [kb / 1_048_576, 'GB'] : kb >= 1024 ? [kb / 1024, 'MB'] : [kb, 'KB'];
  return `${Number(n.toFixed(2)).toLocaleString('en-US')} ${unit}`;
}

/** Whole KB for a size typed in MB, or undefined when it is not a usable number. */
export function mbToKB(text: string): number | undefined {
  if (!/^\d+(\.\d+)?$/.test(text.trim())) return undefined;
  const kb = Math.round(Number(text) * 1024);
  return kb >= 1 ? kb : undefined;
}

/** Why this size cannot be set on these columns, or undefined when it can. */
export function sizeProblem(kb: number, columns: Pick<SizedColumn, 'type'>[]): string | undefined {
  if (kb > MAX_KB.Image && columns.some((c) => c.type === 'Image')) return 'Image columns allow at most 30 MB. Lower the size or select only file columns.';
  if (kb > MAX_KB.File) return 'File columns allow at most 10,240 MB (10 GB).';
  return undefined;
}

export const ColumnSizeService = {
  /** Every file and image column of the environment, with one request per type. */
  async columns(client: DataverseClient): Promise<SizedColumn[]> {
    const read = async (type: SizedType): Promise<SizedColumn[]> => {
      const query = {
        Properties: { AllProperties: false, PropertyNames: ['LogicalName', 'DisplayName', 'Attributes'] },
        AttributeQuery: {
          Properties: { AllProperties: false, PropertyNames: ['LogicalName', 'DisplayName', 'IsManaged', 'IsCustomizable', 'MaxSizeInKB', ...(type === 'Image' ? ['CanStoreFullImage'] : [])] },
          Criteria: { FilterOperator: 'And', Conditions: [{ ConditionOperator: 'Equals', PropertyName: 'AttributeTypeName', Value: { Type: 'Microsoft.Xrm.Sdk.Metadata.AttributeTypeDisplayName', Value: `${type}Type` } }] },
        },
      };
      const r = await client.get<{ EntityMetadata?: Row[] }>(`RetrieveMetadataChanges(Query=@p1)?@p1=${encodeURIComponent(JSON.stringify(query))}`, { headers: STRONG, operation: `Read ${type.toLowerCase()} columns` });
      return (r.EntityMetadata ?? []).flatMap((e) => ((e.Attributes ?? []) as Row[]).map((a) => ({
        key: `${e.LogicalName}.${a.LogicalName}`, table: e.LogicalName, tableName: labelText(e.DisplayName) || e.LogicalName, column: a.LogicalName, displayName: labelText(a.DisplayName) || a.LogicalName,
        type, sizeKB: a.MaxSizeInKB ?? 0, ...(type === 'Image' ? { fullImage: !!a.CanStoreFullImage } : {}), managed: !!a.IsManaged, locked: lockedReason(a),
      })));
    };
    const [files, images] = await Promise.all([read('File'), read('Image')]);
    return [...files, ...images].sort((a, b) => a.tableName.localeCompare(b.tableName) || a.displayName.localeCompare(b.displayName));
  },

  /**
   * Set the maximum size of several columns, one after the other because Dataverse locks its metadata.
   * Each definition is read, sent back complete with the size changed, and read again to check. Then the tables are published.
   */
  async setSize(client: DataverseClient, columns: SizedColumn[], kb: number, opts: { solution?: string; storeFullImage?: boolean; signal?: AbortSignal; onItem?: (n: number, name: string) => void } = {}): Promise<{ results: SizeResult[]; publishError?: string }> {
    const problem = sizeProblem(kb, columns);
    if (problem) throw new Error(problem);
    const results: SizeResult[] = [];
    for (const [n, column] of columns.entries()) {
      if (opts.signal?.aborted) { results.push({ column, ok: false, message: 'Cancelled before it was changed.' }); continue; }
      opts.onItem?.(n, column.key);
      try {
        const typed = `${path(column)}/${cast(column.type)}`;
        const def = await client.get<Row>(typed, { headers: STRONG });
        const locked = lockedReason(def);
        if (locked) throw new Error(locked);
        const full = column.type === 'Image' && !!opts.storeFullImage && !def.CanStoreFullImage;
        if (def.MaxSizeInKB !== kb || full) {
          await client.put(path(column), { ...stripForPut(def), '@odata.type': cast(column.type), MaxSizeInKB: kb, ...(full ? { CanStoreFullImage: true } : {}) }, {
            operation: `Set maximum size · ${column.key}`, headers: { ...STRONG, 'MSCRM.MergeLabels': 'true', ...(opts.solution ? { 'MSCRM.SolutionUniqueName': opts.solution } : {}) },
          });
          const now = await client.get<Row>(`${typed}?$select=MaxSizeInKB${full ? ',CanStoreFullImage' : ''}`, { headers: STRONG });
          if (now.MaxSizeInKB !== kb) throw new Error(`Dataverse accepted the change but still reports ${formatKB(now.MaxSizeInKB ?? 0)}.`);
          if (full && !now.CanStoreFullImage) throw new Error('The size was changed, but Dataverse still reports that full images are not stored.');
        }
        results.push({ column, ok: true });
      } catch (e) {
        results.push({ column, ok: false, message: e instanceof RequestAbortedError ? 'Cancelled while it was being changed.' : describeError(e).message });
      }
    }
    MetadataService.clearCache(client.env.id);
    // Also after a cancel: what was changed should not stay unpublished.
    const tables = [...new Set(results.filter((r) => r.ok).map((r) => r.column.table))];
    if (!tables.length) return { results };
    try {
      await MetadataService.publish(client, { entities: tables });
      return { results };
    } catch (e) { return { results, publishError: describeError(e).message }; }
  },
};
