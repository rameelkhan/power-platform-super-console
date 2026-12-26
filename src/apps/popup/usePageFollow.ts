import * as React from 'react';
import { useAppStore } from '../../ui/state/appStore';
import { StorageKeys, StorageService } from '../../shared/storage/StorageService';
import type { PanelRequest } from '../../shared/types/messages';
import type { CrmPageContext } from '../../shared/types/environment';
import { isDataverseUrl, parseCrmUrl } from '../../shared/utils/url';
import { resolveTargetTabId } from './target';

/** Does this tab still show what PPSC read last? Compares environment, table and record, not the whole address. Pure. */
export function samePage(ctx: CrmPageContext | null, tab: { id?: number; url?: string }): boolean {
  if (!ctx || ctx.tabId !== tab.id) return false;
  const a = parseCrmUrl(ctx.url);
  const b = parseCrmUrl(tab.url ?? '');
  return a?.origin === b?.origin && a?.entityName === b?.entityName && a?.recordId === b?.recordId && a?.pageType === b?.pageType;
}

/**
 * Side panel only: keeps PPSC on the page the user looks at. While a tool is open (`holding`) nothing switches by
 * itself, because the tool may hold unsaved input for the earlier record or environment: `moved` asks the user instead.
 */
export function usePageFollow(enabled: boolean, holding: boolean) {
  const refresh = useAppStore((s) => s.refreshContext);
  const setActive = useAppStore((s) => s.setActiveEnv);
  const [moved, setMoved] = React.useState(false);
  const held = React.useRef(holding);
  held.current = holding;

  const adopt = React.useCallback(async (tabId?: number) => {
    setMoved(false);
    const c = await refresh(tabId ?? (await resolveTargetTabId()));
    if (c?.isCrmPage && c.origin && c.origin !== useAppStore.getState().activeEnvId) await setActive(c.origin);
    return c;
  }, [refresh, setActive]);

  React.useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = (loaded: boolean) => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const id = await resolveTargetTabId().catch(() => undefined);
        const tab = id === undefined ? undefined : await chrome.tabs.get(id).catch(() => undefined);
        // Another website is in front: stay on the last Dynamics 365 page.
        if (!tab?.url || !isDataverseUrl(tab.url)) return;
        const same = samePage(useAppStore.getState().pageContext, tab);
        if (held.current) setMoved(!same);
        else if (!same || loaded) void adopt(id);
      }, 250);
    };
    const onActivated = () => check(false);
    const onUpdated = (_: number, change: { url?: string; status?: string }, tab: chrome.tabs.Tab) => {
      if (tab.active && (change.url || change.status === 'complete')) check(change.status === 'complete');
    };
    chrome.tabs.onActivated?.addListener(onActivated);
    chrome.tabs.onUpdated?.addListener(onUpdated);
    return () => {
      clearTimeout(timer);
      chrome.tabs.onActivated?.removeListener(onActivated);
      chrome.tabs.onUpdated?.removeListener(onUpdated);
    };
  }, [enabled, adopt]);

  return { moved, adopt };
}

/** Side panel only: opens the tool the rail asked for, whether the panel was already open or opens because of it. */
export function usePanelRequests(enabled: boolean, open: (r: PanelRequest) => void) {
  const handler = React.useRef(open);
  handler.current = open;
  React.useEffect(() => {
    if (!enabled) return;
    const take = async (r: PanelRequest | null) => {
      const win = await chrome.windows.getCurrent().catch(() => undefined);
      // Old requests belong to a panel that never opened.
      if (!r?.tool || r.windowId !== win?.id || Date.now() - r.at > 15_000) return;
      await StorageService.set(StorageKeys.panelRequest, null, 'session');
      handler.current(r);
    };
    void StorageService.get<PanelRequest | null>(StorageKeys.panelRequest, null, 'session').then(take);
    return StorageService.subscribe((changes, area) => {
      const r = area === 'session' ? changes[StorageKeys.panelRequest]?.newValue : undefined;
      if (r) void take(r as PanelRequest);
    });
  }, [enabled]);
}
