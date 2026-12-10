import type { DataverseUpdateExecutionOptions, HttpMethod } from '../types/dataverse';

export const BYPASS_HEADER = 'MSCRM.BypassBusinessLogicExecution';
export const SUPPRESS_FLOW_HEADER = 'MSCRM.SuppressCallbackRegistrationExpanderJob';

/** Dataverse honours the bypass/suppress headers on any data-modifying message. */
const SUPPRESSIBLE_METHODS = new Set<string>(['POST', 'PATCH', 'DELETE']);

export class ExecutionOptionsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExecutionOptionsError';
  }
}

/**
 * Build the business-logic suppression headers for ONE update request.
 * Pure and allocation-fresh: returns a new object each call so no header can
 * leak into another request. Disabled options produce no header at all.
 *
 *  - MSCRM.BypassBusinessLogicExecution: CustomSync | CustomAsync | CustomSync,CustomAsync
 *    (requires prvBypassCustomBusinessLogic; suppresses custom plug-ins/workflows only)
 *  - MSCRM.SuppressCallbackRegistrationExpanderJob: true
 *    (prevents Power Automate Dataverse triggers from being queued; independent)
 */
export function buildExecutionHeaders(method: HttpMethod, options?: Readonly<DataverseUpdateExecutionOptions>): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!options) return headers;
  const values: string[] = [];
  if (options.bypassBusinessLogicExecution?.customSync) values.push('CustomSync');
  if (options.bypassBusinessLogicExecution?.customAsync) values.push('CustomAsync');
  const wantsSuppression = values.length > 0 || options.suppressCallbackRegistrationExpanderJob === true;
  if (wantsSuppression && !SUPPRESSIBLE_METHODS.has(method)) {
    throw new ExecutionOptionsError(`Business-logic suppression options are only supported on record create (POST), update/upsert (PATCH) and delete requests in PPSC (got ${method}).`);
  }
  if (values.length) headers[BYPASS_HEADER] = values.join(',');
  if (options.suppressCallbackRegistrationExpanderJob === true) headers[SUPPRESS_FLOW_HEADER] = 'true';
  if (options.concurrencyBehavior === 'if-match') {
    if (!options.etag) throw new ExecutionOptionsError('Optimistic concurrency requires the record ETag. Reload the record and try again.');
    headers['If-Match'] = options.etag;
  }
  return headers;
}

export function isSuppressionEnabled(o?: DataverseUpdateExecutionOptions): boolean {
  return !!(o?.bypassBusinessLogicExecution?.customSync || o?.bypassBusinessLogicExecution?.customAsync || o?.suppressCallbackRegistrationExpanderJob);
}

/** Fresh default — every update starts with normal execution. */
export function defaultExecutionOptions(): DataverseUpdateExecutionOptions {
  return { bypassBusinessLogicExecution: { customSync: false, customAsync: false }, suppressCallbackRegistrationExpanderJob: false, concurrencyBehavior: 'default' };
}
