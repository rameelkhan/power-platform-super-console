import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useAppStore } from '../state/appStore';
import { cn } from '../lib/cn';

const ICONS = { info: Info, success: CheckCircle2, warning: AlertTriangle, error: XCircle };
const TONES = { info: 'border-l-primary', success: 'border-l-success', warning: 'border-l-warning', error: 'border-l-destructive' };

/** Long texts are cut to a few lines; pointing at a notification, or moving the focus to it, shows all of it and keeps it open. */
export function Toaster({ compact }: { compact?: boolean }) {
  const items = useAppStore((s) => s.notifications);
  const dismiss = useAppStore((s) => s.dismiss);
  const hold = useAppStore((s) => s.hold);
  const release = useAppStore((s) => s.release);
  return (
    <div className={cn('pointer-events-none fixed z-[60] flex flex-col gap-2', compact ? 'bottom-2 left-2 right-2' : 'bottom-4 right-4 w-[380px]')} aria-live="polite">
      {items.map((n) => {
        const Icon = ICONS[n.tone];
        return (
          <div key={n.id} onMouseEnter={() => hold(n.id)} onMouseLeave={() => release(n.id)} onFocus={() => hold(n.id)} onBlur={() => release(n.id)}
            className={cn('group pointer-events-auto flex items-start gap-3 rounded-lg border border-l-2 border-border bg-panel p-3 shadow-lg', TONES[n.tone])} role={n.tone === 'error' ? 'alert' : 'status'}>
            <Icon className={cn('mt-0.5 size-4 shrink-0', n.tone === 'error' ? 'text-destructive' : n.tone === 'success' ? 'text-success' : n.tone === 'warning' ? 'text-warning' : 'text-primary')} />
            <div className="min-w-0 flex-1">
              <div className="line-clamp-2 text-[13px] font-medium [overflow-wrap:anywhere] group-focus-within:line-clamp-none group-hover:line-clamp-none">{n.title}</div>
              {n.message && <div className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs text-muted-foreground [overflow-wrap:anywhere] group-focus-within:line-clamp-none group-focus-within:max-h-[50vh] group-focus-within:overflow-auto group-hover:line-clamp-none group-hover:max-h-[50vh] group-hover:overflow-auto">{n.message}</div>}
            </div>
            <button onClick={() => dismiss(n.id)} className="text-muted-foreground hover:text-foreground" aria-label="Dismiss">
              <X className="size-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
