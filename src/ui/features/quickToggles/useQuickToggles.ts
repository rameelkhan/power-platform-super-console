import * as React from 'react';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv } from '../../hooks/useEnv';
import { PageService } from '../../../shared/services/PageService';
import { activeToggles, allTogglesOff, readToggles, setToggle, type PageRunner, type ToggleId, type ToggleState } from '../../../shared/services/quickToggles';

/** Quick toggles of the Dynamics 365 tab PPSC works with. State always comes from the page, so every surface shows the same. */
export function useQuickToggles() {
  const ctx = useAppStore((s) => s.pageContext);
  const env = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const [state, setState] = React.useState<ToggleState | null>(null);
  const [busy, setBusy] = React.useState<ToggleId | 'all' | null>(null);
  const ready = !!(ctx?.isCrmPage && env && ctx.origin === env.id);
  const tabId = ready ? ctx!.tabId : undefined;
  const envUrl = env?.url;
  const run = React.useCallback<PageRunner>((op, args = []) => PageService.exec(op, args, { tabId, envUrl }), [tabId, envUrl]);

  const reload = React.useCallback(async () => {
    if (!ready) { setState(null); return; }
    setState(await readToggles(run).catch(() => null));
  }, [ready, run]);
  React.useEffect(() => { void reload(); }, [reload, ctx?.url, ctx?.recordId]);
  // The rail can switch them too.
  React.useEffect(() => {
    const on = () => void reload();
    window.addEventListener('focus', on);
    return () => window.removeEventListener('focus', on);
  }, [reload]);

  const work = async (what: ToggleId | 'all', title: string, p: () => Promise<ToggleState>) => {
    setBusy(what);
    try {
      const s = await p();
      setState(s);
      if (s.error) notify({ tone: 'warning', title, message: s.error });
      return s;
    } catch (e) {
      notifyError(title, e);
      return null;
    } finally {
      setBusy(null);
    }
  };
  return {
    state, busy, ready, reload, active: activeToggles(state),
    set: (id: ToggleId, on: boolean) => work(id, 'Quick toggles', () => setToggle(run, id, on)),
    allOff: () => work('all', 'Turn all off', () => allTogglesOff(run)),
  };
}
export type QuickToggles = ReturnType<typeof useQuickToggles>;
