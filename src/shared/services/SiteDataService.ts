import { sendBackground } from '../dataverse/transport';
import { normalizeOrigin, isDataverseUrl } from '../utils/url';

export type SiteDataType = 'cookies' | 'cacheStorage' | 'serviceWorkers' | 'indexedDB' | 'localStorage' | 'httpCache';

export const SITE_DATA_TYPES: { key: SiteDataType; label: string; description: string; defaultOn: boolean }[] = [
  { key: 'cookies', label: 'Cookies', description: 'Signs you out of this environment (SSO usually signs you straight back in).', defaultOn: true },
  { key: 'cacheStorage', label: 'Cache storage', description: 'Unified Interface offline/app caches.', defaultOn: true },
  { key: 'indexedDB', label: 'IndexedDB', description: 'UCI metadata and form caches — clears stale customizations.', defaultOn: true },
  { key: 'serviceWorkers', label: 'Service workers', description: 'Cached app shell / scripts.', defaultOn: true },
  { key: 'localStorage', label: 'Local storage', description: 'Per-site settings and UI state.', defaultOn: false },
  { key: 'httpCache', label: 'HTTP cache (whole browser)', description: 'Chromium browsers cannot clear the HTTP cache for one site only — this clears it for ALL sites.', defaultOn: false },
];

export interface ClearSiteDataResult {
  origins: string[];
  cleared: SiteDataType[];
  reloadedTabs: number;
}

/** Validate and normalise the origins: only Dataverse org origins are accepted. */
export function validateOrigins(origins: string[]): string[] {
  const out = Array.from(new Set(origins.map((o) => normalizeOrigin(o))));
  const bad = out.filter((o) => !isDataverseUrl(o));
  if (bad.length) throw new Error(`Not a Dataverse environment: ${bad.join(', ')}`);
  if (!out.length) throw new Error('Select at least one environment.');
  return out;
}

export const SiteDataService = {
  clear(origins: string[], types: SiteDataType[], reloadTabs: boolean): Promise<ClearSiteDataResult> {
    const valid = validateOrigins(origins);
    if (!types.length) return Promise.reject(new Error('Select at least one data type.'));
    return sendBackground<ClearSiteDataResult>({ type: 'browsing.clear', origins: valid, types, reloadTabs });
  },
};
