import * as React from 'react';
import { ExternalLink, FlaskConical, RotateCw } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv } from '../../hooks/useEnv';
import { PageService } from '../../../shared/services/PageService';
import { NavigationService } from '../../../shared/services/NavigationService';
import { DEBUG_SWITCHES, readDebugSwitches, withDebugSwitches, type DebugSwitchId } from '../../../shared/utils/debugUrl';
import { Button, Checkbox } from '../../components/ui/primitives';
import { CopyButton, EmptyState, Notice, PanelHeader } from '../../components/common';
import { useConfirm } from '../../components/Dialog';
import type { RailState } from '../../../shared/types/messages';

/** Reload the open page without scripts, rules, libraries… to find out what causes a problem. */
export default function DebugSwitches({ compact }: FeatureProps) {
  const env = useActiveEnv();
  const ctx = useAppStore((s) => s.pageContext);
  const refresh = useAppStore((s) => s.refreshContext);
  const notifyError = useAppStore((s) => s.notifyError);
  const { confirm, dialog } = useConfirm();
  const url = env && ctx?.isCrmPage && ctx.origin === env.id ? ctx.url : '';
  const active = React.useMemo(() => (url ? readDebugSwitches(url) : []), [url]);
  const [on, setOn] = React.useState<DebugSwitchId[]>(active);
  React.useEffect(() => setOn(active), [active]);

  if (!url || !ctx) return <EmptyState title="No Dynamics 365 tab" message="Open the page you want to examine, then come back." />;
  const target = withDebugSwitches(url, on);
  const onForm = !!ctx.entityName && ctx.pageType !== 'entitylist';
  const toggle = (id: DebugSwitchId, v: boolean) => setOn((cur) => (v ? [...cur, id] : cur.filter((x) => x !== id)));

  const go = async (list: DebugSwitchId[], newTab: boolean) => {
    try {
      const to = withDebugSwitches(url, list);
      if (!newTab) {
        const s = await PageService.exec<RailState>('railState', [], { tabId: ctx.tabId, envUrl: env!.url }).catch(() => null);
        const n = s?.dirty.length ?? 0;
        if (n && !(await confirm({ title: 'Reload and lose unsaved changes?', message: `${n} field(s) on this form are not saved. Open a new tab instead to keep them.`, confirmLabel: 'Reload', destructive: true }))) return;
      }
      await NavigationService.open(to, newTab ? { newTab: true } : { newTab: false, tabId: ctx.tabId });
      if (!newTab) setTimeout(() => void refresh(ctx.tabId), 1200);
    } catch (e) {
      notifyError('Could not open the page', e);
    }
  };

  const group = (g: 'off' | 'tool') => DEBUG_SWITCHES.filter((s) => s.group === g).map((s) => {
    const covered = s.id === 'businessRules' && on.includes('handlers');
    return (
      <li key={s.id} className="px-4 py-2.5">
        <Checkbox checked={covered || on.includes(s.id)} disabled={covered || (s.formOnly && !onForm)} onChange={(v) => toggle(s.id, v)}
          label={<span><span className="text-[13px] font-medium">{s.label}</span><span className="block text-xs text-muted-foreground">{covered ? 'Already included in Form scripts.' : s.hint}</span></span>} />
      </li>
    );
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!compact && <PanelHeader icon={<FlaskConical className="size-5" />} title="Debug Switches" subtitle="Reload the open page without scripts, rules or other parts to find what causes a problem." />}
      <div className="min-h-0 flex-1 overflow-auto p-4">
        <div className="max-w-2xl space-y-4">
          {!!active.length && (
            <Notice tone="warning" title={`${active.length} switch${active.length === 1 ? '' : 'es'} on in this tab`}>
              {DEBUG_SWITCHES.filter((s) => active.includes(s.id)).map((s) => s.label).join(', ')}
              <div className="mt-2"><Button size="xs" variant="outline" onClick={() => void go([], false)}>Turn all off and reload</Button></div>
            </Notice>
          )}
          <section aria-labelledby="dbg-off"><h2 id="dbg-off" className="mb-2 text-[13px] font-medium">Load the form without</h2>
            {!onForm && <p className="mb-2 text-xs text-muted-foreground">These need an open record form.</p>}
            <ul className="divide-y divide-border rounded-lg border border-border bg-panel">{group('off')}</ul></section>
          <section aria-labelledby="dbg-tool"><h2 id="dbg-tool" className="mb-2 text-[13px] font-medium">Add Microsoft's own tools</h2>
            <ul className="divide-y divide-border rounded-lg border border-border bg-panel">{group('tool')}</ul></section>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void go(on, false)}><RotateCw /> Reload this page</Button>
            <Button variant="outline" onClick={() => void go(on, true)}><ExternalLink /> Open in a new tab</Button>
            <CopyButton value={target} label="address" size="sm" showText />
          </div>
          <p className="text-xs text-muted-foreground">Only this browser tab is affected. Turn on one switch at a time: the one that makes the problem disappear points at its cause. Dynamics 365 can drop the switches from the address while you move around, but they stay in force until the tab is reloaded.</p>
        </div>
      </div>
      {dialog}
    </div>
  );
}
