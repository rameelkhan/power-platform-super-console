import * as React from 'react';
import { createRoot } from 'react-dom/client';
import '../../ui/styles.css';
import { useAppStore } from '../../ui/state/appStore';
import { useThemeClass } from '../../ui/hooks/useShortcuts';
import { Toaster } from '../../ui/components/Toaster';
import { ActivityBar } from '../../ui/components/ActivityBar';
import { LoadingState } from '../../ui/components/common';
import { SettingsService } from '../../shared/services/SettingsService';
import { StorageKeys, StorageService } from '../../shared/storage/StorageService';
import { sendBackground } from '../../shared/dataverse/transport';
import { PopupApp } from './PopupApp';
import { applyDetachedLayout, applyPopupSize, computePopupSize } from './popupSize';
import { IS_DETACHED, resolveTargetTabId } from './target';

function App() {
  const ready = useAppStore((s) => s.ready);
  const init = useAppStore((s) => s.init);
  const refresh = useAppStore((s) => s.refreshContext);
  useThemeClass();

  React.useEffect(() => {
    void (async () => init('popup', { tabId: await resolveTargetTabId() }))();
  }, [init]);

  // Detached window: follow the browser tab the user works in, and remember the window size.
  React.useEffect(() => {
    if (!IS_DETACHED) return;
    const onFocus = async () => void refresh(await resolveTargetTabId());
    const onActivated = async () => void refresh(await resolveTargetTabId());
    chrome.tabs.onActivated?.addListener(onActivated);
    window.addEventListener('focus', onFocus);
    let t: ReturnType<typeof setTimeout>;
    const onResize = () => {
      clearTimeout(t);
      t = setTimeout(() => void StorageService.set(StorageKeys.popupWindowBounds, { width: window.outerWidth, height: window.outerHeight, left: window.screenX, top: window.screenY }), 400);
    };
    window.addEventListener('resize', onResize);
    return () => {
      chrome.tabs.onActivated?.removeListener(onActivated);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('resize', onResize);
    };
  }, [refresh]);

  if (!ready) return <LoadingState label="Loading PPSC…" className="h-full" />;
  return (
    <>
      <PopupApp detached={IS_DETACHED} />
      <ActivityBar compact />
      <Toaster compact />
    </>
  );
}

async function boot() {
  const settings = await SettingsService.get();
  if (IS_DETACHED) {
    applyDetachedLayout();
  } else {
    if (settings.popup.mode === 'window') {
      // User prefers a resizable window: hand over and close the fixed-size popup.
      const tabId = await resolveTargetTabId();
      await sendBackground({ type: 'window.openDetached', tabId }).catch(() => undefined);
      window.close();
      return;
    }
    applyPopupSize(computePopupSize(settings.popup, window.screen));
  }
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

void boot();
