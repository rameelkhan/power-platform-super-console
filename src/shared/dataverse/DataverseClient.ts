import { Activity } from '../activity';
import type {
  DataverseRequest,
  DataverseResponse,
  ODataCollection,
  TransportRequest,
  TransportResponse,
  WhoAmIResponse,
} from '../types/dataverse';
import type { DataverseEnvironment } from '../types/environment';
import type { ImpersonationContext } from '../types/impersonation';
import type { OperationLogEntry, PpscSettings } from '../types/settings';
import { DEFAULT_SETTINGS } from '../types/settings';
import { newId } from '../utils/guid';
import { normalizeOrigin, redactPath, webApiRoot } from '../utils/url';
import type { DataverseTransport } from './transport';
import { applyImpersonation } from './impersonationPolicy';
import { BYPASS_HEADER, SUPPRESS_FLOW_HEADER, buildExecutionHeaders } from './executionHeaders';
import type { DataverseUpdateExecutionOptions, DataverseUpdateResult } from '../types/dataverse';
import {
  DataverseError,
  ReadOnlyModeError,
  RequestAbortedError,
  RequestTimeoutError,
  toDataverseError,
} from './errors';

export interface ClientDependencies {
  transport: DataverseTransport;
  getImpersonation: (envId: string) => Promise<ImpersonationContext | null>;
  getSettings: () => Promise<PpscSettings>;
  log?: (entry: OperationLogEntry) => void | Promise<void>;
  preferTabId?: number;
  /** Injected for tests to avoid real waiting. */
  sleep?: (ms: number) => Promise<void>;
}

export interface RequestInternals {
  /** Used only by ImpersonationService to verify a context before storing it. */
  impersonationOverride?: ImpersonationContext | null;
}

const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
const DEFAULT_HEADERS: Record<string, string> = {
  Accept: 'application/json',
  'OData-MaxVersion': '4.0',
  'OData-Version': '4.0',
};

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * The single, centralised Dataverse Web API client. Every PPSC module issues
 * requests through this class, which is where:
 *   - URLs are resolved against the environment's Web API root
 *   - read-only mode is enforced
 *   - impersonation headers are applied (and only here)
 *   - transient failures are retried with Retry-After / backoff
 *   - timeouts and cancellation are handled
 *   - errors are normalised and operations are logged locally (no bodies)
 */
export class DataverseClient {
  readonly env: DataverseEnvironment;
  private readonly deps: ClientDependencies;

  constructor(env: DataverseEnvironment, deps: ClientDependencies) {
    this.env = env;
    this.deps = deps;
  }

  get origin(): string {
    return normalizeOrigin(this.env.url);
  }

  get apiRoot(): string {
    return webApiRoot(this.env.url, this.env.apiVersion || DEFAULT_SETTINGS.defaultApiVersion);
  }

  resolveUrl(path: string): string {
    if (/^https?:\/\//i.test(path)) return path;
    if (path.startsWith('/')) return `${this.origin}${path}`;
    return `${this.apiRoot}${path}`;
  }

  async request<T = unknown>(req: DataverseRequest, internals: RequestInternals = {}): Promise<DataverseResponse<T>> {
    const end = Activity.begin(req.operation ?? `${req.method} ${req.path.split('?')[0]}`);
    try {
      return await this.requestCore<T>(req, internals);
    } finally {
      end();
    }
  }

  private async requestCore<T = unknown>(req: DataverseRequest, internals: RequestInternals = {}): Promise<DataverseResponse<T>> {
    const settings = await this.deps.getSettings();
    const url = this.resolveUrl(req.path);
    const isWrite = req.isWrite ?? req.method !== 'GET';
    if (isWrite && (settings.readOnlyMode || this.env.readOnly)) {
      throw new ReadOnlyModeError(req.operation ?? `${req.method} ${redactPath(req.path)}`);
    }
    if (new URL(url).host.toLowerCase() !== new URL(this.origin).host.toLowerCase()) {
      throw new DataverseError('PPSC only sends Dataverse requests to the active environment’s origin.', { status: 0, url });
    }

    // Fresh header object per request; execution (suppression) headers are
    // derived from this request's own immutable options and nothing else.
    const headers: Record<string, string> = { ...DEFAULT_HEADERS, ...(req.headers ?? {}), ...buildExecutionHeaders(req.method, req.execution) };
    let bodyText: string | undefined;
    if (req.rawBody !== undefined) {
      bodyText = req.rawBody;
      if (!hasHeader(headers, 'content-type')) headers['Content-Type'] = 'application/json; charset=utf-8';
    } else if (req.body !== undefined) {
      bodyText = JSON.stringify(req.body);
      if (!hasHeader(headers, 'content-type')) headers['Content-Type'] = 'application/json; charset=utf-8';
    }

    const ctx = 'impersonationOverride' in internals
      ? internals.impersonationOverride ?? null
      : await this.deps.getImpersonation(this.env.id);
    const impersonation = applyImpersonation(headers, url, this.env, ctx, req.identity, settings.impersonation.allowLegacyHeader);
    if (req.batchBody) {
      const itemHeaders: Record<string, string> = {};
      applyImpersonation(itemHeaders, url, this.env, ctx, req.identity, settings.impersonation.allowLegacyHeader);
      bodyText = req.batchBody(itemHeaders);
    }

    const timeoutMs = req.timeoutMs ?? settings.requestTimeoutMs;
    const maxRetries = req.noRetry ? 0 : Math.max(0, settings.maxRetries);
    const sleep = this.deps.sleep ?? defaultSleep;

    let attempt = 0;
    let res: TransportResponse;
    for (;;) {
      attempt++;
      if (req.signal?.aborted) throw new RequestAbortedError();
      const tr: TransportRequest = {
        requestId: newId(),
        url,
        method: req.method,
        headers,
        bodyText,
        bodyBase64: req.bodyBase64,
        timeoutMs,
        binaryResponse: req.binaryResponse,
        forceDirect: impersonation.applied && ctx?.delivery === 'extension-worker' ? true : undefined,
      };
      res = await this.sendWithAbort(tr, req.signal);
      if (res.aborted) throw new RequestAbortedError();
      // Timeouts are never retried: a hung transport would otherwise multiply the wait.
      if (res.timedOut) throw new RequestTimeoutError(timeoutMs, res.diagnostics);
      const retryable = res.networkError
        ? req.method === 'GET' && attempt === 1 // one quick retry for transient network errors
        : RETRYABLE_STATUS.has(res.status) && (res.status === 429 || req.method === 'GET' || req.method === 'DELETE');
      if (retryable && attempt <= maxRetries) {
        const ra = Number(headerValue(res.headers, 'retry-after'));
        await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 60_000) : backoff(attempt));
        continue;
      }
      break;
    }

    void this.logOperation(req, res, impersonation.applied ? impersonation.targetName : undefined);

    if (res.networkError) {
      throw new DataverseError(`Network error: ${res.networkError}${res.diagnostics?.length ? ` (attempts: ${res.diagnostics.join(' | ')})` : ''}`, {
        status: 0,
        url,
        hint: 'Check that the environment URL is correct and that you are online. If no CRM tab is open, PPSC falls back to a direct request which may be blocked by browser cookie policy. Run Connection Diagnostics for details.',
      });
    }
    if (res.status >= 400) {
      throw toDataverseError(res.status, res.statusText, res.bodyText, url);
    }

    let data: unknown = null;
    if (res.bodyText && res.status !== 204) {
      const ct = headerValue(res.headers, 'content-type') ?? '';
      if (ct.includes('json')) {
        try {
          data = JSON.parse(res.bodyText);
        } catch {
          data = res.bodyText;
        }
      } else data = res.bodyText;
    }
    return {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
      data: data as T,
      rawText: res.bodyText,
      bodyBase64: res.bodyBase64,
      durationMs: res.durationMs,
      url,
      via: res.via,
      impersonation,
      attempts: attempt,
    };
  }

  private async sendWithAbort(tr: TransportRequest, signal?: AbortSignal): Promise<TransportResponse> {
    const opts = { preferTabId: this.deps.preferTabId, authStrategy: this.env.authStrategy, envId: this.env.authStrategy === 'temp-connection' ? this.env.tempConnectionId ?? this.env.id : this.env.id };
    if (!signal) return this.deps.transport.send(this.env.url, tr, opts);
    return new Promise<TransportResponse>((resolve, reject) => {
      const onAbort = () => {
        void this.deps.transport.abort(tr.requestId);
        reject(new RequestAbortedError());
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.deps.transport.send(this.env.url, tr, opts).then(
        (r) => { signal.removeEventListener('abort', onAbort); resolve(r); },
        (e) => { signal.removeEventListener('abort', onAbort); reject(e); },
      );
    });
  }

  private async logOperation(req: DataverseRequest, res: TransportResponse, impersonatedAs?: string) {
    if (!this.deps.log || (req.noLog && res.status > 0 && res.status < 400)) return;
    try {
      await this.deps.log({
        id: newId(),
        at: new Date().toISOString(),
        environmentId: this.env.id,
        method: req.method,
        path: redactPath(req.path.replace(this.apiRoot, '')),
        status: res.status,
        durationMs: Math.round(res.durationMs),
        operation: req.operation,
        impersonatedAs,
        identity: impersonatedAs ? 'impersonated' : 'authenticated',
        ok: res.status > 0 && res.status < 400,
      });
    } catch {
      /* logging must never break a request */
    }
  }

  // ---------- convenience helpers ----------

  async get<T = unknown>(path: string, opts: Partial<DataverseRequest> = {}): Promise<T> {
    const r = await this.request<T>({ method: 'GET', path, ...opts, headers: { Prefer: 'odata.include-annotations="*"', ...(opts.headers ?? {}) } });
    return r.data;
  }

  async post<T = unknown>(path: string, body?: unknown, opts: Partial<DataverseRequest> = {}): Promise<DataverseResponse<T>> {
    return this.request<T>({ method: 'POST', path, body, noRetry: false, ...opts });
  }

  async patch(path: string, body: unknown, opts: Partial<DataverseRequest> = {}): Promise<DataverseResponse> {
    return this.request({ method: 'PATCH', path, body, ...opts });
  }

  async put(path: string, body: unknown, opts: Partial<DataverseRequest> = {}): Promise<DataverseResponse> {
    return this.request({ method: 'PUT', path, body, ...opts });
  }

  async delete(path: string, opts: Partial<DataverseRequest> = {}): Promise<DataverseResponse> {
    return this.request({ method: 'DELETE', path, ...opts });
  }

  /** Create a record and return its id (from OData-EntityId). */
  async create(entitySetName: string, body: Record<string, unknown>, opts: Partial<DataverseRequest> = {}): Promise<string> {
    const r = await this.request({ method: 'POST', path: entitySetName, body, ...opts });
    const entityId = headerValue(r.headers, 'odata-entityid') ?? '';
    const m = entityId.match(/\(([0-9a-f-]{36})\)\s*$/i);
    if (!m) throw new DataverseError('Record was created but the response did not include its id.', { status: r.status });
    return m[1].toLowerCase();
  }

  /** Retrieve one page of a collection with an optional page size. */
  async getPage<T>(pathOrNextLink: string, pageSize?: number, signal?: AbortSignal): Promise<ODataCollection<T>> {
    const prefer = ['odata.include-annotations="*"'];
    if (pageSize) prefer.push(`odata.maxpagesize=${pageSize}`);
    const r = await this.request<ODataCollection<T>>({ method: 'GET', path: pathOrNextLink, headers: { Prefer: prefer.join(',') }, signal });
    return r.data ?? { value: [] };
  }

  /** Follow @odata.nextLink until exhausted or `maxRecords` reached. */
  async getAll<T>(path: string, opts: { pageSize?: number; maxRecords?: number; signal?: AbortSignal; onPage?: (rows: T[], total: number) => void } = {}): Promise<T[]> {
    const out: T[] = [];
    let next: string | undefined = path;
    const max = opts.maxRecords ?? 50_000;
    while (next && out.length < max) {
      const page: ODataCollection<T> = await this.getPage<T>(next, opts.pageSize ?? 500, opts.signal);
      out.push(...page.value);
      opts.onPage?.(page.value, out.length);
      next = page['@odata.nextLink'];
    }
    return out.slice(0, max);
  }

  /**
   * PATCH a record with operation-scoped execution options. Never retried
   * except on 429 throttling (same headers); never retried with different
   * execution settings. Throws DataverseError on failure.
   */
  async updateRecord(
    entitySetName: string,
    recordId: string,
    payload: Record<string, unknown>,
    options?: Readonly<DataverseUpdateExecutionOptions>,
    extra: { signal?: AbortSignal; operation?: string; timeoutMs?: number } = {},
  ): Promise<DataverseUpdateResult> {
    const id = recordId.replace(/[{}]/g, '').toLowerCase();
    const frozen = options ? Object.freeze(structuredCloneSafe(options)) : undefined;
    const r = await this.request({
      method: 'PATCH',
      path: `${entitySetName}(${id})`,
      body: payload,
      // If-Match: * prevents an accidental upsert when no ETag concurrency is requested.
      headers: frozen?.concurrencyBehavior === 'if-match' ? {} : { 'If-Match': '*' },
      execution: frozen,
      signal: extra.signal,
      timeoutMs: extra.timeoutMs,
      operation: extra.operation ?? `Update ${entitySetName}`,
    });
    const sent = buildExecutionHeaders('PATCH', frozen);
    const executionHeaders: Record<string, string> = {};
    for (const k of [BYPASS_HEADER, SUPPRESS_FLOW_HEADER]) if (sent[k]) executionHeaders[k] = sent[k];
    return {
      ok: true,
      status: r.status,
      durationMs: r.durationMs,
      url: r.url,
      executionHeaders,
      requestId: headerValue(r.headers, 'x-ms-service-request-id') ?? headerValue(r.headers, 'req_id') ?? headerValue(r.headers, 'request-id'),
      correlationId: headerValue(r.headers, 'x-ms-correlation-request-id') ?? headerValue(r.headers, 'x-ms-activity-id'),
      impersonation: r.impersonation,
    };
  }

  async whoAmI(internals?: RequestInternals): Promise<WhoAmIResponse> {
    const r = await this.request<WhoAmIResponse>({ method: 'GET', path: 'WhoAmI', operation: 'WhoAmI' }, internals);
    return r.data;
  }

  /** POST an unbound action. */
  async action<T = unknown>(name: string, params: Record<string, unknown> = {}, opts: Partial<DataverseRequest> = {}): Promise<T> {
    const r = await this.request<T>({ method: 'POST', path: name, body: params, operation: name, ...opts });
    return r.data;
  }
}

export function hasHeader(headers: Record<string, string>, name: string): boolean {
  return Object.keys(headers).some((k) => k.toLowerCase() === name.toLowerCase());
}

export function headerValue(headers: Record<string, string>, name: string): string | undefined {
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? headers[key] : undefined;
}

function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function backoff(attempt: number): number {
  return Math.min(1000 * 2 ** (attempt - 1), 15_000) + Math.floor(Math.random() * 250);
}

/** Escape a string literal for use inside an OData $filter. */
export function odataString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}
