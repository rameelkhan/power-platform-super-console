import * as React from 'react';
import * as RD from '@radix-ui/react-dialog';
import { Box, Columns3, FileCode2, Folder, ListTree, Loader2, Search, Send, Server, Variable } from 'lucide-react';
import { FEATURES } from '../features/registry';
import { useAppStore } from '../state/appStore';
import { useClient } from '../hooks/useEnv';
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
}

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
        for (const t of tables) items.push({ id: `t:${t.LogicalName}`, category: 'Tables', title: labelText(t.DisplayName) || t.LogicalName, subtitle: t.LogicalName, icon: Box, keywords: t.EntitySetName, run: () => { void copy(t.LogicalName, 'Table logical name'); openTool('open-list'); } });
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

  const statics: Item[] = React.useMemo(
    () => [
      ...FEATURES.map((f) => ({ id: `f:${f.id}`, category: 'Features', title: f.title, subtitle: f.description, icon: f.icon, keywords: f.keywords.join(' '), run: () => openTool(f.id) })),
      ...envs.map((e) => ({ id: `e:${e.id}`, category: 'Saved configurations', title: `[${e.type}] ${e.name}`, subtitle: `Switch environment · ${e.url}`, icon: Server, run: () => void setActive(e.id) })),
    ],
    [envs, openTool, setActive],
  );

  const t = q.trim().toLowerCase();
  const results = React.useMemo(() => {
    const all = [...statics, ...dynamic];
    const scored = all
      .map((i) => {
        const hay = `${i.title} ${i.subtitle ?? ''} ${i.keywords ?? ''}`.toLowerCase();
        if (!t) return { i, s: i.category === 'Features' ? 1 : 0 };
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
  }, [statics, dynamic, t]);
  const flat = results.flatMap(([, items]) => items);

  React.useEffect(() => setIndex(0), [q]);
  React.useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${index}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const choose = (i: Item | undefined) => {
    if (!i) return;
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
            <Search className="size-4 text-muted-foreground" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search tools, tables, columns, choices, web resources"
              className="h-12 flex-1 bg-transparent text-[14px] outline-none placeholder:text-muted-foreground"
              aria-label="Global search"
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setIndex((i) => Math.min(flat.length - 1, i + 1)); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setIndex((i) => Math.max(0, i - 1)); }
                else if (e.key === 'Enter') { e.preventDefault(); choose(flat[index]); }
              }}
            />
            {loading && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
          </div>
          <div ref={listRef} className="max-h-[420px] overflow-auto p-2" role="listbox">
            {results.map(([cat, items]) => (
              <div key={cat} className="mb-1">
                <div className="px-2 pb-1 pt-2 text-[12px] font-medium text-muted-foreground">{cat}</div>
                {items.map((i) => {
                  n++;
                  const idx = n;
                  const Icon = i.icon;
                  return (
                    <button key={i.id} data-idx={idx} role="option" aria-selected={idx === index} onMouseEnter={() => setIndex(idx)} onClick={() => choose(i)} className={cn('flex h-9 w-full items-center gap-2 rounded-md px-2 text-left', idx === index && 'bg-secondary')}>
                      <Icon className={cn('size-4 shrink-0', idx === index ? 'text-primary' : 'text-muted-foreground')} />
                      <span className="truncate text-[13px]">{i.title}</span>
                      {i.subtitle && <span className="truncate font-mono text-[11px] text-muted-foreground">{i.subtitle}</span>}
                    </button>
                  );
                })}
              </div>
            ))}
            {!flat.length && <div className="p-6 text-center text-sm text-muted-foreground">No results</div>}
          </div>
          <div className="flex gap-4 border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> Navigate</span><span className="flex items-center gap-1"><Kbd>Enter</Kbd> Open</span><span className="flex items-center gap-1"><Kbd>Esc</Kbd> Close</span>
          </div>
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  );
}
