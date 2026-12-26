import type { TransportRequest, TransportResponse } from './dataverse';
import type { CrmPageContext } from './environment';

/** Operations that run inside the CRM page (MAIN world) via chrome.scripting. */
export type PageOperation =
  | 'getContext'
  | 'getFormSnapshot'
  | 'getFormFields'
  | 'getFormMap'
  | 'getSelectedRows'
  | 'getCommandBar'
  | 'setFieldValues'
  | 'clearFields'
  | 'toggleLogicalNames'
  | 'getLogicalNameState'
  | 'getFormStructure'
  | 'godMode'
  | 'godModeState'
  | 'tweaks'
  | 'jumpToField'
  | 'railState';

/** What the in-page rail shows. Field names and labels only, never values. */
export interface RailState {
  hasForm: boolean;
  entityName?: string;
  recordId?: string;
  userName?: string;
  orgName?: string;
  version?: string;
  dirty: { name: string; label: string; control?: string }[];
  /** How long the page needed to answer; the rail asks a slow page less often. */
  ms?: number;
  /** Name of the user PPSC acts as in this environment. */
  impersonating?: string;
}

/** A tool the rail asked the side panel of a window to open. */
export interface PanelRequest { tool: string; tabId?: number; windowId: number; at: number }

export type BackgroundMessage =
  | { type: 'dv.fetch'; envUrl: string; request: TransportRequest; preferTabId?: number; authStrategy?: 'browser-session' | 'entra-pkce' | 'temp-connection'; envId?: string }
  | { type: 'dv.abort'; requestId: string }
  | { type: 'imp.rule.set'; envUrl: string; header: 'CallerObjectId' | 'MSCRMCallerID'; value: string }
  | { type: 'imp.rule.clear'; envUrl?: string }
  | { type: 'imp.tabs.reload'; envUrl: string }
  | { type: 'dv.diagnose'; envUrl: string; apiVersion: string; preferTabId?: number }
  | { type: 'window.openDetached'; tabId?: number }
  | { type: 'browsing.clear'; origins: string[]; types: ('cookies' | 'cacheStorage' | 'serviceWorkers' | 'indexedDB' | 'localStorage' | 'httpCache')[]; reloadTabs: boolean }
  | { type: 'page.context'; tabId?: number }
  | { type: 'page.exec'; tabId?: number; envUrl?: string; op: PageOperation; args?: unknown[] }
  | { type: 'tabs.findCrm'; origin: string }
  | { type: 'console.open'; tool?: string; params?: Record<string, string> }
  | { type: 'navigate'; url: string; newTab?: boolean; tabId?: number }
  | { type: 'auth.signIn'; envId: string }
  | { type: 'auth.signOut'; envId: string }
  | { type: 'auth.status'; envId: string }
  | { type: 'conn.start'; connectionString: string; interactive?: boolean; ownerTabId?: number }
  | { type: 'conn.poll'; id: string }
  | { type: 'conn.clear'; id?: string }
  | { type: 'content.detected'; url: string }
  | { type: 'rail.state' }
  | { type: 'rail.open'; tool?: string }
  | { type: 'ping' };

export type ContentMessage =
  | { type: 'content.toast'; message: string; tone?: 'info' | 'success' | 'error' }
  | { type: 'content.copy'; text: string; label?: string }
  | { type: 'content.ping' }
  | { type: 'content.fetch'; request: TransportRequest };

export interface MessageResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export interface CrmTabInfo {
  tabId: number;
  url: string;
  title?: string;
  active: boolean;
}

export type FetchResult = MessageResult<TransportResponse>;
export type ContextResult = MessageResult<CrmPageContext>;
