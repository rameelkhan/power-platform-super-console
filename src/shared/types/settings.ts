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
  /** Built-in favourites already offered to this user, so a tool they removed later is never added back. */
  popupFavoritesSeen?: string[];
  /** Tools starred in the console sidebar (tool ids). Separate from the popup, whose tiles are not always console tools. */
  consoleFavorites: string[];
  /** Set once the banner default (thin line + label) has been applied to settings saved before it became the default. */
  bannerStyleMigrated?: boolean;
  popup: {
    /** dock = browser side panel; auto = popup sized from screen resolution; custom = popup of fixed size; window = resizable window. */
    mode: 'dock' | 'auto' | 'custom' | 'window';
    width: number;
    height: number;
  };
  /** Set once the side panel became the default for settings saved before it existed. */
  dockMigrated?: boolean;
  display: { textSize: 'normal' | 'large' | 'xlarge'; density: 'comfortable' | 'compact' };
  /** The strip on the edge of Dynamics 365 pages. */
  rail: { enabled: boolean; side: 'left' | 'right'; collapsed: boolean; pinned: string[] };
}

export const TEXT_SCALE = { normal: 1, large: 1.12, xlarge: 1.25 } as const;

/** Tools offered on the rail until the user chooses others. */
export const DEFAULT_RAIL_TOOLS = ['find-on-form', 'all-attributes', 'debug-switches'] as const;
export const MAX_RAIL_TOOLS = 6;

export const DEFAULT_SHORTCUTS: ShortcutBinding[] = [
  { id: 'global-search', label: 'Global search', keys: 'mod+k' },
  { id: 'open-all-attributes', label: 'Open All Attributes', keys: 'mod+alt+a' },
  { id: 'open-god-mode', label: 'Open GOD Mode', keys: 'mod+alt+g' },
  { id: 'open-form-inspector', label: 'Open Form Inspector', keys: 'mod+alt+i' },
  { id: 'open-playground', label: 'Open Web API Playground', keys: 'mod+alt+w' },
  { id: 'toggle-theme', label: 'Toggle theme', keys: 'mod+alt+t' },
  { id: 'close-tab', label: 'Close workspace tab', keys: 'alt+w' },
];

/**
 * Favourite tools shown until the user changes them (shown alphabetically): Audit History, Create / Update Record,
 * FetchXML Builder, Form Data Filler, GOD Mode, JavaScript Manager, Logical Names (Toggle), Option Set Explorer,
 * Plugin Trace Logs, Power Pages Code Studio, Record Clone, Table Dependency Explorer, Translation Manager, User Settings,
 * and the Custom Action & Custom API Tester (listed first, alphabetically: "Custom…" sorts after "Create…" in the popup).
 */
export const DEFAULT_POPUP_FAVORITES = [
  'action-tester', 'audit-history', 'record-editor', 'fetchxml-builder', 'form-filler', 'god-mode', 'javascript', 'toggle-ln',
  'option-sets', 'plugin-traces', 'portal-editor', 'record-cloner', 'table-automation', 'translations', 'user-settings',
] as const;

/**
 * Tools that became default favourites after the first release. People who already customised their favourites get each of
 * them added once (at the end); if they remove it afterwards it stays removed.
 */
export const LATER_DEFAULT_FAVORITES = ['action-tester'] as const;

export const DEFAULT_SETTINGS: PpscSettings = {
  banner: { enabled: true, position: 'top', style: 'line' },
  bannerStyleMigrated: true,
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
  popup: { mode: 'dock', width: 520, height: 600 },
  dockMigrated: true,
  display: { textSize: 'normal', density: 'comfortable' },
  rail: { enabled: true, side: 'right', collapsed: false, pinned: [...DEFAULT_RAIL_TOOLS] },
  popupFavorites: [...DEFAULT_POPUP_FAVORITES],
  consoleFavorites: [],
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
