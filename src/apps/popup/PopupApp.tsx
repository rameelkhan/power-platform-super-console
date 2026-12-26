import * as React from 'react';
import { ArrowLeft, Check, CircleHelp, Copy, Database, Eraser, ExternalLink, Fingerprint, FileSearch, Hash, Languages, List, Maximize2, Moon, PictureInPicture2, RefreshCw, ScanSearch, Send, ShieldCheck, Star, Stethoscope, Sun, Tags, UserCheck, Variable, Bug, Wand2, Zap } from 'lucide-react';
import { useAppStore } from '../../ui/state/appStore';
import { useActiveEnv, useActiveImpersonation } from '../../ui/hooks/useEnv';
import { FEATURES, FEATURE_MAP } from '../../ui/features/registry';
import { useQuickToggles } from '../../ui/features/quickToggles/useQuickToggles';
import { QUICK_TOGGLES } from '../../shared/services/quickToggles';
import { contextTools, targetParams } from '../../ui/layout/contextTools';
import { EnvironmentService } from '../../shared/services/EnvironmentService';
import { usePageFollow, usePanelRequests } from './usePageFollow';
import { NavigationService } from '../../shared/services/NavigationService';
import { copyToClipboard } from '../../shared/utils/browser';
import { Badge, Button, Kbd } from '../../ui/components/ui/primitives';
import { ContextChip, EnvironmentSelector, EnvTypeBadge, ImpersonationBanner, ProductionBanner } from '../../ui/components/EnvironmentWidgets';
import { EmptyState, LoadingState, SearchInput } from '../../ui/components/common';
import { matchesQuery } from '../../shared/utils/search';
import { cn } from '../../ui/lib/cn';
import { DEFAULT_POPUP_FAVORITES } from '../../shared/types/settings';
import { HELP_GUIDE_URL } from '../../shared/utils/url';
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
  env: 'Select or open a Dataverse environment first',
  crm: 'Open a model-driven app page of this environment in a browser tab',
  record: 'Open a record (form) of this environment in a browser tab',
};

/** Move `id` to the position of `targetId` (or to the end). */
export function reorder(list: string[], id: string, targetId: string | null): string[] {
  const without = list.filter((x) => x !== id);
  if (!targetId || !without.includes(targetId)) return [...without, id];
  const i = without.indexOf(targetId);
  return [...without.slice(0, i), id, ...without.slice(i)];
}

interface OpenPanel { id: string; params?: Record<string, string>; key: number }

/** The quick surface of PPSC. `detached` = resizable window, `docked` = browser side panel, otherwise the toolbar popup. */
export function PopupApp({ detached = false, docked = false }: { detached?: boolean; docked?: boolean }) {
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
  const [open, setOpen] = React.useState<OpenPanel | null>(null);
  const panel = open?.id ?? null;
  const recentIds = useAppStore((s) => s.recentTools);
  const toolOpened = useAppStore((s) => s.toolOpened);
  const setPanel = React.useCallback((id: string | null, params?: Record<string, string>) => {
    if (id) toolOpened(id);
    setOpen(id ? { id, params, key: Date.now() } : null);
  }, [toolOpened]);
  const { moved, adopt } = usePageFollow(docked, !!open);
  /** A tool the rail asked for, while PPSC still reads which page it is for. */
  const [opening, setOpening] = React.useState<string | null>(null);
  usePanelRequests(docked, (r) => { setOpening(r.tool); void adopt(r.tabId).finally(() => { setOpening(null); openTool(r.tool); }); });
  const [filter, setFilter] = React.useState('');
  const [customize, setCustomize] = React.useState(false);
  const toggles = useQuickToggles();
  const toggleTile = (id: 'logicalNames' | 'godMode') => async () => { await toggles.set(id, !toggles.state?.[id]); };

  React.useEffect(() => {
    if (env) void loadIdentity(env.id);
  }, [env, loadIdentity]);

  const openConsole = async (tool?: string, params?: Record<string, string>) => {
    // The panel's environment is its own; the console starts in the one the user is looking at.
    if (docked && env) await EnvironmentService.setActive(env.id);
    await NavigationService.openConsole(tool, params);
    if (!detached && !docked) window.close();
  };

  /** From inside a tool: stay in the side panel when the next tool fits there. */
  const openTool = (id: string, params?: Record<string, string>) => {
    if (docked && FEATURE_MAP.get(id)?.popup) setPanel(id, params);
    else void openConsole(id, params);
  };

  const popOut = async () => {
    await sendBackground({ type: 'window.openDetached', tabId: ctx?.tabId && ctx.tabId > 0 ? ctx.tabId : await resolveTargetTabId() });
    if (!docked) window.close();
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
    { id: 'toggle-ln', label: 'Logical Names (Toggle)', icon: Languages, run: toggleTile('logicalNames'), needs: 'crm', active: !!toggles.state?.logicalNames, busy: toggles.busy === 'logicalNames' },
    { id: 'all-attributes', label: 'All Attributes', icon: Database, panel: 'all-attributes', needs: 'record' },
    { id: 'form-inspector', label: 'Form Inspector', icon: ScanSearch, panel: 'form-inspector', needs: 'crm' },
    // One click in the popup: all three options (show all, make optional, enable all). Click again to restore. The full console keeps the option panel.
    { id: 'god-mode', label: 'GOD Mode', icon: Zap, run: toggleTile('godMode'), needs: 'crm', active: !!toggles.state?.godMode, busy: toggles.busy === 'godMode' },
    { id: 'access-checker', label: 'Access Checker', icon: ShieldCheck, panel: 'access-checker', needs: 'env' },
    { id: 'env-vars', label: 'Environment Variables', icon: Variable, panel: 'env-vars', needs: 'env' },
    { id: 'plugin-traces', label: 'Plugin Trace Logs', icon: Bug, panel: 'plugin-traces', needs: 'env' },
    { id: 'playground', label: 'Web API Quick Request', icon: Send, panel: 'playground', needs: 'env' },
    { id: 'record-cloner', label: 'Record Clone', icon: Copy, panel: 'record-cloner', needs: 'record' },
    { id: 'form-filler', label: 'Form Data Filler', icon: Wand2, panel: 'form-filler', needs: 'crm' },
    { id: 'impersonation', label: 'Impersonation Manager', icon: UserCheck, panel: 'impersonation', needs: 'env', active: !!imp },
    { id: 'logical-names', label: 'Logical Names Explorer', icon: Tags, panel: 'logical-names', needs: 'env' },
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
        : { id: f.id, label: f.title, icon: f.icon, external: true, run: () => openConsole(f.id, onRecord && f.id !== 'sql-query' ? targetParams(f.id, ctx?.entityName, ctx?.recordId) : undefined) },
    );
  }
  const byId = new Map(actions.map((a) => [a.id, a]));
  const byLabel = (x: string, y: string) => byId.get(x)!.label.localeCompare(byId.get(y)!.label, undefined, { sensitivity: 'base' });
  // Until the user changes them, the favourites are the built-in set (alphabetical), whatever an older version stored.
  const storedFavorites = (settings.popupFavoritesCustomized ? settings.popupFavorites : [...DEFAULT_POPUP_FAVORITES]).filter((id) => byId.has(id));
  // Always alphabetical, like "All tools"; the user chooses WHICH tools are favourites, not their order.
  const favorites = [...storedFavorites].sort(byLabel);
  // "All tools" is always alphabetical.
  // "All tools (including Favourites)": every tool, alphabetically; favourites also stay in their own section above.
  const others = [...actions].sort((x, y) => byLabel(x.id, y.id));
  const found = filter.trim() ? others.filter((a) => { const f = FEATURE_MAP.get(a.panel ?? a.id); return matchesQuery(filter, a.label, f?.title, f?.description, f?.category, ...(f?.keywords ?? [])); })
    .sort((x, y) => Number(matchesQuery(filter, y.label)) - Number(matchesQuery(filter, x.label))) : [];
  const saveFavorites = (list: string[]) => void updateSettings({ popupFavorites: list, popupFavoritesCustomized: true });

  const met = (need: Need | undefined, c = ctx) => {
    const okCrm = !!(c?.isCrmPage && env && c.origin === env.id);
    if (!need) return true;
    if (need === 'env') return !!env;
    if (need === 'crm') return okCrm;
    return okCrm && !!c?.recordId;
  };

  /** Tiles are never locked: if the context is missing, re-detect once, then explain. */
  const activate = async (a: QuickAction, params?: Record<string, string>) => {
    if (customize || a.busy) return;
    let c = ctx;
    if (!met(a.needs, c)) c = await refresh(await resolveTargetTabId());
    if (!met(a.needs, c)) return notify({ tone: 'warning', title: a.label, message: NEED_MESSAGE[a.needs!] });
    if (a.panel) setPanel(a.panel, params);
    else if (a.external && params) await openConsole(a.id, params);
    else await a.run?.();
  };

  const renderTile = (a: QuickAction, params?: Record<string, string>) => {
    const ok = met(a.needs);
    const isFav = favorites.includes(a.id);
    return (
      <div
        key={a.id}
        className="group relative"
      >
        <button
          onClick={() => void activate(a, params)}
          title={ok ? a.label : `${a.label}: ${NEED_MESSAGE[a.needs!]}`}
          aria-label={a.active ? `${a.label}, on` : a.label}
          tabIndex={customize ? -1 : 0}
          className={cn(
            'ppsc-tile relative flex h-[72px] w-full flex-col items-center justify-center gap-2 rounded-md border border-border bg-panel px-2 text-center text-[12px] leading-tight text-foreground transition-[color,background-color,border-color,transform] hover:bg-secondary active:scale-[0.98]',
            !ok && !customize && 'text-muted-foreground',
            a.active && 'border-primary/40 bg-primary/5',
            customize && 'pointer-events-none',
          )}
        >
          <a.icon className={cn('size-4', a.active ? 'text-primary' : 'text-muted-foreground')} />
          {a.label}
          {a.active && <span className="absolute right-2 top-2 font-mono text-[12px] leading-none text-primary">on</span>}
          {a.external && <ExternalLink className="absolute bottom-2 right-2 size-3 text-muted-foreground" aria-label="opens in console" />}
        </button>
        {customize && (
          <div className="absolute inset-0 flex flex-col justify-between rounded-md p-1">
            <div className="flex items-center justify-between">
              <span />
              <button
                className={cn('rounded p-1 hover:bg-secondary', isFav ? 'text-primary' : 'text-muted-foreground')}
                aria-label={isFav ? `Remove ${a.label} from favourites` : `Add ${a.label} to favourites`}
                onClick={() => saveFavorites(isFav ? favorites.filter((x) => x !== a.id) : [...favorites, a.id])}
              >
                <Star className={cn('size-3.5', isFav && 'fill-current')} />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const page = contextTools(ctx, env?.id);
  const pageTiles = page ? page.tools.filter((id) => byId.has(id)).slice(0, 6) : [];
  const recent = recentIds.filter((id) => FEATURE_MAP.has(id)).slice(0, 5);
  const Panel = panel ? FEATURE_MAP.get(panel)?.component : null;
  const authName = identity && !('error' in identity) ? identity.fullName ?? identity.userId : undefined;

  const sectionLabel = 'text-[12px] font-medium text-muted-foreground';

  return (
    <div className="flex h-full flex-col">
      {docked && env && <div aria-hidden className="h-1 shrink-0" style={{ background: env.color }} />}
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-sidebar px-3">
        <img src="icons/icon32.png" alt="" className="size-6 rounded-sm" />
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="text-[14px] font-semibold">PPSC</span>
          <span className="truncate text-[12px] text-muted-foreground">Power Platform Super Console</span>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Button size="iconSm" variant="ghost" title="Help guide (opens in a new tab)" aria-label="Help guide" onClick={() => void sendBackground({ type: 'navigate', url: HELP_GUIDE_URL, newTab: true })}><CircleHelp /></Button>
          <Button size="iconSm" variant="ghost" title="Refresh context and identity" onClick={() => void refreshAll()}><RefreshCw className={cn(loading && 'animate-spin')} /></Button>
          <Button size="iconSm" variant="ghost" title="Connection diagnostics" onClick={() => setPanel('diagnostics')}><Stethoscope /></Button>
          {!detached && !docked && <Button size="iconSm" variant="ghost" title="Pop out into a resizable window" onClick={() => void popOut()}><PictureInPicture2 /></Button>}
          <Button size="iconSm" variant="ghost" title="Toggle theme" onClick={() => void updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}>{settings.theme === 'dark' ? <Sun /> : <Moon />}</Button>
        </div>
      </header>
      <div className="border-b border-border p-3">
        <Button className="h-8 w-full" onClick={() => void openConsole(panel ?? undefined)}><Maximize2 /> Open full console</Button>
      </div>
      <ImpersonationBanner compact />
      <ProductionBanner compact />

      {opening ? <LoadingState label={`Opening ${FEATURE_MAP.get(opening)?.title ?? 'the tool'}…`} className="flex-1" /> : panel && Panel ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-2">
            <Button size="xs" variant="ghost" onClick={() => setPanel(null)}><ArrowLeft /> Back</Button>
            <span className="truncate text-[13px] font-medium">{FEATURE_MAP.get(panel)?.title}</span>
            <Button size="xs" variant="ghost" className="ml-auto" onClick={() => void openConsole(panel, open?.params ?? (onRecord ? targetParams(panel, ctx?.entityName, ctx?.recordId) : undefined))}><ExternalLink /> Open in console</Button>
          </div>
          {moved && (
            <div role="status" className="flex items-center gap-2 border-b border-border bg-secondary px-3 py-2 text-[12px]">
              <span className="min-w-0 flex-1">You moved to another page. This tool still works on {ctx?.entityName ? <b className="font-medium">{ctx.entityName}</b> : 'the earlier page'}{env ? ` in ${env.name}` : ''}.</span>
              <Button size="xs" variant="outline" onClick={() => void adopt().then(() => setPanel(panel))}>Use this page</Button>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-auto" key={open?.key}>
            <React.Suspense fallback={<LoadingState />}>
              <Panel compact params={open?.params} openTool={openTool} />
            </React.Suspense>
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 space-y-5 overflow-auto p-4">
          {/* Context card: which environment, as whom, on which record. */}
          <section className="rounded-lg border border-border bg-panel" aria-label="Current context">
            <div className="flex items-center gap-2 p-3">
              <EnvironmentSelector compact className="min-w-0 flex-1" />
              {env && <EnvTypeBadge type={env.type} color={env.color} />}
            </div>
            {env ? (
              <>
                <div className="truncate px-3 pb-3 font-mono text-[12px] text-muted-foreground">{env.url.replace('https://', '')}</div>
                <dl className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-3 gap-y-2 border-t border-border p-3 text-[12px]">
                  <dt className="text-muted-foreground">Signed in as</dt>
                  <dd className="min-w-0 truncate">
                    {authName ? <span className="font-medium">{authName}</span> : identity && 'error' in identity ? (
                      <span className="text-destructive">{identity.error} <button className="underline" onClick={() => setPanel('diagnostics')}>Diagnose</button></span>
                    ) : (
                      <span className="text-muted-foreground">Checking… <button className="underline" onClick={() => setPanel('diagnostics')}>Diagnose</button></span>
                    )}
                  </dd>
                  <dt className="text-muted-foreground">Impersonation</dt>
                  <dd className="flex min-w-0 items-center gap-2">
                    {imp ? <Badge variant="impersonation" className="truncate">{imp.target.fullname}</Badge> : <span className="text-muted-foreground">Off</span>}
                    <Button size="xs" variant="link" className="h-auto" onClick={() => setPanel('impersonation')}>{imp ? 'Switch or stop' : 'Select user'}</Button>
                  </dd>
                  <dt className="text-muted-foreground">Context</dt>
                  <dd className="min-w-0">
                    {onCrm && ctx ? (
                      ctx.entityName ? <ContextChip color={env.color} entity={ctx.entityName} recordId={ctx.recordId} className="max-w-full" /> : <span className="text-muted-foreground">Dataverse page, no table</span>
                    ) : (
                      <span className="text-muted-foreground">No open tab of this environment</span>
                    )}
                  </dd>
                </dl>
              </>
            ) : (
              <EmptyState className="border-t border-border p-3" title="No environment" message="Open a Dynamics 365 page, or add an environment in the full console" />
            )}
          </section>

          <div role="search">
            <SearchInput value={filter} onChange={setFilter} placeholder="Filter tools" onEnter={() => { if (found[0]) void activate(found[0]); }} />
          </div>

          {filter.trim() ? (
            <section className="space-y-2" aria-label="Matching tools">
              <div role="status" className={cn('flex h-6 items-center', sectionLabel)}>{found.length ? `${found.length} tool${found.length === 1 ? '' : 's'}` : 'No tool found'}</div>
              {found.length ? <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2">{found.map((a) => renderTile(a))}</div> : <p className="text-[12px] text-muted-foreground">Try another word, for example “audit”, “role” or “column”.</p>}
            </section>
          ) : <>
          {toggles.ready && (
            <section className="space-y-2" aria-label="Quick toggles">
              <div className="flex h-6 items-center justify-between">
                <span className={sectionLabel}>Quick toggles</span>
                {!!toggles.active.length && <Button size="xs" variant="ghost" disabled={!!toggles.busy} onClick={() => void toggles.allOff()}>Turn all off ({toggles.active.length})</Button>}
              </div>
              <div className="flex flex-wrap gap-2">
                {QUICK_TOGGLES.map((t) => {
                  const on = !!toggles.state?.[t.id];
                  const blocked = t.needsForm && !on && !toggles.state?.hasForm;
                  return (
                    <Button key={t.id} size="xs" variant={on ? 'default' : 'outline'} aria-pressed={on} disabled={blocked || !!toggles.busy} title={blocked ? 'Open a record first' : t.hint} onClick={() => void toggles.set(t.id, !on)}>
                      {on && <Check aria-hidden />}{t.label}
                    </Button>
                  );
                })}
              </div>
            </section>
          )}

          {page && !!pageTiles.length && (
            <section className="space-y-2" aria-label={page.title}>
              <div className={cn('flex h-6 items-center', sectionLabel)}>{page.title}</div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2">{pageTiles.map((id) => renderTile(byId.get(id)!, targetParams(id, page.entity, page.id)))}</div>
            </section>
          )}

          {!!recent.length && (
            <section className="space-y-2" aria-label="Recent tools">
              <div className={cn('flex h-6 items-center', sectionLabel)}>Recent</div>
              <div className="flex flex-wrap gap-2">
                {recent.map((id) => { const f = FEATURE_MAP.get(id)!; return <Button key={id} size="xs" variant="outline" onClick={() => { const a = byId.get(id); if (a) void activate(a); else if (f.popup) setPanel(id); else void openConsole(id); }}><f.icon /> {f.title}</Button>; })}
              </div>
            </section>
          )}

          <section className="space-y-2">
            <div className="flex h-6 items-center justify-between">
              <span className={sectionLabel}>Favourites</span>
              <Button size="xs" variant={customize ? 'default' : 'ghost'} onClick={() => setCustomize(!customize)}>{customize ? <><Check /> Done</> : <><Star /> Customize</>}</Button>
            </div>
            {customize && <div className="text-[12px] text-muted-foreground">Click the star to add or remove favourites. Favourites are always listed alphabetically.</div>}
            <div
              className={cn('grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2', customize && 'min-h-[88px] rounded-lg border border-dashed border-input p-2')}
            >
              {favorites.map((id) => renderTile(byId.get(id)!))}
              {!favorites.length && <div className="col-span-full p-2 text-center text-[12px] text-muted-foreground">No favourites yet. Use Customize to star tools.</div>}
            </div>
          </section>

          <section className="space-y-2">
            <div className={cn('flex h-6 items-center', sectionLabel)}>All tools (including Favourites)</div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2">
              {others.map((a) => renderTile(a))}
            </div>
          </section>

          </>}

          <div className="flex flex-wrap justify-center gap-x-4 gap-y-2 pb-1 text-[12px] text-muted-foreground">
            <span className="flex items-center gap-1"><Kbd>Ctrl</Kbd><Kbd>Shift</Kbd><Kbd>P</Kbd> Console</span>
            <span className="flex items-center gap-1"><Kbd>Alt</Kbd><Kbd>Shift</Kbd><Kbd>C</Kbd> Copy ID</span>
            <span className="flex items-center gap-1"><Kbd>Alt</Kbd><Kbd>Shift</Kbd><Kbd>L</Kbd> Logical names</span>
          </div>
        </div>
      )}
    </div>
  );
}
