import * as React from 'react';
import { Languages, Loader2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv } from '../../hooks/useEnv';
import { PageService } from '../../../shared/services/PageService';
import { Badge, Button, Card, Switch } from '../../components/ui/primitives';
import { EmptyState, Notice, PanelHeader } from '../../components/common';
import { cn } from '../../lib/cn';

interface ToggleResult { enabled: boolean; hasForm: boolean; counts: { controls: number; tabs: number; sections: number; gridColumns: number } }

/** Hook shared with the popup quick action. */
export function useLogicalNameToggle() {
  const ctx = useAppStore((s) => s.pageContext);
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const env = useActiveEnv();
  const [enabled, setEnabled] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [last, setLast] = React.useState<ToggleResult | null>(null);
  const target = { tabId: ctx?.isCrmPage ? ctx.tabId : undefined, envUrl: env?.url };

  React.useEffect(() => {
    if (!ctx?.isCrmPage && !env) return;
    PageService.exec<{ enabled: boolean }>('getLogicalNameState', [], target).then((s) => setEnabled(!!s?.enabled), () => setEnabled(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx?.tabId, env?.id]);

  const toggle = async (next?: boolean) => {
    setBusy(true);
    try {
      const r = await PageService.exec<ToggleResult>('toggleLogicalNames', [next ?? !enabled], target);
      setEnabled(r.enabled);
      setLast(r);
      notify({ tone: 'success', title: r.enabled ? 'Logical names shown' : 'Original labels restored', message: `${r.counts.controls} fields · ${r.counts.tabs} tabs · ${r.counts.sections} sections · ${r.counts.gridColumns} grid columns` });
    } catch (e) {
      notifyError('Toggle failed', e);
    } finally {
      setBusy(false);
    }
  };
  return { enabled, busy, toggle, last, available: !!ctx?.isCrmPage || !!env };
}

export default function LogicalNameDisplayMode({ compact }: FeatureProps) {
  const { enabled, busy, toggle, last, available } = useLogicalNameToggle();
  if (!available) return <EmptyState title="No CRM tab" message="Open a model-driven app form to use logical-name display mode." />;
  const body = (
    <div className={cn('space-y-3', compact ? 'p-2' : 'p-4')}>
      <Card className="flex items-center gap-3 p-4">
        <Languages className="size-6 text-primary" />
        <div className="flex-1">
          <div className="font-medium">Display logical names on the CRM form</div>
          <div className="text-xs text-muted-foreground">Fields, header fields, tabs, sections, sub-grids (control labels) and Power Apps grid column headers.</div>
        </div>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Switch checked={!!enabled} onCheckedChange={(v) => void toggle(v)} label="Logical name display" />}
        <Badge variant={enabled ? 'default' : 'secondary'}>{enabled ? 'ON' : enabled === null ? 'unknown' : 'OFF'}</Badge>
      </Card>
      {last && (
        <div className="text-xs text-muted-foreground">
          Last change: {last.counts.controls} controls, {last.counts.tabs} tabs, {last.counts.sections} sections, {last.counts.gridColumns} grid columns{!last.hasForm && ' (no form on page — only grid headers)'}.
        </div>
      )}
      <Notice tone="info" title="Temporary, view-only">
        Uses the Client API <code>setLabel()</code> which only changes what this browser shows; the form definition is never modified or saved. Logical names appear as <code className="font-mono">⟨name⟩</code>; grid headers get a badge. Turning it off — or reloading the page — restores the original labels.
      </Notice>
      {!compact && <Button variant="outline" onClick={() => void toggle()}>Toggle (Alt+Shift+L)</Button>}
    </div>
  );
  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Languages className="size-5" />} title="Logical Name Display Mode" subtitle="Temporarily show logical names instead of labels on the live form." />
      {body}
    </div>
  );
}
