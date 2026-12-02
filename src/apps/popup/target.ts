/** Where the popup UI runs (action popup vs detached resizable window) and which CRM tab it targets. */
import { isDataverseUrl } from '../../shared/utils/url';

const params = new URLSearchParams(location.search);
export const IS_DETACHED = params.get('detached') === '1';

const CRM_PATTERNS = ['https://*.dynamics.com/*', 'https://*.dynamics.cn/*', 'https://*.microsoftdynamics.us/*', 'https://*.appsplatform.us/*'];

/** Most recently used Dataverse tab in any window. */
async function lastCrmTab(): Promise<chrome.tabs.Tab | undefined> {
  const tabs = await chrome.tabs.query({ url: CRM_PATTERNS });
  return tabs.filter((t) => t.url && isDataverseUrl(t.url) && !t.discarded).sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
}

/**
 * The CRM tab the popup works against.
 * - Active tab when it is a Dataverse page.
 * - Otherwise (e.g. the PPSC console or a non-CRM site is active, or the user is
 *   in the detached window) the most recently used Dataverse tab, so record
 *   tools stay usable instead of greying out.
 */
export async function resolveTargetTabId(): Promise<number | undefined> {
  let active: chrome.tabs.Tab | undefined;
  try {
    if (IS_DETACHED) {
      const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
      [active] = await chrome.tabs.query({ active: true, windowId: win.id });
    } else {
      [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    }
  } catch {
    /* ignore */
  }
  if (active?.url && isDataverseUrl(active.url)) return active.id;
  const recent = await lastCrmTab().catch(() => undefined);
  if (recent?.id !== undefined) return recent.id;
  const fromUrl = Number(params.get('tabId'));
  if (Number.isFinite(fromUrl) && fromUrl > 0) return fromUrl;
  return active?.id;
}
