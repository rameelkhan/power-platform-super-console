/**
 * In-page environment banner for Dataverse / Dynamics 365 (CRM) pages, e.g.
 * https://contoso-uat.crm4.dynamics.com/. Shows "<TYPE> · <name>" in the
 * environment's colour. Name, type and colour come from the saved environment
 * (editable in the Environments tool) or are derived from the host name.
 * Purely visual: it never touches the page's data. Rendered in a closed-off
 * shadow root so page CSS cannot affect it and it cannot affect the page.
 */
import { bannerModelForLocation, DEFAULT_BANNER, migrateBannerStyle, isPortalHost, type BannerSettings } from '../shared/utils/banner';
import type { DataverseEnvironment } from '../shared/types/environment';

const HOST_ID = 'ppsc-env-banner';
const KEY_ENVS = 'ppsc.environments';
const KEY_SETTINGS = 'ppsc.settings';
const PAD_FLAG = 'data-ppsc-banner-pad';
const BAR_H = 20;

let host: HTMLElement | null = null;

function setPadding(on: boolean, px = BAR_H) {
  // Portal pages are normal documents: push them down like the reference extension so nothing is covered.
  // Dataverse (Unified Interface) is a fixed-height app shell, so there the strip overlays the top edge instead.
  const b = document.body;
  if (!b) return;
  if (on && b.getAttribute(PAD_FLAG) === null) { b.setAttribute(PAD_FLAG, b.style.paddingTop || ''); b.style.paddingTop = `${px}px`; }
  if (!on && b.getAttribute(PAD_FLAG) !== null) { b.style.paddingTop = b.getAttribute(PAD_FLAG) || ''; b.removeAttribute(PAD_FLAG); }
}

function remove() {
  host?.remove();
  host = null;
  document.getElementById(HOST_ID)?.remove();
  setPadding(false);
}

let shadow: ShadowRoot | null = null;
function draw(envs: DataverseEnvironment[], banner: BannerSettings) {
  if (window.top !== window) return;
  const model = bannerModelForLocation(location, envs, banner);
  if (!model) { remove(); shadow = null; return; }
  const portal = isPortalHost(location.hostname);
  if (!host || !host.isConnected || !shadow) {
    remove();
    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'all:initial;position:fixed;left:0;right:0;z-index:2147483646;pointer-events:none;';
    shadow = host.attachShadow({ mode: 'closed' });
    (document.body || document.documentElement).appendChild(host);
  }
  setPadding(portal && banner.position === 'top', banner.style === 'line' ? 4 : BAR_H);
  host.style.top = banner.position === 'top' ? '0' : 'auto';
  host.style.bottom = banner.position === 'bottom' ? '0' : 'auto';
  const line = banner.style === 'line';
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
  shadow.innerHTML = `
    <style>
      .bar{box-sizing:border-box;display:flex;align-items:center;justify-content:center;gap:8px;height:${line ? 4 : BAR_H}px;background:${model.color};color:${model.textColor};font:600 11px/20px "Segoe UI",system-ui,sans-serif;letter-spacing:.04em;text-transform:uppercase;position:relative;user-select:none;box-shadow:0 1px 3px rgba(0,0,0,.25)}
      .chip{position:absolute;${banner.position === 'top' ? 'top:4px' : 'bottom:4px'};left:50%;transform:translateX(-50%);background:${model.color};color:${model.textColor};padding:1px 10px;border-radius:${banner.position === 'top' ? '0 0 6px 6px' : '6px 6px 0 0'};font:600 11px/16px "Segoe UI",system-ui,sans-serif;letter-spacing:.04em;text-transform:uppercase;box-shadow:0 1px 3px rgba(0,0,0,.3);white-space:nowrap}
      @media print{:host,.bar,.chip{display:none}}
    </style>
    <div class="bar" role="status" aria-label="Environment: ${esc(model.text)}">${line ? '' : esc(model.text)}</div>
    ${line ? `<div class="chip">${esc(model.text)}</div>` : ''}`;
}

async function load(): Promise<{ envs: DataverseEnvironment[]; banner: BannerSettings }> {
  const res = await chrome.storage.local.get([KEY_ENVS, KEY_SETTINGS]);
  const settings = (res[KEY_SETTINGS] ?? {}) as { banner?: Partial<BannerSettings>; bannerStyleMigrated?: boolean };
  return { envs: (res[KEY_ENVS] as DataverseEnvironment[] | undefined) ?? [], banner: migrateBannerStyle({ ...DEFAULT_BANNER, ...(settings.banner ?? {}) }, settings.bannerStyleMigrated) };
}

export function startEnvironmentBanner(isCurrent: () => boolean) {
  let last = '';
  const refresh = () => {
    if (!isCurrent()) return;
    last = location.href;
    load().then(({ envs, banner }) => draw(envs, banner), () => undefined);
  };
  refresh();
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && (KEY_ENVS in changes || KEY_SETTINGS in changes)) refresh();
    });
  } catch { /* extension context invalidated */ }
  // Single-page apps change the URL without reloading (environment switcher), and can replace the body.
  window.addEventListener('popstate', refresh);
  window.addEventListener('hashchange', refresh);
  setInterval(() => { if (isCurrent() && (location.href !== last || (shadow && !(host && host.isConnected)))) refresh(); }, 1000);
}
