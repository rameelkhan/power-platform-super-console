import * as React from 'react';
import { createRoot } from 'react-dom/client';
import '../../ui/styles.css';
import { useAppStore } from '../../ui/state/appStore';
import { useThemeClass } from '../../ui/hooks/useShortcuts';
import { Toaster } from '../../ui/components/Toaster';
import { ActivityBar } from '../../ui/components/ActivityBar';
import { LoadingState } from '../../ui/components/common';
import { PopupApp } from '../popup/PopupApp';
import { resolveTargetTabId } from '../popup/target';

/** PPSC in the browser's side panel: stays open next to the page and follows the tab the user is on. */
// Closing the panel ends this connection, and with it any form reading that is still going on in the page.
try { chrome.runtime.connect({ name: 'ppsc-panel' }); } catch { /* the worker is restarting */ }

function App() {
  const ready = useAppStore((s) => s.ready);
  const init = useAppStore((s) => s.init);
  useThemeClass();
  React.useEffect(() => {
    void (async () => init('panel', { tabId: await resolveTargetTabId() }))();
  }, [init]);
  if (!ready) return <LoadingState label="Loading PPSC…" className="h-full" />;
  return (
    <>
      <PopupApp docked />
      <ActivityBar compact />
      <Toaster compact />
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
