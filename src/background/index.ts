/* PPSC background service worker (Manifest V3).
 *
 * Stateless by design: everything durable lives in chrome.storage, so the
 * worker can be suspended and restarted at any time without losing state.
 * Responsibilities:
 *   - Transport for Dataverse requests (tab proxy / direct / Entra token)
 *   - Running Client API functions in the CRM page (MAIN world)
 *   - Keyboard commands, context menus, toolbar badge
 *   - Opening / focusing the full console
 */
import { SleepingTabs } from './sleepingTabs';
import { proxyFetch, abortInWorld } from './proxyFetch';
import { entraSignIn, entraSignOut, entraStatus, getAccessToken } from './entraAuth';
import { TempAuth } from './tempAuth';
import * as page from '../injected/pageFunctions';
import { EnvironmentService } from '../shared/services/EnvironmentService';
import { StorageKeys, StorageService } from '../shared/storage/StorageService';
import { SettingsService } from '../shared/services/SettingsService';
import type { BackgroundMessage, ContentMessage, CrmTabInfo, MessageResult, PageOperation, PanelRequest, RailState } from '../shared/types/messages';
import type { CrmPageContext } from '../shared/types/environment';
import type { TransportRequest, TransportResponse } from '../shared/types/dataverse';
import { isDataverseUrl, normalizeOrigin, parseCrmUrl, recordUrl } from '../shared/utils/url';

const CONSOLE_PATH = 'console.html';
/** requestId → tabId for in-flight tab-proxied requests (cancellation). */
const inflight = new Map<string, number | 'sw'>();

const PAGE_FUNCS: Record<PageOperation, (...args: any[]) => any> = {
  getContext: page.pageGetContext,
  getFormSnapshot: page.pageGetFormSnapshot,
  getFormFields: page.pageGetFormFields,
  getFormMap: page.pageGetFormMap,
  getSelectedRows: page.pageGetSelectedRows,
  getCommandBar: page.pageGetCommandBar,
  setFieldValues: page.pageSetFieldValues,
  clearFields: page.pageClearFields,
  toggleLogicalNames: page.pageToggleLogicalNames,
  getLogicalNameState: page.pageGetLogicalNameState,
  getFormStructure: page.pageGetFormStructure,
  godMode: page.pageGodMode,
  godModeState: page.pageGodModeState,
  tweaks: page.pageTweaks,
  jumpToField: page.pageJumpToField,
  railState: page.pageRailState,
};

// ---------------------------------------------------------------- tabs

async function findCrmTabs(origin: string): Promise<chrome.tabs.Tab[]> {
  const o = normalizeOrigin(origin);
  const tabs = await chrome.tabs.query({ url: `${o}/*` });
  return tabs
    .filter((t) => t.id !== undefined && !t.discarded && t.url && normalizeOrigin(t.url) === o)
    .sort((a, b) => Number(!!b.active) - Number(!!a.active) || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
}

async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (t && !t.url?.startsWith(chrome.runtime.getURL(''))) return t;
  // When called from the console tab, fall back to the most recent CRM tab.
  const all = await chrome.tabs.query({});
  return all.filter((x) => x.url && isDataverseUrl(x.url)).sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
}

async function resolveTab(tabId?: number, envUrl?: string): Promise<chrome.tabs.Tab | undefined> {
  if (tabId !== undefined) {
    try {
      const t = await chrome.tabs.get(tabId);
      if (!envUrl || (t.url && normalizeOrigin(t.url) === normalizeOrigin(envUrl))) return t;
    } catch {
      /* tab closed */
    }
  }
  if (envUrl) return (await findCrmTabs(envUrl))[0];
  return activeTab();
}

// ---------------------------------------------------------------- transport

/** The browser stops an idle worker after 30 seconds, also while it waits for a slow answer. Calling the browser now and then shows that it is still in use. */
async function stayAwake<T>(work: Promise<T>): Promise<T> {
  const t = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000);
  try { return await work; } finally { clearInterval(t); }
}

async function dvFetch(msg: Extract<BackgroundMessage, { type: 'dv.fetch' }>): Promise<TransportResponse> {
  const req: TransportRequest = msg.request;
  const reqOrigin = normalizeOrigin(req.url);
  if (reqOrigin !== normalizeOrigin(msg.envUrl)) throw new Error('Refusing to send a Dataverse request to a different origin than the environment.');

  // Temporary connection (connection string): its own bearer token, sent from the worker with no cookies at all, so the
  // browser's signed-in session is neither used nor changed. Never falls back to the browser session.
  if (msg.authStrategy === 'temp-connection') {
    const token = msg.envId ? await TempAuth.token(msg.envId) : null;
    if (!token) {
      return { status: 401, statusText: 'Temporary connection ended', headers: {}, bodyText: JSON.stringify({ error: { code: 'PPSC_TEMP_CONNECTION_ENDED', message: 'The temporary connection is no longer active. Connect again.' } }), durationMs: 0, via: 'temp-token' };
    }
    inflight.set(req.requestId, 'sw');
    try {
      const r = await proxyFetch({ ...req, omitCredentials: true, headers: { ...req.headers, Authorization: `Bearer ${token}` } });
      return { ...r, via: 'temp-token' };
    } finally {
      inflight.delete(req.requestId);
    }
  }

  // Strategy: Entra token (if configured & signed in) → CRM tab proxy → direct.
  if (msg.authStrategy === 'entra-pkce' && msg.envId) {
    const token = await getAccessToken({ id: msg.envId, url: msg.envUrl });
    if (token) {
      inflight.set(req.requestId, 'sw');
      try {
        const r = await proxyFetch({ ...req, headers: { ...req.headers, Authorization: `Bearer ${token}` } });
        return { ...r, via: 'entra-token' };
      } finally {
        inflight.delete(req.requestId);
      }
    }
  }

  const trail: string[] = [];
  const started = performance.now();
  if (req.forceDirect) {
    // Impersonated request: send from the service worker so the Dynamics page
    // (which can drop custom headers from in-tab fetches) is never involved.
    inflight.set(req.requestId, 'sw');
    try {
      const r = await proxyFetch(req);
      trail.push(`service worker (impersonation): ${r.status || r.networkError || (r.timedOut ? 'timeout' : 'error')}`);
      console.info(`[PPSC] ${req.method} ${req.url.replace(/\?.*/, '')} → ${r.status || 'ERR'} via direct (impersonation)`);
      return { ...r, via: 'direct', diagnostics: trail };
    } finally {
      inflight.delete(req.requestId);
    }
  }
  const done = (r: TransportResponse): TransportResponse => {
    const out = { ...r, diagnostics: trail };
    console.info(`[PPSC] ${req.method} ${req.url.replace(/\?.*/, '')} → ${r.status || (r.timedOut ? 'TIMEOUT' : 'ERR')} via ${r.via} in ${Math.round(performance.now() - started)} ms`, trail);
    return out;
  };

  const tabs = await findCrmTabs(msg.envUrl);
  const preferred = msg.preferTabId !== undefined ? tabs.find((t) => t.id === msg.preferTabId) : undefined;
  const candidates = (preferred ? [preferred, ...tabs.filter((t) => t !== preferred)] : tabs).slice(0, 3);
  if (!candidates.length) trail.push(`no open tab for ${normalizeOrigin(msg.envUrl)}`);

  const viaTabs = async (list: chrome.tabs.Tab[]): Promise<TransportResponse | null> => {
    for (const tab of list) {
      const r = await fetchViaTab(tab.id!, req, trail);
      // A real HTTP answer, or a timeout while the request was on the wire, is final.
      if (r && (r.status > 0 || r.timedOut || r.aborted)) return r;
      // no answer, or a network error inside the tab → try the next path
    }
    return null;
  };
  const sleeping = candidates.filter((t) => SleepingTabs.has(t));
  for (const t of sleeping) trail.push(`tab ${t.id}: skipped, asleep`);
  const answered = await viaTabs(candidates.filter((t) => !sleeping.includes(t)));
  if (answered) return done(answered);

  inflight.set(req.requestId, 'sw');
  try {
    const t0 = performance.now();
    const r = await proxyFetch(req);
    trail.push(`direct: ${r.status || r.networkError || (r.timedOut ? 'timeout' : 'error')} (${Math.round(performance.now() - t0)} ms)`);
    // Not reached or not signed in without a tab: a sleeping tab may still help. After a network error only for reads, so that nothing is written twice.
    if (sleeping.length && (r.status === 401 || (r.networkError && req.method === 'GET'))) {
      const late = await viaTabs(sleeping);
      if (late) return done(late);
    }
    return done({ ...r, via: 'direct' });
  } finally {
    inflight.delete(req.requestId);
  }
}

// ---------------------------------------------------------------- impersonation network rule

/** Session rule ids reserved for impersonation: one per org origin. */
const IMP_RULE_BASE = 57_000_000;
const IMP_RULE_SPAN = 100_000;
function impRuleId(origin: string): number {
  let h = 0;
  for (let i = 0; i < origin.length; i++) h = (Math.imul(h, 31) + origin.charCodeAt(i)) | 0;
  return IMP_RULE_BASE + (Math.abs(h) % IMP_RULE_SPAN);
}

/**
 * Sets the caller header on every Web API request to one org at the network
 * level (session rule: gone when the browser closes). Applies to the CRM page's
 * own requests too, which is why it is an explicit opt-in.
 */
async function setImpersonationRule(envUrl: string, header: 'CallerObjectId' | 'MSCRMCallerID', value: string): Promise<void> {
  if (!isDataverseUrl(envUrl)) throw new Error('Not a Dataverse URL.');
  if (!/^[0-9a-f-]{36}$/i.test(value)) throw new Error('Impersonation header value must be a GUID.');
  const origin = normalizeOrigin(envUrl);
  const id = impRuleId(origin);
  const other = header === 'CallerObjectId' ? 'MSCRMCallerID' : 'CallerObjectId';
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [id],
    addRules: [{
      id,
      priority: 1,
      action: {
        type: chrome.declarativeNetRequest.RuleActionType.MODIFY_HEADERS,
        requestHeaders: [
          { header, operation: chrome.declarativeNetRequest.HeaderOperation.SET, value },
          { header: other, operation: chrome.declarativeNetRequest.HeaderOperation.REMOVE },
        ],
      },
      condition: { urlFilter: `|${origin}/api/` },
    }],
  });
}

async function clearImpersonationRule(envUrl?: string): Promise<void> {
  const rules = await chrome.declarativeNetRequest.getSessionRules();
  const ids = envUrl
    ? [impRuleId(normalizeOrigin(envUrl))]
    : rules.map((r) => r.id).filter((id) => id >= IMP_RULE_BASE && id < IMP_RULE_BASE + IMP_RULE_SPAN);
  if (ids.length) await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ids });
}

/** Last working path per tab (memory only; lost on worker restart, which is fine). */
const tabTransport = new Map<number, { path: 'content' | 'inject'; at: number }>();
const TRANSPORT_CACHE_MS = 60_000;
chrome.tabs.onRemoved.addListener((id) => {
  tabTransport.delete(id);
  SleepingTabs.clear(id);
  void TempAuth.clearForTab(id); // closing the tool tab ends its temporary connections
});
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.status === 'loading') tabTransport.delete(id);
  if (change.status) SleepingTabs.clear(id);
});
chrome.tabs.onActivated.addListener(({ tabId }) => SleepingTabs.clear(tabId));

/** Resolve within `ms` or reject with a timeout marker (stuck tabs must not block the chain). */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('PPSC_ATTEMPT_TIMEOUT')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/**
 * Execute one request inside a CRM tab. Fast path: the content script that is
 * already loaded in the tab (no injection cost). Fallback: inject proxyFetch
 * with chrome.scripting (works for tabs opened before PPSC was installed).
 * A short liveness probe first skips frozen/unresponsive tabs.
 */
async function fetchViaTab(tabId: number, req: TransportRequest, trail: string[]): Promise<TransportResponse | null> {
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);
  const limit = req.timeoutMs + 3000;
  const known = tabTransport.get(tabId);
  const fresh = known && Date.now() - known.at < TRANSPORT_CACHE_MS;
  inflight.set(req.requestId, tabId);
  try {
    // 1) content script (persistent, cheapest). Skip the liveness ping when it worked recently.
    const alive = fresh && known.path === 'content' ? 'pong' : await withTimeout(chrome.tabs.sendMessage(tabId, { type: 'content.ping' }), 1500).catch(() => false);
    if (alive === 'pong') {
      try {
        const r = (await withTimeout(chrome.tabs.sendMessage(tabId, { type: 'content.fetch', request: req }), limit)) as TransportResponse | undefined;
        if (r && typeof r.status === 'number') {
          trail.push(`content-script tab ${tabId}: ${r.status || r.networkError || (r.timedOut ? 'timeout' : 'error')} (${ms()} ms)`);
          if (r.status > 0) tabTransport.set(tabId, { path: 'content', at: Date.now() });
          return { ...r, via: 'content-script' };
        }
        tabTransport.delete(tabId);
        trail.push(`content-script tab ${tabId}: no response (${ms()} ms)`);
      } catch (e) {
        trail.push(`content-script tab ${tabId}: ${(e as Error).message === 'PPSC_ATTEMPT_TIMEOUT' ? 'did not answer in time' : (e as Error).message} (${ms()} ms)`);
        tabTransport.delete(tabId);
        if ((e as Error).message === 'PPSC_ATTEMPT_TIMEOUT') { SleepingTabs.mark(tabId); return null; }
      }
    } else {
      trail.push(`content-script tab ${tabId}: not loaded (reload the tab to enable the fast path)`);
    }
    // 2) injected proxy (probe first so a frozen tab cannot hang the request)
    const probe = fresh && known.path === 'inject' ? true : await withTimeout(chrome.scripting.executeScript({ target: { tabId }, world: 'ISOLATED', func: () => 1, injectImmediately: true }), 2500).catch((e: Error) => e);
    if (probe instanceof Error) {
      tabTransport.delete(tabId);
      if (probe.message === 'PPSC_ATTEMPT_TIMEOUT') SleepingTabs.mark(tabId);
      trail.push(`inject tab ${tabId}: ${probe.message === 'PPSC_ATTEMPT_TIMEOUT' ? 'tab unresponsive (frozen or still loading) — click the tab once' : probe.message} (${ms()} ms)`);
      return null;
    }
    const [res] = await withTimeout(chrome.scripting.executeScript({ target: { tabId }, world: 'ISOLATED', func: proxyFetch, args: [req], injectImmediately: true }), limit);
    const r = res?.result as TransportResponse | undefined;
    if (!r) {
      trail.push(`inject tab ${tabId}: no result (${ms()} ms)`);
      return null;
    }
    trail.push(`inject tab ${tabId}: ${r.status || r.networkError || (r.timedOut ? 'timeout' : 'error')} (${ms()} ms)`);
    if (r.status > 0) tabTransport.set(tabId, { path: 'inject', at: Date.now() });
    return { ...r, via: 'tab-proxy' };
  } catch (e) {
    trail.push(`tab ${tabId}: ${(e as Error).message} (${ms()} ms)`);
    return null;
  } finally {
    inflight.delete(req.requestId);
  }
}

export interface DiagnosticStep {
  step: string;
  ok: boolean;
  ms: number;
  detail: string;
}

/** Connection diagnostics: WhoAmI through every transport, reported separately. */
async function diagnose(envUrl: string, apiVersion: string, preferTabId?: number): Promise<DiagnosticStep[]> {
  const origin = normalizeOrigin(envUrl);
  const steps: DiagnosticStep[] = [];
  const mk = (): TransportRequest => ({
    requestId: `diag-${Date.now()}-${Math.random()}`,
    url: `${origin}/api/data/${apiVersion}/WhoAmI`,
    method: 'GET',
    headers: { Accept: 'application/json', 'OData-MaxVersion': '4.0', 'OData-Version': '4.0' },
    timeoutMs: 15_000,
  });
  const summarize = (r: TransportResponse | null) =>
    !r ? 'no response' : r.status ? `HTTP ${r.status}${r.status === 200 ? ` · UserId ${(() => { try { return JSON.parse(r.bodyText ?? '{}').UserId; } catch { return '?'; } })()}` : ` · ${(r.bodyText ?? '').slice(0, 200)}`}` : r.timedOut ? 'timed out' : r.networkError ?? 'error';

  let t0 = performance.now();
  const tabs = await findCrmTabs(origin);
  steps.push({ step: 'Find signed-in tabs for this environment', ok: tabs.length > 0, ms: Math.round(performance.now() - t0), detail: tabs.length ? tabs.map((t) => `#${t.id}${t.active ? ' (active)' : ''} ${t.status ?? ''} ${t.title ?? ''}`.trim()).join(' · ') : `No open tab matches ${origin}/*. Open the environment in a tab and sign in.` });

  const ordered = preferTabId !== undefined ? [...tabs].sort((a) => (a.id === preferTabId ? -1 : 1)) : tabs;
  for (const tab of ordered.slice(0, 2)) {
    const tabId = tab.id!;
    t0 = performance.now();
    const alive = await withTimeout(chrome.tabs.sendMessage(tabId, { type: 'content.ping' }), 1500).catch(() => false);
    if (alive === 'pong') {
      t0 = performance.now();
      const r = (await withTimeout(chrome.tabs.sendMessage(tabId, { type: 'content.fetch', request: mk() }), 18_000).catch((e: Error) => ({ status: 0, networkError: e.message === 'PPSC_ATTEMPT_TIMEOUT' ? 'no answer within 18 s' : e.message }))) as TransportResponse;
      steps.push({ step: `Content-script fetch (tab #${tabId})`, ok: r?.status === 200, ms: Math.round(performance.now() - t0), detail: summarize(r) });
    } else {
      steps.push({ step: `Content-script fetch (tab #${tabId})`, ok: false, ms: Math.round(performance.now() - t0), detail: 'Content script not loaded in this tab — reload the CRM tab (needed after installing/updating PPSC).' });
    }
    t0 = performance.now();
    const probe = await withTimeout(chrome.scripting.executeScript({ target: { tabId }, world: 'ISOLATED', func: () => 1, injectImmediately: true }), 2500).catch((e: Error) => e);
    if (probe instanceof Error) {
      steps.push({ step: `Injected fetch (tab #${tabId})`, ok: false, ms: Math.round(performance.now() - t0), detail: probe.message === 'PPSC_ATTEMPT_TIMEOUT' ? 'Tab did not respond to script injection within 2.5 s (frozen by Chrome Memory/Energy Saver or still loading). Click the tab once and retry.' : probe.message });
    } else {
      t0 = performance.now();
      const res = await withTimeout(chrome.scripting.executeScript({ target: { tabId }, world: 'ISOLATED', func: proxyFetch, args: [mk()], injectImmediately: true }), 18_000).catch((e: Error) => e);
      const r = res instanceof Error ? ({ status: 0, networkError: res.message } as TransportResponse) : ((res[0]?.result as TransportResponse) ?? null);
      steps.push({ step: `Injected fetch (tab #${tabId})`, ok: r?.status === 200, ms: Math.round(performance.now() - t0), detail: summarize(r) });
    }
    t0 = performance.now();
    type PageCtx = { hasXrm?: boolean; userName?: string; error?: string };
    const ctx: PageCtx = await withTimeout(execInPage<PageCtx>(tabId, 'getContext'), 4000).catch((e: Error): PageCtx => ({ error: e.message }));
    steps.push({ step: `Read page context / Xrm (tab #${tabId})`, ok: !!ctx?.hasXrm, ms: Math.round(performance.now() - t0), detail: ctx?.error ? ctx.error : ctx?.hasXrm ? `Xrm available · user ${ctx.userName}` : 'Xrm not available on this page (lists/dashboards/maker portal have limited context).' });
  }

  t0 = performance.now();
  const direct = await proxyFetch(mk());
  steps.push({ step: 'Direct fetch from service worker (no tab)', ok: direct.status === 200, ms: Math.round(performance.now() - t0), detail: `${summarize({ ...direct, via: 'direct' })}${direct.status !== 200 ? ' — expected to fail when the browser blocks cookies for extension requests; tab paths are used instead.' : ''}` });
  return steps;
}

async function dvAbort(requestId: string): Promise<void> {
  const where = inflight.get(requestId);
  if (where === 'sw') abortInWorld(requestId);
  else if (typeof where === 'number') {
    await chrome.scripting.executeScript({ target: { tabId: where }, world: 'ISOLATED', func: abortInWorld, args: [requestId], injectImmediately: true }).catch(() => undefined);
  }
}

// ---------------------------------------------------------------- page ops

/** Operations that go through the whole form and may take longer. */
const HEAVY_OPS = new Set<PageOperation>(['getFormMap', 'getSelectedRows', 'getFormSnapshot', 'getFormFields', 'getFormStructure', 'godMode', 'toggleLogicalNames', 'setFieldValues', 'clearFields']);
/** These change the form in slices: one after the other per tab, and with more time, because they always run to the end. */
const FORM_WRITES = new Set<PageOperation>(['godMode', 'toggleLogicalNames', 'setFieldValues', 'clearFields']);
const formWrites = new Map<number, Promise<unknown>>();
/** Reads that several surfaces ask for at the same moment: they share one run instead of queueing work in the page. */
const SHARED_READS = new Set<PageOperation>(['getContext', 'getFormMap', 'getSelectedRows', 'getFormSnapshot', 'getFormFields', 'getFormStructure', 'railState']);
const running = new Map<string, Promise<unknown>>();
/** Form reads the side panel is waiting for, per tab: stopped in the page when the panel closes. */
const panelReads = new Map<number, number>();
chrome.runtime.onConnect?.addListener((port) => {
  if (port.name !== 'ppsc-panel') return;
  port.onDisconnect.addListener(() => {
    for (const tabId of panelReads.keys()) void chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: () => { (window as any).__ppscStopReads = performance.now(); }, injectImmediately: true }).catch(() => undefined);
  });
});
async function panelRead<T>(tabId: number, work: Promise<T>): Promise<T> {
  panelReads.set(tabId, (panelReads.get(tabId) ?? 0) + 1);
  try { return await work; } finally {
    const left = (panelReads.get(tabId) ?? 1) - 1;
    if (left > 0) panelReads.set(tabId, left); else panelReads.delete(tabId);
  }
}

async function execInPage<T>(tabId: number, op: PageOperation, args: unknown[] = []): Promise<T> {
  if (FORM_WRITES.has(op)) {
    const work = (formWrites.get(tabId) ?? Promise.resolve()).catch(() => undefined).then(() => runInPage<T>(tabId, op, args));
    formWrites.set(tabId, work);
    try { return await work; } finally { if (formWrites.get(tabId) === work) formWrites.delete(tabId); }
  }
  if (!SHARED_READS.has(op)) return runInPage<T>(tabId, op, args);
  const key = `${tabId}|${op}|${JSON.stringify(args)}`;
  const same = running.get(key) as Promise<T> | undefined;
  if (same) return same;
  const work = runInPage<T>(tabId, op, args).finally(() => running.delete(key));
  running.set(key, work);
  return work;
}

/**
 * Run a Client API function in the page's MAIN world.
 * injectImmediately: do NOT wait for "document_idle" — heavy Unified Interface
 * pages can take many seconds to reach it, which made operations time out.
 */
async function runInPage<T>(tabId: number, op: PageOperation, args: unknown[] = []): Promise<T> {
  const fn = PAGE_FUNCS[op];
  if (!fn) throw new Error(`Unknown page operation ${op}`);
  const limit = FORM_WRITES.has(op) ? 120_000 : HEAVY_OPS.has(op) ? 25_000 : 12_000;
  const started = performance.now();
  const secs = () => Math.round((performance.now() - started) / 1000);
  // A page that is busy or asleep is not given more work to queue up: it gets a moment to answer first.
  if (HEAVY_OPS.has(op)) {
    const awake = await withTimeout(chrome.scripting.executeScript({ target: { tabId }, world: 'ISOLATED', func: () => 1, injectImmediately: true }), 6000).then(() => true, (e: Error) => { if (e.message !== 'PPSC_ATTEMPT_TIMEOUT') throw e; return false; });
    if (!awake) throw new Error('The Dynamics 365 page is busy or asleep. Click its tab, wait until it has finished loading, then try again.');
  }
  try {
    const [res] = await withTimeout(chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: fn, args: args as any[], injectImmediately: true }), limit);
    return res?.result as T;
  } catch (e) {
    // Never run it again by itself: the first run may still be working in the page.
    if ((e as Error).message !== 'PPSC_ATTEMPT_TIMEOUT') throw e;
    // Tell the user precisely what happened: is the tab responsive at all?
    const alive = await withTimeout(chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: () => document.readyState, injectImmediately: true }), 3000).then((r) => r[0]?.result as string, () => null);
    throw new Error(
      alive
        ? `The CRM page is responsive (readyState: ${alive}) but "${op}" did not finish within ${secs()} s. The form may still be initialising — wait for it to finish loading and retry.`
        : `The Dynamics 365 page did not answer for ${secs()} s. It is busy, still loading or put to sleep by the browser. Click its tab, wait a moment and try again.`,
    );
  }
}

async function pageContext(tabId?: number): Promise<CrmPageContext> {
  const tab = await resolveTab(tabId);
  if (!tab?.id || !tab.url) return { tabId: -1, url: '', origin: '', isCrmPage: false, hasXrm: false };
  const isCrm = isDataverseUrl(tab.url);
  const parsed = parseCrmUrl(tab.url);
  const base: CrmPageContext = {
    tabId: tab.id,
    url: tab.url,
    origin: parsed?.origin ?? '',
    isCrmPage: isCrm,
    hasXrm: false,
    appId: parsed?.appId,
    pageType: parsed?.pageType,
    entityName: parsed?.entityName,
    recordId: parsed?.recordId,
  };
  if (!isCrm) return base;
  try {
    const live = await execInPage<Partial<CrmPageContext>>(tab.id, 'getContext');
    const ctx: CrmPageContext = { ...base, ...stripUndefined(live ?? {}), tabId: tab.id, url: tab.url, origin: base.origin, isCrmPage: true };
    ctx.entityName = ctx.entityName ?? base.entityName;
    ctx.recordId = ctx.recordId || base.recordId;
    await EnvironmentService.upsertDetected(base.origin, {
      organizationId: ctx.organizationId,
      uniqueName: ctx.organizationUniqueName,
      appId: ctx.appId,
    });
    return ctx;
  } catch (e) {
    return { ...base, error: (e as Error).message };
  }
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Partial<T>;
}

// ---------------------------------------------------------------- console

async function openConsole(tool?: string, params?: Record<string, string>) {
  const hash = new URLSearchParams({ ...(tool ? { tool } : {}), ...(params ?? {}) }).toString();
  const url = chrome.runtime.getURL(`${CONSOLE_PATH}${hash ? `#${hash}` : ''}`);
  const existing = await chrome.tabs.query({ url: chrome.runtime.getURL(`${CONSOLE_PATH}*`) });
  if (existing[0]?.id) {
    await chrome.tabs.update(existing[0].id, { active: true, ...(hash ? { url } : {}) });
    if (existing[0].windowId) await chrome.windows.update(existing[0].windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
}

/**
 * Open the popup UI as a normal, freely resizable window (Chrome popups cannot
 * be resized). Re-uses an existing window and restores the last size/position.
 */
async function openDetached(tabId?: number) {
  const base = chrome.runtime.getURL('popup.html');
  const url = `${base}?detached=1${tabId !== undefined ? `&tabId=${tabId}` : ''}`;
  const existing = await chrome.tabs.query({ url: `${base}*` });
  const detached = existing.find((t) => t.url?.includes('detached=1'));
  if (detached?.id && detached.windowId !== undefined) {
    await chrome.tabs.update(detached.id, { url });
    await chrome.windows.update(detached.windowId, { focused: true });
    return true;
  }
  const saved = await StorageService.get<{ width: number; height: number; left?: number; top?: number } | null>(StorageKeys.popupWindowBounds, null);
  const win = await chrome.windows.getLastFocused().catch(() => undefined);
  const width = saved?.width ?? 520;
  const height = saved?.height ?? Math.min(900, Math.round((win?.height ?? 900) * 0.85));
  const left = saved?.left ?? (win?.left !== undefined && win?.width ? win.left + win.width - width - 24 : undefined);
  const top = saved?.top ?? (win?.top !== undefined ? win.top + 64 : undefined);
  await chrome.windows.create({ url, type: 'popup', width, height, left, top, focused: true });
  return true;
}

// ---------------------------------------------------------------- side panel

/** What the toolbar button opens. Kept in memory so a click can be answered at once: Chrome opens the panel only during the click. */
let launchMode: 'dock' | 'popup' = 'dock';

async function applyLaunchMode() {
  const { popup } = await SettingsService.get();
  launchMode = popup.mode === 'dock' && chrome.sidePanel ? 'dock' : 'popup';
  await chrome.action.setPopup({ popup: launchMode === 'dock' ? '' : 'popup.html' });
  await chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: launchMode === 'dock' });
}

/**
 * Open the side panel of a window, optionally on a tool. Must run before any await: Chrome accepts sidePanel.open()
 * only while it is still handling the user's click.
 */
function openPanel(windowId: number | undefined, tool?: string, tabId?: number): Promise<unknown> {
  if (!chrome.sidePanel?.open || windowId === undefined) return tool ? openConsole(tool) : openDetached(tabId);
  const opened = chrome.sidePanel.open({ windowId });
  const request: PanelRequest | null = tool ? { tool, tabId, windowId, at: Date.now() } : null;
  const stored = request ? StorageService.set(StorageKeys.panelRequest, request, 'session') : Promise.resolve();
  return Promise.all([opened, stored]).then(() => true);
}

/**
 * Remove site data for Dataverse org origins only (chrome.browsingData with an
 * origins filter). The HTTP cache cannot be filtered by origin in Chrome, so it
 * is only cleared (globally) when explicitly requested.
 */
async function clearSiteData(origins: string[], types: string[], reloadTabs: boolean) {
  const valid = origins.map(normalizeOrigin).filter((o) => isDataverseUrl(o));
  if (!valid.length) throw new Error('No valid Dataverse origins to clear.');
  const perOrigin: chrome.browsingData.DataTypeSet = {
    cookies: types.includes('cookies'),
    cacheStorage: types.includes('cacheStorage'),
    serviceWorkers: types.includes('serviceWorkers'),
    indexedDB: types.includes('indexedDB'),
    localStorage: types.includes('localStorage'),
  };
  if (Object.values(perOrigin).some(Boolean)) await chrome.browsingData.remove({ origins: valid }, perOrigin);
  if (types.includes('httpCache')) await chrome.browsingData.removeCache({});
  let reloaded = 0;
  if (reloadTabs) {
    for (const o of valid) {
      for (const t of await findCrmTabs(o)) {
        await chrome.tabs.reload(t.id!, { bypassCache: true }).catch(() => undefined);
        reloaded++;
      }
    }
  }
  tabTransport.clear();
  console.info('[PPSC] cleared site data', valid, types, `reloaded ${reloaded} tab(s)`);
  return { origins: valid, cleared: types, reloadedTabs: reloaded };
}

async function toast(tabId: number, message: string, tone: 'info' | 'success' | 'error' = 'info') {
  const m: ContentMessage = { type: 'content.toast', message, tone };
  await chrome.tabs.sendMessage(tabId, m).catch(() => undefined);
}

async function copyInTab(tabId: number, text: string, label: string) {
  const m: ContentMessage = { type: 'content.copy', text, label };
  await chrome.tabs.sendMessage(tabId, m).catch(() => undefined);
}

// ---------------------------------------------------------------- badge

/** The user PPSC acts as in an environment, whichever storage holds it. */
async function impersonationOf(origin: string): Promise<{ target?: { fullname?: string } } | undefined> {
  const active = await StorageService.get<Record<string, { target?: { fullname?: string } }>>(StorageKeys.impersonationActive, {}, 'session');
  const persisted = await StorageService.get<Record<string, { target?: { fullname?: string } }>>(StorageKeys.impersonationPersisted, {});
  return active[origin] ?? persisted[origin];
}

async function updateBadge(tabId: number, url?: string) {
  if (!url || !isDataverseUrl(url)) {
    await chrome.action.setBadgeText({ tabId, text: '' }).catch(() => undefined);
    return;
  }
  const envs = await EnvironmentService.list();
  const env = envs.find((e) => e.id === normalizeOrigin(url));
  const impersonating = !!(env && (await impersonationOf(env.id)));
  await chrome.action.setBadgeText({ tabId, text: impersonating ? 'IMP' : env ? env.type.slice(0, 4) : 'D365' }).catch(() => undefined);
  await chrome.action.setBadgeBackgroundColor({ tabId, color: impersonating ? '#d946ef' : env?.color ?? '#6366f1' }).catch(() => undefined);
}

async function refreshAllBadges() {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.filter((t) => t.id !== undefined).map((t) => updateBadge(t.id!, t.url)));
}

// ---------------------------------------------------------------- commands

async function runCommand(command: string, from?: chrome.tabs.Tab) {
  if (command === 'open-side-panel') return openPanel(from?.windowId, undefined, from?.id);
  const tab = await activeTab();
  const tabId = tab?.id;
  switch (command) {
    case 'open-console':
      return openConsole();
    case 'open-all-attributes':
      return openConsole('all-attributes', tabId ? { tabId: String(tabId) } : undefined);
    case 'open-form-inspector':
      return openConsole('form-inspector', tabId ? { tabId: String(tabId) } : undefined);
    case 'open-god-mode': {
      // Toggle GOD Mode directly on the active form (client-side, restorable).
      if (!tabId || !tab?.url || !isDataverseUrl(tab.url)) return;
      const st = await execInPage<{ enabled: boolean }>(tabId, 'godModeState');
      const r = await execInPage<{ enabled: boolean; error?: string; counts: Record<string, number>; restricted: string[] }>(tabId, 'godMode', [!st?.enabled]);
      if (r?.error) await toast(tabId, `PPSC: ${r.error}`, 'error');
      else await toast(tabId, r.enabled ? `PPSC GOD Mode ON: ${r.counts.shown} shown, ${r.counts.optional} optional, ${r.counts.enabled} enabled${r.restricted.length ? `, ${r.restricted.length} kept read-only (field security)` : ''}` : 'PPSC GOD Mode OFF: form restored', 'success');
      return;
    }
    case 'copy-record-id': {
      if (!tabId) return;
      const ctx = await pageContext(tabId);
      if (ctx.recordId) await copyInTab(tabId, ctx.recordId, 'Record ID');
      else await toast(tabId, 'PPSC: no record is open in this tab.', 'error');
      return;
    }
    case 'toggle-logical-names': {
      if (!tabId || !tab?.url || !isDataverseUrl(tab.url)) return;
      const st = await execInPage<{ enabled: boolean }>(tabId, 'getLogicalNameState');
      const r = await execInPage<{ enabled: boolean; counts: Record<string, number> }>(tabId, 'toggleLogicalNames', [!st?.enabled]);
      await toast(tabId, r?.enabled ? `PPSC: logical names ON (${r.counts.controls} fields, ${r.counts.tabs} tabs, ${r.counts.sections} sections)` : 'PPSC: original labels restored', 'success');
      return;
    }
  }
}

chrome.commands.onCommand.addListener((c, tab) => void runCommand(c, tab));

// ---------------------------------------------------------------- context menu

const CRM_PATTERNS = ['https://*.dynamics.com/*', 'https://*.dynamics.cn/*', 'https://*.microsoftdynamics.us/*', 'https://*.appsplatform.us/*'];

function createMenus() {
  chrome.contextMenus.removeAll(() => {
    const items: [string, string][] = [
      ['ppsc-panel', 'Open the PPSC side panel'],
      ['ppsc-copy-id', 'Copy record ID'],
      ['ppsc-copy-entity', 'Copy table logical name'],
      ['ppsc-copy-url', 'Copy record URL'],
      ['ppsc-toggle-ln', 'Logical Names (Toggle)'],
      ['ppsc-all-attrs', 'Open All Attributes in PPSC'],
      ['ppsc-god-toggle', 'Toggle GOD Mode (show/unlock all fields)'],
      ['ppsc-inspector', 'Open Form Inspector in PPSC'],
    ];
    chrome.contextMenus.create({ id: 'ppsc-root', title: 'Power Platform Super Console', contexts: ['page', 'selection', 'link'], documentUrlPatterns: CRM_PATTERNS });
    for (const [id, title] of items) chrome.contextMenus.create({ id, parentId: 'ppsc-root', title, contexts: ['page', 'selection', 'link'], documentUrlPatterns: CRM_PATTERNS });
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === 'ppsc-panel') return void openPanel(tab.windowId, undefined, tab.id);
  const tabId = tab.id;
  if (info.menuItemId === 'ppsc-toggle-ln') return runCommand('toggle-logical-names');
  if (info.menuItemId === 'ppsc-all-attrs') return openConsole('all-attributes', { tabId: String(tabId) });
  if (info.menuItemId === 'ppsc-god-toggle') return runCommand('open-god-mode');
  if (info.menuItemId === 'ppsc-inspector') return openConsole('form-inspector', { tabId: String(tabId) });
  const ctx = await pageContext(tabId);
  if (info.menuItemId === 'ppsc-copy-id') {
    if (ctx.recordId) await copyInTab(tabId, ctx.recordId, 'Record ID');
    else await toast(tabId, 'PPSC: no record is open.', 'error');
  } else if (info.menuItemId === 'ppsc-copy-entity') {
    if (ctx.entityName) await copyInTab(tabId, ctx.entityName, 'Table logical name');
    else await toast(tabId, 'PPSC: no table context on this page.', 'error');
  } else if (info.menuItemId === 'ppsc-copy-url') {
    if (ctx.entityName && ctx.recordId) await copyInTab(tabId, recordUrl(ctx.origin, ctx.entityName, ctx.recordId, ctx.appId), 'Record URL');
    else await toast(tabId, 'PPSC: no record is open.', 'error');
  }
});

// ---------------------------------------------------------------- lifecycle

/** Inject the content script into CRM tabs that were open before install/update. */
async function injectIntoOpenTabs() {
  const tabs = await chrome.tabs.query({ url: CRM_PATTERNS });
  await Promise.all(
    tabs
      .filter((t) => t.id !== undefined && !t.discarded && t.url && isDataverseUrl(t.url))
      .map((t) => chrome.scripting.executeScript({ target: { tabId: t.id! }, files: ['content.js'] }).catch(() => undefined)),
  );
}

chrome.runtime.onInstalled.addListener(() => {
  createMenus();
  void refreshAllBadges();
  void injectIntoOpenTabs();
});
chrome.runtime.onStartup.addListener(() => {
  void TempAuth.clear(); // temporary connections never outlive the browser session
  createMenus();
  void refreshAllBadges();
});
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.url || change.status === 'complete') void updateBadge(tabId, tab.url);
});
chrome.storage.onChanged.addListener((changes) => {
  if (StorageKeys.impersonationActive in changes || StorageKeys.impersonationPersisted in changes || StorageKeys.environments in changes) void refreshAllBadges();
});

// Only reached when neither a popup nor the panel behaviour is set (e.g. the first click before settings were read).
chrome.action.onClicked.addListener((tab) => void (launchMode === 'dock' ? openPanel(tab.windowId, undefined, tab.id) : openDetached(tab.id)));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && StorageKeys.settings in changes) void applyLaunchMode().catch(() => undefined);
});
void applyLaunchMode().catch((e) => console.warn('[PPSC] toolbar button', e));

// ---------------------------------------------------------------- router

async function handle(msg: BackgroundMessage, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (msg.type) {
    case 'ping':
      return 'pong';
    case 'dv.fetch':
      return stayAwake(dvFetch(msg));
    case 'dv.abort':
      return dvAbort(msg.requestId);
    case 'imp.rule.set':
      return setImpersonationRule(msg.envUrl, msg.header, msg.value);
    case 'imp.rule.clear':
      return clearImpersonationRule(msg.envUrl);
    case 'imp.tabs.reload': {
      const tabs = await findCrmTabs(msg.envUrl);
      await Promise.all(tabs.map((t) => chrome.tabs.reload(t.id!, { bypassCache: true }).catch(() => undefined)));
      return tabs.length;
    }
    case 'dv.diagnose':
      return diagnose(msg.envUrl, msg.apiVersion, msg.preferTabId);
    case 'window.openDetached':
      return openDetached(msg.tabId);
    case 'browsing.clear':
      return clearSiteData(msg.origins, msg.types, msg.reloadTabs);
    case 'page.context':
      return pageContext(msg.tabId);
    case 'page.exec': {
      // The rail acts on the page it is drawn on, never on whichever tab is active.
      const own = sender.tab?.id !== undefined && sender.url && !sender.url.startsWith(chrome.runtime.getURL('')) ? sender.tab.id : undefined;
      const tab = await resolveTab(own ?? msg.tabId, msg.envUrl);
      if (!tab?.id || !tab.url || !isDataverseUrl(tab.url)) throw new Error('No Dataverse page is open. Open a model-driven app tab for this environment.');
      const work = execInPage(tab.id, msg.op, msg.args ?? []);
      return HEAVY_OPS.has(msg.op) && sender.url?.startsWith(chrome.runtime.getURL('sidepanel.html')) ? panelRead(tab.id, work) : work;
    }
    case 'rail.open':
      return openPanel(sender.tab?.windowId, msg.tool, sender.tab?.id);
    case 'rail.state': {
      if (sender.tab?.id === undefined || !sender.url) throw new Error('Only the rail can ask for this.');
      const [state, imp] = await Promise.all([execInPage<RailState>(sender.tab.id, 'railState'), impersonationOf(normalizeOrigin(sender.url))]);
      return { ...state, impersonating: imp ? imp.target?.fullname ?? 'another user' : undefined } satisfies RailState;
    }
    case 'tabs.findCrm':
      return (await findCrmTabs(msg.origin)).map<CrmTabInfo>((t) => ({ tabId: t.id!, url: t.url!, title: t.title, active: !!t.active }));
    case 'console.open':
      return openConsole(msg.tool, msg.params);
    case 'navigate':
      if (!/^https:\/\//i.test(msg.url)) throw new Error('Only https URLs can be opened.');
      if (msg.tabId !== undefined && !msg.newTab) await chrome.tabs.update(msg.tabId, { url: msg.url, active: true });
      else await chrome.tabs.create({ url: msg.url });
      return true;
    case 'auth.signIn': {
      const env = (await EnvironmentService.list()).find((e) => e.id === msg.envId);
      if (!env) throw new Error('Environment not found');
      return { strategy: env.authStrategy, ...(await entraSignIn(env)) };
    }
    case 'auth.signOut':
      return { strategy: 'entra-pkce', ...(await entraSignOut(msg.envId)) };
    case 'auth.status': {
      const env = (await EnvironmentService.list()).find((e) => e.id === msg.envId);
      return { strategy: env?.authStrategy ?? 'browser-session', ...(await entraStatus(msg.envId)) };
    }
    case 'conn.start':
      return TempAuth.start(msg.connectionString, { ownerTabId: msg.ownerTabId ?? sender.tab?.id, interactive: msg.interactive });
    case 'conn.poll':
      return TempAuth.poll(msg.id);
    case 'conn.clear':
      await TempAuth.clear(msg.id);
      return true;
    case 'content.detected':
      if (sender.tab?.id !== undefined) await updateBadge(sender.tab.id, msg.url);
      return true;
    default:
      throw new Error(`Unknown message ${(msg as { type: string }).type}`);
  }
}

chrome.runtime.onMessage.addListener((msg: BackgroundMessage, sender, sendResponse) => {
  handle(msg, sender).then(
    (data) => sendResponse({ ok: true, data } satisfies MessageResult<unknown>),
    (e: unknown) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) } satisfies MessageResult<unknown>),
  );
  return true; // async response
});
