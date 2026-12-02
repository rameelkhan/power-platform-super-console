import * as React from 'react';
import { Bell, ChevronsLeft, ChevronsRight, Home, Moon, RefreshCw, Search, Sun, UserCheck, X } from 'lucide-react';
import { CATEGORIES, FEATURES, FEATURE_MAP } from '../features/registry';
import { useAppStore } from '../state/appStore';
import { useActiveEnv, useActiveImpersonation } from '../hooks/useEnv';
import { useShortcuts } from '../hooks/useShortcuts';
import { Badge, Button, Card, Kbd } from '../components/ui/primitives';
import { EnvironmentSelector, EnvTypeBadge, ImpersonationBanner, ProductionBanner } from '../components/EnvironmentWidgets';
import { ErrorState, LoadingState } from '../components/common';
import { CommandPalette } from './CommandPalette';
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

function parseHash(): { tool?: string; params: Record<string, string> } {
  const p = new URLSearchParams(location.hash.replace(/^#/, ''));
  const params: Record<string, string> = {};
  p.forEach((v, k) => { if (k !== 'tool') params[k] = v; });
  return { tool: p.get('tool') ?? undefined, params };
}

function Logo({ collapsed }: { collapsed?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <img src="icons/icon48.png" alt="" className="size-7 rounded-md" />
      {!collapsed && (
        <div className="leading-tight">
          <div className="text-[13px] font-bold tracking-wide"><span className="ppsc-gradient-text">PPSC</span></div>
          <div className="text-[10px] text-muted-foreground">Power Platform Super Console</div>
        </div>
      )}
    </div>
  );
}

function HomeDashboard({ openTool }: { openTool: (id: string) => void }) {
  const env = useActiveEnv();
  const ctx = useAppStore((s) => s.pageContext);
  return (
    <div className="h-full overflow-auto p-6">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold"><span className="ppsc-gradient-text">Power Platform Super Console</span></h1>
        <p className="text-muted-foreground">Everything Dataverse. One Powerful Console.</p>
      </div>
      <Card className="mb-6 flex flex-wrap items-center gap-4 p-4">
        {env ? (
          <>
            <EnvTypeBadge type={env.type} color={env.color} />
            <div><div className="font-medium">{env.name}</div><div className="font-mono text-xs text-muted-foreground">{env.url}</div></div>
            {ctx?.isCrmPage && ctx.origin === env.id && ctx.entityName && <Badge variant="secondary">Current: {ctx.entityName} {ctx.recordId ? `· ${ctx.recordId}` : ''}</Badge>}
          </>
        ) : (
          <div className="text-muted-foreground">No environment selected. Open a Dynamics 365 tab (auto-detected) or add one under <button className="text-accent underline" onClick={() => openTool('environments')}>Environments</button>.</div>
        )}
      </Card>
      {CATEGORIES.map((cat) => (
        <div key={cat} className="mb-5">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{cat}</div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {FEATURES.filter((f) => f.category === cat).map((f) => (
              <button key={f.id} onClick={() => openTool(f.id)} className="flex items-start gap-3 rounded-lg border border-border bg-panel p-3 text-left transition-colors hover:border-primary/60 hover:bg-primary/5">
                <f.icon className="mt-0.5 size-5 shrink-0 text-primary" />
                <div><div className="text-[13px] font-medium">{f.title}</div><div className="text-xs text-muted-foreground">{f.description}</div></div>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function ConsoleShell() {
  const [tabs, setTabs] = React.useState<WorkspaceTab[]>([]);
  const [active, setActive] = React.useState<string>('home');
  const [collapsed, setCollapsed] = React.useState(false);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [bellOpen, setBellOpen] = React.useState(false);
  const env = useActiveEnv();
  const imp = useActiveImpersonation();
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const refresh = useAppStore((s) => s.refreshContext);
  const identity = useAppStore((s) => (env ? s.identities[env.id] : undefined));
  const loadIdentity = useAppStore((s) => s.loadIdentity);
  const history = useAppStore((s) => s.history);

  React.useEffect(() => {
    if (env) void loadIdentity(env.id);
  }, [env, loadIdentity]);

  const openTool = React.useCallback((featureId: string, params?: Record<string, string>) => {
    if (!FEATURE_MAP.has(featureId)) return;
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
  }, []);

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

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-border bg-sidebar px-3">
        <Logo collapsed={false} />
        <div className="mx-2 h-5 w-px bg-border" />
        <EnvironmentSelector />
        {env && <EnvTypeBadge type={env.type} color={env.color} />}
        <button onClick={() => setPaletteOpen(true)} className="ml-2 flex h-7 w-72 items-center gap-2 rounded-md border border-border bg-background px-2 text-xs text-muted-foreground hover:border-primary/50" aria-label="Open global search">
          <Search className="size-3.5" /> Search everything… <span className="ml-auto"><Kbd>Ctrl</Kbd> <Kbd>K</Kbd></span>
        </button>
        <div className="ml-auto flex items-center gap-2 text-xs">
          {authName && <span className="hidden text-muted-foreground lg:inline" title="Authenticated Dataverse user">Signed in: <b className="text-foreground">{authName}</b></span>}
          {imp && <Badge className="bg-fuchsia-500/20 text-fuchsia-300"><UserCheck className="size-3" /> as {imp.target.fullname}</Badge>}
          {settings.readOnlyMode && <Badge variant="cyan">READ-ONLY</Badge>}
          <Button size="iconSm" variant="ghost" title="Refresh CRM context" onClick={() => void refresh()}><RefreshCw /></Button>
          <Button size="iconSm" variant="ghost" title="Toggle theme" onClick={() => void updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}>{settings.theme === 'dark' ? <Sun /> : <Moon />}</Button>
          <div className="relative">
            <Button size="iconSm" variant="ghost" title="Notifications" onClick={() => setBellOpen(!bellOpen)}><Bell /></Button>
            {bellOpen && (
              <div className="absolute right-0 z-50 mt-1 max-h-96 w-96 overflow-auto rounded-md border border-border bg-panel p-1 shadow-xl">
                {!history.length && <div className="p-3 text-xs text-muted-foreground">No notifications yet.</div>}
                {history.map((n) => (
                  <div key={n.id} className="border-b border-border/50 px-2 py-1.5 text-xs">
                    <div className="flex items-center gap-1"><Badge variant={n.tone === 'error' ? 'destructive' : n.tone === 'success' ? 'success' : n.tone === 'warning' ? 'warning' : 'secondary'}>{n.tone}</Badge><b>{n.title}</b><span className="ml-auto text-muted-foreground">{new Date(n.at).toLocaleTimeString()}</span></div>
                    {n.message && <div className="mt-0.5 whitespace-pre-wrap text-muted-foreground">{n.message}</div>}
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
        <nav className={cn('flex shrink-0 flex-col border-r border-border bg-sidebar transition-all', collapsed ? 'w-12' : 'w-60')} aria-label="Tools">
          <div className="min-h-0 flex-1 overflow-auto py-2">
            <button onClick={() => setActive('home')} className={cn('mx-1 flex w-[calc(100%-8px)] items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-secondary', active === 'home' && 'bg-primary/15 text-foreground')} title="Home">
              <Home className="size-4 shrink-0 text-primary" /> {!collapsed && 'Home'}
            </button>
            {CATEGORIES.map((cat) => (
              <div key={cat} className="mt-2">
                {!collapsed && <div className="px-3 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{cat}</div>}
                {FEATURES.filter((f) => f.category === cat).map((f) => {
                  const isActive = tabs.find((t) => t.key === active)?.featureId === f.id;
                  const isOpen = tabs.some((t) => t.featureId === f.id);
                  return (
                    <button key={f.id} onClick={() => openTool(f.id)} title={collapsed ? f.title : f.description} className={cn('mx-1 flex w-[calc(100%-8px)] items-center gap-2 rounded-md px-2 py-1 text-[13px] text-muted-foreground hover:bg-secondary hover:text-foreground', isActive && 'bg-primary/15 text-foreground')}>
                      <f.icon className={cn('size-4 shrink-0', isActive ? 'text-primary' : '')} />
                      {!collapsed && <span className="truncate">{f.title}</span>}
                      {!collapsed && isOpen && <span className="ml-auto size-1.5 rounded-full bg-cyan" />}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <button className="flex items-center justify-center border-t border-border py-1.5 text-muted-foreground hover:text-foreground" onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            {collapsed ? <ChevronsRight className="size-4" /> : <ChevronsLeft className="size-4" />}
          </button>
        </nav>

        {/* Workspace */}
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-8 shrink-0 items-end gap-0.5 overflow-x-auto border-b border-border bg-sidebar px-1" role="tablist" aria-label="Workspace tabs">
            <button role="tab" aria-selected={active === 'home'} onClick={() => setActive('home')} className={cn('flex h-7 items-center gap-1 rounded-t-md px-3 text-xs', active === 'home' ? 'bg-background text-foreground' : 'text-muted-foreground hover:text-foreground')}><Home className="size-3" /> Home</button>
            {tabs.map((t) => {
              const f = FEATURE_MAP.get(t.featureId)!;
              return (
                <div key={t.key} role="tab" aria-selected={active === t.key} className={cn('group flex h-7 items-center gap-1 rounded-t-md pl-3 pr-1 text-xs', active === t.key ? 'bg-background text-foreground' : 'text-muted-foreground hover:text-foreground')}>
                  <button className="flex items-center gap-1" onClick={() => setActive(t.key)}><f.icon className="size-3" /> <span className="max-w-[180px] truncate">{f.title}{t.params?.entity ? ` · ${t.params.entity}` : ''}</span></button>
                  <button className="rounded p-0.5 opacity-60 hover:bg-secondary hover:opacity-100" onClick={() => closeTab(t.key)} aria-label={`Close ${f.title}`}><X className="size-3" /></button>
                </div>
              );
            })}
          </div>
          <div className="relative min-h-0 flex-1">
            <div className={cn('absolute inset-0', active === 'home' ? 'block' : 'hidden')}><HomeDashboard openTool={openTool} /></div>
            {/* All open tools stay mounted so unsaved work is never lost when switching tabs. */}
            {tabs.map((t) => {
              const F = FEATURE_MAP.get(t.featureId)!.component;
              return (
                <div key={t.key} className={cn('absolute inset-0 overflow-hidden', active === t.key ? 'block' : 'hidden')}>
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
