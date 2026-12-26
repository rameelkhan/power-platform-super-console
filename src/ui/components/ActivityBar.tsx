import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { Activity } from '../../shared/activity';

/**
 * Slim progress bar plus a small status pill that appear whenever Dataverse requests are running.
 * Shown only after a short delay so quick calls do not flicker.
 */
export function ActivityBar({ compact }: { compact?: boolean }) {
  const snap = React.useSyncExternalStore(Activity.subscribe, Activity.getSnapshot);
  const [visible, setVisible] = React.useState(false);
  React.useEffect(() => {
    if (!snap.count) { setVisible(false); return; }
    const t = setTimeout(() => setVisible(true), 250);
    return () => clearTimeout(t);
  }, [snap.count]);
  if (!snap.count || !visible) return null;
  return (
    <div role="status" aria-live="polite" data-testid="activity-bar" className="pointer-events-none fixed inset-x-0 top-0 z-[60]">
      <div className="h-0.5 w-full overflow-hidden bg-primary/15"><div className="ppsc-progress h-full w-1/3 animate-[ppsc-slide_1.1s_ease-in-out_infinite] rounded-full bg-primary" /></div>
      {!compact && (
        <div className="absolute right-3 top-2 flex max-w-[60vw] items-center gap-2 rounded-full border border-border bg-panel/95 px-3 py-1 text-xs text-muted-foreground shadow">
          <Loader2 className="size-3.5 animate-spin" />
          <span className="truncate">Working… {snap.count > 1 ? `${snap.count} requests` : snap.label}</span>
        </div>
      )}
    </div>
  );
}
