import '@testing-library/jest-dom/vitest';
import { beforeEach, vi } from 'vitest';

/**
 * In-memory chrome.* mock (MOCKED — not a real browser). Implements the subset
 * PPSC uses: storage.local/session with onChanged, runtime messaging stubs,
 * tabs/identity stubs.
 */
type Listener = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void;

function createArea(name: 'local' | 'session', listeners: Set<Listener>) {
  let data: Record<string, unknown> = {};
  const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  return {
    _reset() { data = {}; },
    async get(keys?: string | string[] | null) {
      if (keys === null || keys === undefined) return clone(data);
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of list) if (k in data) out[k] = clone(data[k]);
      return out;
    },
    async set(items: Record<string, unknown>) {
      const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
      for (const [k, v] of Object.entries(items)) {
        changes[k] = { oldValue: clone(data[k]), newValue: clone(v) };
        data[k] = clone(v);
      }
      listeners.forEach((l) => l(changes, name));
    },
    async remove(keys: string | string[]) {
      const list = Array.isArray(keys) ? keys : [keys];
      const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
      for (const k of list) {
        changes[k] = { oldValue: clone(data[k]) };
        delete data[k];
      }
      listeners.forEach((l) => l(changes, name));
    },
  };
}

const listeners = new Set<Listener>();
const local = createArea('local', listeners);
const session = createArea('session', listeners);

const chromeMock = {
  storage: {
    local,
    session,
    onChanged: {
      addListener: (l: Listener) => listeners.add(l),
      removeListener: (l: Listener) => listeners.delete(l),
    },
  },
  runtime: {
    sendMessage: vi.fn(async () => ({ ok: false, error: 'runtime.sendMessage not mocked in this test' })),
    getURL: (p: string) => `chrome-extension://ppsc-test/${p}`,
    getManifest: () => ({ version: '1.0.0' }),
    onMessage: { addListener: vi.fn() },
  },
  tabs: { query: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), sendMessage: vi.fn() },
  identity: { getRedirectURL: (p = '') => `https://ppsc-test.chromiumapp.org/${p}` },
};

(globalThis as any).chrome = chromeMock;

beforeEach(() => {
  local._reset();
  session._reset();
  chromeMock.runtime.sendMessage.mockClear();
});

if (!(globalThis as any).matchMedia) {
  (globalThis as any).matchMedia = (q: string) => ({ matches: q.includes('dark'), media: q, addEventListener() {}, removeEventListener() {} });
}
