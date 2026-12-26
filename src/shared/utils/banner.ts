import { ENVIRONMENT_TYPE_COLORS, type DataverseEnvironment, type EnvironmentType } from '../types/environment';
import { guessEnvironmentType, isDataverseHost, normalizeOrigin } from './url';

export interface BannerSettings {
  enabled: boolean;
  /** Where the strip is drawn. */
  position: 'top' | 'bottom';
  /** bar = full-width strip with text; line = thin coloured line plus a small label chip. */
  style: 'bar' | 'line';
}

export const DEFAULT_BANNER: BannerSettings = { enabled: true, position: 'top', style: 'line' };

/**
 * The banner's default style changed from the full bar to the thin line + label. Settings saved before that change
 * (flag `bannerStyleMigrated` not set) show the new default once; a style chosen afterwards is kept.
 */
export function migrateBannerStyle(banner: BannerSettings, migrated: boolean | undefined): BannerSettings {
  return migrated ? banner : { ...banner, style: 'line' };
}

export interface BannerModel { text: string; color: string; textColor: string; type: EnvironmentType; name: string }

/** Black or white, whichever reads better on the given #rrggbb background. */
export function readableTextColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16);
  const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L > 0.4 ? '#111827' : '#ffffff';
}

/** Black or white, always the one with the higher contrast (badges and the rail, where the text is small). */
export function contrastText(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16);
  const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return 1.05 / (L + 0.05) >= (L + 0.05) / 0.05 ? '#ffffff' : '#000000';
}

/**
 * What to show for an org origin. A saved environment wins (name / type /
 * colour the user may have changed); otherwise name, type and colour are
 * derived from the host name (dev / test / uat / stg / prod) automatically.
 * Returns null when the banner is switched off for this environment.
 */
export function bannerModel(origin: string, envs: DataverseEnvironment[], global: BannerSettings = DEFAULT_BANNER): BannerModel | null {
  if (!global.enabled) return null;
  const id = normalizeOrigin(origin);
  const env = envs.find((e) => e.id === id);
  if (env?.showBanner === false) return null;
  const type: EnvironmentType = env?.type ?? guessEnvironmentType(id);
  const name = env?.name || id.replace('https://', '').split('.')[0];
  const color = env?.color || ENVIRONMENT_TYPE_COLORS[type];
  const text = env?.bannerLabel?.trim() || `${type === 'OTHER' ? 'ENVIRONMENT' : type} · ${name}`;
  return { text, color, textColor: readableTextColor(color), type, name };
}

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Hosts of the Power Platform portals where the banner can also appear. */
export const PORTAL_HOSTS = [
  'make.powerapps.com', 'make.powerautomate.com', 'make.powerpages.microsoft.com', 'admin.powerplatform.microsoft.com',
  'make.preview.powerapps.com', 'make.preview.powerautomate.com', 'make.gov.powerapps.us', 'make.gov.powerautomate.us',
];
export const isPortalHost = (host: string) => PORTAL_HOSTS.includes(host.toLowerCase());

/** Environment GUID from a portal URL: /environments/<id>/…, /environments/environment/<id>/…, or /e/<id>/…. */
export function platformEnvIdFromPath(pathname: string): string | undefined {
  const seg = pathname.split('/').filter(Boolean);
  const i = seg.findIndex((x) => x.toLowerCase() === 'environments' || x.toLowerCase() === 'e');
  if (i < 0) return undefined;
  return seg.slice(i + 1, i + 4).find((x) => GUID_RE.test(x))?.toLowerCase();
}

/**
 * Banner for the page at `loc`: Dataverse org pages match by origin; portal pages
 * (maker, Power Automate, Power Pages, admin center) match by the environment GUID in the URL
 * against the saved environment's `powerPlatformEnvironmentId`. Unknown environments get no banner.
 */
export function bannerModelForLocation(loc: { hostname: string; origin: string; pathname: string }, envs: DataverseEnvironment[], global: BannerSettings = DEFAULT_BANNER): BannerModel | null {
  if (isDataverseHost(loc.hostname)) return bannerModel(loc.origin, envs, global);
  if (!isPortalHost(loc.hostname)) return null;
  const id = platformEnvIdFromPath(loc.pathname);
  const env = id ? envs.find((e) => e.powerPlatformEnvironmentId?.toLowerCase() === id) : undefined;
  return env ? bannerModel(env.url, envs, global) : null;
}
