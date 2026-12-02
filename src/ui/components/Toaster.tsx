import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useAppStore } from '../state/appStore';
import { cn } from '../lib/cn';

const ICONS = { info: Info, success: CheckCircle2, warning: AlertTriangle, error: XCircle };
const TONES = { info: 'border-l-accent', success: 'border-l-success', warning: 'border-l-warning', error: 'border-l-destructive' };

export function Toaster({ compact }: { compact?: boolean }) {
  const items = useAppStore((s) => s.notifications);
  const dismiss = useAppStore((s) => s.dismiss);
  return (
    <div className={cn('pointer-events-none fixed z-[60] flex flex-col gap-2', compact ? 'bottom-2 left-2 right-2' : 'bottom-4 right-4 w-[380px]')} aria-live="polite">
      {items.map((n) => {
        const Icon = ICONS[n.tone];
        return (
          <div key={n.id} className={cn('pointer-events-auto flex items-start gap-2 rounded-md border border-l-4 border-border bg-panel p-2.5 shadow-xl', TONES[n.tone])} role={n.tone === 'error' ? 'alert' : 'status'}>
            <Icon className={cn('mt-0.5 size-4 shrink-0', n.tone === 'error' ? 'text-destructive' : n.tone === 'success' ? 'text-success' : n.tone === 'warning' ? 'text-warning' : 'text-accent')} />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium">{n.title}</div>
              {n.message && <div className="mt-0.5 max-h-32 overflow-auto whitespace-pre-wrap break-words text-xs text-muted-foreground">{n.message}</div>}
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
