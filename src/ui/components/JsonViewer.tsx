import * as React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Capped, CopyButton } from './common';
import { cn } from '../lib/cn';

function Value({ v }: { v: unknown }) {
  if (v === null) return <span className="text-muted-foreground">null</span>;
  if (typeof v === 'string') return <span className="break-all text-success">"{v}"</span>;
  if (typeof v === 'number') return <span className="text-cyan">{v}</span>;
  if (typeof v === 'boolean') return <span className="text-warning">{String(v)}</span>;
  return <span>{String(v)}</span>;
}

function Node({ name, value, depth, defaultOpen }: { name?: string; value: unknown; depth: number; defaultOpen: number }) {
  const isObj = value !== null && typeof value === 'object';
  const [open, setOpen] = React.useState(depth < defaultOpen);
  const entries = isObj ? Object.entries(value as Record<string, unknown>) : [];
  const isArr = Array.isArray(value);
  return (
    <div className="leading-5">
      <div className="flex items-start gap-1">
        {isObj ? (
          <button className="mt-0.5 text-muted-foreground" onClick={() => setOpen(!open)} aria-label={open ? 'Collapse' : 'Expand'}>
            {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          </button>
        ) : (
          <span className="w-3" />
        )}
        {name !== undefined && <span className="text-violet">{name}</span>}
        {name !== undefined && <span className="text-muted-foreground">:</span>}
        {isObj ? (
          <span className="text-muted-foreground">
            {isArr ? `[${entries.length}]` : `{${entries.length}}`}
          </span>
        ) : (
          <Value v={value} />
        )}
      </div>
      {isObj && open && (
        <div className="ml-4 border-l border-border/60 pl-2">
          <Capped items={entries}>{([k, v]) => (
            <Node key={k} name={k} value={v} depth={depth + 1} defaultOpen={defaultOpen} />
          )}</Capped>
        </div>
      )}
    </div>
  );
}

/** Collapsible JSON tree viewer with copy. Lightweight (no Monaco) for popup use. */
export function JsonViewer({ value, className, defaultOpen = 2, copy = true }: { value: unknown; className?: string; defaultOpen?: number; copy?: boolean }) {
  const text = React.useMemo(() => {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }, [value]);
  return (
    <div className={cn('relative overflow-auto rounded-md border border-border bg-background p-2 font-mono text-[12px]', className)}>
      {copy && (
        <div className="absolute right-1 top-1">
          <CopyButton value={text} label="JSON" />
        </div>
      )}
      <Node value={value} depth={0} defaultOpen={defaultOpen} />
    </div>
  );
}
