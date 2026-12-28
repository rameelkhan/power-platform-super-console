import { StorageKeys, StorageService } from '../shared/storage/StorageService';
import { DEFAULT_PUBLIC_CLIENT_ID, parseConnectionString, type ConnectionKind } from '../shared/services/connection/ConnectionString';

/**
 * Temporary connections for Power Pages Site Transfer and Data Migrator.
 *
 * A connection authenticates against Microsoft Entra ID with its OWN token, entirely inside the service worker:
 *   - client id + secret  → client-credentials grant (service principal / application user)
 *   - user name + password → password grant when the account allows it; when it does not (MFA, conditional access,
 *                            federation, consent) it falls back to the device-code flow, which supports any
 *                            sign-in policy the account has, including MFA
 *   - user name only       → device-code flow (the recommended way)
 *
 * Microsoft can refuse the first two for a request that comes from a browser extension (AADSTS9002326). The password sign-in
 * then continues with the device code; the client secret has no user to sign in, so its error says what to use instead.
 *
 * Isolation guarantees:
 *   - No cookie is read or written: the browser's own Dataverse / Microsoft sessions are never used or changed.
 *     (The device-code page is opened by the user, ideally in a private window, and is not touched by the extension.)
 *   - Tokens live only in chrome.storage.session (memory, trusted contexts), and are dropped when the tool tab closes,
 *     when the page asks for it (deployment finished, Disconnect), when the extension reloads and when the browser closes.
 *   - The password / secret is never written to local storage and never logged.
 */

export interface TempConnectionState {
  id: string;
  url: string;
  kind: ConnectionKind;
  /** connected = a token is held; pending = waiting for the user to finish the device-code sign-in. */
  status: 'connected' | 'pending';
  account?: string;
  deviceCode?: { userCode: string; verificationUri: string; expiresAt: number; intervalSec: number; message?: string };
  /** Set when the password grant was refused and the flow switched to device code, with the reason. */
  fellBackBecause?: string;
}

interface Record_ {
  id: string;
  url: string;
  kind: ConnectionKind;
  authority: string;
  tenant: string;
  clientId: string;
  /** Kept in memory only, for client-credentials renewal. */
  clientSecret?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  account?: string;
  ownerTabId?: number;
  pending?: { deviceCode: string; userCode: string; verificationUri: string; expiresAt: number; intervalSec: number; message?: string; scope: string };
  fellBackBecause?: string;
}

type Store = Record<string, Record_>;
const load = () => StorageService.get<Store>(StorageKeys.tempConnections, {}, 'session');
const save = (s: Store) => StorageService.set(StorageKeys.tempConnections, s, 'session');

const newId = () => `tmp-${crypto.randomUUID()}`;

function decodeClaim(jwt: string | undefined, claim: string): string | undefined {
  if (!jwt) return undefined;
  try {
    const p = JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return p[claim];
  } catch {
    return undefined;
  }
}

/** The sign-in authority and tenant for an org, read from its own 401 challenge (works for every cloud). */
export async function discoverAuthority(orgUrl: string, f: typeof fetch = fetch): Promise<{ authority: string; tenant?: string }> {
  const fallback = /\.dynamics\.cn$/i.test(new URL(orgUrl).host) ? 'https://login.chinacloudapi.cn' : /microsoftdynamics\.us$|appsplatform\.us$/i.test(new URL(orgUrl).host) ? 'https://login.microsoftonline.us' : 'https://login.microsoftonline.com';
  try {
    const r = await f(`${orgUrl}/api/data/v9.2/`, { method: 'GET', headers: { Accept: 'application/json' }, credentials: 'omit', cache: 'no-store' });
    const h = r.headers.get('www-authenticate') ?? '';
    const m = /authorization_uri="?([^",\s]+)/i.exec(h) ?? /authority="?([^",\s]+)/i.exec(h);
    if (m) {
      const u = new URL(m[1]);
      const tenant = u.pathname.split('/').filter(Boolean)[0];
      return { authority: `${u.protocol}//${u.host}`, tenant };
    }
  } catch {
    /* fall through */
  }
  return { authority: fallback };
}

async function tokenRequest(authority: string, tenant: string, params: Record<string, string>, f: typeof fetch = fetch): Promise<any> {
  const res = await f(`${authority}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error((json.error_description as string | undefined)?.split('\r\n')[0] || json.error || `Token endpoint returned ${res.status}`) as Error & { code?: string; aadsts?: string };
    err.code = json.error;
    err.aadsts = /AADSTS(\d+)/.exec(json.error_description ?? '')?.[1];
    throw err;
  }
  return json;
}

/** Password-grant failures that mean "this account must sign in interactively", not "wrong password". */
export function needsInteractive(e: { code?: string; aadsts?: string }): boolean {
  const interactive = ['50076', '50079', '50158', '53003', '65001', '50072', '50074', '53000', '53001', '53002', '70044', '50097', '50131', '7000218', '50011', '90010', '9002326'];
  if (e.aadsts && interactive.includes(e.aadsts)) return true;
  return e.code === 'interaction_required' || e.code === 'consent_required' || e.code === 'unauthorized_client';
}

const delegatedScope = (url: string) => `${url}/user_impersonation offline_access openid profile`;

function toState(r: Record_): TempConnectionState {
  return {
    id: r.id,
    url: r.url,
    kind: r.kind,
    status: r.accessToken ? 'connected' : 'pending',
    account: r.account,
    deviceCode: r.pending ? { userCode: r.pending.userCode, verificationUri: r.pending.verificationUri, expiresAt: r.pending.expiresAt, intervalSec: r.pending.intervalSec, message: r.pending.message } : undefined,
    fellBackBecause: r.fellBackBecause,
  };
}

async function startDeviceCode(r: Record_, loginHint?: string, f: typeof fetch = fetch): Promise<void> {
  const scope = delegatedScope(r.url);
  const res = await f(`${r.authority}/${encodeURIComponent(r.tenant)}/oauth2/v2.0/devicecode`, {
    method: 'POST',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: r.clientId, scope, ...(loginHint ? { login_hint: loginHint } : {}) }).toString(),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error_description?.split('\r\n')[0] || j.error || `Device sign-in could not start (${res.status}).`);
  r.pending = {
    deviceCode: j.device_code,
    userCode: j.user_code,
    verificationUri: j.verification_uri || 'https://microsoft.com/devicelogin',
    expiresAt: Date.now() + (Number(j.expires_in) || 900) * 1000,
    intervalSec: Number(j.interval) || 5,
    message: j.message,
    scope,
  };
}

function applyToken(r: Record_, tok: any) {
  r.accessToken = tok.access_token;
  r.refreshToken = tok.refresh_token ?? r.refreshToken;
  r.expiresAt = Date.now() + (Number(tok.expires_in) || 3600) * 1000;
  r.account = decodeClaim(tok.id_token, 'preferred_username') ?? decodeClaim(tok.access_token, 'upn') ?? decodeClaim(tok.access_token, 'unique_name') ?? decodeClaim(tok.access_token, 'appid') ?? r.account;
  r.pending = undefined;
}

export const TempAuth = {
  /** Start a connection from a connection string. `interactive: true` skips the password grant (use for MFA accounts). */
  async start(connectionString: string, opts: { ownerTabId?: number; interactive?: boolean } = {}, f: typeof fetch = fetch): Promise<TempConnectionState> {
    const c = parseConnectionString(connectionString);
    const disc = await discoverAuthority(c.url, f);
    const tenant = c.tenantId ?? disc.tenant ?? 'organizations';
    const r: Record_ = { id: newId(), url: c.url, kind: c.kind, authority: disc.authority, tenant, clientId: c.clientId!, ownerTabId: opts.ownerTabId, account: c.username };

    if (c.kind === 'client-secret') {
      try {
        applyToken(r, await tokenRequest(r.authority, tenant, { grant_type: 'client_credentials', client_id: c.clientId!, client_secret: c.clientSecret!, scope: `${c.url}/.default` }, f));
      } catch (e) {
        if ((e as { aadsts?: string }).aadsts !== '9002326') throw e;
        throw new Error(`Microsoft does not accept a client secret from this copy of the extension. Sign in with a user name only instead: AuthType=OAuth;Url=${c.url};Username=user@contoso.com (${(e as Error).message})`);
      }
      r.clientSecret = c.clientSecret;
      r.account = `application ${c.clientId}`;
    } else if (c.kind === 'user-password' && !opts.interactive) {
      try {
        applyToken(r, await tokenRequest(r.authority, tenant, { grant_type: 'password', client_id: c.clientId!, username: c.username!, password: c.password!, scope: delegatedScope(c.url) }, f));
      } catch (e) {
        if (!needsInteractive(e as { code?: string; aadsts?: string })) throw e;
        r.fellBackBecause = `${(e as Error).message} Sign in with the code below instead — this supports MFA and any policy on the account.`;
        await startDeviceCode(r, c.username, f);
      }
    } else {
      await startDeviceCode(r, c.username, f);
    }
    const s = await load();
    s[r.id] = r;
    await save(s);
    return toState(r);
  },

  /** Check a pending device-code sign-in once. The page calls this on the interval the service gave it. */
  async poll(id: string, f: typeof fetch = fetch): Promise<TempConnectionState> {
    const s = await load();
    const r = s[id];
    if (!r) throw new Error('This temporary connection no longer exists. Connect again.');
    if (r.accessToken || !r.pending) return toState(r);
    if (Date.now() > r.pending.expiresAt) {
      delete s[id];
      await save(s);
      throw new Error('The sign-in code expired. Connect again to get a new one.');
    }
    try {
      applyToken(r, await tokenRequest(r.authority, r.tenant, { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: r.clientId, device_code: r.pending.deviceCode }, f));
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'authorization_pending') return toState(r);
      if (code === 'slow_down') {
        r.pending.intervalSec += 5;
        await save(s);
        return toState(r);
      }
      delete s[id];
      await save(s);
      throw e;
    }
    await save(s);
    return toState(r);
  },

  async clear(id?: string): Promise<void> {
    if (!id) return save({});
    const s = await load();
    delete s[id];
    await save(s);
  },

  /** Drop every connection that belongs to a closed tool tab. */
  async clearForTab(tabId: number): Promise<void> {
    const s = await load();
    let changed = false;
    for (const [id, r] of Object.entries(s)) if (r.ownerTabId === tabId) { delete s[id]; changed = true; }
    if (changed) await save(s);
  },

  /** A valid bearer token for the connection (renewed when close to expiry). Never leaves the worker. */
  async token(id: string, f: typeof fetch = fetch): Promise<string | null> {
    const s = await load();
    const r = s[id];
    if (!r?.accessToken) return null;
    if ((r.expiresAt ?? 0) - 60_000 > Date.now()) return r.accessToken;
    try {
      if (r.kind === 'client-secret' && r.clientSecret) {
        applyToken(r, await tokenRequest(r.authority, r.tenant, { grant_type: 'client_credentials', client_id: r.clientId, client_secret: r.clientSecret, scope: `${r.url}/.default` }, f));
      } else if (r.refreshToken) {
        applyToken(r, await tokenRequest(r.authority, r.tenant, { grant_type: 'refresh_token', client_id: r.clientId, refresh_token: r.refreshToken, scope: delegatedScope(r.url) }, f));
      } else {
        delete s[id];
        await save(s);
        return null;
      }
      await save(s);
      return r.accessToken ?? null;
    } catch {
      delete s[id];
      await save(s);
      return null;
    }
  },

  async state(id: string): Promise<TempConnectionState | null> {
    const r = (await load())[id];
    return r ? toState(r) : null;
  },
};

export { DEFAULT_PUBLIC_CLIENT_ID };
