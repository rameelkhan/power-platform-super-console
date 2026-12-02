import * as React from 'react';
import { Eye, Loader2, RotateCcw, Unlock, Zap, Asterisk } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv } from '../../hooks/useEnv';
import { PageService } from '../../../shared/services/PageService';
import { Badge, Button, Card, Checkbox } from '../../components/ui/primitives';
import { EmptyState, Notice, PanelHeader } from '../../components/common';
import { cn } from '../../lib/cn';

interface GodResult {
  enabled: boolean;
  counts: { shown: number; tabs: number; sections: number; optional: number; enabled: number };
  restricted: string[];
  error?: string;
}

export interface GodOptions { showAll: boolean; optional: boolean; enableAll: boolean }

/** Shared hook (popup tile + feature): toggles GOD Mode on the target CRM tab. */
export function useGodMode() {
  const ctx = useAppStore((s) => s.pageContext);
  const env = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const [enabled, setEnabled] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [last, setLast] = React.useState<GodResult | null>(null);
  const target = { tabId: ctx?.isCrmPage ? ctx.tabId : undefined, envUrl: env?.url };

  React.useEffect(() => {
    if (!ctx?.isCrmPage) return;
    PageService.exec<{ enabled: boolean }>('godModeState', [], target).then((s) => setEnabled(!!s?.enabled), () => setEnabled(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx?.tabId, ctx?.recordId]);

  const apply = async (on: boolean, opts: GodOptions = { showAll: true, optional: true, enableAll: true }) => {
    setBusy(true);
    try {
      const r = await PageService.exec<GodResult>('godMode', [on, opts], target);
      if (r?.error) throw new Error(r.error);
      setEnabled(r.enabled);
      setLast(r);
      notify(
        r.enabled
          ? { tone: 'success', title: 'GOD Mode ON', message: `${r.counts.shown} fields shown · ${r.counts.tabs} tabs / ${r.counts.sections} sections shown · ${r.counts.optional} made optional · ${r.counts.enabled} enabled${r.restricted.length ? ` · ${r.restricted.length} kept read-only (field security)` : ''}` }
          : { tone: 'success', title: 'GOD Mode OFF', message: 'Original visibility, required levels and read-only states restored.' },
      );
    } catch (e) {
      notifyError('GOD Mode failed', e);
    } finally {
      setBusy(false);
    }
  };
  return { enabled, busy, apply, last, available: !!ctx?.isCrmPage };
}

export default function GodMode({ compact }: FeatureProps) {
  const ctx = useAppStore((s) => s.pageContext);
  const env = useActiveEnv();
  const god = useGodMode();
  const [opts, setOpts] = React.useState<GodOptions>({ showAll: true, optional: true, enableAll: true });

  if (!env) return <EmptyState title="No environment selected" />;
  if (!god.available || ctx?.origin !== env.id) return <EmptyState title="Open a record form" message="GOD Mode works on the model-driven form open in a CRM tab of this environment." icon={<Zap className="size-8" />} />;

  const option = (key: keyof GodOptions, icon: React.ReactNode, title: string, desc: string) => (
    <label className={cn('flex cursor-pointer items-start gap-2 rounded-lg border p-2.5', opts[key] ? 'border-warning/50 bg-warning/5' : 'border-border')}>
      <Checkbox checked={opts[key]} onChange={(v) => setOpts({ ...opts, [key]: v })} disabled={!!god.enabled} />
      <span className="mt-0.5 text-warning">{icon}</span>
      <span>
        <span className="block text-[13px] font-medium">{title}</span>
        <span className="block text-[11px] text-muted-foreground">{desc}</span>
      </span>
    </label>
  );

  const body = (
    <div className={cn('space-y-3', compact ? 'p-2' : 'max-w-3xl p-4')}>
      <Card className={cn('flex flex-wrap items-center gap-3 p-4', god.enabled && 'border-warning/60 bg-warning/[0.06]')}>
        <span className={cn('flex size-10 items-center justify-center rounded-xl', god.enabled ? 'bg-warning text-black' : 'bg-primary/15 text-primary')}><Zap className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold">GOD Mode is {god.enabled ? 'ON' : 'OFF'}</div>
          <div className="truncate text-xs text-muted-foreground">{ctx?.entityName ? <>Form of <code className="font-mono text-violet">{ctx.entityName}</code>{ctx.recordId ? ` · ${ctx.recordId}` : ' (new record)'}</> : 'Current page'}</div>
        </div>
        {god.enabled ? (
          <Button variant="outline" onClick={() => void god.apply(false)} disabled={god.busy}>{god.busy ? <Loader2 className="animate-spin" /> : <RotateCcw />} Restore form</Button>
        ) : (
          <Button variant="warning" onClick={() => void god.apply(true, opts)} disabled={god.busy || (!opts.showAll && !opts.optional && !opts.enableAll)}>{god.busy ? <Loader2 className="animate-spin" /> : <Zap />} Enable GOD Mode</Button>
        )}
      </Card>
      <div className="grid gap-2">
        {option('showAll', <Eye className="size-4" />, 'Show all fields', 'Make every hidden field, tab and section visible (collapsed tabs are expanded).')}
        {option('optional', <Asterisk className="size-4" />, 'Make all fields optional', 'Set every column’s required level to "none" on this form.')}
        {option('enableAll', <Unlock className="size-4" />, 'Enable all fields', 'Make read-only/locked fields editable on this form.')}
      </div>
      {god.last?.enabled && god.last.restricted.length > 0 && (
        <Notice tone="warning" title={`${god.last.restricted.length} field(s) kept read-only`}>
          Field-level security does not give you update access to: <span className="font-mono text-xs">{god.last.restricted.join(', ')}</span>. Unlocking them would only fail when saving.
        </Notice>
      )}
      <Notice tone="info" title="Client-side only — safe to use">
        Changes apply only to this form in your browser (Client API <code>setVisible</code>, <code>setDisabled</code>, <code>setRequiredLevel</code>) and are never saved to the form definition. Reloading the page or <b>Restore form</b> brings back the original layout. Dataverse still enforces security roles, field-level security, server-side business rules, plug-ins and required-column validation when you save.
      </Notice>
    </div>
  );

  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Zap className="size-5" />} title="GOD Mode" subtitle="Show all fields, make all fields optional and enable all fields on the current form (temporary, client-side)." actions={god.enabled ? <Badge variant="warning">ON</Badge> : <Badge variant="secondary">OFF</Badge>} />
      <div className="min-h-0 flex-1 overflow-auto">{body}</div>
    </div>
  );
}
