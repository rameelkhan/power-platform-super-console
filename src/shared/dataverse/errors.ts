export class DataverseError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly url?: string;
  readonly details?: unknown;
  readonly hint?: string;

  constructor(message: string, opts: { status: number; code?: string; url?: string; details?: unknown; hint?: string }) {
    super(message);
    this.name = 'DataverseError';
    this.status = opts.status;
    this.code = opts.code;
    this.url = opts.url;
    this.details = opts.details;
    this.hint = opts.hint;
  }

  get isAuthError(): boolean {
    return this.status === 401;
  }

  get isForbidden(): boolean {
    return this.status === 403;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }
}

export class ReadOnlyModeError extends Error {
  constructor(operation: string) {
    super(`PPSC is in read-only mode. "${operation}" was blocked before it was sent. Disable read-only mode in Settings (or for this environment) to allow writes.`);
    this.name = 'ReadOnlyModeError';
  }
}

export class ImpersonationUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImpersonationUnsupportedError';
  }
}

export class RequestAbortedError extends Error {
  constructor() {
    super('Request was cancelled.');
    this.name = 'AbortError';
  }
}

export class RequestTimeoutError extends Error {
  readonly hint: string;
  constructor(ms: number, diagnostics?: string[]) {
    super(`Request timed out after ${Math.round(ms / 1000)} s.${diagnostics?.length ? ` Attempts: ${diagnostics.join(' | ')}` : ''}`);
    this.name = 'TimeoutError';
    this.hint = 'Run Connection Diagnostics to see which transport works. Make sure a signed-in tab of this environment is open and not frozen (click it once), then retry.';
  }
}

/** Parse a Dataverse error body ({ error: { code, message } }) into a DataverseError. */
export function toDataverseError(status: number, statusText: string, bodyText: string | undefined, url: string): DataverseError {
  let code: string | undefined;
  let message = statusText || `HTTP ${status}`;
  let details: unknown;
  if (bodyText) {
    try {
      const parsed = JSON.parse(bodyText);
      const err = parsed?.error ?? parsed;
      code = err?.code;
      message = err?.message || message;
      details = parsed;
    } catch {
      if (bodyText.length < 500) message = bodyText.trim() || message;
    }
  }
  let hint: string | undefined;
  if (status === 401) {
    hint = 'The Dataverse session is missing or expired. Open or refresh a tab of this environment and sign in, or sign in with Microsoft Entra in Settings → Environments.';
  } else if (status === 403) {
    hint = 'The identity used for this request lacks the required privilege. Check security roles, field security profiles and (when impersonating) the target user’s access.';
  } else if (status === 429) {
    hint = 'Dataverse service protection limits were hit. PPSC retries automatically using Retry-After; reduce request volume if this persists.';
  } else if (status === 404) {
    hint = 'The resource does not exist or is not visible to this identity.';
  } else if (status === 412) {
    hint = 'Concurrency conflict: the record was changed by someone else since it was loaded (ETag mismatch). Reload the record, re-apply your changes and submit again.';
  }
  if (/prvBypassCustomBusinessLogic|BypassBusinessLogicExecution|BypassCustomBusinessLogic/i.test(message)) {
    hint = 'Suppressing custom business logic requires the prvBypassCustomBusinessLogic privilege ("Bypass custom business logic") on the calling identity (the impersonated user when impersonating). This is NOT the Delegate / prvActOnBehalfOfAnotherUser privilege. Ask an administrator to grant it, or retry with suppression disabled.';
  }
  return new DataverseError(message, { status, code, url, details, hint });
}

export function describeError(e: unknown): { title: string; message: string; hint?: string; status?: number } {
  if (e instanceof DataverseError) return { title: `HTTP ${e.status}${e.code ? ` · ${e.code}` : ''}`, message: e.message, hint: e.hint, status: e.status };
  if (e instanceof Error) return { title: e.name === 'Error' ? 'Error' : e.name, message: e.message, hint: (e as { hint?: string }).hint };
  return { title: 'Error', message: String(e) };
}
