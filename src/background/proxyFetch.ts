import type { TransportRequest } from '../shared/types/dataverse';

/**
 * Executes one HTTP request. Self-contained on purpose: it is injected into a
 * CRM tab's ISOLATED content-script world via chrome.scripting.executeScript,
 * where fetch() is same-origin with the org and carries the user's own session
 * cookies (credentials: 'include'). Page scripts cannot observe this world.
 * The same function is also used directly by the service worker for the
 * direct and Entra-token fallbacks.
 */
export async function proxyFetch(req: TransportRequest): Promise<any> {
  const g = globalThis as any;
  g.__ppscAborts = g.__ppscAborts || {};
  const ctrl = new AbortController();
  g.__ppscAborts[req.requestId] = ctrl;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, req.timeoutMs);
  const start = performance.now();
  try {
    let body: any;
    if (req.bodyBase64) {
      const bin = atob(req.bodyBase64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      body = arr;
    } else body = req.bodyText;
    const res = await fetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.method === 'GET' ? undefined : body,
      credentials: req.omitCredentials ? 'omit' : 'include',
      signal: ctrl.signal,
      cache: 'no-store',
      redirect: 'follow',
    });
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k] = v;
    });
    let bodyText: string | undefined;
    let bodyBase64: string | undefined;
    if (req.binaryResponse && res.ok) {
      const bytes = new Uint8Array(await res.arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      bodyBase64 = btoa(s);
    } else {
      bodyText = await res.text();
    }
    // A redirect to the Microsoft login page means the session is gone.
    if (res.redirected && /login\.microsoftonline\.com|login\.windows\.net/i.test(res.url)) {
      return { status: 401, statusText: 'Session expired', headers, bodyText: JSON.stringify({ error: { code: 'PPSC_SESSION_EXPIRED', message: 'The Dataverse session redirected to sign-in.' } }), durationMs: performance.now() - start };
    }
    return { status: res.status, statusText: res.statusText, headers, bodyText, bodyBase64, durationMs: performance.now() - start };
  } catch (e: any) {
    const aborted = !timedOut && e && e.name === 'AbortError';
    return {
      status: 0,
      statusText: '',
      headers: {},
      durationMs: performance.now() - start,
      networkError: timedOut || aborted ? undefined : String(e && e.message ? e.message : e),
      aborted,
      timedOut,
    };
  } finally {
    clearTimeout(timer);
    delete g.__ppscAborts[req.requestId];
  }
}

export function abortInWorld(requestId: string): boolean {
  const g = globalThis as any;
  const c = g.__ppscAborts && g.__ppscAborts[requestId];
  if (c) {
    c.abort();
    return true;
  }
  return false;
}
