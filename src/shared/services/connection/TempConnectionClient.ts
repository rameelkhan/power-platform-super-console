import { sendBackground } from '../../dataverse/transport';
import type { DataverseEnvironment } from '../../types/environment';
import { buildEnvironment } from '../EnvironmentService';
import { parseConnectionString } from './ConnectionString';

/** Page-side handle for a temporary connection held by the service worker (see background/tempAuth.ts). */
export interface TempConnectionState {
  id: string;
  url: string;
  kind: 'client-secret' | 'user-password' | 'interactive';
  status: 'connected' | 'pending';
  account?: string;
  deviceCode?: { userCode: string; verificationUri: string; expiresAt: number; intervalSec: number; message?: string };
  fellBackBecause?: string;
}

async function ownerTabId(): Promise<number | undefined> {
  try {
    return (await chrome.tabs.getCurrent())?.id;
  } catch {
    return undefined;
  }
}

/** The environment object that routes every request through the temporary connection. Not saved anywhere. */
export function tempEnvironment(state: TempConnectionState, name?: string): DataverseEnvironment {
  const base = buildEnvironment({ url: state.url, name: name ?? `${state.account ?? 'temporary'} (temporary)`, authStrategy: 'browser-session' });
  return { ...base, authStrategy: 'temp-connection', tempConnectionId: state.id, showBanner: false };
}

export const TempConnectionClient = {
  /** Parses locally first so a malformed string fails before anything is sent. */
  start(connectionString: string, opts: { interactive?: boolean } = {}): Promise<TempConnectionState> {
    parseConnectionString(connectionString);
    return ownerTabId().then((tab) => sendBackground<TempConnectionState>({ type: 'conn.start', connectionString, interactive: opts.interactive, ownerTabId: tab }));
  },
  poll: (id: string) => sendBackground<TempConnectionState>({ type: 'conn.poll', id }),
  clear: (id?: string) => sendBackground<boolean>({ type: 'conn.clear', id }).catch(() => false),
};
