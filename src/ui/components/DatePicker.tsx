import * as React from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { cn } from '../lib/cn';
import { Button } from './ui/primitives';
import { useFloating } from './useFloating';

/**
 * Modern date / date-time picker (replaces the browser's native controls).
 * Values use the same strings as <input type="date"> ("yyyy-mm-dd") and <input type="datetime-local"> ("yyyy-mm-ddThh:mm"),
 * so it is a drop-in replacement. An empty string means "no value".
 */

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function parse(v: string): { y: number; m: number; d: number; hh: number; mm: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(v);
  return m ? { y: +m[1], m: +m[2] - 1, d: +m[3], hh: m[4] ? +m[4] : 0, mm: m[5] ? +m[5] : 0 } : null;
}

export function formatDisplay(v: string, withTime: boolean): string {
  const p = parse(v);
  if (!p) return '';
  const date = `${pad(p.d)} ${MONTHS[p.m].slice(0, 3)} ${p.y}`;
  return withTime ? `${date}, ${pad(p.hh)}:${pad(p.mm)}` : date;
}

export function DatePicker({ value, onChange, withTime = false, optionalTime = false, shortcuts = true, compact = false, placeholder, className, ariaLabel, disabled, autoFocus }: {
  value: string;
  onChange: (v: string) => void;
  withTime?: boolean;
  /** With `withTime`: a value without a time is allowed and stands for the whole day. */
  optionalTime?: boolean;
  /** Yesterday and Tomorrow next to Today. */
  shortcuts?: boolean;
  /** Small box, for a table header. */
  compact?: boolean;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const root = React.useRef<HTMLDivElement>(null);
  const popup = React.useRef<HTMLDivElement>(null);
  const button = React.useRef<HTMLButtonElement>(null);
  const { host, place } = useFloating(open, root, { minWidth: 272, maxWidth: 272, maxHeight: 480, comfortable: 390 });
  const cur = parse(value);
  const today = new Date();
  const [view, setView] = React.useState({ y: cur?.y ?? today.getFullYear(), m: cur?.m ?? today.getMonth() });

  const close = () => { setOpen(false); button.current?.focus(); };
  // The calendar is outside the box in the page, so the keyboard is taken there.
  React.useEffect(() => { if (open && host) (popup.current?.querySelector<HTMLElement>('[data-day=chosen]') ?? popup.current?.querySelector<HTMLElement>('[data-day=today]') ?? popup.current)?.focus({ preventScroll: true }); }, [open, host]);

  React.useEffect(() => {
    if (!open) return;
    const c = parse(value);
    if (c) setView({ y: c.y, m: c.m });
    const down = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node) && !popup.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const first = new Date(view.y, view.m, 1);
  const lead = (first.getDay() + 6) % 7; // Monday first
  const days = new Date(view.y, view.m + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const wholeDay = withTime && optionalTime && !value.includes('T');
  const time = wholeDay ? '' : cur ? `${pad(cur.hh)}:${pad(cur.mm)}` : '00:00';

  const commit = (y: number, m: number, d: number, t = time) => {
    onChange(withTime && t ? `${iso(y, m, d)}T${t}` : iso(y, m, d));
    if (!withTime) close();
  };
  const shift = (n: number) => setView((v) => { const d = new Date(v.y, v.m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const near = (n: number) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
    setView({ y: d.getFullYear(), m: d.getMonth() });
    commit(d.getFullYear(), d.getMonth(), d.getDate(), n === 0 && withTime && !optionalTime ? `${pad(today.getHours())}:${pad(today.getMinutes())}` : undefined);
  };
  const isToday = (d: number) => today.getFullYear() === view.y && today.getMonth() === view.m && today.getDate() === d;

  return (
    <div ref={root} className={cn('relative inline-block', className)}>
      <button
        ref={button}
        type="button"
        disabled={disabled}
        autoFocus={autoFocus}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cn('flex w-full items-center rounded-md border border-input bg-background text-left', compact ? 'h-6 gap-1 px-1.5 text-xs font-normal' : 'h-8 gap-2 px-2.5 text-[13px]', 'hover:border-ring focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-60', !value && 'text-muted-foreground')}
      >
        <CalendarDays className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{value ? formatDisplay(value, withTime && !wholeDay) : placeholder ?? (withTime ? 'Pick date and time' : 'Pick a date')}</span>
        {value && !disabled && (
          <span aria-hidden className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground" onClick={(e) => { e.stopPropagation(); onChange(''); }}><X className="size-3.5" /></span>
        )}
      </button>
      {open && host && createPortal(
        <div ref={popup} data-calendar tabIndex={-1} role="dialog" aria-label="Choose date" style={place} className="fixed z-[60] overflow-auto rounded-lg border border-border bg-panel p-3 text-foreground shadow-xl focus:outline-none">
          <div className="mb-2 flex items-center gap-1">
            <Button size="iconSm" variant="ghost" aria-label="Previous month" onClick={() => shift(-1)}><ChevronLeft /></Button>
            <select aria-label="Month" value={view.m} onChange={(e) => setView({ ...view, m: Number(e.target.value) })} className="h-7 flex-1 rounded-md border border-input bg-background px-1 text-[13px]">
              {MONTHS.map((n, i) => <option key={n} value={i}>{n}</option>)}
            </select>
            <input aria-label="Year" type="number" value={view.y} onChange={(e) => { const y = Number(e.target.value); if (y > 1000 && y < 9999) setView({ ...view, y }); }} className="h-7 w-16 rounded-md border border-input bg-background px-1 text-[13px]" />
            <Button size="iconSm" variant="ghost" aria-label="Next month" onClick={() => shift(1)}><ChevronRight /></Button>
          </div>
          <div className="grid grid-cols-7 gap-0.5 text-center text-[12px] text-muted-foreground">{DAYS.map((d) => <div key={d} className="py-1">{d}</div>)}</div>
          <div className="grid grid-cols-7 gap-0.5">
            {cells.map((d, i) => d === null ? <div key={`b${i}`} /> : (
              <button
                key={d}
                type="button"
                data-day={cur && cur.y === view.y && cur.m === view.m && cur.d === d ? 'chosen' : isToday(d) ? 'today' : undefined}
                onClick={() => commit(view.y, view.m, d)}
                className={cn('h-8 rounded-md text-[13px] hover:bg-secondary', isToday(d) && 'border border-primary/60', cur && cur.y === view.y && cur.m === view.m && cur.d === d && 'bg-primary text-primary-foreground hover:bg-primary')}
              >{d}</button>
            ))}
          </div>
          {withTime && (
            <div className="mt-2 flex items-center gap-2 border-t border-border pt-2 text-[13px]">
              <span className="text-muted-foreground">Time</span>
              <select aria-label="Hour" value={wholeDay ? '' : cur?.hh ?? 0} disabled={wholeDay && !cur} onChange={(e) => { if (!e.target.value) { if (cur) onChange(iso(cur.y, cur.m, cur.d)); return; } const c = cur ?? { y: view.y, m: view.m, d: 1, hh: 0, mm: 0 }; commit(c.y, c.m, c.d, `${pad(Number(e.target.value))}:${pad(c.mm)}`); }} className="h-7 rounded-md border border-input bg-background px-1">
                {optionalTime && <option value="">Whole day</option>}
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{pad(h)}</option>)}
              </select>
              {!wholeDay && <>:
              <select aria-label="Minute" value={cur?.mm ?? 0} onChange={(e) => { const c = cur ?? { y: view.y, m: view.m, d: 1, hh: 0, mm: 0 }; commit(c.y, c.m, c.d, `${pad(c.hh)}:${pad(Number(e.target.value))}`); }} className="h-7 rounded-md border border-input bg-background px-1">
                {Array.from({ length: 60 }, (_, m) => <option key={m} value={m}>{pad(m)}</option>)}
              </select></>}
              <Button size="xs" className="ml-auto" onClick={close}>Done</Button>
            </div>
          )}
          <div className="mt-2 flex items-center justify-between border-t border-border pt-2">
            {shortcuts && <Button size="xs" variant="ghost" onClick={() => near(-1)}>Yesterday</Button>}
            <Button size="xs" variant="ghost" onClick={() => near(0)}>{withTime && !optionalTime ? 'Now' : 'Today'}</Button>
            {shortcuts && <Button size="xs" variant="ghost" onClick={() => near(1)}>Tomorrow</Button>}
            <Button size="xs" variant="ghost" onClick={() => { onChange(''); close(); }}>Clear</Button>
          </div>
        </div>, host)}
    </div>
  );
}
