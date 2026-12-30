import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Clock, Columns3, Loader2, MonitorDot, Star, Table2, X } from 'lucide-react';
import { useActiveEnv, useAsync, useClient } from '../hooks/useEnv';
import { useAppStore } from '../state/appStore';
import { MetadataService } from '../../shared/services/MetadataService';
import { labelText } from '../../shared/utils/format';
import { matchesQuery } from '../../shared/utils/search';
import { cn } from '../lib/cn';
import { Badge } from './ui/primitives';
import { useFloating } from './useFloating';

export interface PickerTable { logicalName: string; displayName: string; /** Not known for a list given by a tool. */ custom?: boolean; /** Shown behind the name and searched too, such as the type of a column. */ note?: string }
type Kind = 'all' | 'custom' | 'standard';

const PAGE = 100;
const RECENT = 5;
/** Tables chosen in any tool, per environment. Kept in memory only: gone when PPSC is closed. */
const recent = new Map<string, string[]>();
const remember = (env: string, name: string) => recent.set(env, [name, ...(recent.get(env) ?? []).filter((n) => n !== name)].slice(0, RECENT));
export const clearRecentTables = () => recent.clear();

/** Matching tables, the closest first: same name, then names that start with the text, then words that do, then the rest. */
export function rankTables(tables: PickerTable[], query: string): PickerTable[] {
  const q = query.trim().toLowerCase();
  const byName = (a: PickerTable, b: PickerTable) => (a.displayName || a.logicalName).localeCompare(b.displayName || b.logicalName) || a.logicalName.localeCompare(b.logicalName);
  if (!q) return [...tables].sort(byName);
  const score = (t: PickerTable) => {
    const names = [t.displayName.toLowerCase(), t.logicalName, t.logicalName.replace(/^[a-z0-9]+_/, '')];
    return names.includes(q) ? 0 : names.some((n) => n.startsWith(q)) ? 1 : names.some((n) => n.split(/[\s_]+/).some((w) => w.startsWith(q))) ? 2 : 3;
  };
  return tables.filter((t) => matchesQuery(q, t.displayName, t.logicalName, t.note ?? '')).map((t) => ({ t, s: score(t) })).sort((a, b) => a.s - b.s || byName(a.t, b.t)).map((x) => x.t);
}

/** The part of a name that matches the search text. */
function Marked({ text, query }: { text: string; query: string }) {
  const word = query.trim().split(/\s+/).find((w) => w && text.toLowerCase().includes(w.toLowerCase()));
  if (!word) return <>{text}</>;
  const i = text.toLowerCase().indexOf(word.toLowerCase());
  return <>{text.slice(0, i)}<mark className="rounded-sm bg-primary/25 text-inherit">{text.slice(i, i + word.length)}</mark>{text.slice(i + word.length)}</>;
}

interface PickerProps {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  /** Name for assistive technology, when a screen has more than one picker. */
  label?: string;
  className?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  /** False when something must always be chosen. */
  clearable?: boolean;
  /** Names to show on top, before anything is typed. */
  suggested?: { title: string; names: string[] };
  /** Enter while the list is closed. */
  onEnter?: () => void;
}

/**
 * Table picker used by every tool: search by display or logical name, with the table of the CRM tab and recent tables on top.
 * `onChange` gets a logical name, or '' when cleared; half-typed text is never reported.
 */
export function EntityPicker({ value, onChange, tables, ...rest }: PickerProps & {
  /** Offer only these tables instead of all tables of the environment. Names that are not given are read from the metadata. */
  tables?: { logicalName: string; displayName?: string }[];
}) {
  const client = useClient();
  const env = useActiveEnv();
  const ctx = useAppStore((s) => s.pageContext);
  const loaded = useAsync(client ? () => MetadataService.listEntities(client) : null, [client]);
  const known = React.useMemo(() => loaded.data?.map((e): PickerTable => ({ logicalName: e.LogicalName, displayName: labelText(e.DisplayName), custom: !!e.IsCustomEntity })), [loaded.data]);
  const all = React.useMemo<PickerTable[] | undefined>(() => {
    if (!tables) return known;
    const meta = new Map((known ?? []).map((t) => [t.logicalName, t]));
    return tables.map((t) => ({ logicalName: t.logicalName, displayName: t.displayName || meta.get(t.logicalName)?.displayName || '', custom: meta.get(t.logicalName)?.custom }));
  }, [tables, known]);
  return (
    <NamePicker value={value} onChange={onChange} {...rest} all={all} noun="table" icon={Table2} live scope={env?.id}
      current={ctx?.isCrmPage && env && ctx.origin === env.id ? ctx.entityName : undefined} problem={!client && !tables ? 'Select an environment first.' : loaded.error ? 'The tables could not be read. Type the full logical name.' : undefined} />
  );
}

/** Column picker with the look and behaviour of the table picker. The screen gives the columns; undefined while they are read. */
export function FieldPicker({ table, columns, error, ...rest }: PickerProps & { table: string; columns?: PickerTable[]; error?: boolean }) {
  const env = useActiveEnv();
  return <NamePicker {...rest} all={columns} noun="column" icon={Columns3} scope={`${env?.id}|${table}`} problem={error ? 'The columns could not be read.' : undefined} />;
}

function NamePicker({ value, onChange, all, noun, icon: Icon, live, scope, current, problem, placeholder = `Choose a ${noun}…`, label = noun === 'table' ? 'Table' : 'Column', className, autoFocus, disabled, clearable = true, suggested, onEnter }: PickerProps & {
  all?: PickerTable[];
  noun: 'table' | 'column';
  icon: typeof Table2;
  /** Report a complete logical name while it is typed. Otherwise only a choice counts, because each one starts work. */
  live?: boolean;
  /** What the recent choices belong to. */
  scope?: string;
  /** The one that is open in the CRM tab. */
  current?: string;
  /** Why there is no list. */
  problem?: string;
}) {
  const mixed = !!all?.some((t) => t.custom) && all.some((t) => t.custom === false);
  const byName = React.useMemo(() => new Map((all ?? []).map((t) => [t.logicalName, t])), [all]);

  const [open, setOpen] = React.useState(false);
  /** What is being typed; null when the box shows the chosen table. */
  const [query, setQuery] = React.useState<string | null>(null);
  const [kind, setKind] = React.useState<Kind>('all');
  const [active, setActive] = React.useState(0);
  const [limit, setLimit] = React.useState(PAGE);
  const box = React.useRef<HTMLDivElement>(null);
  const input = React.useRef<HTMLInputElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const id = React.useId();

  const text = query ?? '';
  const matches = React.useMemo(() => (open ? rankTables((all ?? []).filter((t) => kind === 'all' || !!t.custom === (kind === 'custom')), text) : []), [open, all, kind, text]);
  const recentNames = (scope && recent.get(scope)) || [];
  const browsing = !text.trim() && kind === 'all';
  const top = suggested?.names.filter((n) => byName.has(n)) ?? [];
  const groups = [
    { title: suggested?.title ?? '', icon: Star, items: browsing ? top.map((n) => byName.get(n)!) : [] },
    { title: 'Open in the CRM tab', icon: MonitorDot, items: browsing && current && byName.has(current) ? [byName.get(current)!] : [] },
    { title: 'Recent', icon: Clock, items: browsing ? recentNames.filter((n) => n !== current && byName.has(n)).map((n) => byName.get(n)!) : [] },
    { title: browsing ? `All ${noun}s` : `${matches.length} found`, icon: Icon, items: matches.slice(0, limit) },
  ].filter((g) => g.items.length);
  const options = groups.flatMap((g) => g.items);
  const index = Math.min(active, options.length - 1);

  const show = () => { if (!open && !disabled) { setOpen(true); setActive(0); setLimit(PAGE); setKind('all'); } };
  const hide = () => { setOpen(false); setQuery(null); };
  const choose = (t: PickerTable) => { if (scope) remember(scope, t.logicalName); if (t.logicalName !== value) onChange(t.logicalName); hide(); };
  const type = (raw: string) => {
    show(); setQuery(raw); setActive(0); setLimit(PAGE);
    if (!live) return;
    const name = raw.trim().toLowerCase();
    // Without a list, for example when it cannot be read, the typed name is all there is.
    if ((name ? !all || byName.has(name) : clearable) && name !== value) onChange(name);
  };
  const leave = () => {
    // A complete display name counts as a choice when only one table has it.
    const exact = live ? undefined : byName.get(text.trim().toLowerCase());
    if (exact) return choose(exact);
    const same = text.trim() ? (all ?? []).filter((t) => t.displayName.toLowerCase() === text.trim().toLowerCase()) : [];
    if (same.length === 1 && !byName.has(text.trim().toLowerCase())) choose(same[0]); else hide();
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) show();
      else if (options.length) setActive((index + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
    } else if (open && e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      if (options[index]) choose(options[index]); else if (!all) hide();
    } else if (open && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hide(); }
    else if (!open && e.key === 'Enter') onEnter?.();
  };

  const { host, place } = useFloating(open, box, { minWidth: 340, maxHeight: 420, comfortable: 240 });
  React.useEffect(() => { if (open) list.current?.querySelector('[data-active=true]')?.scrollIntoView?.({ block: 'nearest' }); }, [open, index]);

  const chosen = byName.get(value);
  const shown = chosen?.displayName && chosen.displayName !== value ? `${chosen.displayName} (${value})` : value;
  const canClear = !!value && clearable && !disabled;
  let n = -1;
  return (
    <div ref={box} className={cn('relative w-full min-w-0', className)}>
      <Icon aria-hidden className="pointer-events-none absolute left-2 top-2 size-4 text-muted-foreground" />
      <input
        ref={input} role="combobox" aria-label={label} disabled={disabled} aria-expanded={open} aria-controls={open ? `${id}-list` : undefined} aria-autocomplete="list" aria-activedescendant={open && index >= 0 ? `${id}-${index}` : undefined}
        autoComplete="off" spellCheck={false} autoFocus={autoFocus} placeholder={open && value ? shown : placeholder} title={value ? shown : undefined} value={query ?? shown}
        onFocus={(e) => e.currentTarget.select()} onClick={show} onChange={(e) => type(e.target.value)} onKeyDown={onKeyDown} onBlur={leave}
        className={cn('h-8 w-full truncate rounded-md border border-input bg-background pl-7 text-[13px] placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-60', canClear ? 'pr-12' : 'pr-7')}
      />
      {canClear && <button type="button" aria-label={`Clear ${label.toLowerCase()}`} title="Clear" className="absolute right-6 top-1.5 rounded p-0.5 text-muted-foreground hover:text-foreground" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(''); setQuery(null); input.current?.focus(); }}><X className="size-4" /></button>}
      <ChevronDown aria-hidden className={cn('pointer-events-none absolute right-2 top-2 size-4 text-muted-foreground transition-transform', open && 'rotate-180')} />
      {open && host && createPortal(
        // Keeping the focus in the box means that a click in the list does not close it.
        <div style={place} onMouseDown={(e) => e.preventDefault()} className="fixed z-[60] flex flex-col overflow-hidden rounded-md border border-border bg-panel text-[13px] text-foreground shadow-2xl">
          {mixed && (
            <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5">
              {(['all', 'custom', 'standard'] as const).map((k) => <button key={k} type="button" tabIndex={-1} aria-pressed={kind === k} onClick={() => { setKind(k); setActive(0); setLimit(PAGE); }} className={cn('rounded px-2 py-0.5 text-xs', kind === k ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-secondary')}>{k === 'all' ? 'All' : k === 'custom' ? 'Custom' : 'Standard'}</button>)}
              <span className="ml-auto text-xs text-muted-foreground">Type a name to search</span>
            </div>
          )}
          <div ref={list} id={`${id}-list`} role="listbox" aria-label={noun === 'table' ? 'Tables' : 'Columns'} className="min-h-0 flex-1 overflow-auto py-1" onScroll={(e) => { const el = e.currentTarget; if (limit < matches.length && el.scrollTop + el.clientHeight > el.scrollHeight - 200) setLimit(limit + PAGE); }}>
            {groups.map((g) => (
              <div key={g.title} role="group" aria-label={g.title}>
                <div aria-hidden className="flex items-center gap-1.5 px-3 pb-0.5 pt-1.5 text-xs font-medium text-muted-foreground"><g.icon className="size-3.5" />{g.title}</div>
                {g.items.map((t) => {
                  const i = ++n;
                  return (
                    <div key={t.logicalName} id={`${id}-${i}`} role="option" aria-selected={t.logicalName === value} data-active={i === index} onMouseMove={() => { if (i !== index) setActive(i); }} onClick={() => choose(t)} className={cn('flex cursor-pointer items-center gap-2 px-3 py-1', i === index && 'bg-primary/10')}>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium"><Marked text={t.displayName || t.logicalName} query={text} /></div>
                        <div className="truncate font-mono text-xs text-violet"><Marked text={t.logicalName} query={text} /></div>
                      </div>
                      {t.note && <span className="shrink-0 text-xs text-muted-foreground">{t.note}</span>}
                      {t.custom && <Badge variant="outline">Custom</Badge>}
                      {t.logicalName === value && <Check aria-hidden className="size-4 shrink-0 text-primary" />}
                    </div>
                  );
                })}
              </div>
            ))}
            {!options.length && (
              <div role="status" className="px-3 py-3 text-muted-foreground">
                {problem ? problem : !all ? <span className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" /> Reading {noun}s…</span> : text.trim() ? `No ${kind === 'all' ? '' : `${kind} `}${noun} matches “${text.trim()}”.` : `No ${noun}s.`}
              </div>
            )}
          </div>
        </div>, host)}
    </div>
  );
}
