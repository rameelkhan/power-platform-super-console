import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/cn';

/* shadcn/ui-style primitives, adapted to the PPSC theme tokens. */

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-[13px] font-medium transition-[color,background-color,border-color,transform] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-foreground text-background hover:bg-foreground/90',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-muted border border-border',
        outline: 'border border-border bg-transparent hover:bg-secondary',
        ghost: 'hover:bg-secondary text-muted-foreground hover:text-foreground',
        destructive: 'bg-destructive-band text-white hover:bg-destructive-band/90',
        primary: 'bg-primary text-primary-foreground hover:bg-primary/90',
        warning: 'bg-warning text-black hover:bg-warning/90',
        link: 'text-primary underline-offset-4 hover:underline px-0',
      },
      size: {
        default: 'h-8 px-3',
        sm: 'h-7 px-2 text-xs',
        xs: 'h-6 gap-1 rounded-sm px-2 text-xs [&_svg]:size-3.5',
        lg: 'h-10 px-5',
        icon: 'h-8 w-8',
        iconSm: 'h-7 w-7 [&_svg]:size-4',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, type = 'button', ...props }, ref) => (
  <button ref={ref} type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />
));
Button.displayName = 'Button';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'h-8 w-full rounded-md border border-input bg-background px-2.5 text-[13px] placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-60',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn('w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-[13px] placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring', className)}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...props }, ref) => (
  <select
    ref={ref}
    className={cn('h-8 w-full rounded-md border border-input bg-background px-2 text-[13px] focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-60', className)}
    {...props}
  >
    {children}
  </select>
));
Select.displayName = 'Select';

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn('text-xs font-medium text-muted-foreground', className)} {...props} />;
}

const FIELD_CONTROLS = 'input:not([type=hidden]):not([hidden]), select, textarea, button[aria-haspopup], button[role=switch]';

/**
 * A labelled control. The label, hint and error are connected to whatever control is rendered inside, including controls
 * wrapped in pickers that take no id, so the link is made on the rendered elements after every render.
 */
export function Field({ label, hint, error, children, className }: { label: React.ReactNode; hint?: React.ReactNode; error?: string; children: React.ReactNode; className?: string }) {
  const base = React.useId();
  const labelId = `${base}-label`;
  const noteId = `${base}-note`;
  const body = React.useRef<HTMLDivElement>(null);
  const [target, setTarget] = React.useState<{ id?: string; many: boolean }>({ many: false });
  const hasNote = !!(error || hint);
  // No dependency list on purpose: the control inside can be swapped at any render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  React.useLayoutEffect(() => {
    const controls = Array.from(body.current?.querySelectorAll<HTMLElement>(FIELD_CONTROLS) ?? []);
    const first = controls[0];
    if (first && !first.id) first.id = `${base}-control`;
    for (const c of controls) {
      // Only manage what this field set: a control with its own description keeps it.
      const own = c.getAttribute('aria-describedby');
      if (hasNote && !own) c.setAttribute('aria-describedby', noteId);
      else if (!hasNote && own === noteId) c.removeAttribute('aria-describedby');
      if (error) { c.setAttribute('aria-invalid', 'true'); c.dataset.fieldInvalid = '1'; }
      else if (c.dataset.fieldInvalid) { c.removeAttribute('aria-invalid'); delete c.dataset.fieldInvalid; }
    }
    const next = { id: first?.id, many: controls.length > 1 };
    setTarget((cur) => (cur.id === next.id && cur.many === next.many ? cur : next));
  });
  return (
    <div className={cn('flex flex-col gap-1', className)} role={target.many ? 'group' : undefined} aria-labelledby={target.many ? labelId : undefined}>
      <Label id={labelId} htmlFor={target.id}>{label}</Label>
      <div ref={body} className="contents">{children}</div>
      {error ? <span id={noteId} role="alert" className="text-xs text-destructive">{error}</span> : hint ? <span id={noteId} className="text-xs text-muted-foreground">{hint}</span> : null}
    </div>
  );
}

const badgeVariants = cva('inline-flex items-center gap-1 rounded px-1.5 py-1 text-[12px] font-medium leading-none', {
  variants: {
    variant: {
      default: 'bg-primary/10 text-primary',
      secondary: 'bg-secondary text-muted-foreground border border-border',
      success: 'bg-success/10 text-success',
      warning: 'bg-warning/10 text-warning',
      destructive: 'bg-destructive/10 text-destructive',
      cyan: 'border border-border text-cyan',
      impersonation: 'bg-impersonation/10 text-impersonation',
      outline: 'border border-border text-muted-foreground',
    },
  },
  defaultVariants: { variant: 'default' },
});

export function Badge({ className, variant, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export function Switch({ checked, onCheckedChange, disabled, label, id }: { checked: boolean; onCheckedChange: (v: boolean) => void; disabled?: boolean; label?: string; id?: string }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn('relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50', checked ? 'bg-primary' : 'bg-input')}
    >
      <span className={cn('inline-block h-4 w-4 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
    </button>
  );
}

export function Checkbox({ checked, onChange, label, disabled, indeterminate, ariaLabel }: { checked: boolean; onChange: (v: boolean) => void; label?: React.ReactNode; disabled?: boolean; indeterminate?: boolean; /** Name for a checkbox shown without a visible label. */ ariaLabel?: string }) {
  const ref = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (ref.current) ref.current.indeterminate = !!indeterminate;
  }, [indeterminate]);
  return (
    <label className={cn('inline-flex cursor-pointer items-center gap-2 text-[13px]', disabled && 'cursor-not-allowed opacity-60')}>
      <input ref={ref} type="checkbox" aria-label={ariaLabel} className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-lg border border-border bg-panel', className)} {...props} />;
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border border-b-2 bg-secondary px-1 font-mono text-[12px] leading-none text-muted-foreground">{children}</kbd>;
}

/** Arrow keys, Home and End for a row (or column) of tabs or toolbar buttons. Returns the index to move to, or null. */
export function rovingIndex(key: string, index: number, count: number, vertical = false): number | null {
  if (!count) return null;
  if (key === (vertical ? 'ArrowDown' : 'ArrowRight')) return (index + 1) % count;
  if (key === (vertical ? 'ArrowUp' : 'ArrowLeft')) return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/**
 * Tab row. One Tab stop; arrow keys, Home and End move between tabs. Pass `panelId` and put
 * {...tabPanel(panelId, value)} on the content's element so assistive technology can go from the tab to what it controls.
 */
export function Tabs<T extends string>({ value, onChange, items, className, label, panelId }: { value: T; onChange: (v: T) => void; items: { value: T; label: React.ReactNode; count?: number }[]; className?: string; label?: string; panelId?: string }) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const current = Math.max(0, items.findIndex((i) => i.value === value));
  return (
    <div role="tablist" aria-label={label} className={cn('flex items-center gap-0.5 border-b border-border', className)}>
      {items.map((it, i) => (
        <button
          key={it.value}
          ref={(el) => { refs.current[i] = el; }}
          type="button"
          role="tab"
          id={panelId ? `${panelId}-tab-${it.value || 'all'}` : undefined}
          aria-controls={panelId && value === it.value ? panelId : undefined}
          aria-selected={value === it.value}
          tabIndex={i === current ? 0 : -1}
          onKeyDown={(e) => {
            const next = rovingIndex(e.key, i, items.length);
            if (next === null) return;
            e.preventDefault();
            refs.current[next]?.focus();
            onChange(items[next].value);
          }}
          onClick={() => onChange(it.value)}
          className={cn(
            'shrink-0 whitespace-nowrap -mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-[13px] transition-colors',
            value === it.value ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {it.label}
          {it.count !== undefined && <span className="font-mono text-[12px] text-muted-foreground">{it.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Attributes for the element that holds the content of a <Tabs panelId>: `<div {...tabPanel('settings', tab)}>`. */
export const tabPanel = (id: string, tab: string) => ({ role: 'tabpanel', id, 'aria-labelledby': `${id}-tab-${tab || 'all'}` });

/** Lightweight CSS tooltip (accessible via title + aria-describedby fallbacks). */
export function Tooltip({ content, children, side = 'top' }: { content: React.ReactNode; children: React.ReactNode; side?: 'top' | 'bottom' }) {
  return (
    <span className="group relative inline-flex">
      {children}
      <span
        role="tooltip"
        className={cn(
          'pointer-events-none absolute left-1/2 z-50 hidden w-max max-w-xs -translate-x-1/2 rounded-md border border-border bg-panel px-2 py-1 text-xs text-foreground shadow-md group-hover:block group-focus-within:block',
          side === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5',
        )}
      >
        {content}
      </span>
    </span>
  );
}
