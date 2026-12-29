/**
 * StorageService — thin typed wrapper over chrome.storage.local / .session.
 *
 * chrome.storage is PPSC's single source of truth: popup, full console and the
 * service worker all read/write here, and every UI subscribes to onChanged so
 * state changes made in one surface are reflected immediately in the others.
 *
 * - local:   configuration, collections, templates, drafts (persisted on disk)
 * - session: active impersonation, secret variables, OAuth tokens (memory only,
 *            cleared on browser restart, not exposed to content scripts)
 */
export type StorageArea = 'local' | 'session';

export const StorageKeys = {
  settings: 'ppsc.settings',
  environments: 'ppsc.environments',
  activeEnvironmentId: 'ppsc.activeEnvironmentId',
  collections: 'ppsc.collections',
  requestHistory: 'ppsc.requestHistory',
  savedQueries: 'ppsc.savedQueries',
  fillerTemplates: 'ppsc.fillerTemplates',
  codeDrafts: 'ppsc.codeDrafts',
  codeSnapshots: 'ppsc.codeSnapshots',
  operations: 'ppsc.operations',
  impersonationLastTarget: 'ppsc.impersonation.lastTarget',
  impersonationHistory: 'ppsc.impersonation.history',
  /** Active contexts when the user disabled session-only mode. */
  impersonationPersisted: 'ppsc.impersonation.persisted',
  /** session area */
  impersonationActive: 'ppsc.impersonation.active',
  secretVariables: 'ppsc.secretVariables',
  authTokens: 'ppsc.auth.tokens',
  /** Code Studio IntelliSense: pasted typings and the type-check switch. */
  portalIntellisense: 'ppsc.portal.intellisense',
  /** session area: temporary connection-string connections (Power Pages Site Transfer, Data Migrator). Memory only. */
  tempConnections: 'ppsc.temp.connections',
  logicalNamesEnabled: 'ppsc.logicalNamesEnabled',
  /** Record Inspector update history (attribute names + execution flags only, no values). */
  updateHistory: 'ppsc.updateHistory',
  /** Last size/position of the detached (resizable) popup window. */
  popupWindowBounds: 'ppsc.popupWindowBounds',
  /** Ids of the tools opened last (never tables, records or environments). */
  recentTools: 'ppsc.recentTools',
  /** session area: a tool the in-page rail asked the side panel to open. */
  panelRequest: 'ppsc.panelRequest',
  /** session area: command bar definitions read in the last hour (button names and rules, no record data). */
  ribbons: 'ppsc.ribbons',
  /** Display languages to set back when Translation Manager was closed while it read or saved form labels. */
  uiLanguageRestore: 'ppsc.uiLanguageRestore',
  /** Data Migrator draft plan (configuration only — never records or tokens). */
  migrationDraft: 'ppsc.migration.draft',
} as const;

type Listener = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: StorageArea) => void;

function area(a: StorageArea): chrome.storage.StorageArea {
  return a === 'session' ? chrome.storage.session : chrome.storage.local;
}

export const StorageService = {
  async get<T>(key: string, fallback: T, a: StorageArea = 'local'): Promise<T> {
    try {
      const res = await area(a).get(key);
      return (res[key] as T | undefined) ?? fallback;
    } catch {
      return fallback;
    }
  },

  async set<T>(key: string, value: T, a: StorageArea = 'local'): Promise<void> {
    await area(a).set({ [key]: value });
  },

  async remove(key: string, a: StorageArea = 'local'): Promise<void> {
    await area(a).remove(key);
  },

  /** Read-modify-write helper. */
  async update<T>(key: string, fallback: T, fn: (current: T) => T, a: StorageArea = 'local'): Promise<T> {
    const current = await StorageService.get<T>(key, fallback, a);
    const next = fn(current);
    await StorageService.set(key, next, a);
    return next;
  },

  async getAll(a: StorageArea = 'local'): Promise<Record<string, unknown>> {
    return area(a).get(null);
  },

  subscribe(listener: Listener): () => void {
    const handler = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
      if (areaName === 'local' || areaName === 'session') listener(changes, areaName);
    };
    chrome.storage.onChanged.addListener(handler);
    return () => chrome.storage.onChanged.removeListener(handler);
  },
};

/** Keys that are included in a configuration export (never session data). */
export const EXPORTABLE_KEYS: string[] = [
  StorageKeys.settings,
  StorageKeys.environments,
  StorageKeys.collections,
  StorageKeys.savedQueries,
  StorageKeys.fillerTemplates,
  StorageKeys.codeDrafts,
  StorageKeys.impersonationLastTarget,
];
