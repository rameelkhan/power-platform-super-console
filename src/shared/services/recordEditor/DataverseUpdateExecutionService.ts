import type { DataverseClient } from '../../dataverse/DataverseClient';
import { DataverseError } from '../../dataverse/errors';
import { buildExecutionHeaders, isSuppressionEnabled } from '../../dataverse/executionHeaders';
import { StorageKeys, StorageService } from '../../storage/StorageService';
import type { DataverseUpdateExecutionOptions, DataverseUpdateResult } from '../../types/dataverse';
import { newId } from '../../utils/guid';
import { RecordService } from '../RecordService';
import type { BuiltUpdate, InspectedRecord } from './RecordEditorService';
import type { UpdateHistoryEntry } from './types';

export interface UpdateExecutionOutcome {
  ok: boolean;
  status: number;
  durationMs: number;
  result?: DataverseUpdateResult;
  error?: { message: string; code?: string; status: number; hint?: string; details?: unknown };
  files: { column: string; ok: boolean; error?: string }[];
  attributes: string[];
  options: DataverseUpdateExecutionOptions;
  /** True when the failure relates to a suppression header (offer explicit retry without it). */
  suppressionRelated: boolean;
}

export function effectiveHeaders(options: DataverseUpdateExecutionOptions): Record<string, string> {
  const h = buildExecutionHeaders('PATCH', { ...options, concurrencyBehavior: 'default' });
  return h;
}

export const DataverseUpdateExecutionService = {
  /**
   * Execute one record update. The suppression configuration is used for this
   * call only. On failure the outcome is returned as-is — PPSC never retries
   * with different execution settings; the UI must ask the user explicitly.
   */
  async execute(
    client: DataverseClient,
    inspected: InspectedRecord,
    built: BuiltUpdate,
    options: DataverseUpdateExecutionOptions,
    signal?: AbortSignal,
  ): Promise<UpdateExecutionOutcome> {
    const frozen = Object.freeze(JSON.parse(JSON.stringify(options))) as DataverseUpdateExecutionOptions;
    const attributes = [...Object.keys(built.payload).map((k) => k.replace(/@odata\.bind$/, '')), ...built.fileUploads.map((f) => f.column), ...built.fileDeletes];
    const outcome: UpdateExecutionOutcome = { ok: false, status: 0, durationMs: 0, files: [], attributes, options: frozen, suppressionRelated: false };
    const started = performance.now();
    try {
      if (Object.keys(built.payload).length) {
        outcome.result = await client.updateRecord(inspected.entitySet, inspected.id, built.payload, { ...frozen, etag: frozen.concurrencyBehavior === 'if-match' ? inspected.etag : undefined }, {
          signal,
          operation: `Record Inspector update ${inspected.entity}`,
        });
        outcome.status = outcome.result.status;
      }
      // File columns use their own documented upload/delete endpoints (no suppression headers apply).
      for (const f of built.fileUploads) {
        try {
          await RecordService.uploadFile(client, inspected.entity, inspected.id, f.column, f.file.fileName, f.file.base64);
          outcome.files.push({ column: f.column, ok: true });
        } catch (e) {
          outcome.files.push({ column: f.column, ok: false, error: (e as Error).message });
        }
      }
      for (const col of built.fileDeletes) {
        try {
          await client.delete(`${inspected.entitySet}(${inspected.id})/${col}`, { operation: `Delete file ${col}` });
          outcome.files.push({ column: col, ok: true });
        } catch (e) {
          outcome.files.push({ column: col, ok: false, error: (e as Error).message });
        }
      }
      outcome.ok = outcome.files.every((f) => f.ok);
      if (!outcome.status) outcome.status = outcome.ok ? 204 : 0;
    } catch (e) {
      if (e instanceof DataverseError) {
        outcome.status = e.status;
        outcome.error = { message: e.message, code: e.code, status: e.status, hint: e.hint, details: e.details };
        outcome.suppressionRelated = isSuppressionEnabled(frozen) && (e.status === 403 || e.status === 400 || /bypass|suppress|prvBypassCustomBusinessLogic/i.test(e.message));
      } else {
        outcome.error = { message: (e as Error).message, status: 0 };
      }
    }
    outcome.durationMs = performance.now() - started;
    await DataverseUpdateExecutionService.record(client, inspected, outcome);
    return outcome;
  },

  async record(client: DataverseClient, inspected: InspectedRecord, o: UpdateExecutionOutcome) {
    const entry: UpdateHistoryEntry = {
      id: newId(),
      at: new Date().toISOString(),
      environmentId: client.env.id,
      environmentName: client.env.name,
      entity: inspected.entity,
      recordId: inspected.id,
      attributes: o.attributes,
      status: o.status,
      ok: o.ok,
      durationMs: Math.round(o.durationMs),
      customSync: !!o.options.bypassBusinessLogicExecution?.customSync,
      customAsync: !!o.options.bypassBusinessLogicExecution?.customAsync,
      suppressFlows: !!o.options.suppressCallbackRegistrationExpanderJob,
      impersonatedAs: o.result?.impersonation.applied ? o.result.impersonation.targetName : undefined,
      error: o.error?.message?.slice(0, 500),
      requestId: o.result?.requestId,
      correlationId: o.result?.correlationId,
    };
    await StorageService.update<UpdateHistoryEntry[]>(StorageKeys.updateHistory, [], (h) => [entry, ...h].slice(0, 200));
  },

  async history(): Promise<UpdateHistoryEntry[]> {
    return StorageService.get<UpdateHistoryEntry[]>(StorageKeys.updateHistory, []);
  },
};
