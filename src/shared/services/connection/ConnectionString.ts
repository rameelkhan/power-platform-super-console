import { isDataverseUrl, normalizeOrigin } from '../../utils/url';

/**
 * Dataverse connection strings (the format used by the Power Platform / XrmToolBox tooling), parsed for the
 * temporary-connection feature shared by Power Pages Site Transfer and Data Migrator.
 *
 *   AuthType=ClientSecret;Url=https://org.crm.dynamics.com;ClientId=<guid>;ClientSecret=<secret>[;TenantId=<guid>]
 *   AuthType=OAuth;Url=https://org.crm.dynamics.com;Username=user@contoso.com;Password=<pw>[;AppId=<guid>]
 *   AuthType=OAuth;Url=https://org.crm.dynamics.com;Username=user@contoso.com          (password-less → interactive sign-in)
 *
 * Pure: no network, no storage. Secrets never appear in error messages or in `describeConnection`.
 */

export type ConnectionKind = 'client-secret' | 'user-password' | 'interactive';

export interface ParsedConnection {
  kind: ConnectionKind;
  url: string;
  clientId?: string;
  clientSecret?: string;
  tenantId?: string;
  username?: string;
  password?: string;
}

/** Microsoft's published public client for Dataverse sample code; used for user sign-in when no AppId is given. */
export const DEFAULT_PUBLIC_CLIENT_ID = '51f81489-12ee-4a9e-aaae-a2591f45987d';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Split "a=b;c='d;e'" into key/value pairs, honouring single and double quotes. */
export function splitConnectionString(input: string): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  const s = input.trim();
  while (i < s.length) {
    while (i < s.length && (s[i] === ';' || /\s/.test(s[i]))) i++;
    const eq = s.indexOf('=', i);
    if (eq < 0) break;
    const key = s.slice(i, eq).trim().toLowerCase();
    i = eq + 1;
    while (i < s.length && s[i] === ' ') i++;
    let value = '';
    const q = s[i];
    if (q === '"' || q === "'") {
      i++;
      for (; i < s.length; i++) {
        if (s[i] === q) {
          if (s[i + 1] === q) { value += q; i++; continue; } // doubled quote = literal quote
          i++;
          break;
        }
        value += s[i];
      }
      while (i < s.length && s[i] !== ';') i++;
    } else {
      const end = s.indexOf(';', i);
      value = s.slice(i, end < 0 ? s.length : end).trim();
      i = end < 0 ? s.length : end;
    }
    if (key) out[key] = value;
  }
  return out;
}

const pick = (m: Record<string, string>, ...keys: string[]) => {
  for (const k of keys) if (m[k]) return m[k];
  return undefined;
};

export function parseConnectionString(input: string): ParsedConnection {
  if (!input.trim()) throw new Error('Enter a connection string.');
  const m = splitConnectionString(input);
  const rawUrl = pick(m, 'url', 'server', 'serviceuri', 'service uri', 'organizationserviceuri');
  if (!rawUrl) throw new Error('The connection string needs a Url=https://yourorg.crm.dynamics.com part.');
  let url: string;
  try {
    url = normalizeOrigin(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
  } catch {
    throw new Error('The Url in the connection string is not a valid address.');
  }
  if (!isDataverseUrl(url)) throw new Error('The Url must be a Dataverse environment such as https://contoso.crm.dynamics.com.');

  const authType = (pick(m, 'authtype') ?? '').toLowerCase();
  const clientId = pick(m, 'clientid', 'appid', 'applicationid');
  const clientSecret = pick(m, 'clientsecret', 'secret');
  const tenantId = pick(m, 'tenantid', 'tenant', 'authority');
  const username = pick(m, 'username', 'user id', 'userid', 'user');
  const password = pick(m, 'password');
  if (clientId && !GUID.test(clientId)) throw new Error('ClientId / AppId must be a GUID.');
  if (tenantId && !GUID.test(tenantId) && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(tenantId)) throw new Error('TenantId must be a GUID or a tenant domain such as contoso.onmicrosoft.com.');

  if (authType === 'clientsecret' || (!authType && clientSecret && !username)) {
    if (!clientId) throw new Error('AuthType=ClientSecret needs ClientId=<application id>.');
    if (!clientSecret) throw new Error('AuthType=ClientSecret needs ClientSecret=<secret>.');
    return { kind: 'client-secret', url, clientId, clientSecret, tenantId };
  }
  if (authType && !['oauth', 'office365', 'ad', ''].includes(authType)) {
    throw new Error(`AuthType=${pick(m, 'authtype')} is not supported. Use ClientSecret (client id + secret) or OAuth (user name + password / interactive).`);
  }
  if (!username) throw new Error('Add Username=<user@domain> for user sign-in, or use AuthType=ClientSecret with ClientId and ClientSecret.');
  return { kind: password ? 'user-password' : 'interactive', url, username, password, clientId: clientId ?? DEFAULT_PUBLIC_CLIENT_ID, tenantId };
}

/** Safe-to-display summary (never contains the password or the secret). */
export function describeConnection(c: ParsedConnection): string {
  switch (c.kind) {
    case 'client-secret': return `Application ${c.clientId} (client secret)`;
    case 'user-password': return `${c.username} (user name and password)`;
    case 'interactive': return `${c.username} (interactive sign-in)`;
  }
}

/** Build a connection string from the form fields (so users do not have to hand-write one). */
export function buildConnectionString(f: { kind: ConnectionKind; url: string; username?: string; password?: string; clientId?: string; clientSecret?: string; tenantId?: string }): string {
  const q = (v: string) => (/[;"'\s]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const parts = [f.kind === 'client-secret' ? 'AuthType=ClientSecret' : 'AuthType=OAuth', `Url=${f.url.trim()}`];
  if (f.kind === 'client-secret') parts.push(`ClientId=${f.clientId ?? ''}`, `ClientSecret=${q(f.clientSecret ?? '')}`);
  else {
    parts.push(`Username=${f.username ?? ''}`);
    if (f.kind === 'user-password' && f.password) parts.push(`Password=${q(f.password)}`);
    if (f.clientId) parts.push(`AppId=${f.clientId}`);
  }
  if (f.tenantId) parts.push(`TenantId=${f.tenantId}`);
  return parts.join(';');
}
