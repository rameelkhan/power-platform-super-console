import type { ImpersonationHeaderMode } from './impersonation';

export type Theme = 'dark' | 'light' | 'system';

export interface ShortcutBinding {
  id: string;
  label: string;
  keys: string; // e.g. "mod+k"
}

import type { BannerSettings } from '../utils/banner';

export interface PpscSettings {
  /** In-page environment banner (name + type + colour) on Dataverse pages. */
  banner: BannerSettings;
  theme: Theme;
  readOnlyMode: boolean;
  defaultApiVersion: string;
  requestTimeoutMs: number;
  maxRetries: number;
  pageSize: number;
  showLogicalNamesByDefault: boolean;
  confirmWritesInProduction: boolean;
  impersonation: {
    headerMode: ImpersonationHeaderMode;
    /** Allow the legacy MSCRMCallerID header at all. */
    allowLegacyHeader: boolean;
    /** Pre-select (never activate) the last target when PPSC opens. */
    restoreLastTarget: boolean;
    /** true = active impersonation lives in chrome.storage.session only. */
    sessionOnly: boolean;
    /** Allow the tab-wide declarativeNetRequest fallback (also changes the CRM page identity). */
    allowNetworkRule?: boolean;
  };
  operationLogLimit: number;
  shortcuts: ShortcutBinding[];
  /** Popup favourite tools, in display order (ids of popup actions). */
  popupFavorites: string[];
  /** Set once the user adds, removes or reorders favourites; until then they are shown alphabetically. */
  popupFavoritesCustomized?: boolean;
  popup: {
    /** auto = sized from screen resolution; custom = fixed size; window = always open as resizable window. */
    mode: 'auto' | 'custom' | 'window';
    width: number;
    height: number;
  };
}

export const DEFAULT_SHORTCUTS: ShortcutBinding[] = [
  { id: 'global-search', label: 'Global search', keys: 'mod+k' },
  { id: 'open-all-attributes', label: 'Open All Attributes', keys: 'mod+alt+a' },
  { id: 'open-god-mode', label: 'Open GOD Mode', keys: 'mod+alt+g' },
  { id: 'open-form-inspector', label: 'Open Form Inspector', keys: 'mod+alt+i' },
  { id: 'open-playground', label: 'Open Web API Playground', keys: 'mod+alt+w' },
  { id: 'toggle-theme', label: 'Toggle theme', keys: 'mod+alt+t' },
  { id: 'close-tab', label: 'Close workspace tab', keys: 'alt+w' },
];

export const DEFAULT_SETTINGS: PpscSettings = {
  banner: { enabled: true, position: 'top', style: 'bar' },
  theme: 'dark',
  readOnlyMode: false,
  defaultApiVersion: 'v9.2',
  requestTimeoutMs: 30_000,
  maxRetries: 3,
  pageSize: 100,
  showLogicalNamesByDefault: false,
  confirmWritesInProduction: true,
  impersonation: {
    headerMode: 'CallerObjectId',
    allowLegacyHeader: false,
    restoreLastTarget: true,
    sessionOnly: true,
    allowNetworkRule: true,
  },
  operationLogLimit: 500,
  shortcuts: DEFAULT_SHORTCUTS,
  popup: { mode: 'auto', width: 520, height: 600 },
  popupFavorites: ['copy-id', 'all-attributes', 'impersonation', 'access-checker', 'playground', 'clear-site-data'],
};

export interface OperationLogEntry {
  id: string;
  at: string;
  environmentId: string;
  method: string;
  /** Path without query values that could contain record data. */
  path: string;
  status: number;
  durationMs: number;
  operation?: string;
  impersonatedAs?: string;
  identity: 'authenticated' | 'impersonated';
  ok: boolean;
}
