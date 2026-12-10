/**
 * PPSC is a Manifest V3 extension built on the `chrome.*` APIs that every
 * Chromium-based browser implements: Google Chrome, Microsoft Edge, Brave,
 * Opera, Vivaldi, Arc… It is NOT compatible with Firefox/Safari (different
 * background model and no MAIN-world script injection API parity).
 * This only changes user-facing wording and internal-page URLs.
 */
export interface BrowserInfo { name: string; scheme: string; extensionsUrl: string; shortcutsUrl: string; memorySaver: string }

export function detectBrowser(ua: string = typeof navigator !== 'undefined' ? navigator.userAgent : '', brands: string[] = ((typeof navigator !== 'undefined' && (navigator as any).userAgentData?.brands) || []).map((b: { brand: string }) => b.brand)): BrowserInfo {
  const has = (s: string) => brands.some((b) => b.toLowerCase().includes(s)) || ua.includes(s);
  const mk = (name: string, scheme: string, memorySaver: string): BrowserInfo => ({ name, scheme, extensionsUrl: `${scheme}://extensions`, shortcutsUrl: `${scheme}://extensions/shortcuts`, memorySaver });
  if (/Edg\//.test(ua) || brands.some((b) => /edge/i.test(b))) return mk('Microsoft Edge', 'edge', 'Sleeping tabs / Efficiency mode');
  if (/OPR\//.test(ua) || has('Opera')) return mk('Opera', 'opera', 'tab snoozing');
  if (/Vivaldi/.test(ua)) return mk('Vivaldi', 'vivaldi', 'tab hibernation');
  if (has('Brave') || (typeof navigator !== 'undefined' && (navigator as any).brave)) return mk('Brave', 'brave', 'Memory Saver');
  return mk('Chrome', 'chrome', 'Memory Saver / Energy Saver');
}

export const BROWSER = detectBrowser();
