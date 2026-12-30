import * as React from 'react';
import { sendBackground } from '../../shared/dataverse/transport';
import { HELP_GUIDE_URL } from '../../shared/utils/url';
import { Bell, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsLeft, ChevronsUpDown, CircleHelp, ChevronsRight, Home, Moon, RefreshCw, Search, Star, Sun, UserCheck, X } from 'lucide-react';
import { CATEGORIES, FEATURES, FEATURE_MAP } from '../features/registry';
import { useAppStore } from '../state/appStore';
import { useActiveEnv, useActiveImpersonation } from '../hooks/useEnv';
import { useShortcuts } from '../hooks/useShortcuts';
import { useSections, type SectionState } from '../hooks/useSections';
import { Badge, Button, Kbd, rovingIndex } from '../components/ui/primitives';
import { ContextChip, EnvDot, EnvironmentSelector, EnvTypeBadge, ImpersonationBanner, ProductionBanner } from '../components/EnvironmentWidgets';
import { ErrorState, LoadingState, SearchInput } from '../components/common';
import { matchesQuery } from '../../shared/utils/search';
import { CommandPalette } from './CommandPalette';
import { contextTools, targetParams } from './contextTools';
import { cn } from '../lib/cn';

interface WorkspaceTab {
  key: string;
  featureId: string;
  params?: Record<string, string>;
}

class FeatureErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    if (this.state.error) return <ErrorState title="This tool crashed" error={this.state.error} onRetry={() => this.setState({ error: null })} />;
    return this.props.children;
  }
}

const navRow = (active: boolean) =>
  cn(
    'ppsc-nav flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] transition-colors',
    active ? 'bg-secondary text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]' : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground',
  );

const tabCls = (active: boolean, extra: string) =>
  cn('flex h-8 items-center gap-2 rounded-t-md border border-b-0 text-xs transition-colors', extra, active ? 'border-border bg-background text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground');

function parseHash(): { tool?: string; params: Record<string, string> } {
  const p = new URLSearchParams(location.hash.replace(/^#/, ''));
  const params: Record<string, string> = {};
  p.forEach((v, k) => { if (k !== 'tool') params[k] = v; });
  return { tool: p.get('tool') ?? undefined, params };
}

function Logo({ collapsed }: { collapsed?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <img src="icons/icon48.png" alt="" className="size-6 rounded-sm" />
      {!collapsed && (
        <div className="flex items-baseline gap-2">
          <span className="text-[14px] font-semibold">PPSC</span>
          <span className="hidden text-[12px] text-muted-foreground xl:inline">Power Platform Super Console</span>
        </div>
      )}
    </div>
  );
}

/** Sidebar section above the others; its tools also stay in their own section. */
const FAVOURITES = 'Favourites';

const caption = (t: string) => t.replace(/\.$/, '');

/** One button for the tool sections: collapses everything, or expands everything once all are collapsed. */
function SectionControls({ sections, className, disabled }: { sections: SectionState; className?: string; disabled?: boolean }) {
  const expand = sections.allCollapsed;
  const label = expand ? 'Expand all sections' : 'Collapse all sections';
  return (
    <Button size="iconSm" variant="ghost" className={cn('shrink-0', className)} title={label} aria-label={label} disabled={disabled} onClick={expand ? sections.expandAll : sections.collapseAll}>
      {expand ? <ChevronsUpDown /> : <ChevronsDownUp />}
    </Button>
  );
}

/** A section title that collapses and expands its tools. `hint` is shown while collapsed (e.g. a count). */
function SectionHeader({ name, open, onToggle, hint, className }: { name: string; open: boolean; onToggle: () => void; hint?: React.ReactNode; className?: string }) {
  const id = `sec-${name.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={id} title={open ? `Collapse ${name}` : `Expand ${name}`}
      className={cn('flex w-full items-center gap-1.5 rounded-md border-l-2 border-primary/70 bg-secondary/60 px-1.5 py-1.5 text-left text-[12px] font-semibold text-foreground transition-colors hover:bg-secondary', className)}>
      {open ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
      <span className="truncate">{name}</span>
      {hint !== undefined && !open && <span className="ml-auto shrink-0 rounded bg-background/60 px-1 font-mono text-[12px] font-normal text-muted-foreground">{hint}</span>}
    </button>
  );
}

function ToolCard({ id, onOpen }: { id: string; onOpen: () => void }) {
  const f = FEATURE_MAP.get(id);
  if (!f) return null;
  return (
    <button onClick={onOpen} className="ppsc-card flex items-start gap-3 rounded-lg border border-border bg-panel p-4 text-left transition-colors hover:bg-secondary">
      <f.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0"><div className="text-[13px] font-medium">{f.title}</div><div className="mt-1 text-[12px] leading-snug text-muted-foreground">{caption(f.description)}</div></div>
    </button>
  );
}

function HomeDashboard({ openTool }: { openTool: (id: string, params?: Record<string, string>) => void }) {
  const env = useActiveEnv();
  const ctx = useAppStore((s) => s.pageContext);
  const identity = useAppStore((s) => (env ? s.identities[env.id] : undefined));
  const authName = identity && !('error' in identity) ? identity.fullName : undefined;
  const onEnv = !!(env && ctx?.isCrmPage && ctx.origin === env.id);
  const page = contextTools(ctx, env?.id);
  const recent = useAppStore((s) => s.recentTools).filter((id) => FEATURE_MAP.has(id));
  const [q, setQ] = React.useState('');
  // Tools whose name matches come first; a tool that fits the open page starts on it, as its card below does.
  const found = q.trim() ? FEATURES.filter((f) => matchesQuery(q, f.title, f.description, f.category, ...f.keywords)).sort((a, b) => Number(matchesQuery(q, b.title)) - Number(matchesQuery(q, a.title))) : [];
  const openFound = (id: string) => openTool(id, page?.tools.includes(id) ? targetParams(id, page.entity, page.id) : undefined);
  const category = (cat: (typeof CATEGORIES)[number]) => (
    <section key={cat} className="ppsc-stack mb-8" aria-label={cat}>
      <h2 className="mb-3 text-[13px] font-medium text-muted-foreground">{cat}</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {FEATURES.filter((f) => f.category === cat).map((f) => <ToolCard key={f.id} id={f.id} onOpen={() => openTool(f.id)} />)}
      </div>
    </section>
  );
  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-[1440px] px-8 py-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 sm:flex-nowrap">
          <div className="min-w-0">
            <h1 className="text-[24px] font-medium leading-tight">Power Platform Super Console</h1>
            <p className="mt-1 text-[14px] text-muted-foreground">Inspect, edit and debug Dataverse records, metadata and environments from the tab you work in</p>
          </div>
          <div role="search" className="w-full shrink-0 sm:w-64"><SearchInput value={q} onChange={setQ} placeholder="Search tools" onEnter={() => { if (found[0]) openFound(found[0].id); }} /></div>
        </div>
        {/* Environment strip: the one place the home page carries colour, the environment's own. */}
        <section className="mb-10 rounded-lg border border-border bg-panel" aria-label="Active environment">
          {env ? (
            <div className="flex flex-wrap items-center gap-x-8 gap-y-4 p-5">
              <div className="flex min-w-0 items-center gap-3">
                <EnvDot color={env.color} className="size-2.5" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2"><span className="truncate text-[15px] font-medium">{env.name}</span><EnvTypeBadge type={env.type} color={env.color} /></div>
                  <div className="truncate font-mono text-[12px] text-muted-foreground">{env.url}</div>
                </div>
              </div>
              <div className="text-[12px]">
                <div className="text-muted-foreground">Signed in as</div>
                <div className="font-medium">{authName ?? '…'}</div>
              </div>
              <div className="min-w-0 text-[12px]">
                <div className="text-muted-foreground">Context</div>
                {onEnv && ctx?.entityName ? <ContextChip color={env.color} entity={ctx.entityName} recordId={ctx.recordId} className="mt-1" /> : <div className="text-muted-foreground">{onEnv ? 'Dataverse page, no table' : 'No open tab of this environment'}</div>}
              </div>
            </div>
          ) : (
            <div className="p-5 text-muted-foreground">No environment selected. Open a Dynamics 365 tab (auto-detected) or add one under <button className="text-primary underline-offset-4 hover:underline" onClick={() => openTool('environments')}>Environments</button>.</div>
          )}
        </section>
        {q.trim() ? (
          <section className="ppsc-stack mb-8" aria-label="Matching tools">
            <h2 role="status" className="mb-3 text-[13px] font-medium text-muted-foreground">{found.length ? `${found.length} ${found.length === 1 ? 'tool' : 'tools'}` : 'No tool found. Try another word, for example “audit”, “role” or “column”.'}</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{found.map((f) => <ToolCard key={f.id} id={f.id} onOpen={() => openFound(f.id)} />)}</div>
          </section>
        ) : <>
        {category('Environment & Identity')}
        {page && (
          <section className="ppsc-stack mb-8" aria-label={page.title}>
            <h2 className="mb-3 flex items-center gap-2 text-[13px] font-medium">{page.title}{page.id && <span className="font-mono text-[12px] font-normal text-muted-foreground">{page.entity}</span>}</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {page.tools.map((id) => <ToolCard key={id} id={id} onOpen={() => openTool(id, targetParams(id, page.entity, page.id))} />)}
            </div>
          </section>
        )}
        {!!recent.length && (
          <section className="ppsc-stack mb-8" aria-label="Recent tools">
            <h2 className="mb-3 text-[13px] font-medium">Recent</h2>
            <div className="flex flex-wrap gap-2">
              {recent.map((id) => { const f = FEATURE_MAP.get(id)!; return <Button key={id} variant="outline" size="sm" onClick={() => openTool(id)}><f.icon /> {f.title}</Button>; })}
            </div>
          </section>
        )}
        {CATEGORIES.filter((c) => c !== 'Environment & Identity').map(category)}
        </>}
      </div>
    </div>
  );
}

export function ConsoleShell() {
  const [tabs, setTabs] = React.useState<WorkspaceTab[]>([]);
  const [active, setActive] = React.useState<string>('home');
  const [collapsed, setCollapsed] = React.useState(false);
  const [navQ, setNavQ] = React.useState('');
  const nq = navQ.trim().toLowerCase();
  const matches = React.useCallback((f: (typeof FEATURES)[number]) => !nq || f.title.toLowerCase().includes(nq) || f.description.toLowerCase().includes(nq) || f.keywords.some((k) => k.toLowerCase().includes(nq)), [nq]);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [bellOpen, setBellOpen] = React.useState(false);
  const env = useActiveEnv();
  const imp = useActiveImpersonation();
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const starred = new Set(settings.consoleFavorites);
  // FEATURES is alphabetical, so the favourites are too. Ids of tools that no longer exist are left out.
  const favourites = FEATURES.filter((f) => starred.has(f.id));
  const toggleFavourite = (id: string) => {
    // Shown at once and read from the store, so a second quick click builds on the first one instead of undoing it.
    const now = useAppStore.getState().settings;
    const consoleFavorites = now.consoleFavorites.includes(id) ? now.consoleFavorites.filter((x) => x !== id) : [...now.consoleFavorites, id];
    useAppStore.setState({ settings: { ...now, consoleFavorites } });
    void updateSettings({ consoleFavorites });
  };
  const sections = useSections('sidebar', favourites.length ? [FAVOURITES, ...CATEGORIES] : CATEGORIES);
  const refresh = useAppStore((s) => s.refreshContext);
  const identity = useAppStore((s) => (env ? s.identities[env.id] : undefined));
  const loadIdentity = useAppStore((s) => s.loadIdentity);
  const history = useAppStore((s) => s.history);
  const toolOpened = useAppStore((s) => s.toolOpened);
  const tabRefs = React.useRef(new Map<string, HTMLButtonElement>());

  React.useEffect(() => {
    if (env) void loadIdentity(env.id);
  }, [env, loadIdentity]);

  const openTool = React.useCallback((featureId: string, params?: Record<string, string>) => {
    if (!FEATURE_MAP.has(featureId)) return;
    toolOpened(featureId);
    setTabs((cur) => {
      // Re-use an existing tab of the same tool unless explicit params ask for a specific target.
      const existing = cur.find((t) => t.featureId === featureId && (!params || JSON.stringify(t.params ?? {}) === JSON.stringify(params)));
      if (existing) {
        setActive(existing.key);
        return cur;
      }
      const key = `${featureId}:${Date.now()}`;
      setActive(key);
      return [...cur, { key, featureId, params }];
    });
  }, [toolOpened]);

  const closeTab = React.useCallback((key: string) => {
    setTabs((cur) => {
      const i = cur.findIndex((t) => t.key === key);
      const next = cur.filter((t) => t.key !== key);
      setActive((a) => (a === key ? next[Math.max(0, i - 1)]?.key ?? 'home' : a));
      return next;
    });
  }, []);

  React.useEffect(() => {
    const apply = () => {
      const { tool, params } = parseHash();
      if (tool) openTool(tool, Object.keys(params).length ? params : undefined);
    };
    apply();
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, [openTool]);

  const handlers = React.useMemo(
    () => ({
      'global-search': () => setPaletteOpen(true),
      'open-all-attributes': () => openTool('all-attributes'),
      'open-god-mode': () => openTool('god-mode'),
      'open-form-inspector': () => openTool('form-inspector'),
      'open-playground': () => openTool('playground'),
      'toggle-theme': () => void updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' }),
      'close-tab': () => active !== 'home' && closeTab(active),
    }),
    [openTool, updateSettings, settings.theme, active, closeTab],
  );
  useShortcuts(handlers);

  const authName = identity && !('error' in identity) ? identity.fullName : undefined;

  /** Workspace tabs: one Tab stop, arrows move, Delete closes. */
  const tabKeys = (e: React.KeyboardEvent, key: string) => {
    const keys = ['home', ...tabs.map((t) => t.key)];
    const i = keys.indexOf(key);
    if (e.key === 'Delete' && key !== 'home') {
      e.preventDefault();
      closeTab(key);
      requestAnimationFrame(() => tabRefs.current.get(keys[i - 1])?.focus());
      return;
    }
    const next = rovingIndex(e.key, i, keys.length);
    if (next === null) return;
    e.preventDefault();
    setActive(keys[next]);
    tabRefs.current.get(keys[next])?.focus();
  };
  const tabProps = (key: string) => ({
    ref: (el: HTMLButtonElement | null) => { if (el) tabRefs.current.set(key, el); else tabRefs.current.delete(key); },
    type: 'button' as const, role: 'tab', id: `ws-tab-${key}`, 'aria-controls': `ws-panel-${key}`, 'aria-selected': active === key, tabIndex: active === key ? 0 : -1,
    onClick: () => setActive(key), onKeyDown: (e: React.KeyboardEvent) => tabKeys(e, key),
  });

  return (
    <div className="flex h-full flex-col">
      <a href="#workspace" onClick={(e) => { e.preventDefault(); document.getElementById('workspace')?.focus(); }} className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">Skip to the open tool</a>
      {/* Toolbar */}
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-sidebar px-4">
        <Logo collapsed={false} />
        <div className="mx-1 h-5 w-px bg-border" />
        <EnvironmentSelector />
        {env && <EnvTypeBadge type={env.type} color={env.color} />}
        <button onClick={() => setPaletteOpen(true)} className="ml-2 flex h-8 w-72 items-center gap-2 rounded-md border border-border bg-background px-3 text-xs text-muted-foreground transition-colors hover:bg-secondary" aria-label="Open global search">
          <Search className="size-4" /> Search <span className="ml-auto flex gap-1"><Kbd>Ctrl</Kbd><Kbd>K</Kbd></span>
        </button>
        <div className="ml-auto flex items-center gap-2 text-xs">
          {authName && <span className="hidden text-muted-foreground lg:inline" title="Authenticated Dataverse user">Signed in as <span className="font-medium text-foreground">{authName}</span></span>}
          {imp && <Badge variant="impersonation"><UserCheck className="size-3" /> as {imp.target.fullname}</Badge>}
          {settings.readOnlyMode && <Badge variant="outline">Read-only</Badge>}
          <Button size="iconSm" variant="ghost" title="Help guide (opens in a new tab)" aria-label="Help guide" onClick={() => void sendBackground({ type: 'navigate', url: HELP_GUIDE_URL, newTab: true })}><CircleHelp /></Button>
          <Button size="iconSm" variant="ghost" title="Refresh CRM context" onClick={() => void refresh()}><RefreshCw /></Button>
          <Button size="iconSm" variant="ghost" title="Toggle theme" onClick={() => void updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}>{settings.theme === 'dark' ? <Sun /> : <Moon />}</Button>
          <div className="relative">
            <Button size="iconSm" variant="ghost" title="Notifications" aria-expanded={bellOpen} onClick={() => setBellOpen(!bellOpen)}><Bell /></Button>
            {bellOpen && (
              <div className="absolute right-0 z-50 mt-1 max-h-96 w-96 overflow-auto rounded-lg border border-border bg-panel p-1 shadow-lg">
                {!history.length && <div className="p-3 text-xs text-muted-foreground">No notifications yet</div>}
                {history.map((n) => (
                  <div key={n.id} className="border-b border-border px-3 py-2 text-xs last:border-b-0">
                    <div className="flex items-start gap-2"><Badge variant={n.tone === 'error' ? 'destructive' : n.tone === 'success' ? 'success' : n.tone === 'warning' ? 'warning' : 'secondary'}>{n.tone}</Badge><span className="min-w-0 font-medium [overflow-wrap:anywhere]">{n.title}</span><span className="ml-auto shrink-0 font-mono text-[12px] text-muted-foreground">{new Date(n.at).toLocaleTimeString()}</span></div>
                    {n.message && <div className="mt-1 whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{n.message}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </header>
      <ImpersonationBanner />
      <ProductionBanner />

      <div className="flex min-h-0 flex-1">
        {/* Sidebar */}
        <nav className={cn('flex shrink-0 flex-col border-r border-border bg-sidebar', collapsed ? 'w-14' : 'w-64')} aria-label="Tools">
          <div className="min-h-0 flex-1 overflow-auto px-2 py-3">
            <button onClick={() => setActive('home')} className={navRow(active === 'home')} title="Home">
              <Home className={cn('size-4 shrink-0', active === 'home' ? 'text-primary' : 'text-muted-foreground')} /> {!collapsed && 'Home'}
            </button>
            {!collapsed && (
              <div className="mt-3 flex items-center gap-1">
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-2 top-2 size-3.5 text-muted-foreground" />
                  <input value={navQ} onChange={(e) => setNavQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setNavQ(''); }} placeholder="Find a tool" aria-label="Find a tool"
                    className="h-7 w-full rounded-md border border-border bg-background pl-7 pr-6 text-[12px] placeholder:text-muted-foreground" />
                  {navQ && <button className="absolute right-1.5 top-1.5 text-muted-foreground hover:text-foreground" aria-label="Clear search" onClick={() => setNavQ('')}><X className="size-3.5" /></button>}
                </div>
                <SectionControls sections={sections} disabled={!!nq} />
              </div>
            )}
            {[...(favourites.length ? [FAVOURITES] : []), ...CATEGORIES].map((cat) => {
              // The icon-only sidebar always shows every tool: a collapsed section would hide icons with no way to reopen them.
              const tools = (cat === FAVOURITES ? favourites : FEATURES.filter((f) => f.category === cat)).filter(matches);
              if (nq && !tools.length) return null;
              // While searching, sections with matches are always shown open.
              const open = collapsed || !!nq || !sections.isCollapsed(cat);
              const openCount = tools.filter((f) => tabs.some((t) => t.featureId === f.id)).length;
              return (
                <div key={cat} className="mt-3">
                  {!collapsed ? <SectionHeader name={cat} open={open} onToggle={() => sections.toggle(cat)} hint={openCount ? `${openCount} open` : tools.length} /> : <div className="mx-2 my-2 h-px bg-border" />}
                  <div id={`sec-${cat.replace(/\W+/g, '-').toLowerCase()}`} hidden={!open} className={cn('space-y-0.5', !collapsed && 'ml-2.5 mt-0.5 border-l border-border pl-1.5')}>
                    {tools.map((f) => {
                      const isActive = tabs.find((t) => t.key === active)?.featureId === f.id;
                      const isOpen = tabs.some((t) => t.featureId === f.id);
                      const isFav = starred.has(f.id);
                      const starLabel = isFav ? `Remove ${f.title} from favourites` : `Add ${f.title} to favourites`;
                      return (
                        <div key={f.id} className="group relative">
                          <button onClick={() => openTool(f.id)} title={collapsed ? f.title : caption(f.description)} className={cn(navRow(isActive), !collapsed && 'pr-8')}>
                            <f.icon className={cn('size-4 shrink-0', isActive ? 'text-primary' : 'text-muted-foreground')} />
                            {!collapsed && <span className="truncate">{f.title}</span>}
                            {!collapsed && isOpen && <span className="ml-auto size-1.5 shrink-0 rounded-full bg-muted-foreground/60" aria-label="open in a tab" />}
                          </button>
                          {!collapsed && (
                            <button type="button" title={starLabel} aria-label={starLabel} onClick={() => toggleFavourite(f.id)}
                              className={cn('absolute inset-y-0 right-1 flex w-6 items-center justify-center text-muted-foreground transition-opacity hover:text-foreground', !isFav && 'opacity-0 focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100')}>
                              <Star className={cn('size-3.5', isFav && 'fill-current text-primary')} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {nq && !FEATURES.some(matches) && <div className="px-2 py-4 text-center text-xs text-muted-foreground">No tool matches “{navQ}”.</div>}
          </div>
          <button className="flex h-9 shrink-0 items-center justify-center border-t border-border text-muted-foreground transition-colors hover:text-foreground" onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            {collapsed ? <ChevronsRight className="size-4" /> : <ChevronsLeft className="size-4" />}
          </button>
        </nav>

        {/* Workspace */}
        <main id="workspace" tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
          <div className="flex h-9 shrink-0 items-end gap-1 overflow-x-auto border-b border-border bg-sidebar px-2" role="tablist" aria-label="Workspace tabs">
            <button {...tabProps('home')} className={tabCls(active === 'home', 'px-3')}><Home className="size-3.5" /> Home</button>
            {tabs.map((t) => {
              const f = FEATURE_MAP.get(t.featureId)!;
              return (
                <div key={t.key} role="presentation" className={tabCls(active === t.key, 'group pl-3 pr-1')}>
                  <button {...tabProps(t.key)} aria-keyshortcuts="Delete" className="flex items-center gap-2"><f.icon className="size-3.5" /> <span className="max-w-[180px] truncate">{f.title}{t.params?.entity ? <span className="font-mono text-[12px] text-muted-foreground"> · {t.params.entity}</span> : ''}</span></button>
                  <button tabIndex={active === t.key ? 0 : -1} className="rounded-sm p-1 text-muted-foreground hover:bg-secondary hover:text-foreground" onClick={() => closeTab(t.key)} aria-label={`Close ${f.title}`}><X className="size-3" /></button>
                </div>
              );
            })}
          </div>
          <div className="relative min-h-0 flex-1">
            <div role="tabpanel" id="ws-panel-home" aria-labelledby="ws-tab-home" className={cn('absolute inset-0', active === 'home' ? 'block' : 'hidden')}><HomeDashboard openTool={openTool} /></div>
            {/* All open tools stay mounted so unsaved work is never lost when switching tabs. */}
            {tabs.map((t) => {
              const F = FEATURE_MAP.get(t.featureId)!.component;
              return (
                <div key={t.key} role="tabpanel" id={`ws-panel-${t.key}`} aria-labelledby={`ws-tab-${t.key}`} className={cn('absolute inset-0 overflow-hidden', active === t.key ? 'block' : 'hidden')}>
                  <FeatureErrorBoundary>
                    <React.Suspense fallback={<LoadingState />}>
                      <F params={t.params} openTool={openTool} />
                    </React.Suspense>
                  </FeatureErrorBoundary>
                </div>
              );
            })}
          </div>
        </main>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} openTool={openTool} />
    </div>
  );
}
