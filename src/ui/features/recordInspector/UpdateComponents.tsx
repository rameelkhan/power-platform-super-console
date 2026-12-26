import * as React from 'react';
import { AlertOctagon, AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Info, RotateCcw, XCircle } from 'lucide-react';
import type { DataverseUpdateExecutionOptions } from '../../../shared/types/dataverse';
import { BYPASS_HEADER, SUPPRESS_FLOW_HEADER, isSuppressionEnabled } from '../../../shared/dataverse/executionHeaders';
import { BYPASS_PRESETS, BusinessLogicControlService, optionsForPreset, presetOf, type BypassPreset } from '../../../shared/services/BusinessLogicControlService';
import { effectiveHeaders, type UpdateExecutionOutcome } from '../../../shared/services/recordEditor/DataverseUpdateExecutionService';
import { displayValue } from '../../../shared/services/recordEditor/RecordEditorService';
import type { ChangeEntry, EditorAttribute } from '../../../shared/services/recordEditor/types';
import type { DataverseEnvironment } from '../../../shared/types/environment';
import type { ImpersonationContext } from '../../../shared/types/impersonation';
import { Badge, Button, Checkbox, Input, Tooltip } from '../../components/ui/primitives';
import { GuidText, KeyValueGrid, Notice } from '../../components/common';
import { Dialog } from '../../components/Dialog';
import { EnvTypeBadge } from '../../components/EnvironmentWidgets';
import { cn } from '../../lib/cn';

function OptionRow({ checked, onChange, title, description, header }: { checked: boolean; onChange: (v: boolean) => void; title: string; description: string; header: string }) {
  return (
    <div className={cn('rounded-md border p-2.5', checked ? 'border-warning/60 bg-warning/5' : 'border-border')}>
      <div className="flex items-center gap-2">
        <Checkbox checked={checked} onChange={onChange} label={<span className="font-medium">{title}</span>} />
        <Tooltip content={<span>HTTP header: <code className="font-mono">{header}</code></span>}>
          <Info className="size-3.5 text-muted-foreground" aria-label={`Header ${header}`} />
        </Tooltip>
      </div>
      <p className="ml-5 mt-0.5 text-xs text-muted-foreground">{description}</p>
    </div>
  );
}

export const SUPPRESSION_WARNING =
  'This operation will selectively suppress configured Dataverse custom business logic and/or Power Automate trigger execution. This may prevent expected downstream processing, notifications, integrations, validations, or other automation from running. Only proceed when you understand the impact.';

export function SuppressionWarning() {
  return (
    <div className="flex items-start gap-2 rounded-md border border-warning bg-warning/10 p-2.5 text-[13px]" role="alert">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
      <div>
        <div className="font-bold tracking-wide text-warning">WARNING – BUSINESS LOGIC SUPPRESSION ENABLED</div>
        <div className="mt-0.5">{SUPPRESSION_WARNING}</div>
      </div>
    </div>
  );
}

/**
 * Operation-scoped execution options. State is owned by the caller and is
 * re-created (all OFF) for every update — never persisted or inherited.
 */
export function AdvancedUpdateOptions({ value, onChange, defaultOpen = false, hideConcurrency = false, showPresets = false }: { value: DataverseUpdateExecutionOptions; onChange: (v: DataverseUpdateExecutionOptions) => void; defaultOpen?: boolean; hideConcurrency?: boolean; showPresets?: boolean }) {
  const [open, setOpen] = React.useState(defaultOpen || isSuppressionEnabled(value));
  const sync = !!value.bypassBusinessLogicExecution?.customSync;
  const async = !!value.bypassBusinessLogicExecution?.customAsync;
  const flows = !!value.suppressCallbackRegistrationExpanderJob;
  const set = (patch: Partial<{ sync: boolean; async: boolean; flows: boolean; concurrency: boolean }>) =>
    onChange({
      ...value,
      bypassBusinessLogicExecution: { customSync: patch.sync ?? sync, customAsync: patch.async ?? async },
      suppressCallbackRegistrationExpanderJob: patch.flows ?? flows,
      concurrencyBehavior: patch.concurrency === undefined ? value.concurrencyBehavior : patch.concurrency ? 'if-match' : 'default',
    });
  const headers = effectiveHeaders(value);
  return (
    <div className="rounded-lg border border-border">
      <button className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        Advanced Update Execution Options
        {isSuppressionEnabled(value) ? <Badge variant="warning" className="ml-auto">Suppression ON</Badge> : <Badge variant="secondary" className="ml-auto">Normal execution</Badge>}
      </button>
      {open && (
        <div className="space-y-3 border-t border-border p-3">
          {showPresets && (
            <div>
              <div className="mb-1.5 text-xs font-semibold text-muted-foreground">Execution mode</div>
              <select className="h-8 w-full rounded-md border border-border bg-background px-2 text-[13px]" aria-label="Execution mode" value={presetOf(value)} onChange={(e) => onChange(optionsForPreset(e.target.value as BypassPreset, value))}>
                {BYPASS_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
              <p className="mt-1 text-xs text-muted-foreground">{BYPASS_PRESETS.find((p) => p.id === presetOf(value))?.description}</p>
            </div>
          )}
          <div>
            <div className="mb-1.5 text-xs font-semibold text-muted-foreground">Custom Business Logic</div>
            <div className="grid gap-2 md:grid-cols-2">
              <OptionRow checked={sync} onChange={(v) => set({ sync: v })} title="Suppress synchronous custom plugins and workflows" header={`${BYPASS_HEADER}: CustomSync`} description="Skips custom synchronous plug-in steps and real-time workflows registered for this operation. Microsoft/system logic still runs. Requires prvBypassCustomBusinessLogic." />
              <OptionRow checked={async} onChange={(v) => set({ async: v })} title="Suppress asynchronous custom plugins and workflows" header={`${BYPASS_HEADER}: CustomAsync`} description="Skips custom asynchronous plug-in steps and background workflows. Does NOT stop Power Automate flows. Requires prvBypassCustomBusinessLogic." />
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-xs font-semibold text-muted-foreground">Power Automate</div>
            <OptionRow checked={flows} onChange={(v) => set({ flows: v })} title="Suppress Power Automate callback triggers" header={`${SUPPRESS_FLOW_HEADER}: true`} description="Prevents Dataverse-triggered cloud flows (callback registrations) from being queued for this update. Independent of the custom logic options." />
          </div>
          {!hideConcurrency && <div>
            <div className="mb-1.5 text-xs font-semibold text-muted-foreground">Concurrency</div>
            <Checkbox checked={value.concurrencyBehavior === 'if-match'} onChange={(v) => set({ concurrency: v })} label="Optimistic concurrency — fail with 412 if the record changed since it was loaded (If-Match: ETag)" />
          </div>}
          <div className="rounded-md bg-muted px-2 py-1.5 font-mono text-[12px]" data-testid="effective-headers">
            {Object.keys(headers).length ? Object.entries(headers).filter(([k]) => k !== 'If-Match').map(([k, v]) => <div key={k}>{k}: {v}</div>) : <span className="text-muted-foreground">No suppression headers will be sent.</span>}
          </div>
          {showPresets && (
            <table className="w-full text-[12px]" data-testid="coverage-table">
              <tbody>
                {BusinessLogicControlService.summarize(value).coverage.map((c) => (
                  <tr key={c.target} className="border-b border-border/50">
                    <td className="py-0.5 pr-2">{c.target}</td>
                    <td className={cn('pr-2 font-medium', c.coverage === 'bypassed' ? 'text-warning' : 'text-muted-foreground')}>{c.coverage === 'bypassed' ? 'skipped' : c.coverage === 'runs' ? 'runs' : 'always runs'}</td>
                    <td className="text-muted-foreground">{c.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {isSuppressionEnabled(value) && <SuppressionWarning />}
        </div>
      )}
    </div>
  );
}

export function UpdatePreviewDialog({
  open,
  onBack,
  onCancel,
  onConfirm,
  env,
  entity,
  recordId,
  primaryName,
  changes,
  attributes,
  options,
  onOptionsChange,
  authenticatedName,
  impersonation,
  blockingErrors,
  busy,
}: {
  open: boolean;
  onBack: () => void;
  onCancel: () => void;
  onConfirm: () => void;
  env: DataverseEnvironment;
  entity: string;
  recordId: string;
  primaryName: string;
  changes: ChangeEntry[];
  attributes: EditorAttribute[];
  options: DataverseUpdateExecutionOptions;
  onOptionsChange: (o: DataverseUpdateExecutionOptions) => void;
  authenticatedName?: string;
  impersonation: ImpersonationContext | null;
  blockingErrors: Record<string, string>;
  busy?: boolean;
}) {
  const [ack, setAck] = React.useState(false);
  const [typed, setTyped] = React.useState('');
  React.useEffect(() => {
    setAck(false);
    setTyped('');
  }, [open, options]);
  const suppression = isSuppressionEnabled(options);
  const isProd = env.type === 'PROD';
  const byName = new Map(attributes.map((a) => [a.logicalName, a]));
  const headers = effectiveHeaders(options);
  const hasErrors = Object.keys(blockingErrors).length > 0;
  const needTyped = isProd;
  const canConfirm = !hasErrors && changes.length > 0 && (!suppression || ack) && (!needTyped || typed.trim() === env.name) && !busy;

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && onCancel()}
      wide
      title="Update preview"
      description="Review exactly what will be sent to Dataverse."
      footer={
        <>
          <Button variant="outline" onClick={onBack}>Back to Editing</Button>
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
          <Button variant={suppression || isProd ? 'warning' : 'default'} disabled={!canConfirm} onClick={onConfirm}>
            Confirm and Execute Update
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-[13px]">
        {isProd && (
          <div className="flex items-center gap-2 rounded-md bg-red-600 px-3 py-2 font-semibold text-white">
            <AlertOctagon className="size-4" /> PRODUCTION ENVIRONMENT — this update changes live data.
          </div>
        )}
        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-md border border-border p-2.5">
            <div className="mb-1 text-[12px] font-medium text-muted-foreground">Environment</div>
            <KeyValueGrid items={[['Name', <span key="n">{env.name} <EnvTypeBadge type={env.type} color={env.color} /></span>], ['URL', <span key="u" className="break-all font-mono text-xs">{env.url}</span>]]} />
          </div>
          <div className="rounded-md border border-border p-2.5">
            <div className="mb-1 text-[12px] font-medium text-muted-foreground">Record</div>
            <KeyValueGrid items={[['Table', <code key="t" className="font-mono">{entity}</code>], ['ID', <GuidText key="i" value={recordId} />], ['Name', primaryName || '—']]} />
          </div>
          <div className="rounded-md border border-border p-2.5">
            <div className="mb-1 text-[12px] font-medium text-muted-foreground">Identity</div>
            <KeyValueGrid
              items={[
                ['Authenticated', authenticatedName ?? '—'],
                ['Impersonated', impersonation ? <span key="i" className="font-medium text-impersonation">{impersonation.target.fullname} ({impersonation.header})</span> : 'No'],
              ]}
            />
          </div>
        </div>

        <div>
          <div className="mb-1 font-semibold">{changes.length} modified attribute(s)</div>
          <div className="max-h-64 overflow-auto rounded-md border border-border">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-panel text-left text-muted-foreground">
                <tr><th scope="col" className="px-2 py-1">Logical name</th><th scope="col" className="px-2 py-1">Original</th><th scope="col" className="px-2 py-1">Proposed</th><th scope="col" className="px-2 py-1">Validation</th></tr>
              </thead>
              <tbody>
                {changes.map((c) => {
                  const a = byName.get(c.logicalName)!;
                  const err = blockingErrors[c.logicalName];
                  return (
                    <tr key={c.logicalName} className="border-t border-border/60 align-top">
                      <td className="px-2 py-1"><code className="font-mono text-violet">{c.logicalName}</code></td>
                      <td className="px-2 py-1 text-muted-foreground line-through decoration-destructive/50">{a ? displayValue(a, c.original) : String(c.original)}</td>
                      <td className="px-2 py-1 font-medium text-success">{a ? displayValue(a, c.proposed) : String(c.proposed)}</td>
                      <td className="px-2 py-1">{err ? <span className="text-destructive">{err}</span> : c.validation.warning ? <span className="text-warning">{c.validation.warning}</span> : <CheckCircle2 className="size-3.5 text-success" />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <AdvancedUpdateOptions value={options} onChange={onOptionsChange} defaultOpen />

        <div className="rounded-md border border-border p-2.5">
          <div className="mb-1 text-[12px] font-medium text-muted-foreground">Execution configuration</div>
          <KeyValueGrid
            items={[
              ['CustomSync', options.bypassBusinessLogicExecution?.customSync ? <Badge key="a" variant="warning">Enabled</Badge> : 'Disabled'],
              ['CustomAsync', options.bypassBusinessLogicExecution?.customAsync ? <Badge key="b" variant="warning">Enabled</Badge> : 'Disabled'],
              ['Power Automate suppression', options.suppressCallbackRegistrationExpanderJob ? <Badge key="c" variant="warning">Enabled</Badge> : 'Disabled'],
              ['Concurrency', options.concurrencyBehavior === 'if-match' ? 'If-Match: ETag' : 'If-Match: * (no upsert)'],
              ['Effective headers', <code key="h" className="whitespace-pre font-mono text-xs">{Object.entries(headers).filter(([k]) => k !== 'If-Match').map(([k, v]) => `${k}: ${v}`).join('\n') || 'none'}</code>],
            ]}
          />
        </div>

        {hasErrors && <Notice tone="danger" title="Fix validation errors before submitting">{Object.entries(blockingErrors).map(([k, v]) => <div key={k}><code className="font-mono">{k}</code>: {v}</div>)}</Notice>}
        {suppression && (
          <div className="space-y-2">
            <SuppressionWarning />
            <Checkbox checked={ack} onChange={setAck} label={<b>I understand the impact and want to execute this update with business logic suppression.</b>} />
          </div>
        )}
        {needTyped && (
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground">Production confirmation — type <code className="rounded bg-muted px-1 font-mono text-foreground">{env.name}</code>:</div>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Type environment name to confirm" />
          </div>
        )}
      </div>
    </Dialog>
  );
}

export function UpdateResultPanel({ outcome, env, entity, recordId, onRetryWithoutSuppression, onDismiss }: { outcome: UpdateExecutionOutcome; env: DataverseEnvironment; entity: string; recordId: string; onRetryWithoutSuppression?: () => void; onDismiss: () => void }) {
  const ok = outcome.ok;
  return (
    <div className={cn('rounded-lg border p-3 text-[13px]', ok ? 'border-success/50 bg-success/5' : 'border-destructive/50 bg-destructive/5')} role={ok ? 'status' : 'alert'}>
      <div className="mb-2 flex items-center gap-2">
        {ok ? <CheckCircle2 className="size-5 text-success" /> : <XCircle className="size-5 text-destructive" />}
        <div className="font-semibold">{ok ? 'Update confirmed by Dataverse' : 'Update failed — no changes were confirmed'}</div>
        <Button size="xs" variant="ghost" className="ml-auto" onClick={onDismiss}>Dismiss</Button>
      </div>
      <KeyValueGrid
        items={[
          ['Status', <Badge key="s" variant={ok ? 'success' : 'destructive'}>HTTP {outcome.status || 'n/a'}</Badge>],
          ['Duration', `${Math.round(outcome.durationMs)} ms`],
          ['Environment', `${env.name} (${env.type})`],
          ['Table / record', <span key="r"><code className="font-mono">{entity}</code> <GuidText value={recordId} /></span>],
          ['Attributes', outcome.attributes.join(', ') || '—'],
          [
            'Execution settings',
            <span key="e" className="flex flex-wrap gap-1">
              {outcome.options.bypassBusinessLogicExecution?.customSync && <Badge variant="warning">CustomSync</Badge>}
              {outcome.options.bypassBusinessLogicExecution?.customAsync && <Badge variant="warning">CustomAsync</Badge>}
              {outcome.options.suppressCallbackRegistrationExpanderJob && <Badge variant="warning">Flows suppressed</Badge>}
              {!isSuppressionEnabled(outcome.options) && <Badge variant="secondary">Normal execution</Badge>}
            </span>,
          ],
          ...(outcome.result?.impersonation.applied ? ([['Executed as', `${outcome.result.impersonation.targetName} (impersonated)`]] as [React.ReactNode, React.ReactNode][]) : []),
          ...(outcome.result?.requestId ? ([['Request ID', <GuidText key="q" value={outcome.result.requestId} label="request ID" />]] as [React.ReactNode, React.ReactNode][]) : []),
          ...(outcome.result?.correlationId ? ([['Correlation ID', <GuidText key="c" value={outcome.result.correlationId} label="correlation ID" />]] as [React.ReactNode, React.ReactNode][]) : []),
        ]}
      />
      {outcome.files.length > 0 && (
        <div className="mt-2 text-xs">
          {outcome.files.map((f) => <div key={f.column}>File <code className="font-mono">{f.column}</code>: {f.ok ? <span className="text-success">uploaded</span> : <span className="text-destructive">{f.error}</span>}</div>)}
        </div>
      )}
      {outcome.error && (
        <div className="mt-2 space-y-1 rounded-md border border-destructive/40 bg-background p-2">
          <div className="font-medium text-destructive">{outcome.error.code ? `${outcome.error.code}: ` : ''}{outcome.error.message}</div>
          {outcome.error.hint && <div className="text-xs text-muted-foreground">{outcome.error.hint}</div>}
        </div>
      )}
      {outcome.suppressionRelated && onRetryWithoutSuppression && (
        <Notice tone="warning" className="mt-2" title="The request used business-logic suppression and was rejected">
          PPSC did not retry automatically. Retrying <b>without suppression</b> means all custom plug-ins, workflows and Power Automate flows registered for this update WILL run.
          <div className="mt-1.5">
            <Button size="sm" variant="outline" onClick={onRetryWithoutSuppression}><RotateCcw /> Review again with suppression disabled</Button>
          </div>
        </Notice>
      )}
    </div>
  );
}
