import * as React from 'react';
import { createRoot } from 'react-dom/client';
import '../../ui/styles.css';
import { useAppStore } from '../../ui/state/appStore';
import { useThemeClass } from '../../ui/hooks/useShortcuts';
import { ConsoleShell } from '../../ui/layout/ConsoleShell';
import { Toaster } from '../../ui/components/Toaster';
import { ActivityBar } from '../../ui/components/ActivityBar';
import { LoadingState } from '../../ui/components/common';

function App() {
  const ready = useAppStore((s) => s.ready);
  const init = useAppStore((s) => s.init);
  useThemeClass();
  React.useEffect(() => {
    void init('console');
  }, [init]);
  if (!ready) return <LoadingState label="Starting Power Platform Super Console…" className="h-full" />;
  return (
    <>
      <ConsoleShell />
      <ActivityBar />
      <Toaster />
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
