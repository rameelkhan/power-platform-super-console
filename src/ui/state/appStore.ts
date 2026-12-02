import { create } from 'zustand';
import { StorageKeys, StorageService } from '../../shared/storage/StorageService';
import { EnvironmentService } from '../../shared/services/EnvironmentService';
import { ImpersonationService } from '../../shared/services/ImpersonationService';
import { SettingsService, mergeSettings } from '../../shared/services/SettingsService';
import { PageService } from '../../shared/services/PageService';
import { AuthenticationService } from '../../shared/services/AuthenticationService';
import { createClient } from '../../shared/services/clientFactory';
import type { AuthenticatedIdentity, CrmPageContext, DataverseEnvironment } from '../../shared/types/environment';
import type { ImpersonationContext } from '../../shared/types/impersonation';
import { DEFAULT_SETTINGS, type PpscSettings } from '../../shared/types/settings';
import { newId } from '../../shared/utils/guid';
import { describeError } from '../../shared/dataverse/errors';

export interface Notification {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message?: string;
  at: number;
  sticky?: boolean;
}

export interface AppState {
  ready: boolean;
  surface: 'popup' | 'console';
  settings: PpscSettings;
  environments: DataverseEnvironment[];
  activeEnvId: string | null;
  impersonation: Record<string, ImpersonationContext>;
  pageContext: CrmPageContext | null;
  contextLoading: boolean;
  identities: Record<string, AuthenticatedIdentity | { error: string }>;
  notifications: Notification[];
  history: Notification[];
  preferTabId?: number;

  init: (surface: 'popup' | 'console', opts?: { tabId?: number }) => Promise<void>;
  refreshContext: (tabId?: number) => Promise<CrmPageContext | null>;
  setActiveEnv: (id: string | null) => Promise<void>;
  loadIdentity: (envId: string, force?: boolean) => Promise<AuthenticatedIdentity | null>;
  updateSettings: (patch: Partial<PpscSettings>) => Promise<void>;
  notify: (n: Omit<Notification, 'id' | 'at'>) => void;
  notifyError: (title: string, e: unknown) => void;
  dismiss: (id: string) => void;
}

let unsubscribe: (() => void) | null = null;

async function reloadImpersonation(): Promise<Record<string, ImpersonationContext>> {
  return ImpersonationService.getAll();
}

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  surface: 'console',
  settings: DEFAULT_SETTINGS,
  environments: [],
  activeEnvId: null,
  impersonation: {},
  pageContext: null,
  contextLoading: false,
  identities: {},
  notifications: [],
  history: [],

  async init(surface, opts = {}) {
    const [settings, environments, activeEnvId, impersonation] = await Promise.all([
      SettingsService.get(),
      EnvironmentService.list(),
      EnvironmentService.getActiveId(),
      reloadImpersonation(),
    ]);
    set({ surface, settings, environments, activeEnvId, impersonation, ready: true, preferTabId: opts.tabId });

    // Single source of truth: chrome.storage. Every change made by any surface
    // (popup, console, service worker) is reflected here immediately.
    unsubscribe?.();
    unsubscribe = StorageService.subscribe(async (changes) => {
      if (StorageKeys.settings in changes) set({ settings: mergeSettings(changes[StorageKeys.settings].newValue) });
      if (StorageKeys.environments in changes) set({ environments: (changes[StorageKeys.environments].newValue as DataverseEnvironment[]) ?? [] });
      if (StorageKeys.activeEnvironmentId in changes) set({ activeEnvId: (changes[StorageKeys.activeEnvironmentId].newValue as string) ?? null });
      if (StorageKeys.impersonationActive in changes || StorageKeys.impersonationPersisted in changes) set({ impersonation: await reloadImpersonation() });
    });

    const ctx = await get().refreshContext(opts.tabId);
    // Auto-select the environment of the CRM tab the popup was opened on.
    if (surface === 'popup' && ctx?.isCrmPage && ctx.origin && ctx.origin !== get().activeEnvId) {
      await get().setActiveEnv(ctx.origin);
    } else if (!get().activeEnvId && ctx?.isCrmPage && ctx.origin) {
      await get().setActiveEnv(ctx.origin);
    }
  },

  async refreshContext(tabId) {
    set({ contextLoading: true });
    try {
      const ctx = await PageService.context(tabId ?? get().preferTabId);
      set({ pageContext: ctx, environments: await EnvironmentService.list() });
      if (ctx.isCrmPage && ctx.tabId > 0 && get().surface === 'popup') set({ preferTabId: ctx.tabId });
      return ctx;
    } catch {
      set({ pageContext: null });
      return null;
    } finally {
      set({ contextLoading: false });
    }
  },

  async setActiveEnv(id) {
    await EnvironmentService.setActive(id);
    set({ activeEnvId: id });
  },

  async loadIdentity(envId, force = false) {
    const cached = get().identities[envId];
    if (cached && !force && !('error' in cached)) return cached;
    const env = get().environments.find((e) => e.id === envId);
    if (!env) return null;
    try {
      const id = await AuthenticationService.getAuthenticatedIdentity(createClient(env, { preferTabId: get().preferTabId }));
      set({ identities: { ...get().identities, [envId]: id } });
      if (id.organizationId && !env.organizationId) await EnvironmentService.patch(envId, { organizationId: id.organizationId });
      return id;
    } catch (e) {
      set({ identities: { ...get().identities, [envId]: { error: describeError(e).message } } });
      return null;
    }
  },

  async updateSettings(patch) {
    const next = await SettingsService.update(patch);
    set({ settings: next });
  },

  notify(n) {
    const item: Notification = { ...n, id: newId(), at: Date.now() };
    set({ notifications: [...get().notifications, item].slice(-5), history: [item, ...get().history].slice(0, 100) });
    if (!n.sticky) setTimeout(() => get().dismiss(item.id), n.tone === 'error' ? 9000 : 4000);
  },

  notifyError(title, e) {
    const d = describeError(e);
    get().notify({ tone: 'error', title, message: `${d.title}: ${d.message}${d.hint ? `\n${d.hint}` : ''}` });
  },

  dismiss(id) {
    set({ notifications: get().notifications.filter((n) => n.id !== id) });
  },
}));
