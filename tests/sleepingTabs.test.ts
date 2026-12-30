import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PluginRegistrationService } from '../src/shared/services/plugins/PluginRegistrationService';
import { MockTransport, json, makeClient, makeEnv } from './helpers';

const ORG = 'https://contoso.crm.dynamics.com';
const never = () => new Promise<never>(() => undefined);

/** The background worker against a fake browser: `asleep` tabs never answer. */
async function worker(tabs: { id: number; frozen?: boolean }[], asleep: Set<number>, direct: () => Promise<Response>) {
  vi.resetModules();
  const on: Record<string, ((...a: any[]) => void)[]> = {};
  const event = (name: string) => ({ addListener: (f: (...a: any[]) => void) => void (on[name] ??= []).push(f), removeListener: () => undefined });
  const asked: number[] = [];
  const awake: number[] = [];
  const reply = (id: number, m: any) => { asked.push(id); return asleep.has(id) ? never() : Promise.resolve(m.type === 'content.ping' ? 'pong' : { status: 200, statusText: 'OK', headers: {}, bodyText: '{}', durationMs: 1 }); };
  const real = (globalThis as any).chrome;
  const areas = { get: async () => ({}), set: async () => undefined, remove: async () => undefined, setAccessLevel: async () => undefined };
  const any = (extra: object) => new Proxy(extra as any, { get: (t, k: string) => (k in t ? t[k] : k.startsWith('on') ? event(k) : async () => undefined) });
  vi.stubGlobal('chrome', any({
    storage: { local: areas, session: areas, sync: areas, onChanged: event('storage') },
    runtime: any({ getPlatformInfo: async () => { awake.push(Date.now()); return {}; }, getURL: (p: string) => `chrome-extension://x/${p}`, getManifest: () => ({ version: '1' }), onMessage: event('message') }),
    tabs: any({ query: async () => tabs.map((t) => ({ ...t, url: `${ORG}/main.aspx`, discarded: false })), sendMessage: reply, onActivated: event('activated') }),
    scripting: any({ executeScript: ({ target }: any) => { asked.push(target.tabId); return asleep.has(target.tabId) ? never() : Promise.resolve([{ result: 1 }]); } }),
    commands: any({}), contextMenus: any({}), action: any({}), sidePanel: any({}), alarms: any({}), windows: any({}), permissions: any({}), identity: any({}), webNavigation: any({}),
    declarativeNetRequest: any({ getSessionRules: async () => [] }),
  }));
  vi.stubGlobal('fetch', vi.fn(direct));
  await import('../src/background/index');
  let n = 0;
  const send = async (method = 'GET') => {
    const t0 = Date.now(); asked.length = 0;
    const answer = new Promise<any>((r) => on.message[0]({ type: 'dv.fetch', envUrl: ORG, request: { requestId: `r${++n}`, url: `${ORG}/api/data/v9.2/WhoAmI`, method, headers: {}, timeoutMs: 30_000 } }, {}, r));
    let done = false; void answer.then(() => { done = true; });
    while (!done) await vi.advanceTimersByTimeAsync(100);
    const { data } = await answer;
    return { via: data.via, status: data.status, waited: Date.now() - t0, asked: [...asked] };
  };
  return { send, awake, activate: (tabId: number) => on.activated.forEach((f) => f({ tabId })), restore: () => vi.stubGlobal('chrome', real) };
}
const ok = async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });

describe('requests while CRM tabs are asleep', () => {
  let w: Awaited<ReturnType<typeof worker>>;
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { w.restore(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('waits for a sleeping tab once, not for every request, and uses it again when it is opened', async () => {
    const asleep = new Set([1]);
    w = await worker([{ id: 1 }], asleep, ok);
    const first = await w.send(); const second = await w.send();
    expect(first.waited).toBeGreaterThanOrEqual(3900);
    expect([second.waited <= 200, second.asked, second.via, second.status]).toEqual([true, [], 'direct', 200]);
    asleep.clear(); w.activate(1);
    expect((await w.send()).via).toBe('content-script');
  });
  it('does not wait at all when the browser says the tab is frozen, and prefers a tab that is awake', async () => {
    w = await worker([{ id: 1, frozen: true }, { id: 2 }], new Set([1]), ok);
    const r = await w.send();
    expect([r.waited <= 200, r.via, r.asked.includes(1)]).toEqual([true, 'content-script', false]);
  });
  it('stays awake while it waits for a slow answer, and not longer', async () => {
    w = await worker([], new Set(), () => new Promise((r) => { setTimeout(() => void ok().then(r), 29_000); }));
    expect((await w.send('PATCH')).status).toBe(200);
    expect(w.awake).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.awake).toHaveLength(1);
  });
  it('still tries the skipped tab when the direct way is not signed in, but never repeats a write after a network error', async () => {
    w = await worker([{ id: 1, frozen: true }], new Set(), async () => new Response('', { status: 401 }));
    expect(await w.send('POST')).toMatchObject({ via: 'content-script', status: 200 });
    w.restore();
    w = await worker([{ id: 1, frozen: true }], new Set(), async () => { throw new TypeError('Failed to fetch'); });
    expect((await w.send('POST')).asked).toEqual([]);
    expect(await w.send('GET')).toMatchObject({ via: 'content-script', status: 200 });
  });
});

describe('classes of a large assembly', () => {
  it('reads the steps in several requests at the same time and keeps them complete', async () => {
    const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
    let running = 0; let most = 0;
    const t = new MockTransport(async (req) => {
      const url = decodeURIComponent(req.url);
      most = Math.max(most, ++running); await new Promise((r) => setTimeout(r, 3)); running--;
      if (url.includes('/plugintypes?')) return json({ value: Array.from({ length: 100 }, (_, i) => ({ plugintypeid: id(i + 1), typename: `T${i}` })) });
      if (url.includes('/sdkmessageprocessingsteps?')) return json({ value: [...url.matchAll(/_plugintypeid_value eq (\S+)/g)].map((m) => ({ sdkmessageprocessingstepid: m[1].replace(/^0/, '1'), _plugintypeid_value: m[1], name: 's', statecode: 0 })) });
      return json({ value: [] });
    });
    const types = await PluginRegistrationService.types(makeClient(makeEnv(), t as never) as never, id(999));
    expect(types).toHaveLength(100);
    expect(types.every((x) => x.steps.length === 1)).toBe(true);
    expect([most > 1, most <= 6]).toEqual([true, true]);
  });
});
