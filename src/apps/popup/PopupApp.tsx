import * as React from 'react';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Copy, Database, Eraser, ExternalLink, Fingerprint, FileSearch, GripVertical, Hash, Languages, List, Maximize2, Moon, PictureInPicture2, RefreshCw, ScanSearch, Send, ShieldCheck, Star, Stethoscope, Sun, Tags, UserCheck, Variable, Bug, Wand2, Zap } from 'lucide-react';
import { useAppStore } from '../../ui/state/appStore';
import { useActiveEnv, useActiveImpersonation } from '../../ui/hooks/useEnv';
import { FEATURES, FEATURE_MAP } from '../../ui/features/registry';
import { useGodMode } from '../../ui/features/godMode/GodMode';
import { NavigationService } from '../../shared/services/NavigationService';
import { copyToClipboard } from '../../shared/utils/browser';
import { Badge, Button, Card } from '../../ui/components/ui/primitives';
import { EnvironmentSelector, EnvTypeBadge, ImpersonationBanner, ProductionBanner } from '../../ui/components/EnvironmentWidgets';
import { EmptyState, LoadingState } from '../../ui/components/common';
import { useLogicalNameToggle } from '../../ui/features/logicalNames/LogicalNameDisplayMode';
import { cn } from '../../ui/lib/cn';
import { sendBackground } from '../../shared/dataverse/transport';
import { resolveTargetTabId } from './target';

type Need = 'env' | 'crm' | 'record';

interface QuickAction {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Inline panel feature id (rendered compact inside the popup). */
  panel?: string;
  run?: () => void | Promise<void>;
  /** Context the action needs; tiles stay clickable and explain what is missing. */
  needs?: Need;
  active?: boolean;
  busy?: boolean;
  /** Opens in the full console (no compact popup panel). */
  external?: boolean;
}

const NEED_MESSAGE: Record<Need, string> = {
  env: 'Select or open a Dataverse environment first.',
  crm: 'Open a model-driven app page of this environment in a browser tab.',
  record: 'Open a record (form) of this environment in a browser tab.',
};

/** Move `id` to the position of `targetId` (or to the end). */
export function reorder(list: string[], id: string, targetId: string | null): string[] {
  const without = list.filter((x) => x !== id);
  if (!targetId || !without.includes(targetId)) return [...without, id];
  const i = without.indexOf(targetId);
  return [...without.slice(0, i), id, ...without.slice(i)];
}

export function PopupApp({ detached = false }: { detached?: boolean }) {
  const env = useActiveEnv();
  const imp = useActiveImpersonation();
  const ctx = useAppStore((s) => s.pageContext);
  const loading = useAppStore((s) => s.contextLoading);
  const refresh = useAppStore((s) => s.refreshContext);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const notify = useAppStore((s) => s.notify);
  const identity = useAppStore((s) => (env ? s.identities[env.id] : undefined));
  const loadIdentity = useAppStore((s) => s.loadIdentity);
  const [panel, setPanel] = React.useState<string | null>(null);
  const [customize, setCustomize] = React.useState(false);
  const [dragId, setDragId] = React.useState<string | null>(null);
  const ln = useLogicalNameToggle();
  const god = useGodMode();

  React.useEffect(() => {
    if (env) void loadIdentity(env.id);
  }, [env, loadIdentity]);

  const openConsole = async (tool?: string, params?: Record<string, string>) => {
    await NavigationService.openConsole(tool, params);
    if (!detached) window.close();
  };

  const popOut = async () => {
    await sendBackground({ type: 'window.openDetached', tabId: ctx?.tabId && ctx.tabId > 0 ? ctx.tabId : await resolveTargetTabId() });
    window.close();
  };

  const refreshAll = async () => {
    const c = await refresh(await resolveTargetTabId());
    if (env) void loadIdentity(c?.origin && c.isCrmPage ? c.origin : env.id, true);
  };

  const onRecord = !!(ctx?.isCrmPage && ctx.recordId && env && ctx.origin === env.id);
  const copy = async (v: string | undefined, label: string) => {
    if (!v) return notify({ tone: 'warning', title: `No ${label.toLowerCase()} available`, message: 'Open a record in the active CRM tab.' });
    await copyToClipboard(v);
    notify({ tone: 'success', title: `${label} copied`, message: v });
  };

  const onCrm = !!(ctx?.isCrmPage && env && ctx.origin === env.id);
  const actions: QuickAction[] = [
    { id: 'copy-id', label: 'Copy Record ID', icon: Fingerprint, run: () => copy(ctx?.recordId, 'Record ID'), needs: 'record' },
    { id: 'copy-ln', label: 'Copy Logical Name', icon: Tags, run: () => copy(ctx?.entityName, 'Table logical name'), needs: 'crm' },
    { id: 'all-ids', label: 'All IDs', icon: Hash, panel: 'copy-id', needs: 'env' },
    { id: 'open-record', label: 'Open Record by ID', icon: FileSearch, panel: 'open-record', needs: 'env' },
    { id: 'open-list', label: 'Open List', icon: List, panel: 'open-list', needs: 'env' },
    { id: 'toggle-ln', label: ln.enabled ? 'Logical Names: ON' : 'Toggle Logical Names', icon: Languages, run: () => ln.toggle(), needs: 'crm', active: !!ln.enabled, busy: ln.busy },
    { id: 'all-attributes', label: 'All Attributes', icon: Database, panel: 'all-attributes', needs: 'record' },
    { id: 'form-inspector', label: 'Form Inspector', icon: ScanSearch, panel: 'form-inspector', needs: 'crm' },
    { id: 'god-mode', label: god.enabled ? 'GOD Mode: ON' : 'GOD Mode', icon: Zap, panel: 'god-mode', needs: 'crm', active: !!god.enabled },
    { id: 'access-checker', label: 'Access Checker', icon: ShieldCheck, panel: 'access-checker', needs: 'env' },
    { id: 'env-vars', label: 'Environment Variables', icon: Variable, panel: 'env-vars', needs: 'env' },
    { id: 'plugin-traces', label: 'Plugin Trace Logs', icon: Bug, panel: 'plugin-traces', needs: 'env' },
    { id: 'playground', label: 'Web API Quick Request', icon: Send, panel: 'playground', needs: 'env' },
    { id: 'record-cloner', label: 'Record Clone', icon: Copy, panel: 'record-cloner', needs: 'record' },
    { id: 'form-filler', label: 'Form Data Filler', icon: Wand2, panel: 'form-filler', needs: 'crm' },
    { id: 'impersonation', label: 'Impersonation Manager', icon: UserCheck, panel: 'impersonation', needs: 'env', active: !!imp },
    { id: 'logical-names', label: 'Logical Names', icon: Tags, panel: 'logical-names', needs: 'env' },
    { id: 'clear-site-data', label: 'Clear Cookies & Cache', icon: Eraser, panel: 'clear-site-data' },
    { id: 'diagnostics', label: 'Diagnostics', icon: Stethoscope, panel: 'diagnostics', needs: 'env' },
  ];
  // Every registered tool is reachable from the popup: tools without a compact
  // panel get a tile that opens them in the full console.
  const covered = new Set(actions.flatMap((a) => [a.id, a.panel].filter(Boolean) as string[]).concat(['logical-name-display']));
  for (const f of FEATURES) {
    if (covered.has(f.id)) continue;
    actions.push(
      f.popup
        ? { id: f.id, label: f.title, icon: f.icon, panel: f.id, needs: 'env' }
        : { id: f.id, label: f.title, icon: f.icon, external: true, run: () => openConsole(f.id, onRecord && ctx ? { entity: ctx.entityName!, id: ctx.recordId! } : undefined) },
    );
  }
  const byId = new Map(actions.map((a) => [a.id, a]));
  const byLabel = (x: string, y: string) => byId.get(x)!.label.localeCompare(byId.get(y)!.label, undefined, { sensitivity: 'base' });
  // Alphabetical until the user customises them; afterwards their own order is kept.
  const storedFavorites = settings.popupFavorites.filter((id) => byId.has(id));
  const favorites = settings.popupFavoritesCustomized ? storedFavorites : [...storedFavorites].sort(byLabel);
  // "All tools" is always alphabetical.
  const others = actions.filter((a) => !favorites.includes(a.id)).sort((x, y) => byLabel(x.id, y.id));
  const saveFavorites = (list: string[]) => void updateSettings({ popupFavorites: list, popupFavoritesCustomized: true });

  const met = (need: Need | undefined, c = ctx) => {
    const okCrm = !!(c?.isCrmPage && env && c.origin === env.id);
    if (!need) return true;
    if (need === 'env') return !!env;
    if (need === 'crm') return okCrm;
    return okCrm && !!c?.recordId;
  };

  /** Tiles are never locked: if the context is missing, re-detect once, then explain. */
  const activate = async (a: QuickAction) => {
    if (customize || a.busy) return;
    let c = ctx;
    if (!met(a.needs, c)) c = await refresh(await resolveTargetTabId());
    if (!met(a.needs, c)) return notify({ tone: 'warning', title: a.label, message: NEED_MESSAGE[a.needs!] });
    if (a.panel) setPanel(a.panel);
    else await a.run?.();
  };

  const renderTile = (a: QuickAction, fav: boolean, index?: number) => {
    const ok = met(a.needs);
    return (
      <div
        key={a.id}
        draggable={customize}
        onDragStart={(e) => { e.dataTransfer.setData('text/plain', a.id); e.dataTransfer.effectAllowed = 'move'; setDragId(a.id); }}
        onDragEnd={() => setDragId(null)}
        onDragOver={(e) => { if (customize && fav) e.preventDefault(); }}
        onDrop={(e) => {
          if (!customize || !fav) return;
          e.preventDefault();
          e.stopPropagation();
          const id = e.dataTransfer.getData('text/plain') || dragId;
          if (id && id !== a.id) saveFavorites(reorder(favorites, id, a.id));
          setDragId(null);
        }}
        className={cn('group relative', customize && 'cursor-grab active:cursor-grabbing', dragId === a.id && 'opacity-40')}
      >
        <button
          onClick={() => void activate(a)}
          title={ok ? a.label : `${a.label}: ${NEED_MESSAGE[a.needs!]}`}
          aria-label={a.label}
          tabIndex={customize ? -1 : 0}
          className={cn(
            'relative flex h-[72px] w-full flex-col items-center justify-center gap-1 rounded-lg border bg-panel px-1 text-center text-[11px] leading-tight transition-colors hover:border-primary/60 hover:bg-primary/5',
            fav ? 'border-primary/30' : 'border-border',
            !ok && !customize && 'opacity-60',
            a.active && 'border-fuchsia-500/60 bg-fuchsia-500/10',
            customize && 'pointer-events-none',
          )}
        >
          <a.icon className={cn('size-4', a.active ? 'text-fuchsia-400' : 'text-primary')} />
          {a.label}
          {a.external && <ExternalLink className="absolute bottom-1 right-1 size-3 text-muted-foreground" aria-label="opens in console" />}
        </button>
        {customize && (
          <div className="absolute inset-0 flex flex-col justify-between rounded-lg p-0.5">
            <div className="flex items-center justify-between">
              {fav ? <GripVertical className="size-3.5 text-muted-foreground" aria-hidden /> : <span />}
              <button
                className={cn('rounded p-0.5 hover:bg-secondary', fav ? 'text-warning' : 'text-muted-foreground')}
                aria-label={fav ? `Remove ${a.label} from favourites` : `Add ${a.label} to favourites`}
                onClick={() => saveFavorites(fav ? favorites.filter((x) => x !== a.id) : [...favorites, a.id])}
              >
                <Star className={cn('size-3.5', fav && 'fill-current')} />
              </button>
            </div>
            {fav && index !== undefined && (
              <div className="flex justify-between">
                <button className="rounded p-0.5 hover:bg-secondary disabled:opacity-30" disabled={index === 0} aria-label={`Move ${a.label} left`} onClick={() => saveFavorites(reorder(favorites, a.id, favorites[index - 1]))}><ChevronLeft className="size-3.5" /></button>
                <button className="rounded p-0.5 hover:bg-secondary disabled:opacity-30" disabled={index === favorites.length - 1} aria-label={`Move ${a.label} right`} onClick={() => saveFavorites(reorder(favorites, a.id, favorites[index + 2] ?? null))}><ChevronRight className="size-3.5" /></button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const Panel = panel ? FEATURE_MAP.get(panel)?.component : null;
  const authName = identity && !('error' in identity) ? identity.fullName ?? identity.userId : undefined;

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-2 border-b border-border bg-sidebar px-3 py-2">
        <img src="icons/icon32.png" alt="" className="size-6 rounded" />
        <div className="leading-tight">
          <div className="text-[13px] font-bold"><span className="ppsc-gradient-text">PPSC</span></div>
          <div className="text-[9px] text-muted-foreground">Everything Dataverse. One Powerful Console.</div>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Button size="iconSm" variant="ghost" title="Refresh context and identity" onClick={() => void refreshAll()}><RefreshCw className={cn(loading && 'animate-spin')} /></Button>
          <Button size="iconSm" variant="ghost" title="Connection diagnostics" onClick={() => setPanel('diagnostics')}><Stethoscope /></Button>
          {!detached && <Button size="iconSm" variant="ghost" title="Pop out into a resizable window" onClick={() => void popOut()}><PictureInPicture2 /></Button>}
          <Button size="iconSm" variant="ghost" title="Toggle theme" onClick={() => void updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}>{settings.theme === 'dark' ? <Sun /> : <Moon />}</Button>
        </div>
      </header>
      <div className="border-b border-border px-3 py-2">
        <Button className="w-full" onClick={() => void openConsole(panel ?? undefined)}><Maximize2 /> Open Full Console</Button>
      </div>
      <ImpersonationBanner compact />
      <ProductionBanner compact />

      {panel && Panel ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-1 border-b border-border px-2 py-1">
            <Button size="xs" variant="ghost" onClick={() => setPanel(null)}><ArrowLeft /> Back</Button>
            <span className="text-[13px] font-medium">{FEATURE_MAP.get(panel)?.title}</span>
            <Button size="xs" variant="ghost" className="ml-auto" onClick={() => void openConsole(panel, onRecord && ctx ? { entity: ctx.entityName!, id: ctx.recordId! } : undefined)}><ExternalLink /> Console</Button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            <React.Suspense fallback={<LoadingState />}>
              <Panel compact openTool={(id, params) => void openConsole(id, params)} />
            </React.Suspense>
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 space-y-2 overflow-auto p-3">
          <Card className="space-y-1.5 p-2.5">
            <EnvironmentSelector compact />
            {env ? (
              <div className="space-y-0.5 text-xs">
                <div className="flex items-center gap-1.5"><EnvTypeBadge type={env.type} color={env.color} /><span className="truncate font-mono text-muted-foreground">{env.url.replace('https://', '')}</span></div>
                <div>
                  Authenticated user:{' '}
                  {authName ? <b>{authName}</b> : identity && 'error' in identity ? (
                    <span className="text-destructive">{identity.error} <button className="underline" onClick={() => setPanel('diagnostics')}>Diagnose</button></span>
                  ) : (
                    <span className="text-muted-foreground">checking… <button className="underline" onClick={() => setPanel('diagnostics')}>diagnose</button></span>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  Impersonation:{' '}
                  {imp ? <Badge className="bg-fuchsia-500/20 text-fuchsia-300">{imp.target.fullname}</Badge> : <Badge variant="secondary">off</Badge>}
                  <Button size="xs" variant="link" onClick={() => setPanel('impersonation')}>{imp ? 'switch / stop' : 'select user'}</Button>
                </div>
                {onCrm && ctx ? (
                  <div className="truncate text-muted-foreground">
                    {ctx.entityName ? <>Context: <code className="font-mono text-violet">{ctx.entityName}</code>{ctx.recordId ? <> · <code className="font-mono">{ctx.recordId.slice(0, 8)}…</code></> : ' (list)'}</> : 'Dataverse page (no table context)'}
                  </div>
                ) : (
                  <div className="text-muted-foreground">No open tab of this environment — page tools will ask you to open one.</div>
                )}
              </div>
            ) : (
              <EmptyState className="p-2" title="No environment" message="Open a Dynamics 365 page, or add an environment in the full console." />
            )}
          </Card>

          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"><Star className="size-3 fill-warning text-warning" /> Favourites</span>
            <Button size="xs" variant={customize ? 'default' : 'ghost'} onClick={() => setCustomize(!customize)}>{customize ? <><Check /> Done</> : <><Star /> Customize</>}</Button>
          </div>
          {customize && <div className="rounded-md bg-primary/10 px-2 py-1 text-[11px]">Click the star to add or remove favourites. Drag favourites (or use the arrows) to change their order.</div>}
          <div
            className={cn('grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-1.5', customize && 'min-h-[76px] rounded-lg border border-dashed border-primary/40 p-1')}
            onDragOver={(e) => { if (customize) e.preventDefault(); }}
            onDrop={(e) => {
              if (!customize) return;
              e.preventDefault();
              const id = e.dataTransfer.getData('text/plain') || dragId;
              if (id) saveFavorites(reorder(favorites, id, null));
              setDragId(null);
            }}
          >
            {favorites.map((id, i) => renderTile(byId.get(id)!, true, i))}
            {!favorites.length && <div className="col-span-full p-2 text-center text-[11px] text-muted-foreground">No favourites yet. Use Customize to star tools.</div>}
          </div>
          <div className="pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">All tools</div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-1.5">
            {others.map((a) => renderTile(a, false))}
          </div>
          <div className="text-center text-[10px] text-muted-foreground">Shortcuts: Ctrl+Shift+P console · Alt+Shift+C copy ID · Alt+Shift+L logical names</div>
        </div>
      )}
    </div>
  );
}
