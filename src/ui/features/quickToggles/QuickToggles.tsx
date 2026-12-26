import { ToggleRight } from 'lucide-react';
import type { FeatureProps } from '../types';
import { QUICK_TOGGLES } from '../../../shared/services/quickToggles';
import { Button, Switch } from '../../components/ui/primitives';
import { EmptyState, Notice, PanelHeader } from '../../components/common';
import { useQuickToggles } from './useQuickToggles';

export default function QuickTogglesScreen({ compact }: FeatureProps) {
  const t = useQuickToggles();
  return (
    <div className="flex h-full min-h-0 flex-col">
      {!compact && <PanelHeader icon={<ToggleRight className="size-5" />} title="Quick Toggles" subtitle="Change what this browser tab shows. Nothing is saved to the environment, and other people see no difference." />}
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {!t.ready ? <EmptyState title="No Dynamics 365 tab" message="Open a page of the selected environment, then come back." /> : (
          <div className="max-w-2xl space-y-3">
            <ul className="divide-y divide-border rounded-lg border border-border bg-panel">
              {QUICK_TOGGLES.map((q) => {
                const on = !!t.state?.[q.id];
                const blocked = q.needsForm && !on && !t.state?.hasForm;
                return (
                  <li key={q.id} className="flex items-center gap-4 px-4 py-3">
                    <div className="min-w-0 flex-1"><div className="text-[13px] font-medium">{q.label}</div><div className="text-xs text-muted-foreground">{blocked ? 'Open a record first.' : q.hint}</div></div>
                    <span aria-hidden className={on ? 'text-[12px] font-medium text-primary' : 'text-[12px] text-muted-foreground'}>{on ? 'ON' : 'off'}</span>
                    <Switch checked={on} disabled={blocked || !!t.busy} label={q.label} onCheckedChange={(v) => void t.set(q.id, v)} />
                  </li>
                );
              })}
            </ul>
            <Button variant="outline" disabled={!t.active.length || !!t.busy} onClick={() => void t.allOff()}>Turn all off{t.active.length ? ` (${t.active.length})` : ''}</Button>
            {t.state?.blur && <Notice tone="warning" title="Look before you share">Blur hides the values PPSC recognises on forms, lists and timelines. Custom controls, the browser tab title and Dynamics 365 notifications can still show data.</Notice>}
          </div>
        )}
      </div>
    </div>
  );
}
