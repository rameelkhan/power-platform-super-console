import * as React from 'react';
import * as RD from '@radix-ui/react-dialog';
import { ArrowLeft, Box, ChevronRight, Columns3, Copy, FileCode2, Folder, ListTree, Loader2, Search, Send, Server, Variable } from 'lucide-react';
import { FEATURES, FEATURE_MAP } from '../features/registry';
import { useAppStore } from '../state/appStore';
import { useActiveEnv, useClient } from '../hooks/useEnv';
import { contextTools, targetParams } from './contextTools';
import { MetadataService } from '../../shared/services/MetadataService';
import { EnvironmentVariableService } from '../../shared/services/EnvironmentVariableService';
import { ChoiceService } from '../../shared/services/ChoiceService';
import { WebResourceService } from '../../shared/services/WebResourceService';
import { CollectionService, allRequests } from '../../shared/services/CollectionService';
import { labelText } from '../../shared/utils/format';
import { copyToClipboard } from '../../shared/utils/browser';
import { Kbd } from '../components/ui/primitives';
import { cn } from '../lib/cn';

interface Item {
  id: string;
  category: string;
  title: string;
  subtitle?: string;
  icon: React.ComponentType<{ className?: string }>;
  run: () => void;
  keywords?: string;
  /** Has its own actions: choosing it lists them instead of closing the search. */
  table?: { name: string; label: string };
}

/** What can be done with a table found in the search, most used first. */
const TABLE_ACTIONS: [tool: string, title: string][] = [
  ['open-list', 'Open its list in Dynamics 365'],
  ['record-editor', 'Create a record'],
  ['fetchxml-builder', 'Query it with FetchXML'],
  ['sql-query', 'Query it with SQL'],
  ['bulk-fetchxml', 'Bulk update or delete its records'],
  ['logical-names', 'Browse its columns'],
  ['option-sets', 'See its choices'],
  ['table-automation', 'See its plug-ins, flows and dependencies'],
  ['table-role-permissions', 'See which security roles reach it'],
  ['table-user-access', 'See which users reach it'],
  ['audit-history', 'See its audit history'],
];

const LIMIT_PER_CATEGORY = 8;

export function CommandPalette({ open, onOpenChange, openTool }: { open: boolean; onOpenChange: (v: boolean) => void; openTool: (id: string, params?: Record<string, string>) => void }) {
  const client = useClient();
  const envs = useAppStore((s) => s.environments);
  const setActive = useAppStore((s) => s.setActiveEnv);
  const ctx = useAppStore((s) => s.pageContext);
  const notify = useAppStore((s) => s.notify);
  const [q, setQ] = React.useState('');
  const [index, setIndex] = React.useState(0);
  const [dynamic, setDynamic] = React.useState<Item[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [scope, setScope] = React.useState<{ name: string; label: string } | null>(null);
  const env = useActiveEnv();
  const recent = useAppStore((s) => s.recentTools);
  const listId = React.useId();
  const listRef = React.useRef<HTMLDivElement>(null);

  const copy = React.useCallback(async (v: string, label: string) => {
    await copyToClipboard(v);
    notify({ tone: 'success', title: `${label} copied`, message: v });
  }, [notify]);

  // Load searchable Dataverse data once per open (metadata is cached by MetadataService).
  React.useEffect(() => {
    if (!open) return;
    setQ('');
    setIndex(0);
    setScope(null);
    let cancelled = false;
    (async () => {
      setLoading(true);
      const items: Item[] = [];
      const collections = await CollectionService.list();
      for (const c of collections) {
        items.push({ id: `col:${c.id}`, category: 'API collections', title: c.name, subtitle: `${allRequests(c).length} requests`, icon: Folder, run: () => openTool('playground') });
        for (const r of allRequests(c)) items.push({ id: `req:${r.id}`, category: 'API requests', title: r.name, subtitle: `${r.method} ${r.url}`, icon: Send, run: () => openTool('playground', { collectionId: c.id, requestId: r.id }) });
      }
      if (client) {
        const [tables, vars, choices, wrs, cols] = await Promise.all([
          MetadataService.listEntities(client).catch(() => []),
          EnvironmentVariableService.list(client).catch(() => []),
          ChoiceService.listGlobal(client).catch(() => []),
          WebResourceService.list(client, { types: [3] }).catch(() => []),
          ctx?.entityName ? MetadataService.getAttributes(client, ctx.entityName).catch(() => []) : Promise.resolve([]),
        ]);
        for (const t of tables) items.push({ id: `t:${t.LogicalName}`, category: 'Tables', title: labelText(t.DisplayName) || t.LogicalName, subtitle: t.LogicalName, icon: Box, keywords: t.EntitySetName, table: { name: t.LogicalName, label: labelText(t.DisplayName) || t.LogicalName }, run: () => undefined });
        for (const a of cols) items.push({ id: `c:${a.LogicalName}`, category: `Columns (${ctx?.entityName})`, title: labelText(a.DisplayName) || a.LogicalName, subtitle: a.LogicalName, icon: Columns3, run: () => void copy(a.LogicalName, 'Column logical name') });
        for (const v of vars) items.push({ id: `v:${v.definitionId}`, category: 'Environment variables', title: v.displayName, subtitle: v.schemaName, icon: Variable, run: () => openTool('env-vars') });
        for (const c of choices) items.push({ id: `o:${c.name}`, category: 'Choices', title: c.displayName, subtitle: c.name, icon: ListTree, run: () => openTool('option-sets') });
        for (const w of wrs) items.push({ id: `w:${w.webresourceid}`, category: 'Web resources', title: w.name, subtitle: w.displayname, icon: FileCode2, run: () => openTool('javascript', { name: w.name }) });
      }
      if (!cancelled) {
        setDynamic(items);
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open, client, ctx?.entityName, openTool, copy]);

  const page = React.useMemo(() => contextTools(ctx, env?.id), [ctx, env?.id]);
  /** Shown before anything is typed: tools for the open page, then the ones used last. */
  const starters: Item[] = React.useMemo(() => {
    const item = (id: string, category: string, params?: Record<string, string>): Item[] => {
      const f = FEATURE_MAP.get(id);
      return f ? [{ id: `${category}:${id}`, category, title: f.title, subtitle: f.description, icon: f.icon, run: () => openTool(id, params) }] : [];
    };
    return [
      ...(page ? page.tools.slice(0, 5).flatMap((id) => item(id, page.title, targetParams(id, page.entity, page.id))) : []),
      ...recent.slice(0, 5).flatMap((id) => item(id, 'Recent')),
    ];
  }, [page, recent, openTool]);

  const statics: Item[] = React.useMemo(
    () => [
      ...FEATURES.map((f) => ({ id: `f:${f.id}`, category: 'Features', title: f.title, subtitle: f.description, icon: f.icon, keywords: f.keywords.join(' '), run: () => openTool(f.id) })),
      ...envs.map((e) => ({ id: `e:${e.id}`, category: 'Saved configurations', title: `[${e.type}] ${e.name}`, subtitle: `Switch environment · ${e.url}`, icon: Server, run: () => void setActive(e.id) })),
    ],
    [envs, openTool, setActive],
  );

  const t = q.trim().toLowerCase();
  const tableItems: Item[] = React.useMemo(() => !scope ? [] : [
    { id: 'ta:copy', category: scope.label, title: 'Copy logical name', subtitle: scope.name, icon: Copy, run: () => void copy(scope.name, 'Table logical name') },
    ...TABLE_ACTIONS.flatMap(([tool, title]) => {
      const f = FEATURE_MAP.get(tool);
      return f ? [{ id: `ta:${tool}`, category: scope.label, title, subtitle: f.title, icon: f.icon, run: () => openTool(tool, targetParams(tool, scope.name)) }] : [];
    }),
  ], [scope, copy, openTool]);
  const results = React.useMemo((): [string, Item[]][] => {
    if (scope) {
      const hits = tableItems.filter((i) => `${i.title} ${i.subtitle}`.toLowerCase().includes(t));
      return hits.length ? [[scope.label, hits]] : [];
    }
    const all = [...(t ? [] : starters), ...statics, ...dynamic];
    const scored = all
      .map((i) => {
        const hay = `${i.title} ${i.subtitle ?? ''} ${i.keywords ?? ''}`.toLowerCase();
        if (!t) return { i, s: starters.includes(i) ? 2 : i.category === 'Features' ? 1 : 0 };
        if (i.title.toLowerCase().startsWith(t) || i.subtitle?.toLowerCase().startsWith(t)) return { i, s: 3 };
        if (hay.includes(t)) return { i, s: 2 };
        return { i, s: 0 };
      })
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s);
    const groups = new Map<string, Item[]>();
    for (const { i } of scored) {
      const g = groups.get(i.category) ?? [];
      if (g.length < LIMIT_PER_CATEGORY) g.push(i);
      groups.set(i.category, g);
    }
    return Array.from(groups.entries());
  }, [statics, dynamic, starters, scope, tableItems, t]);
  const flat = results.flatMap(([, items]) => items);

  React.useEffect(() => setIndex(0), [q, scope]);
  React.useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${index}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const choose = (i: Item | undefined) => {
    if (!i) return;
    if (i.table) { setScope(i.table); setQ(''); return; }
    onOpenChange(false);
    i.run();
  };

  let n = -1;
  return (
    <RD.Root open={open} onOpenChange={onOpenChange}>
      <RD.Portal>
        <RD.Overlay className="fixed inset-0 z-50 bg-black/60" />
        <RD.Content className="fixed left-1/2 top-[12%] z-50 w-[640px] max-w-[calc(100vw-24px)] -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-panel shadow-lg" aria-describedby={undefined}>
          <RD.Title className="sr-only">Global search</RD.Title>
          <div className="flex items-center gap-2 border-b border-border px-3">
            {scope ? (
              <button type="button" onClick={() => setScope(null)} className="flex max-w-[45%] items-center gap-1 rounded bg-secondary px-2 py-1 text-[12px]" aria-label={`Back to all results (table ${scope.label})`}><ArrowLeft className="size-3.5 shrink-0" /><span className="truncate">{scope.label}</span></button>
            ) : <Search className="size-4 text-muted-foreground" />}
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={scope ? 'What do you want to do with this table?' : 'Search tools, tables, columns, choices, web resources'}
              role="combobox"
              aria-expanded
              aria-autocomplete="list"
              aria-controls={listId}
              aria-activedescendant={flat.length ? `${listId}-${index}` : undefined}
              className="h-12 flex-1 bg-transparent text-[14px] outline-none placeholder:text-muted-foreground"
              aria-label="Global search"
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setIndex((i) => Math.min(flat.length - 1, i + 1)); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setIndex((i) => Math.max(0, i - 1)); }
                else if (e.key === 'Backspace' && !q && scope) { e.preventDefault(); setScope(null); }
                else if (e.key === 'Enter') { e.preventDefault(); choose(flat[index]); }
              }}
            />
            {loading && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
          </div>
          <div className="sr-only" role="status">{loading ? 'Loading' : `${flat.length} result${flat.length === 1 ? '' : 's'}`}</div>
          <div ref={listRef} id={listId} className="max-h-[420px] overflow-auto p-2" role="listbox" aria-label={scope ? `Actions for ${scope.label}` : 'Results'}>
            {results.map(([cat, items], g) => (
              <div key={cat} className="mb-1" role="group" aria-labelledby={`${listId}-g${g}`}>
                <div id={`${listId}-g${g}`} className="px-2 pb-1 pt-2 text-[12px] font-medium text-muted-foreground">{cat}</div>
                {items.map((i) => {
                  n++;
                  const idx = n;
                  const Icon = i.icon;
                  return (
                    <button key={i.id} id={`${listId}-${idx}`} type="button" tabIndex={-1} data-idx={idx} role="option" aria-selected={idx === index} onMouseEnter={() => setIndex(idx)} onClick={() => choose(i)} className={cn('flex h-9 w-full items-center gap-2 rounded-md px-2 text-left', idx === index && 'bg-secondary')}>
                      <Icon className={cn('size-4 shrink-0', idx === index ? 'text-primary' : 'text-muted-foreground')} />
                      <span className="max-w-[70%] shrink-0 truncate text-[13px]">{i.title}</span>
                      {i.subtitle && <span className="min-w-0 truncate text-[12px] text-muted-foreground">{i.subtitle}</span>}
                      {i.table && <ChevronRight className="ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden />}
                    </button>
                  );
                })}
              </div>
            ))}
            {!flat.length && <div className="p-6 text-center text-sm text-muted-foreground">No results</div>}
          </div>
          <div className="flex gap-4 border-t border-border px-3 py-2 text-[12px] text-muted-foreground">
            <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> Navigate</span><span className="flex items-center gap-1"><Kbd>Enter</Kbd> {flat[index]?.table ? 'Show actions' : 'Open'}</span>{scope && <span className="flex items-center gap-1"><Kbd>Backspace</Kbd> All results</span>}<span className="flex items-center gap-1"><Kbd>Esc</Kbd> Close</span>
          </div>
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  );
}
