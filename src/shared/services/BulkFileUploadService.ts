import type { DataverseClient } from '../dataverse/DataverseClient';
import { checkFileSize, sanitizeFileName, type GeneratedFile } from './FileGeneratorService';
import { RecordService } from './RecordService';

export interface FileColumnTarget {
  logicalName: string;
  maxSizeInKB?: number;
}

export interface BulkUploadResult {
  column: string;
  fileName: string;
  ok: boolean;
  skipped?: boolean;
  error?: string;
}

/** File name used for one column (optionally suffixed with the column name). */
export function fileNameForColumn(file: GeneratedFile, column: string, suffixColumn: boolean): string {
  if (!suffixColumn) return file.fileName;
  const dot = file.fileName.lastIndexOf('.');
  const base = dot > 0 ? file.fileName.slice(0, dot) : file.fileName;
  const ext = dot > 0 ? file.fileName.slice(dot + 1) : 'bin';
  return sanitizeFileName(`${base}_${column}`, ext);
}

/**
 * Upload one generated file to several file columns of a record, one documented
 * single-request upload per column (sequential, so a failure in one column does
 * not affect the others). Columns whose MaxSizeInKB is exceeded are skipped.
 */
export async function uploadToFileColumns(
  client: DataverseClient,
  entity: string,
  recordId: string,
  columns: FileColumnTarget[],
  file: GeneratedFile,
  opts: { suffixColumn?: boolean; onProgress?: (done: number, total: number, column: string) => void } = {},
): Promise<BulkUploadResult[]> {
  const results: BulkUploadResult[] = [];
  let done = 0;
  for (const col of columns) {
    const fileName = fileNameForColumn(file, col.logicalName, !!opts.suffixColumn);
    opts.onProgress?.(done, columns.length, col.logicalName);
    const sizeError = checkFileSize(file, col.maxSizeInKB);
    if (sizeError) {
      results.push({ column: col.logicalName, fileName, ok: false, skipped: true, error: sizeError });
    } else {
      try {
        await RecordService.uploadFile(client, entity, recordId, col.logicalName, fileName, file.base64);
        results.push({ column: col.logicalName, fileName, ok: true });
      } catch (e) {
        results.push({ column: col.logicalName, fileName, ok: false, error: (e as Error).message });
      }
    }
    done++;
    opts.onProgress?.(done, columns.length, col.logicalName);
  }
  return results;
}
