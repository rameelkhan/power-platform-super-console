import * as React from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '../lib/cn';
import { Button, Checkbox } from './ui/primitives';

export interface Column<T> {
  key: string;
  header: React.ReactNode;
  render?: (row: T) => React.ReactNode;
  /** Value used for sorting / default rendering. */
  value?: (row: T) => string | number | boolean | null | undefined;
  width?: string;
  className?: string;
  sortable?: boolean;
}

export interface DataTableProps<T> {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  renderExpanded?: (row: T) => React.ReactNode;
  selectable?: boolean;
  selected?: Set<string>;
  onSelectedChange?: (s: Set<string>) => void;
  rowClassName?: (row: T) => string | undefined;
  pageSize?: number;
  empty?: React.ReactNode;
  className?: string;
  dense?: boolean;
  activeKey?: string | null;
  /** Names a row for its checkbox and expand button. Defaults to the text of the first column. */
  rowLabel?: (row: T) => string;
}

/** Sortable, expandable, selectable table with incremental rendering for large datasets. */
export function DataTable<T>({ rows, columns, rowKey, onRowClick, renderExpanded, selectable, selected, onSelectedChange, rowClassName, pageSize = 200, empty, className, dense, activeKey, rowLabel }: DataTableProps<T>) {
  const [sort, setSort] = React.useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [expanded, setExpanded] = React.useState<Set<string>>(new Set());
  const [limit, setLimit] = React.useState(pageSize);

  React.useEffect(() => setLimit(pageSize), [rows, pageSize]);

  const sorted = React.useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col) return rows;
    const get = col.value ?? ((r: T) => (r as any)[col.key]);
    return [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va === vb) return 0;
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      return (va > vb ? 1 : -1) * sort.dir;
    });
  }, [rows, sort, columns]);

  const visible = sorted.slice(0, limit);
  const allSelected = selectable && rows.length > 0 && rows.every((r) => selected?.has(rowKey(r)));
  const someSelected = selectable && rows.some((r) => selected?.has(rowKey(r)));

  const toggleSel = (k: string, v: boolean) => {
    const s = new Set(selected);
    if (v) s.add(k); else s.delete(k);
    onSelectedChange?.(s);
  };

  const nameOf = (r: T): string => {
    if (rowLabel) return rowLabel(r);
    for (const c of columns) {
      const v = c.value ? c.value(r) : (r as any)[c.key];
      if (typeof v === 'string' && v.trim()) return v.slice(0, 80);
    }
    return rowKey(r);
  };

  /** Clickable rows: Enter or Space opens, Up and Down move between rows. Keys pressed inside a cell control are left alone. */
  const rowKeys = (e: React.KeyboardEvent<HTMLTableRowElement>, r: T) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowClick?.(r); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = Array.from(e.currentTarget.parentElement?.querySelectorAll<HTMLElement>(':scope > tr[tabindex]') ?? []);
    all[all.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  };

  if (!rows.length) return <>{empty}</>;

  return (
    <div className={cn('min-h-0 overflow-auto', className)}>
      <table className="w-full border-collapse text-[13px]">
        <thead className="sticky top-0 z-10 bg-panel">
          <tr className="border-b border-border text-left text-xs text-muted-foreground">
            {renderExpanded && <th scope="col" className="w-7"><span className="sr-only">Details</span></th>}
            {selectable && (
              <th scope="col" className="w-8 px-2">
                <Checkbox ariaLabel="Select all rows" checked={!!allSelected} indeterminate={!allSelected && !!someSelected} onChange={(v) => onSelectedChange?.(v ? new Set(rows.map(rowKey)) : new Set())} />
              </th>
            )}
            {columns.map((c) => (
              <th scope="col" key={c.key} aria-sort={c.sortable === false ? undefined : sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} style={{ width: c.width }} className={cn('px-2 py-1.5 font-medium', c.className)}>
                {c.sortable !== false ? (
                  <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => setSort((s) => (s?.key === c.key ? (s.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 }))}>
                    {c.header}
                    {sort?.key === c.key && (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                  </button>
                ) : (
                  c.header
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visible.map((r) => {
            const k = rowKey(r);
            const isOpen = expanded.has(k);
            return (
              <React.Fragment key={k}>
                <tr
                  className={cn(
                    'border-b border-border/60 align-top transition-colors hover:bg-secondary/50',
                    onRowClick && 'cursor-pointer focus-visible:bg-secondary focus-visible:outline-offset-[-2px]',
                    activeKey === k && 'bg-primary/10',
                    rowClassName?.(r),
                  )}
                  onClick={() => onRowClick?.(r)}
                  tabIndex={onRowClick ? 0 : undefined}
                  aria-current={activeKey === k ? 'true' : undefined}
                  onKeyDown={onRowClick ? (e) => rowKeys(e, r) : undefined}
                >
                  {renderExpanded && (
                    <td className="px-1 py-1">
                      <button
                        aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${nameOf(r)}`}
                        aria-expanded={isOpen}
                        className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
                        onClick={(e) => {
                          e.stopPropagation();
                          const s = new Set(expanded);
                          if (isOpen) s.delete(k); else s.add(k);
                          setExpanded(s);
                        }}
                      >
                        {isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                      </button>
                    </td>
                  )}
                  {selectable && (
                    <td className="px-2 py-1" onClick={(e) => e.stopPropagation()}>
                      <Checkbox ariaLabel={`Select ${nameOf(r)}`} checked={!!selected?.has(k)} onChange={(v) => toggleSel(k, v)} />
                    </td>
                  )}
                  {columns.map((c) => (
                    <td key={c.key} className={cn('ppsc-cell px-2', dense ? 'py-0.5' : 'py-1.5', c.className)}>
                      {c.render ? c.render(r) : String((c.value ? c.value(r) : (r as any)[c.key]) ?? '')}
                    </td>
                  ))}
                </tr>
                {renderExpanded && isOpen && (
                  <tr className="border-b border-border/60 bg-background/60">
                    <td colSpan={columns.length + 1 + (selectable ? 1 : 0)} className="px-4 py-3">
                      {renderExpanded(r)}
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
      {sorted.length > limit && (
        <div className="flex items-center justify-center gap-2 p-2 text-xs text-muted-foreground">
          Showing {limit} of {sorted.length}
          <Button size="xs" variant="outline" onClick={() => setLimit((l) => l + pageSize)}>Show more</Button>
          {/* Thousands of rows at once would freeze the page. */}
          {sorted.length - limit <= 2000
            ? <Button size="xs" variant="ghost" onClick={() => setLimit(sorted.length)}>Show all</Button>
            : <Button size="xs" variant="ghost" onClick={() => setLimit((l) => l + 1000)}>Show 1,000 more</Button>}
        </div>
      )}
    </div>
  );
}
