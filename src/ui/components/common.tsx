import * as React from 'react';
import { AlertTriangle, Check, Copy, Inbox, Loader2, RefreshCw, Search, X } from 'lucide-react';
import { Badge, Button, Input, Tooltip } from './ui/primitives';
import { cn } from '../lib/cn';
import { copyToClipboard } from '../../shared/utils/browser';
import { describeError } from '../../shared/dataverse/errors';
import { useAppStore } from '../state/appStore';

/**
 * A component name whose publisher prefix is fixed: it comes from the chosen solution and only the rest can be edited.
 * `rest` is the name without "<prefix>_"; pasting a full name with this prefix works too.
 */
export function PrefixedInput({ prefix, rest, onChange, label, className }: { prefix: string; rest: string; onChange: (rest: string) => void; label: string; className?: string }) {
  const start = `${prefix}_`;
  return (
    <div className="flex min-w-0 items-center gap-1">
      <span className="shrink-0 font-mono text-xs text-muted-foreground" title={prefix ? 'Publisher prefix of the solution' : 'Choose a solution to get the prefix'} data-testid="name-prefix">{prefix ? start : '…_'}</span>
      <Input className={cn('min-w-0 flex-1 font-mono', className)} aria-label={label} value={rest} onChange={(e) => { const v = e.target.value.trim(); onChange(prefix && v.toLowerCase().startsWith(start.toLowerCase()) ? v.slice(start.length) : v); }} />
    </div>
  );
}

/**
 * Draws a long list in parts, because thousands of rows at once freeze the page. Exports and "select all" keep using the full list.
 * Inside a table body, `colSpan` puts the button in a row of its own.
 */
export function Capped<T>({ items, size = 200, colSpan, children }: { items: T[]; size?: number; colSpan?: number; children: (item: T, index: number) => React.ReactNode }) {
  const [limit, setLimit] = React.useState(size);
  React.useEffect(() => setLimit(size), [items.length, size]);
  const more = items.length > limit && (
    <div className="flex items-center justify-center gap-2 p-2 font-sans text-xs text-muted-foreground">
      Showing {limit} of {items.length}
      <Button size="xs" variant="outline" onClick={() => setLimit((l) => l + size)}>Show more</Button>
    </div>
  );
  return (
    <>
      {items.slice(0, limit).map(children)}
      {more && (colSpan ? <tr><td colSpan={colSpan}>{more}</td></tr> : more)}
    </>
  );
}

export function CopyButton({ value, label, className, size = 'iconSm', showText }: { value: string | null | undefined; label?: string; className?: string; size?: 'iconSm' | 'icon' | 'xs' | 'sm'; showText?: boolean }) {
  const [done, setDone] = React.useState(false);
  const notify = useAppStore((s) => s.notify);
  const disabled = !value;
  return (
    <Button
      variant="ghost"
      size={showText ? 'xs' : size}
      className={cn('text-muted-foreground hover:text-foreground', className)}
      disabled={disabled}
      title={label ? `Copy ${label}` : 'Copy'}
      aria-label={label ? `Copy ${label}` : 'Copy'}
      onClick={async (e) => {
        e.stopPropagation();
        if (!value) return;
        const ok = await copyToClipboard(value);
        setDone(ok);
        if (ok) notify({ tone: 'success', title: `${label ?? 'Value'} copied`, message: value.length > 80 ? value.slice(0, 80) + '…' : value });
        setTimeout(() => setDone(false), 1200);
      }}
    >
      {done ? <Check className="text-success" /> : <Copy />}
      {showText && (label ? `Copy ${label}` : 'Copy')}
    </Button>
  );
}

/** Logical names are shown prominently, monospace, with copy + tooltip. */
export function LogicalNameBadge({ name, display, className, copy = true }: { name: string; display?: string; className?: string; copy?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)}>
      <Tooltip content={<span>Logical name: <b className="font-mono">{name}</b>{display ? <><br />Display: {display}</> : null}</span>}>
        <code className="rounded bg-violet/10 px-1 py-0.5 font-mono text-[12px] text-violet">{name}</code>
      </Tooltip>
      {copy && <CopyButton value={name} label="logical name" />}
    </span>
  );
}

export function GuidText({ value, label = 'ID' }: { value?: string | null; label?: string }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex items-center gap-0.5">
      <code className="font-mono text-[12px] text-cyan">{value}</code>
      <CopyButton value={value} label={label} />
    </span>
  );
}

export function RecordReference({ entity, id, name, onOpen }: { entity?: string; id?: string | null; name?: string | null; onOpen?: () => void }) {
  if (!id) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {name && <span className="font-medium">{name}</span>}
      {entity && <Badge variant="secondary" className="font-mono">{entity}</Badge>}
      <GuidText value={id} />
      {onOpen && <Button variant="link" size="xs" onClick={onOpen}>open</Button>}
    </span>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Search…', className, autoFocus, onEnter }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; autoFocus?: boolean; onEnter?: () => void }) {
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input value={value} autoFocus={autoFocus} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onEnter?.()} className="pl-7 pr-7" aria-label={placeholder} />
      {value && (
        <button className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground" onClick={() => onChange('')} aria-label="Clear search">
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

export function LoadingState({ label = 'Loading…', className }: { label?: string; className?: string }) {
  return (
    <div className={cn('flex items-center justify-center gap-2 p-8 text-muted-foreground', className)} role="status">
      <Loader2 className="size-4 animate-spin text-primary" /> {label}
    </div>
  );
}

export function ErrorState({ error, onRetry, className, title }: { error: unknown; onRetry?: () => void; className?: string; title?: string }) {
  const d = describeError(error);
  return (
    <div className={cn('m-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3', className)} role="alert">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-destructive">{title ?? d.title}</div>
          <div className="mt-0.5 whitespace-pre-wrap break-words text-[13px]">{d.message}</div>
          {d.hint && <div className="mt-1.5 text-xs text-muted-foreground">{d.hint}</div>}
        </div>
        {onRetry && (
          <Button size="sm" variant="outline" onClick={onRetry}>
            <RefreshCw /> Retry
          </Button>
        )}
      </div>
    </div>
  );
}

export function EmptyState({ title, message, icon, action, className }: { title: string; message?: React.ReactNode; icon?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 p-8 text-center text-muted-foreground', className)}>
      <div className="text-muted-foreground/70">{icon ?? <Inbox className="size-8" />}</div>
      <div className="font-medium text-foreground">{title}</div>
      {message && <div className="max-w-md text-[13px]">{message}</div>}
      {action}
    </div>
  );
}

export function Notice({ tone = 'info', title, children, className }: { tone?: 'info' | 'warning' | 'danger' | 'success'; title?: React.ReactNode; children?: React.ReactNode; className?: string }) {
  const styles = {
    info: 'border-accent/40 bg-accent/10',
    warning: 'border-warning/50 bg-warning/10',
    danger: 'border-destructive/50 bg-destructive/10',
    success: 'border-success/40 bg-success/10',
  }[tone];
  return (
    <div className={cn('rounded-md border px-3 py-2 text-[13px]', styles, className)}>
      {title && <div className="font-semibold">{title}</div>}
      {children && <div className={cn(title && 'mt-0.5', 'text-foreground/90')}>{children}</div>}
    </div>
  );
}

export function PanelHeader({ title, subtitle, icon, actions }: { title: React.ReactNode; subtitle?: React.ReactNode; icon?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2.5">
      {icon && <div className="text-primary">{icon}</div>}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[15px] font-semibold">{title}</h1>
        {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
    </div>
  );
}

/** Collapsible filter area used by list modules. */
export function FilterPanel({ children, onReset, className }: { children: React.ReactNode; onReset?: () => void; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-end gap-2 border-b border-border bg-panel/50 px-4 py-2', className)}>
      {children}
      {onReset && (
        <Button variant="ghost" size="sm" onClick={onReset}>
          Reset
        </Button>
      )}
    </div>
  );
}

/** Whether something works right now: green when it does, red when it is switched off. The same everywhere. */
export const StateBadge = ({ on, label, className }: { on: boolean; label?: string; className?: string }) => <Badge variant={on ? 'success' : 'destructive'} className={className}>{label ?? (on ? 'Enabled' : 'Disabled')}</Badge>;

/** Short labelled facts next to each other; they wrap instead of running into one sentence. Empty ones are left out. */
export function FactList({ items, className }: { items: [string, React.ReactNode][]; className?: string }) {
  return (
    <dl className={cn('flex flex-wrap gap-x-5 gap-y-1 text-xs', className)}>
      {items.filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false).map(([k, v]) => (
        <div key={k} className="flex min-w-0 gap-1.5"><dt className="shrink-0 text-muted-foreground">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>
      ))}
    </dl>
  );
}

/** Column names one by one; a long list opens on request. Takes a list or the comma-separated text Dataverse stores. */
export function NameChips({ names, empty = 'All columns', max = 8 }: { names: string | string[]; empty?: string; max?: number }) {
  const [open, setOpen] = React.useState(false);
  const all = (Array.isArray(names) ? names : names.split(',')).map((n) => n.trim()).filter(Boolean);
  if (!all.length) return <span className="text-muted-foreground">{empty}</span>;
  const shown = open ? all : all.slice(0, max);
  return (
    <span className="flex flex-wrap items-center gap-1">
      {shown.map((n, i) => <code key={i} className="break-all rounded border border-border bg-secondary px-1.5 py-px font-mono text-[12px]">{n}</code>)}
      {all.length > max && <button type="button" aria-expanded={open} className="text-xs text-primary hover:underline" onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>{open ? 'Show fewer' : `${all.length - max} more`}</button>}
    </span>
  );
}

export function KeyValueGrid({ items }: { items: [React.ReactNode, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-[13px]">
      {items.map(([k, v], i) => (
        <React.Fragment key={i}>
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="min-w-0 break-words">{v}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}
