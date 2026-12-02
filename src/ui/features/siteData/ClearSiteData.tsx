import * as React from 'react';
import { Eraser, Loader2, RotateCw } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv } from '../../hooks/useEnv';
import { SITE_DATA_TYPES, SiteDataService, type SiteDataType } from '../../../shared/services/SiteDataService';
import { Badge, Button, Card, Checkbox } from '../../components/ui/primitives';
import { EmptyState, Notice, PanelHeader } from '../../components/common';
import { EnvTypeBadge } from '../../components/EnvironmentWidgets';
import { useConfirm } from '../../components/Dialog';
import { cn } from '../../lib/cn';

/**
 * Clear cookies and cached site data for selected Dataverse environments only,
 * so new customizations load immediately. Never touches other sites (except the
 * optional, clearly labelled whole-browser HTTP cache).
 */
export default function ClearSiteData({ compact }: FeatureProps) {
  const envs = useAppStore((s) => s.environments);
  const active = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const { confirm, dialog } = useConfirm();
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set(active ? [active.id] : []));
  const [types, setTypes] = React.useState<Set<SiteDataType>>(() => new Set(SITE_DATA_TYPES.filter((t) => t.defaultOn).map((t) => t.key)));
  const [reload, setReload] = React.useState(true);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (active && !selected.size) setSelected(new Set([active.id]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id]);

  if (!envs.length) return <EmptyState title="No environments" message="Open a Dynamics 365 tab or add an environment first." />;

  const toggle = <T,>(set: Set<T>, v: T, on: boolean) => {
    const n = new Set(set);
    if (on) n.add(v); else n.delete(v);
    return n;
  };

  const run = async () => {
    const origins = Array.from(selected);
    const kinds = Array.from(types);
    const ok = await confirm({
      title: `Clear site data for ${origins.length} environment(s)?`,
      confirmLabel: 'Clear now',
      message: (
        <div className="space-y-2 text-[13px]">
          <div className="font-mono text-xs">{origins.map((o) => o.replace('https://', '')).join(', ')}</div>
          <div>Removes: {kinds.map((k) => SITE_DATA_TYPES.find((t) => t.key === k)?.label).join(', ')}.</div>
          {kinds.includes('cookies') && <Notice tone="warning">Cookies are removed: you will be signed out of these environments (single sign-on usually signs you back in).</Notice>}
          {kinds.includes('httpCache') && <Notice tone="danger">The HTTP cache is cleared for the whole browser (Chrome cannot limit it to one site).</Notice>}
          {reload && <div className="text-xs text-muted-foreground">Open tabs of these environments are reloaded, bypassing the cache.</div>}
        </div>
      ),
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await SiteDataService.clear(origins, kinds, reload);
      notify({ tone: 'success', title: 'Site data cleared', message: `${r.origins.length} environment(s) · ${r.reloadedTabs} tab(s) reloaded` });
    } catch (e) {
      notifyError('Clearing failed', e);
    } finally {
      setBusy(false);
    }
  };

  const body = (
    <div className={cn('space-y-3', compact ? 'p-2' : 'max-w-3xl p-4')}>
      <Card className="p-3">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Environments</div>
        <div className="space-y-1">
          {envs.map((e) => (
            <label key={e.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-secondary/50">
              <Checkbox checked={selected.has(e.id)} onChange={(v) => setSelected(toggle(selected, e.id, v))} />
              <EnvTypeBadge type={e.type} color={e.color} />
              <span className="text-[13px]">{e.name}</span>
              <span className="truncate font-mono text-[11px] text-muted-foreground">{e.url.replace('https://', '')}</span>
              {e.id === active?.id && <Badge variant="cyan">active</Badge>}
            </label>
          ))}
        </div>
      </Card>
      <Card className="p-3">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">What to clear</div>
        <div className={cn('grid gap-2', compact ? 'grid-cols-1' : 'sm:grid-cols-2')}>
          {SITE_DATA_TYPES.map((t) => (
            <label key={t.key} className={cn('flex cursor-pointer items-start gap-2 rounded-lg border p-2', types.has(t.key) ? 'border-primary/50 bg-primary/5' : 'border-border', t.key === 'httpCache' && types.has(t.key) && 'border-warning/60 bg-warning/5')}>
              <Checkbox checked={types.has(t.key)} onChange={(v) => setTypes(toggle(types, t.key, v))} />
              <span>
                <span className="block text-[13px] font-medium">{t.label}</span>
                <span className="block text-[11px] text-muted-foreground">{t.description}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="mt-3"><Checkbox checked={reload} onChange={setReload} label={<span className="flex items-center gap-1 text-[13px]"><RotateCw className="size-3.5" /> Reload open tabs of these environments (bypass cache)</span>} /></div>
      </Card>
      <Button className="w-full sm:w-auto" variant="warning" onClick={() => void run()} disabled={busy || !selected.size || !types.size}>
        {busy ? <Loader2 className="animate-spin" /> : <Eraser />} Clear cookies &amp; cache
      </Button>
      {!compact && (
        <Notice tone="info" title="When to use">
          After publishing web resources, forms, ribbons or other customizations, Unified Interface may keep serving cached versions. Clearing the environment's cache storage, IndexedDB and service workers (plus cookies for a fresh session) makes the browser load the latest version. Only the selected Dataverse origins are affected.
        </Notice>
      )}
    </div>
  );

  if (compact) return <>{body}{dialog}</>;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Eraser className="size-5" />} title="Clear Cookies & Cache" subtitle="Remove cookies and cached data for selected Dataverse environments to load changes faster." />
      <div className="min-h-0 flex-1 overflow-auto">{body}</div>
      {dialog}
    </div>
  );
}
