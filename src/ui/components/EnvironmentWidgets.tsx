import * as React from 'react';
import { AlertOctagon, Crosshair, Server, ShieldAlert, UserCheck, X } from 'lucide-react';
import { useAppStore } from '../state/appStore';
import { useActiveEnv, useActiveImpersonation, useAsync, useClient } from '../hooks/useEnv';
import { Badge, Button, Input, Select } from './ui/primitives';
import { cn } from '../lib/cn';
import { ImpersonationService } from '../../shared/services/ImpersonationService';
import { MetadataService } from '../../shared/services/MetadataService';
import { isGuid, normalizeGuid } from '../../shared/utils/guid';
import { contrastText } from '../../shared/utils/banner';
import { labelText } from '../../shared/utils/format';
import type { EntityMetadataSummary } from '../../shared/types/dataverse';

export function EnvironmentSelector({ compact, className }: { compact?: boolean; className?: string }) {
  const envs = useAppStore((s) => s.environments);
  const activeId = useAppStore((s) => s.activeEnvId);
  const setActive = useAppStore((s) => s.setActiveEnv);
  const env = envs.find((e) => e.id === activeId);
  return (
    <div className={cn('flex min-w-0 items-center gap-2', className)}>
      <EnvDot color={env?.color} />
      <Select
        aria-label="Active environment"
        value={activeId ?? ''}
        onChange={(e) => void setActive(e.target.value || null)}
        className={cn('h-7 border-transparent bg-secondary text-xs font-medium hover:border-border', compact ? 'max-w-[220px]' : 'max-w-[280px]')}
      >
        <option value="">Select environment</option>
        {envs.map((e) => (
          <option key={e.id} value={e.id}>
            {e.name} ({e.type}) · {e.url.replace('https://', '')}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** The environment's own colour as a small dot: the one place the chrome carries an environment hue. */
export function EnvDot({ color, className }: { color?: string; className?: string }) {
  return <span className={cn('size-2 shrink-0 rounded-full', className)} style={{ background: color ?? 'hsl(var(--muted-foreground))' }} aria-hidden />;
}

export function EnvTypeBadge({ type, color }: { type: string; color?: string }) {
  return (
    <span className="inline-flex h-5 items-center rounded px-1.5 font-mono text-[12px] font-medium leading-none" style={{ background: color ?? '#5f6168', color: contrastText(color ?? '#5f6168') }}>
      {type}
    </span>
  );
}

/**
 * Context chip: environment dot + table logical name + short record id, in mono.
 * PPSC's signature for "where am I": used wherever the console shows the current CRM context.
 */
export function ContextChip({ color, entity, recordId, className }: { color?: string; entity?: string; recordId?: string; className?: string }) {
  return (
    <span className={cn('inline-flex h-6 min-w-0 items-center gap-2 rounded-sm border border-border bg-secondary px-2 font-mono text-[12px]', className)} title={recordId ? `${entity} ${recordId}` : entity}>
      <EnvDot color={color} />
      <span className="truncate text-violet">{entity ?? 'no table'}</span>
      {recordId ? (
        <>
          <span className="text-muted-foreground">·</span>
          <span className="text-cyan">{recordId.slice(0, 8)}</span>
        </>
      ) : entity ? (
        <span className="text-muted-foreground">list</span>
      ) : null}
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
  const pad = compact ? 'px-3' : 'px-4';
  return (
    <div role="alert" aria-live="polite" className="border-b border-black/20 bg-impersonation-band text-white">
      <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 py-2', pad, compact ? 'text-xs' : 'text-[13px]')}>
        <span className="flex items-center gap-2 font-medium">
          <UserCheck className="size-4" /> Impersonation active
        </span>
        <span className="text-white/75">
          Signed in as <b className="font-medium text-white">{ctx.authenticatedUserName}</b>
        </span>
        <span className="text-white/75">
          Acting as <b className="font-medium text-white">{ctx.target.fullname}</b>
        </span>
        {!compact && (
          <span className="font-mono text-[12px] text-white/60">
            {ctx.header} · verified {new Date(ctx.verifiedAt).toLocaleTimeString()}
          </span>
        )}
        <span className="flex items-center gap-2 text-white/75">
          <EnvTypeBadge type={env.type} color={env.color} /> {!compact && env.name}
        </span>
        <Button size="xs" className="ml-auto bg-white text-impersonation-band hover:bg-white/90" onClick={stop} disabled={busy}>
          <X /> Stop impersonation
        </Button>
      </div>
      {env.type === 'PROD' && (
        <div className={cn('flex items-center gap-2 border-t border-black/20 bg-destructive-band py-1 font-medium text-white', pad, compact ? 'text-[12px]' : 'text-xs')}>
          <AlertOctagon className="size-4" /> Production: every PPSC operation runs against live data as {ctx.target.fullname}
        </div>
      )}
      <div className={cn('border-t border-white/10 py-1 text-white/70', pad, compact ? 'text-[12px]' : 'text-xs')}>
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
  const pad = compact ? 'px-3 text-[12px]' : 'px-4 text-xs';
  return (
    <>
      {env.type === 'PROD' && (
        <div className={cn('flex items-center gap-2 bg-destructive-band py-1 font-medium text-white', pad)} role="alert">
          <ShieldAlert className="size-4" /> Production environment: {env.name}. Write operations need explicit confirmation
        </div>
      )}
      {(readOnly || env.readOnly) && (
        <div className={cn('flex items-center gap-2 border-b border-border bg-secondary py-1 text-muted-foreground', pad)}>
          <Server className="size-4" /> Read-only{env.readOnly && !readOnly ? ' for this environment' : ''}: PPSC blocks every write request before it is sent
        </div>
      )}
    </>
  );
}

/** Searchable table picker backed by EntityDefinitions metadata. */
export function EntityPicker({ value, onChange, placeholder = 'Table logical name…', className, autoFocus, tables }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; autoFocus?: boolean; /** Suggest only these tables instead of all tables of the environment. */ tables?: { logicalName: string; displayName: string }[] }) {
  const client = useClient();
  const { data } = useAsync<EntityMetadataSummary[]>(client && !tables ? () => MetadataService.listEntities(client) : null, [client]);
  const listId = React.useId();
  return (
    <>
      <Input list={listId} value={value} onChange={(e) => onChange(e.target.value.trim().toLowerCase())} placeholder={placeholder} className={cn('font-mono', className)} autoFocus={autoFocus} aria-label="Table" />
      <datalist id={listId}>
        {(tables ?? (data ?? []).map((e) => ({ logicalName: e.LogicalName, displayName: labelText(e.DisplayName) }))).map((t) => (
          <option key={t.logicalName} value={t.logicalName}>
            {t.displayName}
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
