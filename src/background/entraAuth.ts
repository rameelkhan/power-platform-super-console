import { StorageKeys, StorageService } from '../shared/storage/StorageService';
import type { DataverseEnvironment } from '../shared/types/environment';
import { base64UrlEncode } from '../shared/utils/encoding';

/**
 * Optional Microsoft Entra ID sign-in (OAuth 2.0 auth code + PKCE) through
 * chrome.identity.launchWebAuthFlow. Requires a public-client app registration
 * with the SPA redirect URI returned by chrome.identity.getRedirectURL('ppsc')
 * and the Dynamics CRM user_impersonation delegated permission.
 *
 * Tokens are kept ONLY in chrome.storage.session (memory, trusted contexts)
 * and are only ever read here in the service worker.
 */
interface TokenRecord {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  account?: string;
  tenant: string;
  clientId: string;
}

type TokenMap = Record<string, TokenRecord>;

async function tokens(): Promise<TokenMap> {
  return StorageService.get<TokenMap>(StorageKeys.authTokens, {}, 'session');
}

async function saveTokens(m: TokenMap) {
  await StorageService.set(StorageKeys.authTokens, m, 'session');
}

function randomString(bytes = 32): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return base64UrlEncode(a);
}

async function sha256(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}

function decodeJwtClaim(jwt: string | undefined, claim: string): string | undefined {
  if (!jwt) return undefined;
  try {
    const payload = JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload[claim];
  } catch {
    return undefined;
  }
}

async function tokenRequest(tenant: string, params: Record<string, string>): Promise<any> {
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error_description || json.error || `Token endpoint returned ${res.status}`);
  return json;
}

export async function entraSignIn(env: DataverseEnvironment): Promise<{ signedIn: boolean; account?: string; expiresAt?: string }> {
  if (!env.entraClientId) throw new Error('Configure an Entra application (client) ID for this environment first.');
  const tenant = env.entraTenantId || 'organizations';
  const redirectUri = chrome.identity.getRedirectURL('ppsc');
  const verifier = randomString(48);
  const challenge = base64UrlEncode(await sha256(verifier));
  const state = randomString(16);
  const scope = `${env.url}/user_impersonation offline_access openid profile`;
  const authUrl =
    `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize?` +
    new URLSearchParams({
      client_id: env.entraClientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
      prompt: 'select_account',
    }).toString();
  const result = await chrome.identity.launchWebAuthFlow({ url: authUrl, interactive: true });
  if (!result) throw new Error('Sign-in was cancelled.');
  const params = new URL(result).searchParams;
  if (params.get('error')) throw new Error(params.get('error_description') || params.get('error') || 'Sign-in failed');
  if (params.get('state') !== state) throw new Error('Sign-in state mismatch — aborted for safety.');
  const code = params.get('code');
  if (!code) throw new Error('No authorization code returned.');
  const tok = await tokenRequest(tenant, {
    client_id: env.entraClientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    scope,
  });
  const record: TokenRecord = {
    accessToken: tok.access_token,
    refreshToken: tok.refresh_token,
    expiresAt: Date.now() + (Number(tok.expires_in) || 3600) * 1000,
    account: decodeJwtClaim(tok.id_token, 'preferred_username'),
    tenant,
    clientId: env.entraClientId,
  };
  const m = await tokens();
  m[env.id] = record;
  await saveTokens(m);
  return { signedIn: true, account: record.account, expiresAt: new Date(record.expiresAt).toISOString() };
}

export async function entraSignOut(envId: string) {
  const m = await tokens();
  delete m[envId];
  await saveTokens(m);
  return { signedIn: false };
}

export async function entraStatus(envId: string) {
  const t = (await tokens())[envId];
  return t ? { signedIn: t.expiresAt > Date.now() || !!t.refreshToken, account: t.account, expiresAt: new Date(t.expiresAt).toISOString() } : { signedIn: false };
}

/** Returns a valid access token for the environment, refreshing if needed. Never leaves the worker. */
export async function getAccessToken(env: { id: string; url: string }): Promise<string | null> {
  const m = await tokens();
  const t = m[env.id];
  if (!t) return null;
  if (t.expiresAt - 60_000 > Date.now()) return t.accessToken;
  if (!t.refreshToken) return null;
  try {
    const tok = await tokenRequest(t.tenant, {
      client_id: t.clientId,
      grant_type: 'refresh_token',
      refresh_token: t.refreshToken,
      scope: `${env.url}/user_impersonation offline_access openid profile`,
    });
    m[env.id] = { ...t, accessToken: tok.access_token, refreshToken: tok.refresh_token ?? t.refreshToken, expiresAt: Date.now() + (Number(tok.expires_in) || 3600) * 1000 };
    await saveTokens(m);
    return m[env.id].accessToken;
  } catch {
    delete m[env.id];
    await saveTokens(m);
    return null;
  }
}
