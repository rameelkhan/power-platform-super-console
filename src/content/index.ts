/* PPSC content script — runs (isolated world) on Dataverse pages.
 * - Reports the page to the service worker (environment detection / badge)
 * - Watches SPA URL changes in the Unified Interface
 * - Shows small toasts and performs clipboard writes requested by commands
 * - Draws the environment banner and the PPSC rail
 * It never reads field values or tokens; Client API work is done on demand by the
 * service worker via chrome.scripting in the MAIN world.
 */
import type { ContentMessage } from '../shared/types/messages';
import { proxyFetch } from '../background/proxyFetch';
import { startEnvironmentBanner } from './environmentBanner';
import { startRail } from './rail';

import { isPortalHost } from '../shared/utils/banner';

// Power Platform portals (make.powerapps.com …) only get the environment banner; nothing else runs there.
if (isPortalHost(location.hostname)) {
  const portalInstance = {};
  (window as any).__ppscContentInstance = portalInstance;
  startEnvironmentBanner(() => (window as any).__ppscContentInstance === portalInstance);
} else {
let lastUrl = '';
// When re-injected after an extension update, only the newest instance answers.
const instance = {};
(window as any).__ppscContentInstance = instance;
const isCurrent = () => (window as any).__ppscContentInstance === instance;

function report() {
  if (location.href === lastUrl) return;
  lastUrl = location.href;
  chrome.runtime.sendMessage({ type: 'content.detected', url: location.href }).catch(() => undefined);
}

function toast(message: string, tone: 'info' | 'success' | 'error' = 'info') {
  const el = document.createElement('div');
  el.textContent = message;
  el.setAttribute('role', 'status');
  const colors = { info: '#6366f1', success: '#10b981', error: '#ef4444' };
  Object.assign(el.style, {
    position: 'fixed', right: '20px', bottom: '20px', zIndex: '2147483647', padding: '10px 14px', borderRadius: '8px',
    background: '#0f1629', color: '#e2e8f0', font: '13px "Segoe UI", sans-serif', boxShadow: '0 8px 24px rgba(0,0,0,.35)',
    borderLeft: `4px solid ${colors[tone]}`, maxWidth: '420px', transition: 'opacity .3s', opacity: '1',
  } as Partial<CSSStyleDeclaration>);
  document.body.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 2600);
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

chrome.runtime.onMessage.addListener((msg: ContentMessage, sender, sendResponse) => {
  // Only the PPSC service worker may ask this tab to perform requests.
  if (sender.id !== chrome.runtime.id || !isCurrent()) return false;
  if (msg.type === 'content.ping') {
    sendResponse('pong');
    return false;
  }
  if (msg.type === 'content.fetch') {
    // Same-origin fetch with the user's own Dataverse session (see proxyFetch).
    if (new URL(msg.request.url).origin !== location.origin) {
      sendResponse({ status: 0, statusText: '', headers: {}, durationMs: 0, networkError: 'Origin mismatch — refused.' });
      return false;
    }
    void proxyFetch(msg.request).then(sendResponse);
    return true;
  }
  if (msg.type === 'content.toast') {
    toast(msg.message, msg.tone);
    sendResponse(true);
  } else if (msg.type === 'content.copy') {
    void copy(msg.text).then((ok) => {
      toast(ok ? `PPSC: ${msg.label ?? 'Value'} copied — ${msg.text.length > 60 ? msg.text.slice(0, 60) + '…' : msg.text}` : 'PPSC: copy failed', ok ? 'success' : 'error');
      sendResponse(ok);
    });
    return true;
  }
  return false;
});

report();
startEnvironmentBanner(isCurrent);
const rail = window.top === window ? startRail(isCurrent) : null;
// Blur stays on across a reload of this tab, so a demo does not show values again by surprise.
try {
  if (sessionStorage.getItem('ppsc.blur')) void chrome.runtime.sendMessage({ type: 'page.exec', op: 'tweaks', args: ['set', 'blur', true] }).catch(() => undefined);
} catch { /* storage blocked */ }
const timer = setInterval(() => {
  if (!isCurrent()) return clearInterval(timer);
  try {
    if (location.href !== lastUrl) rail?.refresh();
    report();
  } catch {
    clearInterval(timer); // extension context invalidated (PPSC was updated)
  }
}, 1500);
}
