import * as React from 'react';
import { AlertOctagon, Crosshair, Server, ShieldAlert, UserCheck, X } from 'lucide-react';
import { useAppStore } from '../state/appStore';
import { useActiveEnv, useActiveImpersonation, useAsync, useClient } from '../hooks/useEnv';
import { Badge, Button, Input, Select } from './ui/primitives';
import { cn } from '../lib/cn';
import { ImpersonationService } from '../../shared/services/ImpersonationService';
import { MetadataService } from '../../shared/services/MetadataService';
import { isGuid, normalizeGuid } from '../../shared/utils/guid';
import { labelText } from '../../shared/utils/format';
import type { EntityMetadataSummary } from '../../shared/types/dataverse';

export function EnvironmentSelector({ compact, className }: { compact?: boolean; className?: string }) {
  const envs = useAppStore((s) => s.environments);
  const activeId = useAppStore((s) => s.activeEnvId);
  const setActive = useAppStore((s) => s.setActiveEnv);
  const env = envs.find((e) => e.id === activeId);
  return (
    <div className={cn('flex items-center gap-1.5', className)}>
      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: env?.color ?? '#64748b' }} aria-hidden />
      <Select
        aria-label="Active environment"
        value={activeId ?? ''}
        onChange={(e) => void setActive(e.target.value || null)}
        className={cn('h-7 border-transparent bg-secondary text-xs font-medium', compact ? 'max-w-[190px]' : 'max-w-[280px]')}
      >
        <option value="">— Select environment —</option>
        {envs.map((e) => (
          <option key={e.id} value={e.id}>
            [{e.type}] {e.name} — {e.url.replace('https://', '')}
          </option>
        ))}
      </Select>
    </div>
  );
}

export function EnvTypeBadge({ type, color }: { type: string; color?: string }) {
  return (
    <span className="rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white" style={{ background: color ?? '#64748b' }}>
      {type}
    </span>
  );
}

/** Highly visible impersonation banner shown in BOTH popup and console. */
export function ImpersonationBanner({ compact }: { compact?: boolean }) {
  const ctx = useActiveImpersonation();
  const env = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const [busy, setBusy] = React.useState(false);
  if (!ctx || !env) return null;
  const stop = async () => {
    setBusy(true);
    await ImpersonationService.deactivate(env.id);
    setBusy(false);
    notify({ tone: 'success', title: 'Impersonation stopped', message: `PPSC requests now run as ${ctx.authenticatedUserName}.` });
  };
  return (
    <div role="alert" aria-live="polite" className="ppsc-stripes border-b-2 border-fuchsia-500 bg-fuchsia-950/80 text-fuchsia-50">
      <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-1', compact ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-[13px]')}>
        <span className="flex items-center gap-1.5 font-bold tracking-wide">
          <UserCheck className="size-4" /> IMPERSONATION ACTIVE
        </span>
        <span>
          Authenticated as: <b>{ctx.authenticatedUserName}</b>
        </span>
        <span>
          Acting on behalf of: <b>{ctx.target.fullname}</b>
        </span>
        {!compact && (
          <span className="opacity-80">
            via {ctx.header} · verified {new Date(ctx.verifiedAt).toLocaleTimeString()}
          </span>
        )}
        <span>
          Environment: <EnvTypeBadge type={env.type} color={env.color} /> {!compact && env.name}
        </span>
        <Button size="xs" variant="destructive" className="ml-auto" onClick={stop} disabled={busy}>
          <X /> Stop Impersonation
        </Button>
      </div>
      {env.type === 'PROD' && (
        <div className={cn('flex items-center gap-1.5 bg-red-700 font-semibold text-white', compact ? 'px-3 py-1 text-[11px]' : 'px-4 py-1 text-xs')}>
          <AlertOctagon className="size-3.5" /> PRODUCTION: every PPSC operation is executed against live data as {ctx.target.fullname}.
        </div>
      )}
      <div className={cn('bg-black/30 text-fuchsia-100/80', compact ? 'px-3 py-0.5 text-[10px]' : 'px-4 py-0.5 text-[11px]')}>
        {ctx.delivery === 'network-rule'
          ? <>Set by a tab-wide network rule: PPSC and the CRM page’s own Web API requests run as this user until you stop impersonation. You are still signed in as {ctx.authenticatedUserName}.</>
          : <>Applies only to PPSC Web API requests. Your browser session and the native CRM UI still run as {ctx.authenticatedUserName}.</>}
      </div>
    </div>
  );
}

export function ProductionBanner({ compact }: { compact?: boolean }) {
  const env = useActiveEnv();
  const readOnly = useAppStore((s) => s.settings.readOnlyMode);
  if (!env) return null;
  return (
    <>
      {env.type === 'PROD' && (
        <div className={cn('flex items-center gap-2 bg-red-600 font-semibold text-white', compact ? 'px-3 py-1 text-[11px]' : 'px-4 py-1 text-xs')} role="alert">
          <ShieldAlert className="size-3.5" /> PRODUCTION ENVIRONMENT — {env.name}. Write operations require explicit confirmation.
        </div>
      )}
      {(readOnly || env.readOnly) && (
        <div className={cn('flex items-center gap-2 bg-accent/20 text-accent', compact ? 'px-3 py-0.5 text-[11px]' : 'px-4 py-1 text-xs')}>
          <Server className="size-3.5" /> Read-only mode is ON{env.readOnly && !readOnly ? ' for this environment' : ''} — PPSC blocks all write requests before they are sent.
        </div>
      )}
    </>
  );
}

/** Searchable table picker backed by EntityDefinitions metadata. */
export function EntityPicker({ value, onChange, placeholder = 'Table logical name…', className, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; autoFocus?: boolean }) {
  const client = useClient();
  const { data } = useAsync<EntityMetadataSummary[]>(client ? () => MetadataService.listEntities(client) : null, [client]);
  const listId = React.useId();
  return (
    <>
      <Input list={listId} value={value} onChange={(e) => onChange(e.target.value.trim().toLowerCase())} placeholder={placeholder} className={cn('font-mono', className)} autoFocus={autoFocus} aria-label="Table" />
      <datalist id={listId}>
        {(data ?? []).map((e) => (
          <option key={e.LogicalName} value={e.LogicalName}>
            {labelText(e.DisplayName)}
          </option>
        ))}
      </datalist>
    </>
  );
}

/** Table + record id input with a "use current record" shortcut. */
export function RecordTargetPicker({ entity, id, onChange, onSubmit, submitLabel = 'Load', busy }: { entity: string; id: string; onChange: (entity: string, id: string) => void; onSubmit?: () => void; submitLabel?: string; busy?: boolean }) {
  const ctx = useAppStore((s) => s.pageContext);
  const refresh = useAppStore((s) => s.refreshContext);
  const env = useActiveEnv();
  const canUseCurrent = !!(ctx?.isCrmPage && ctx.entityName && ctx.recordId && env && ctx.origin === env.id);
  const invalid = id.length > 0 && !isGuid(id);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="w-56">
        <EntityPicker value={entity} onChange={(v) => onChange(v, id)} />
      </div>
      <Input value={id} onChange={(e) => onChange(entity, e.target.value.trim())} placeholder="Record GUID" className={cn('w-80 font-mono', invalid && 'border-destructive')} aria-label="Record ID" aria-invalid={invalid} onKeyDown={(e) => e.key === 'Enter' && !invalid && onSubmit?.()} />
      <Button
        variant="outline"
        size="sm"
        title="Use the record open in the CRM tab"
        onClick={async () => {
          const c = canUseCurrent ? ctx : await refresh();
          if (c?.entityName && c.recordId) onChange(c.entityName, c.recordId);
        }}
      >
        <Crosshair /> Current record
      </Button>
      {onSubmit && (
        <Button size="sm" onClick={onSubmit} disabled={!entity || !isGuid(id) || busy}>
          {submitLabel}
        </Button>
      )}
      {invalid && <Badge variant="destructive">Invalid GUID</Badge>}
    </div>
  );
}

export function normalizeIdInput(v: string): string {
  return normalizeGuid(v) || v.trim();
}
