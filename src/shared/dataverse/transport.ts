import type { TransportRequest, TransportResponse } from '../types/dataverse';
import type { BackgroundMessage, MessageResult } from '../types/messages';

export interface TransportOptions {
  preferTabId?: number;
  authStrategy: 'browser-session' | 'entra-pkce' | 'temp-connection';
  envId: string;
}

/** How a request physically reaches Dataverse. Swappable for tests. */
export interface DataverseTransport {
  send(envUrl: string, req: TransportRequest, opts: TransportOptions): Promise<TransportResponse>;
  abort(requestId: string): Promise<void>;
}

export async function sendBackground<T>(message: BackgroundMessage): Promise<T> {
  const res = (await chrome.runtime.sendMessage(message)) as MessageResult<T> | undefined;
  if (!res) throw new Error('No response from the PPSC service worker.');
  if (!res.ok) throw new Error(res.error ?? 'Unknown background error');
  return res.data as T;
}

/**
 * Default transport: hands the request to the service worker, which executes it
 * inside a signed-in CRM tab of the same origin (so the user's own Dataverse
 * session and permissions are used), or with an Entra token when configured.
 * Tokens never leave the service worker.
 */
export class ChromeRuntimeTransport implements DataverseTransport {
  send(envUrl: string, request: TransportRequest, opts: TransportOptions): Promise<TransportResponse> {
    return sendBackground<TransportResponse>({
      type: 'dv.fetch',
      envUrl,
      request,
      preferTabId: opts.preferTabId,
      authStrategy: opts.authStrategy,
      envId: opts.envId,
    });
  }

  async abort(requestId: string): Promise<void> {
    try {
      await sendBackground({ type: 'dv.abort', requestId });
    } catch {
      /* best effort */
    }
  }
}
