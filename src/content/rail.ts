/**
 * The PPSC rail: a slim vertical strip on the edge of Dynamics 365 pages, lit in the environment's colour.
 * Shows the environment, unsaved fields and the current identity, switches the quick toggles and opens tools in the side panel.
 * Plain DOM in a closed shadow root: page styles cannot reach it and it cannot affect the page. It reads field names and
 * labels of unsaved fields, never values, and only while it is visible.
 */
import { RAIL_ICONS, RAIL_TOOLS } from '../shared/railTools';
import { QUICK_TOGGLES, activeToggles, allTogglesOff, readToggles, setToggle, type PageRunner, type ToggleId, type ToggleState } from '../shared/services/quickToggles';
import { DEFAULT_RAIL_TOOLS } from '../shared/types/settings';
import { bannerModel, contrastText, type BannerModel } from '../shared/utils/banner';
import type { DataverseEnvironment } from '../shared/types/environment';
import type { BackgroundMessage, MessageResult, RailState } from '../shared/types/messages';

const HOST_ID = 'ppsc-rail';
const KEY_ENVS = 'ppsc.environments';
const KEY_SETTINGS = 'ppsc.settings';

interface RailSettings { enabled: boolean; side: 'left' | 'right'; collapsed: boolean; pinned: string[] }
type FlyoutId = 'env' | 'unsaved' | 'identity' | 'toggles';

const CSS = `
:host{all:initial}
*{box-sizing:border-box;font-family:"Segoe UI",system-ui,sans-serif}
button{all:unset;box-sizing:border-box;cursor:pointer}
button:focus-visible{outline:2px solid #7cc4ff;outline-offset:-2px;border-radius:6px}
.rail{position:fixed;top:50%;transform:translateY(-50%);z-index:2147483000;display:flex;flex-direction:column;align-items:stretch;width:44px;background:#161618;color:#ececee;border:1px solid #6b6b70;box-shadow:0 6px 24px rgba(0,0,0,.28);max-height:calc(100vh - 128px);overflow-y:auto;scrollbar-width:none}
.right{right:0;border-right:0;border-radius:10px 0 0 10px}
.left{left:0;border-left:0;border-radius:0 10px 10px 0}
.cap,.stub{font-family:"Segoe UI",system-ui,sans-serif;background:var(--env);color:var(--env-text);font-size:12px;font-weight:600;line-height:16px;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cap{flex:none;align-self:stretch;width:100%;padding:0;display:block;font-size:11px;line-height:34px}
.stub{writing-mode:vertical-rl}
.item{position:relative;display:flex;align-items:center;justify-content:center;height:38px;flex:none}
.item:hover{background:#2a2a2e}
.item[aria-expanded=true]{background:#2a2a2e;box-shadow:inset 0 0 0 1px #8b8b92}
.item svg,.row svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
.count{position:absolute;top:3px;right:4px;min-width:16px;padding:0 4px;border-radius:8px;font-size:12px;line-height:16px;font-weight:600;text-align:center;background:#f5b544;color:#1b1300}
.count.on{background:#7cc4ff;color:#00213a}
.who{display:flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:50%;font-size:12px;font-weight:600;background:#3a3a40;color:#fff}
.who.imp{background:#f0abfc;color:#3b0046;box-shadow:0 0 0 2px #161618,0 0 0 4px #f0abfc}
.sep{height:1px;margin:4px 8px;background:#4b4b50;flex:none}
.stub{position:fixed;top:50%;transform:translateY(-50%);z-index:2147483000;width:26px;line-height:24px;padding:12px 0;max-height:min(320px,60vh);border:1px solid #161618}
.fly{position:fixed;z-index:2147483001;width:296px;max-height:min(480px,calc(100vh - 32px));overflow:auto;padding:14px;background:#161618;color:#ececee;border:1px solid #6b6b70;border-radius:10px;box-shadow:0 12px 36px rgba(0,0,0,.4);font-size:13px;line-height:18px}
h2{margin:0 0 8px;font-size:14px;line-height:20px;font-weight:600}
dl{display:grid;grid-template-columns:84px minmax(0,1fr);gap:6px 10px;margin:0}
dt{color:#b4b4bb}dd{margin:0;overflow-wrap:anywhere}
p{margin:0;color:#c6c6cc}
.row{display:flex;align-items:center;gap:10px;width:100%;padding:7px 8px;border-radius:6px;text-align:left}
.row:hover{background:#2a2a2e}
.row[aria-disabled=true]{opacity:.6;cursor:not-allowed}
.grow{flex:1;min-width:0}.sub{display:block;font-size:12px;line-height:16px;color:#b4b4bb}
.state{flex:none;width:36px;padding:1px 0;border-radius:9px;border:1px solid #8b8b92;font-size:12px;line-height:16px;text-align:center;color:#d5d5da}
[aria-checked=true] .state{background:#7cc4ff;border-color:#7cc4ff;color:#00213a;font-weight:600}
.act{display:inline-block;margin-top:10px;padding:5px 10px;border:1px solid #8b8b92;border-radius:6px;font-size:13px}
.act:hover{background:#2a2a2e}
.act+.act{margin-left:6px}
.msg{margin-top:8px;color:#ffc9a3}
@media (prefers-reduced-motion:no-preference){.fly{animation:in .12s ease-out}@keyframes in{from{opacity:0}}}
@media (forced-colors:active){.rail,.fly,.stub{border:1px solid CanvasText}.item[aria-expanded=true]{outline:2px solid Highlight}.cap,.stub,.count,.who,[aria-checked=true] .state{forced-color-adjust:none}}
@media print{.rail,.fly,.stub{display:none}}
`;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
};
/** Icons are constants of this extension, never page or user text. */
const icon = (paths: string) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = paths;
  return s;
};

export const initials = (name: string | undefined): string => {
  const words = (name ?? '').replace(/\(.*?\)|[#,]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  return (words.length === 1 ? Array.from(words[0]).slice(0, 2).join('') : `${Array.from(words[0])[0]}${Array.from(words[words.length - 1])[0]}`).toUpperCase();
};

/** Title of the hidden rail: the environment's name in capitals. The open rail shows the type. */
export const railLabel = (e: { name: string }): string => e.name.toUpperCase();

export interface Rail { refresh: () => void; root: ShadowRoot | null }

export function startRail(isCurrent: () => boolean, send: <T>(m: BackgroundMessage) => Promise<T> = defaultSend): Rail {
  let host: HTMLElement | null = null;
  let root: ShadowRoot | null = null;
  let settings: RailSettings | null = null;
  let env: (BannerModel & { version?: string }) | null = null;
  let state: RailState | null = null;
  let toggles: ToggleState | null = null;
  let open: FlyoutId | null = null;
  let message = '';
  let shape = '';
  let retries: ReturnType<typeof setTimeout>[] = [];
  let quiet: ReturnType<typeof setTimeout> | undefined;

  const run: PageRunner = (op, args = []) => send({ type: 'page.exec', op, args });
  const visible = () => !!settings?.enabled && !settings.collapsed && !document.hidden;

  async function saveRail(patch: Partial<RailSettings>) {
    const cur = ((await chrome.storage.local.get(KEY_SETTINGS))[KEY_SETTINGS] ?? {}) as Record<string, unknown>;
    await chrome.storage.local.set({ [KEY_SETTINGS]: { ...cur, rail: { ...settings, ...patch } } });
  }

  async function load() {
    const res = await chrome.storage.local.get([KEY_ENVS, KEY_SETTINGS]);
    const s = ((res[KEY_SETTINGS] ?? {}) as { rail?: Partial<RailSettings> }).rail ?? {};
    settings = { enabled: true, side: 'right', collapsed: false, pinned: [...DEFAULT_RAIL_TOOLS], ...s };
    const envs = (res[KEY_ENVS] as DataverseEnvironment[] | undefined) ?? [];
    // The rail shows the environment even where the banner is switched off.
    env = bannerModel(location.origin, envs.map((e) => ({ ...e, showBanner: true })), { enabled: true, position: 'top', style: 'line' });
    render();
  }

  let asking = false;
  /** Wait after a click or key press; longer on a page that answers slowly. */
  let pause = 900;
  async function refresh() {
    if (!isCurrent() || !visible() || asking) return;
    asking = true;
    try {
      const [s, t] = await Promise.all([send<RailState>({ type: 'rail.state' }), readToggles(run)]);
      state = s;
      toggles = t;
      pause = Math.min(30_000, Math.max(900, (s.ms ?? 0) * 20));
      paint();
    } catch { /* the page is loading, or PPSC was updated: keep what is shown */ } finally { asking = false; }
  }

  /** After navigation the form arrives in its own time. */
  function settle() {
    retries.forEach(clearTimeout);
    retries = [0, 1500, 4000].map((ms) => setTimeout(() => void refresh(), ms));
  }

  const q = <T extends HTMLElement>(sel: string) => root?.querySelector<T>(sel) ?? null;

  function button(key: string, label: string, content: Node, onClick: () => void, flyout = false): HTMLButtonElement {
    const b = el('button', { class: 'item', type: 'button', 'data-key': key, 'aria-label': label, title: label, tabindex: '-1', ...(flyout ? { 'aria-haspopup': 'dialog', 'aria-expanded': 'false' } : {}) }, content);
    b.addEventListener('click', onClick);
    return b;
  }

  function render() {
    if (!settings?.enabled || !env) { host?.remove(); host = null; root = null; shape = ''; open = null; return; }
    const next = JSON.stringify([settings, env.color, env.type, env.name]);
    if (host?.isConnected && next === shape) return paint();
    const focused = (root?.activeElement as HTMLElement | null)?.dataset.key;
    host?.remove();
    document.getElementById(HOST_ID)?.remove();
    host = el('div', { id: HOST_ID });
    root = host.attachShadow({ mode: 'closed' });
    rail.root = root;
    shape = next;
    host.style.setProperty('--env', env.color);
    host.style.setProperty('--env-text', contrastText(env.color));
    root.append(el('style', {}, CSS));
    (document.body ?? document.documentElement).append(host);
    // Keys pressed here are not shortcuts of the page.
    root.addEventListener('keydown', (e) => e.stopPropagation());

    if (settings.collapsed) {
      open = null;
      const b = el('button', { class: `stub ${settings.side}`, type: 'button', 'data-key': 'expand', 'aria-label': `Show the PPSC rail (${railLabel(env)})`, title: `${railLabel(env)}\nShow the PPSC rail` }, railLabel(env));
      b.addEventListener('click', () => void saveRail({ collapsed: false }));
      root.append(b);
      if (focused === 'collapse') b.focus();
      return;
    }

    const bar = el('div', { class: `rail ${settings.side}`, role: 'toolbar', 'aria-orientation': 'vertical', 'aria-label': 'Power Platform Super Console' });
    const cap = el('button', { class: 'cap', type: 'button', 'data-key': 'env', tabindex: '-1', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-label': `Environment: ${env.type}, ${env.name}`, title: `${env.type} · ${env.name}` }, env.type);
    cap.addEventListener('click', () => toggleFlyout('env'));
    bar.append(cap,
      button('unsaved', 'Unsaved fields', icon(RAIL_ICONS.unsaved), () => toggleFlyout('unsaved'), true),
      button('identity', 'Signed-in user', el('span', { class: 'who' }, '?'), () => toggleFlyout('identity'), true),
      button('toggles', 'Quick toggles', icon(RAIL_ICONS.toggles), () => toggleFlyout('toggles'), true),
      el('div', { class: 'sep' }));
    for (const id of settings.pinned) {
      const t = RAIL_TOOLS.find((x) => x.id === id);
      if (t) bar.append(button(`tool:${id}`, `${t.label}${t.panel ? '' : ' (opens the console)'}`, icon(t.icon), () => openTool(t.id, t.panel)));
    }
    bar.append(el('div', { class: 'sep' }),
      button('panel', 'Open the PPSC side panel', icon(RAIL_ICONS.panel), () => void send({ type: 'rail.open' }).catch(fail)),
      button('collapse', 'Hide the rail', icon(RAIL_ICONS.chevrons), () => void saveRail({ collapsed: true })));
    if (settings.side === 'left') (bar.lastElementChild!.firstElementChild as SVGElement).style.transform = 'scaleX(-1)';
    bar.addEventListener('keydown', (e) => {
      const items = Array.from(bar.querySelectorAll('button'));
      const i = items.indexOf(root!.activeElement as HTMLButtonElement);
      const to = e.key === 'ArrowDown' ? (i + 1) % items.length : e.key === 'ArrowUp' ? (i - 1 + items.length) % items.length : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : -1;
      if (to < 0) return;
      e.preventDefault();
      rove(items, to);
      items[to].focus();
    });
    root.append(bar);
    const items = Array.from(bar.querySelectorAll('button'));
    const at = Math.max(0, items.findIndex((b) => b.dataset.key === (focused === 'expand' ? 'collapse' : focused)));
    rove(items, at);
    if (focused) items[at].focus();
    paint();
    settle();
  }
  const rove = (items: HTMLButtonElement[], to: number) => items.forEach((b, i) => { b.tabIndex = i === to ? 0 : -1; });

  function openTool(tool: string, panel: boolean) {
    closeFlyout();
    const target = state?.entityName ? { entity: state.entityName, ...(state.recordId ? { id: state.recordId } : {}) } : undefined;
    void send(panel ? { type: 'rail.open', tool } : { type: 'console.open', tool, params: target }).catch(fail);
  }

  function fail(e: unknown) {
    message = (e as Error)?.message || 'PPSC did not answer. Reload this page.';
    if (!open) toggleFlyout('env'); else paintFlyout();
  }

  function badge(key: string, n: number, cls = '') {
    const b = q(`[data-key="${key}"]`);
    b?.querySelector('.count')?.remove();
    if (b && n) b.append(el('span', { class: `count ${cls}`, 'aria-hidden': 'true' }, n > 99 ? '99+' : String(n)));
  }
  const name = (key: string, label: string) => { const b = q(`[data-key="${key}"]`); b?.setAttribute('aria-label', label); b?.setAttribute('title', label); };

  function paint() {
    if (!root || settings?.collapsed) return;
    const n = state?.dirty.length ?? 0;
    badge('unsaved', n);
    name('unsaved', n ? `${n} unsaved field${n === 1 ? '' : 's'}` : 'No unsaved fields');
    const on = activeToggles(toggles).length;
    badge('toggles', on, 'on');
    name('toggles', on ? `Quick toggles, ${on} on` : 'Quick toggles');
    const who = q('.who');
    if (who) {
      who.textContent = initials(state?.impersonating ?? state?.userName);
      who.classList.toggle('imp', !!state?.impersonating);
      name('identity', state?.impersonating ? `PPSC acts as ${state.impersonating}` : `Signed in as ${state?.userName ?? 'unknown'}`);
    }
    if (open) paintFlyout();
  }

  function toggleFlyout(id: FlyoutId) {
    if (open === id) return closeFlyout(true);
    closeFlyout();
    open = id;
    q(`[data-key="${id}"]`)?.setAttribute('aria-expanded', 'true');
    paintFlyout();
    q<HTMLElement>('.fly')?.focus();
    void refresh();
  }

  function closeFlyout(back = false) {
    if (!open) return;
    const b = q(`[data-key="${open}"]`);
    b?.setAttribute('aria-expanded', 'false');
    q('.fly')?.remove();
    open = null;
    message = '';
    if (back) b?.focus();
  }

  function act(key: string, label: string, onClick: () => void) {
    const b = el('button', { class: 'act', type: 'button', 'data-key': key }, label);
    b.addEventListener('click', onClick);
    return b;
  }

  function paintFlyout() {
    if (!root || !open || !settings || !env) return;
    const old = q('.fly');
    const focused = (root.activeElement as HTMLElement | null)?.dataset.key;
    const inside = !!old && old.contains(root.activeElement);
    const top = old?.scrollTop ?? 0;
    const titles: Record<FlyoutId, string> = { env: env.name, unsaved: 'Unsaved fields', identity: 'Identity', toggles: 'Quick toggles' };
    const box = el('div', { class: 'fly', role: 'dialog', 'aria-label': titles[open], tabindex: '-1', 'data-key': 'fly' }, el('h2', {}, titles[open]));
    const facts = (rows: [string, string | undefined][]) => el('dl', {}, ...rows.filter((r) => r[1]).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v!)]));

    if (open === 'env') {
      box.append(facts([['Type', env.type === 'OTHER' ? 'Not set' : env.type], ['Address', location.host], ['Organization', state?.orgName], ['Version', state?.version], ['Table', state?.entityName], ['Record ID', state?.recordId]]));
      const copy = (key: string, label: string, v: string) => act(key, label, () => { void navigator.clipboard.writeText(v).then(() => { message = `${label.replace('Copy ', '')} copied.`; paintFlyout(); }, fail); });
      box.append(copy('c-url', 'Copy address', location.origin));
      if (state?.recordId) box.append(copy('c-id', 'Copy record ID', state.recordId));
    }
    if (open === 'unsaved') {
      const dirty = state?.dirty ?? [];
      if (!dirty.length) box.append(el('p', {}, state?.hasForm ? 'Everything on this form is saved.' : 'Open a record to see its unsaved fields.'));
      for (const f of dirty) {
        const b = el('button', { class: 'row', type: 'button', 'data-key': `f:${f.name}` }, el('span', { class: 'grow' }, f.label, el('span', { class: 'sub' }, f.name)));
        if (f.control) b.addEventListener('click', () => { void run<{ error?: string }>('jumpToField', [f.control]).then((r) => { message = r?.error ?? ''; if (message) paintFlyout(); }, fail); });
        else b.setAttribute('aria-disabled', 'true');
        box.append(b);
      }
    }
    if (open === 'identity') {
      box.append(facts([['Signed in as', state?.userName ?? 'Unknown'], ['PPSC acts as', state?.impersonating]]));
      box.append(el('p', { style: 'margin-top:8px' }, state?.impersonating ? 'PPSC requests run with this person’s permissions.' : 'PPSC requests run with your own permissions.'));
      box.append(act('imp', state?.impersonating ? 'Switch or stop' : 'Act as someone else', () => openTool('impersonation', true)));
    }
    if (open === 'toggles') {
      const change = (work: Promise<ToggleState>) => void work.then((t) => { toggles = t; message = t.error ?? ''; paint(); }, fail);
      for (const t of QUICK_TOGGLES) {
        const on = !!toggles?.[t.id];
        const off = t.needsForm && !on && !toggles?.hasForm;
        const b = el('button', { class: 'row', type: 'button', role: 'switch', 'aria-checked': String(on), 'data-key': `t:${t.id}`, ...(off ? { 'aria-disabled': 'true' } : {}) },
          el('span', { class: 'grow' }, t.label, el('span', { class: 'sub' }, off ? 'Open a record first.' : t.hint)), el('span', { class: 'state', 'aria-hidden': 'true' }, on ? 'ON' : 'off'));
        if (!off) b.addEventListener('click', () => change(setToggle(run, t.id as ToggleId, !on)));
        box.append(b);
      }
      const n = activeToggles(toggles).length;
      if (n) box.append(act('all-off', `Turn all off (${n})`, () => change(allTogglesOff(run))));
    }
    box.append(el('div', { class: 'msg', role: 'status' }, message));
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeFlyout(true); } });
    if (old) old.replaceWith(box); else root.append(box);
    const anchor = q(`[data-key="${open}"]`)!.getBoundingClientRect();
    box.style[settings.side] = '52px';
    box.style.top = `${Math.max(16, Math.min(anchor.top, window.innerHeight - box.offsetHeight - 16))}px`;
    box.scrollTop = top;
    if (inside) (Array.from(box.querySelectorAll<HTMLElement>('[data-key]')).find((x) => x.dataset.key === focused) ?? box).focus();
  }

  const rail: Rail = { refresh: settle, root: null };
  const later = () => { if (!visible()) return; clearTimeout(quiet); quiet = setTimeout(() => void refresh(), pause); };
  for (const type of ['change', 'click', 'keyup']) document.addEventListener(type, later, { capture: true, passive: true });
  document.addEventListener('pointerdown', (e) => { if (open && isCurrent() && e.target !== host) closeFlyout(); }, true);
  document.addEventListener('visibilitychange', later);
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (isCurrent() && area === 'local' && (KEY_ENVS in changes || KEY_SETTINGS in changes)) void load();
    });
  } catch { /* extension context invalidated */ }
  void load().catch(() => undefined);
  return rail;
}

async function defaultSend<T>(m: BackgroundMessage): Promise<T> {
  const res = (await chrome.runtime.sendMessage(m)) as MessageResult<T> | undefined;
  if (!res?.ok) throw new Error(res?.error ?? 'PPSC did not answer. Reload this page.');
  return res.data as T;
}
