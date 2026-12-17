import { normalizeGuid } from './guid';

/** Org hosts: <org>.crm[N].dynamics.com and sovereign-cloud equivalents (one label before .crm). */
const CRM_HOST_RE = /^[a-z0-9][a-z0-9-]*\.crm\d*\.(dynamics\.com|dynamics\.cn|microsoftdynamics\.us|appsplatform\.us|microsoftdynamics\.de)$/i;

/** Hosts PPSC must never treat as an org even though they match the shape. */
const NON_DATAVERSE_HOSTS = [/^globaldisco\./i, /^disco\./i];

export function normalizeOrigin(input: string): string {
  const trimmed = input.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const u = new URL(withScheme);
  return `${u.protocol}//${u.host}`.toLowerCase();
}

export function isDataverseHost(host: string): boolean {
  if (NON_DATAVERSE_HOSTS.some((re) => re.test(host))) return false;
  return CRM_HOST_RE.test(host);
}

export function isDataverseUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && isDataverseHost(u.hostname);
  } catch {
    return false;
  }
}

export interface ParsedCrmUrl {
  origin: string;
  appId?: string;
  pageType?: string;
  entityName?: string;
  recordId?: string;
  viewId?: string;
  formId?: string;
}

/** Parse the UCI main.aspx URL (also handles /apps/<name> style URLs). */
export function parseCrmUrl(url: string): ParsedCrmUrl | null {
  try {
    const u = new URL(url);
    const p = u.searchParams;
    const fromHash = new URLSearchParams(u.hash.replace(/^#/, ''));
    const get = (k: string) => p.get(k) ?? fromHash.get(k) ?? undefined;
    return {
      origin: `${u.protocol}//${u.host}`.toLowerCase(),
      appId: normalizeGuid(get('appid')) || undefined,
      pageType: get('pagetype'),
      entityName: get('etn'),
      recordId: normalizeGuid(get('id')) || undefined,
      viewId: normalizeGuid(get('viewid')) || undefined,
      formId: normalizeGuid(get('formid')) || undefined,
    };
  } catch {
    return null;
  }
}

/** Guess an environment type from its host name (user can always override). */
export function guessEnvironmentType(origin: string): 'DEV' | 'TEST' | 'UAT' | 'STG' | 'PROD' | 'OTHER' {
  const host = origin.replace(/^https?:\/\//, '').split('.')[0].toLowerCase();
  if (/(^|[-_])(dev|develop|development|sandbox|sbx)/.test(host)) return 'DEV';
  if (/(^|[-_])(uat)/.test(host)) return 'UAT';
  if (/(preprod|staging|stage|stg)/.test(host)) return 'STG';
  if (/(^|[-_])(test|tst|qa|sit)/.test(host)) return 'TEST';
  if (/(prod|prd)/.test(host) || /(^|[-_])live/.test(host)) return 'PROD';
  return 'OTHER';
}

export function webApiRoot(origin: string, apiVersion: string): string {
  return `${normalizeOrigin(origin)}/api/data/${apiVersion}/`;
}

/** True when `url` targets the Dataverse Web API of `origin` (impersonation eligibility). */
export function isWebApiUrlFor(url: string, origin: string): boolean {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`.toLowerCase() === normalizeOrigin(origin) && /^\/api\/data\/v\d+\.\d+\//i.test(u.pathname + '/');
  } catch {
    return false;
  }
}

export function recordUrl(origin: string, entityName: string, id: string, appId?: string): string {
  const q = new URLSearchParams();
  if (appId) q.set('appid', appId);
  q.set('pagetype', 'entityrecord');
  q.set('etn', entityName);
  q.set('id', normalizeGuid(id));
  return `${normalizeOrigin(origin)}/main.aspx?${q.toString()}`;
}

export function listUrl(origin: string, entityName: string, appId?: string, viewId?: string, viewType: 1039 | 4230 = 1039): string {
  const q = new URLSearchParams();
  if (appId) q.set('appid', appId);
  q.set('pagetype', 'entitylist');
  q.set('etn', entityName);
  if (viewId) {
    q.set('viewid', viewId);
    q.set('viewType', String(viewType));
  }
  return `${normalizeOrigin(origin)}/main.aspx?${q.toString()}`;
}

/** Strip query-string values from a path for the local operation log. */
export function redactPath(pathOrUrl: string): string {
  const [base, query] = pathOrUrl.split('?');
  if (!query) return base;
  const keys = query.split('&').map((kv) => kv.split('=')[0]).filter(Boolean);
  return `${base}?${keys.map((k) => `${k}=…`).join('&')}`;
}

/** The PPSC user guide. */
export const HELP_GUIDE_URL = 'https://rameelkhan.hashnode.dev/ppsc-user-guide';
