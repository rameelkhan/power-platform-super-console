import type { DataverseClient } from '../dataverse/DataverseClient';
import { DataverseError } from '../dataverse/errors';
import { BYPASS_HEADER, SUPPRESS_FLOW_HEADER, buildExecutionHeaders, defaultExecutionOptions, isSuppressionEnabled } from '../dataverse/executionHeaders';
import type { DataverseUpdateExecutionOptions, DataverseUpdateResult } from '../types/dataverse';
import { normalizeGuid } from '../utils/guid';

/**
 * Single place that decides WHAT business logic a write skips and says so
 * honestly. Used by Create/Update Record, the Record Workbench and God Mode;
 * no tool builds bypass headers on its own.
 */
export type BypassPreset = 'normal' | 'custom-sync' | 'custom-async' | 'custom-workflows' | 'power-automate' | 'advanced';

export const BYPASS_PRESETS: { id: BypassPreset; label: string; description: string }[] = [
  { id: 'normal', label: 'Normal execution', description: 'All business logic runs.' },
  { id: 'custom-sync', label: 'Bypass custom synchronous logic', description: 'Skips custom synchronous plug-in steps and real-time workflows.' },
  { id: 'custom-async', label: 'Bypass custom asynchronous logic', description: 'Skips custom asynchronous plug-in steps and background (classic) workflows.' },
  { id: 'custom-workflows', label: 'Bypass custom workflows', description: 'Dataverse has no workflow-only switch: real-time workflows are covered by CustomSync and classic workflows by CustomAsync, so this sets both and also skips custom plug-ins.' },
  { id: 'power-automate', label: 'Suppress Power Automate callbacks', description: 'Asks Dataverse not to queue Dataverse-triggered cloud flows for this request. Custom logic still runs.' },
  { id: 'advanced', label: 'Advanced (choose combination)', description: 'Pick any supported combination.' },
];

export type Coverage = 'bypassed' | 'runs' | 'not-controllable';
export interface CoverageRow { target: string; coverage: Coverage; note: string }

export interface ExecutionSummary {
  preset: BypassPreset;
  suppressing: boolean;
  headers: Record<string, string>;
  coverage: CoverageRow[];
  privileges: string[];
  lines: string[];
}

export type WriteOperation = 'create' | 'update' | 'upsert' | 'delete';

export function optionsForPreset(preset: BypassPreset, base: DataverseUpdateExecutionOptions = defaultExecutionOptions()): DataverseUpdateExecutionOptions {
  const o: DataverseUpdateExecutionOptions = { ...defaultExecutionOptions(), concurrencyBehavior: base.concurrencyBehavior, etag: base.etag };
  switch (preset) {
    case 'custom-sync': o.bypassBusinessLogicExecution = { customSync: true, customAsync: false }; break;
    case 'custom-async': o.bypassBusinessLogicExecution = { customSync: false, customAsync: true }; break;
    case 'custom-workflows': o.bypassBusinessLogicExecution = { customSync: true, customAsync: true }; break;
    case 'power-automate': o.suppressCallbackRegistrationExpanderJob = true; break;
    case 'advanced': return { ...base };
    default: break;
  }
  return o;
}

export function presetOf(o: DataverseUpdateExecutionOptions): BypassPreset {
  const sync = !!o.bypassBusinessLogicExecution?.customSync;
  const async = !!o.bypassBusinessLogicExecution?.customAsync;
  const flows = !!o.suppressCallbackRegistrationExpanderJob;
  if (!sync && !async && !flows) return 'normal';
  if (sync && !async && !flows) return 'custom-sync';
  if (!sync && async && !flows) return 'custom-async';
  if (sync && async && !flows) return 'custom-workflows';
  if (!sync && !async && flows) return 'power-automate';
  return 'advanced';
}

export const BusinessLogicControlService = {
  headerNames: { BYPASS_HEADER, SUPPRESS_FLOW_HEADER },

  /** What will and will not be skipped, in plain language. Pure. */
  summarize(options: DataverseUpdateExecutionOptions): ExecutionSummary {
    const sync = !!options.bypassBusinessLogicExecution?.customSync;
    const async = !!options.bypassBusinessLogicExecution?.customAsync;
    const flows = !!options.suppressCallbackRegistrationExpanderJob;
    const headers = buildExecutionHeaders('PATCH', { ...options, concurrencyBehavior: 'default' });
    const coverage: CoverageRow[] = [
      { target: 'Custom synchronous plug-ins', coverage: sync ? 'bypassed' : 'runs', note: sync ? `${BYPASS_HEADER}: CustomSync` : 'Runs normally.' },
      { target: 'Custom asynchronous plug-ins', coverage: async ? 'bypassed' : 'runs', note: async ? `${BYPASS_HEADER}: CustomAsync` : 'Runs normally.' },
      { target: 'Real-time (synchronous) workflows', coverage: sync ? 'bypassed' : 'runs', note: 'Covered by CustomSync only.' },
      { target: 'Classic / background (asynchronous) workflows', coverage: async ? 'bypassed' : 'runs', note: 'Covered by CustomAsync only.' },
      { target: 'Power Automate cloud flows (Dataverse triggers)', coverage: flows ? 'bypassed' : 'runs', note: flows ? `${SUPPRESS_FLOW_HEADER}: true. Dataverse decides whether the callback is queued; verify in flow run history.` : 'Bypass headers do NOT stop cloud flows. Only the separate suppress option can.' },
      { target: 'Microsoft / system plug-ins, security, required-field and metadata validation', coverage: 'not-controllable', note: 'Never bypassed.' },
      { target: 'Business rules (server-side) and calculated / rollup columns', coverage: 'not-controllable', note: 'Not controlled by these headers.' },
    ];
    const privileges: string[] = [];
    if (sync || async) privileges.push('prvBypassCustomBusinessLogic (granted to System Administrator by default; custom roles need it)');
    const lines = Object.entries(headers).map(([k, v]) => `${k}: ${v}`);
    return { preset: presetOf(options), suppressing: isSuppressionEnabled(options), headers, coverage, privileges, lines };
  },

  /** Interpret a failed write that used suppression, so the UI can name the likely cause. */
  explainFailure(err: unknown, options: DataverseUpdateExecutionOptions): string | null {
    if (!isSuppressionEnabled(options) || !(err instanceof DataverseError)) return null;
    if (err.status === 403 || /prvBypass|bypass/i.test(err.message)) {
      return `Dataverse rejected the suppression request (${err.status}). The calling user probably lacks prvBypassCustomBusinessLogic. Ask an administrator for the privilege or run the operation with normal execution. PPSC will not retry with different settings.`;
    }
    return null;
  },

  async create(client: DataverseClient, entitySet: string, payload: Record<string, unknown>, options: DataverseUpdateExecutionOptions = defaultExecutionOptions(), extra: { operation?: string; signal?: AbortSignal } = {}) {
    const frozen = Object.freeze(JSON.parse(JSON.stringify(options))) as DataverseUpdateExecutionOptions;
    const id = await client.create(entitySet, payload, { execution: frozen, operation: extra.operation ?? `Create ${entitySet}`, signal: extra.signal });
    return { id, created: true, executionHeaders: buildExecutionHeaders('POST', { ...frozen, concurrencyBehavior: 'default' }) };
  },

  update(client: DataverseClient, entitySet: string, id: string, payload: Record<string, unknown>, options: DataverseUpdateExecutionOptions = defaultExecutionOptions(), extra: { operation?: string; signal?: AbortSignal } = {}): Promise<DataverseUpdateResult> {
    return client.updateRecord(entitySet, id, payload, options, extra);
  },

  /**
   * Upsert by key. 'upsert' creates or updates; 'update-only' sets If-Match: *
   * (fails if missing); 'create-only' sets If-None-Match: * (fails if exists).
   * The outcome says which happened (201 = created, 204 = updated).
   */
  async upsert(client: DataverseClient, entitySet: string, id: string, payload: Record<string, unknown>, options: DataverseUpdateExecutionOptions = defaultExecutionOptions(), mode: 'upsert' | 'update-only' | 'create-only' = 'upsert', extra: { operation?: string; signal?: AbortSignal } = {}) {
    const frozen = Object.freeze(JSON.parse(JSON.stringify(options))) as DataverseUpdateExecutionOptions;
    const headers: Record<string, string> = mode === 'update-only' ? { 'If-Match': '*' } : mode === 'create-only' ? { 'If-None-Match': '*' } : {};
    const r = await client.request({ method: 'PATCH', path: `${entitySet}(${normalizeGuid(id)})`, body: payload, headers, execution: frozen, operation: extra.operation ?? `Upsert ${entitySet}`, signal: extra.signal });
    return { created: r.status === 201, status: r.status, durationMs: r.durationMs, executionHeaders: buildExecutionHeaders('PATCH', { ...frozen, concurrencyBehavior: 'default' }) };
  },
};
