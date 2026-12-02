import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '../state/appStore';
import { createClient } from '../../shared/services/clientFactory';
import type { DataverseClient } from '../../shared/dataverse/DataverseClient';
import type { DataverseEnvironment } from '../../shared/types/environment';
import type { ImpersonationContext } from '../../shared/types/impersonation';
import { describeError } from '../../shared/dataverse/errors';

export function useActiveEnv(): DataverseEnvironment | null {
  const envs = useAppStore((s) => s.environments);
  const id = useAppStore((s) => s.activeEnvId);
  return useMemo(() => envs.find((e) => e.id === id) ?? null, [envs, id]);
}

/** The shared DataverseClient for the active environment (centralised impersonation). */
export function useClient(): DataverseClient | null {
  const env = useActiveEnv();
  const preferTabId = useAppStore((s) => s.preferTabId);
  return useMemo(() => (env ? createClient(env, { preferTabId }) : null), [env, preferTabId]);
}

export function useActiveImpersonation(): ImpersonationContext | null {
  const env = useActiveEnv();
  const map = useAppStore((s) => s.impersonation);
  return env ? map[env.id] ?? null : null;
}

export interface AsyncState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload: () => void;
  setData: (v: T | undefined) => void;
}

/** Run an async loader when deps change; cancels stale results. */
export function useAsync<T>(fn: (() => Promise<T>) | null, deps: unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    if (!fn) return;
    const my = ++seq.current;
    setLoading(true);
    setError(null);
    fn().then(
      (v) => { if (my === seq.current) { setData(v); setLoading(false); } },
      (e) => { if (my === seq.current) { setError(e); setLoading(false); } },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload, setData };
}

/** Wrap an async action with busy state + error notification. */
export function useAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>, errorTitle = 'Operation failed') {
  const [busy, setBusy] = useState(false);
  const notifyError = useAppStore((s) => s.notifyError);
  const run = useCallback(
    async (...args: A): Promise<R | undefined> => {
      setBusy(true);
      try {
        return await fn(...args);
      } catch (e) {
        notifyError(errorTitle, e);
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fn, errorTitle],
  );
  return { run, busy };
}

export function errorText(e: unknown): string {
  const d = describeError(e);
  return `${d.title}: ${d.message}`;
}
