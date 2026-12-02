import * as React from 'react';
import { AppWindow, Check, KeyRound, Loader2, Search, ShieldCheck, ShieldQuestion, Sparkles, Users, X } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { ACCESS_RIGHTS, AccessCheckerService, type AccessCheckResult } from '../../../shared/services/AccessCheckerService';
import { UserService } from '../../../shared/services/UserService';
import type { DataverseUser } from '../../../shared/types/impersonation';
import { isGuid } from '../../../shared/utils/guid';
import { describeError } from '../../../shared/dataverse/errors';
import { Badge, Button, Card, Input, Select } from '../../components/ui/primitives';
import { EmptyState, ErrorState, Notice, PanelHeader } from '../../components/common';
import { RecordTargetPicker } from '../../components/EnvironmentWidgets';
import { cn } from '../../lib/cn';

function initials(name: string) {
  return name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
}

function UserPicker({ value, onChange }: { value: DataverseUser | null; onChange: (u: DataverseUser) => void }) {
  const client = useClient();
  const [open, setOpen] = React.useState(false);
  const [term, setTerm] = React.useState('');
  const [list, setList] = React.useState<DataverseUser[]>([]);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (!open || !client) return;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        setList((await UserService.search(client, term, 'active', 15)).users);
      } catch {
        setList([]);
      } finally {
        setBusy(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [open, term, client]);
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen(!open)} className="flex h-9 w-full items-center gap-2 rounded-lg border border-input bg-background px-2 text-left hover:border-primary/60" aria-label="Choose user">
        {value ? (
          <>
            <span className="flex size-6 items-center justify-center rounded-full bg-gradient-to-br from-violet to-accent text-[10px] font-bold text-white">{initials(value.fullname)}</span>
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{value.fullname}</span>
            <span className="hidden truncate text-[11px] text-muted-foreground sm:inline">{value.internalemailaddress}</span>
          </>
        ) : (
          <span className="flex-1 text-[13px] text-muted-foreground">Choose a user…</span>
        )}
        <Search className="size-3.5 text-muted-foreground" />
      </button>
      {open && (
        <div className="absolute z-30 mt-1 w-full rounded-lg border border-border bg-panel p-2 shadow-2xl">
          <Input autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Name, email, domain or GUID" />
          <div className="mt-1 max-h-64 overflow-auto">
            {busy && <div className="flex items-center gap-1 p-2 text-xs text-muted-foreground"><Loader2 className="size-3 animate-spin" /> Searching…</div>}
            {list.map((u) => (
              <button key={u.systemuserid} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-secondary" onClick={() => { onChange(u); setOpen(false); }}>
                <span className="flex size-6 items-center justify-center rounded-full bg-primary/20 text-[10px] font-bold text-primary">{initials(u.fullname)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px]">{u.fullname}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{u.internalemailaddress ?? u.domainname} · {u.businessUnitName}</span>
                </span>
              </button>
            ))}
            {!busy && !list.length && <div className="p-2 text-xs text-muted-foreground">No users found.</div>}
          </div>
        </div>
      )}
    </div>
  );
}

function RightTile({ label, description, granted }: { label: string; description: string; granted: boolean }) {
  return (
    <div className={cn('relative overflow-hidden rounded-xl border p-3 transition-colors', granted ? 'border-success/40 bg-success/[0.07]' : 'border-destructive/30 bg-destructive/[0.05]')}>
      <div className={cn('absolute inset-x-0 top-0 h-0.5', granted ? 'bg-success' : 'bg-destructive/60')} />
      <div className="flex items-center gap-2">
        <span className={cn('flex size-7 items-center justify-center rounded-full', granted ? 'bg-success text-white' : 'bg-destructive/20 text-destructive')}>
          {granted ? <Check className="size-4" /> : <X className="size-4" />}
        </span>
        <div>
          <div className="text-[13px] font-semibold">{label}</div>
          <div className="text-[11px] text-muted-foreground">{description}</div>
        </div>
      </div>
    </div>
  );
}

export default function AccessChecker({ compact, params }: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  const ctx = useAppStore((s) => s.pageContext);
  const identity = useAppStore((s) => (env ? s.identities[env.id] : undefined));
  const [user, setUser] = React.useState<DataverseUser | null>(null);
  const [entity, setEntity] = React.useState(params?.entity ?? '');
  const [id, setId] = React.useState(params?.id ?? '');
  const [appId, setAppId] = React.useState('');
  const [result, setResult] = React.useState<AccessCheckResult | null>(null);
  const [error, setError] = React.useState<unknown>(null);
  const [busy, setBusy] = React.useState(false);
  const apps = useAsync(client ? () => AccessCheckerService.listApps(client) : null, [client]);

  // Defaults: current record, current app, signed-in user.
  React.useEffect(() => {
    if (!entity && ctx?.isCrmPage && env && ctx.origin === env.id && ctx.entityName && ctx.recordId) {
      setEntity(ctx.entityName);
      setId(ctx.recordId);
    }
    if (!appId) setAppId((ctx?.origin === env?.id ? ctx?.appId : undefined) ?? env?.lastAppId ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, env]);
  React.useEffect(() => {
    if (!user && client && identity && !('error' in identity)) void UserService.get(client, identity.userId).then(setUser).catch(() => undefined);
  }, [client, identity, user]);

  if (!env || !client) return <EmptyState title="No environment selected" />;

  const run = async () => {
    if (!user || !entity || !isGuid(id)) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await AccessCheckerService.check(client, { userId: user.systemuserid, entity, recordId: id, appId: appId || undefined }));
    } catch (e) {
      setError(e);
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  const granted = result ? ACCESS_RIGHTS.filter((r) => result.rights.has(r.key)).length : 0;
  const currentAppName = apps.data?.find((a) => a.appmoduleid.toLowerCase() === appId.toLowerCase())?.name;

  const form = (
    <Card className="space-y-3 border-primary/20 bg-gradient-to-br from-primary/[0.06] via-transparent to-cyan/[0.05] p-4">
      <div className={cn('grid gap-3', compact ? 'grid-cols-1' : 'md:grid-cols-[minmax(240px,1fr)_minmax(240px,1fr)]')}>
        <div className="space-y-1">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">User</div>
          <UserPicker value={user} onChange={(u) => { setUser(u); setResult(null); }} />
        </div>
        <div className="space-y-1">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Model-driven app</div>
          <Select value={appId} onChange={(e) => setAppId(e.target.value)} className="h-9" aria-label="Model-driven app">
            <option value="">— none —</option>
            {(apps.data ?? []).map((a) => <option key={a.appmoduleid} value={a.appmoduleid}>{a.name}{a.appmoduleid.toLowerCase() === (ctx?.appId ?? '').toLowerCase() ? ' (current)' : ''}</option>)}
          </Select>
        </div>
      </div>
      <div className="space-y-1">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Record</div>
        {compact ? (
          <div className="text-[13px]">{entity && id ? <><code className="font-mono text-violet">{entity}</code> · <code className="font-mono text-xs">{id}</code></> : <span className="text-muted-foreground">Open a record in the CRM tab</span>}</div>
        ) : (
          <RecordTargetPicker entity={entity} id={id} onChange={(e, i) => { setEntity(e); setId(i); setResult(null); }} />
        )}
      </div>
      <Button onClick={() => void run()} disabled={busy || !user || !entity || !isGuid(id)} className="w-full sm:w-auto">
        {busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Check access
      </Button>
    </Card>
  );

  const results = result && user && (
    <div className="space-y-3">
      <Card className="flex flex-wrap items-center gap-4 p-4">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-gradient-to-br from-violet to-accent text-base font-bold text-white shadow-lg">{initials(user.fullname)}</span>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">{user.fullname}</div>
          <div className="truncate text-xs text-muted-foreground">{user.internalemailaddress} · {user.businessUnitName ?? 'Business unit'}</div>
          <div className="mt-1 truncate text-xs">on <code className="font-mono text-violet">{entity}</code> <code className="font-mono text-muted-foreground">{id}</code></div>
        </div>
        <div className="text-right">
          <div className={cn('text-2xl font-bold', granted === ACCESS_RIGHTS.length ? 'text-success' : granted === 0 ? 'text-destructive' : 'text-warning')}>{granted}/{ACCESS_RIGHTS.length}</div>
          <div className="text-[11px] text-muted-foreground">record privileges</div>
        </div>
      </Card>

      {appId && (
        result.app ? (
          <div className={cn('flex items-start gap-3 rounded-xl border p-4', result.app.hasAccess ? 'border-success/40 bg-success/[0.07]' : 'border-destructive/40 bg-destructive/[0.06]')}>
            <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-xl', result.app.hasAccess ? 'bg-success text-white' : 'bg-destructive text-white')}>
              <AppWindow className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-semibold">
                {result.app.hasAccess ? 'Can open' : 'Cannot open'} “{result.app.appName}”
                {result.app.appId === (ctx?.appId ?? '').toLowerCase() && <Badge variant="cyan" className="ml-2">current app</Badge>}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">{result.app.reason}</div>
              {result.app.matchedRoles.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">{result.app.matchedRoles.map((r) => <Badge key={r.roleid + r.via} variant="success">{r.name}{r.via === 'team' ? ` · ${r.teamName}` : ''}</Badge>)}</div>
              )}
            </div>
          </div>
        ) : (
          <Notice tone="warning" title={`App access for ${currentAppName ?? 'the selected app'} could not be determined`}>{result.appError}</Notice>
        )
      )}

      <div className={cn('grid gap-2', compact ? 'grid-cols-2' : 'grid-cols-2 lg:grid-cols-4')}>
        {ACCESS_RIGHTS.map((r) => <RightTile key={r.key} label={r.label} description={r.description} granted={result.rights.has(r.key)} />)}
      </div>

      <Card className="p-4">
        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"><Sparkles className="size-3.5 text-primary" /> Why this access</div>
        {result.origin ? <p className="whitespace-pre-wrap text-[13px] leading-relaxed">{result.origin}</p> : <p className="text-xs text-muted-foreground">Access origin is not available in this environment ({result.originError}). The rights above are still authoritative (RetrievePrincipalAccess).</p>}
      </Card>

      <Card className="p-4">
        <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"><KeyRound className="size-3.5 text-primary" /> Security roles</div>
        <div className="flex flex-wrap gap-1">
          {result.roles.filter((r) => r.via === 'direct').map((r) => <Badge key={r.roleid}>{r.name}</Badge>)}
          {result.roles.filter((r) => r.via === 'team').map((r) => <Badge key={r.roleid + r.teamName} variant="secondary" title={`Inherited from team ${r.teamName}`}>{r.name} · {r.teamName}</Badge>)}
          {!result.roles.length && <span className="text-xs text-muted-foreground">No roles</span>}
        </div>
        {result.teams.length > 0 && (
          <>
            <div className="mb-1 mt-3 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"><Users className="size-3.5 text-primary" /> Teams</div>
            <div className="flex flex-wrap gap-1">{result.teams.map((t) => <Badge key={t.teamid} variant="outline">{t.name}{t.teamType ? ` (${t.teamType})` : ''}</Badge>)}</div>
          </>
        )}
      </Card>
      <div className="text-[11px] text-muted-foreground">Checked {new Date(result.checkedAt).toLocaleString()} with RetrievePrincipalAccess (same source as the built-in Check Access) as {identity && !('error' in identity) ? identity.fullName : 'the authenticated user'}. Requires permission to read the user and the record's security information.</div>
    </div>
  );

  const body = (
    <div className={cn('space-y-3', compact ? 'p-2' : 'mx-auto max-w-5xl p-4')}>
      {form}
      {error ? <ErrorState error={error} title={describeError(error).title} /> : results || <EmptyState title="Pick a user and a record" message="See exactly which record privileges the user has, why, and whether they can open the model-driven app." icon={<ShieldQuestion className="size-8" />} />}
    </div>
  );

  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<ShieldCheck className="size-5" />} title="Access Checker" subtitle="Effective record privileges, access origin and model-driven app access for any user." />
      <div className="min-h-0 flex-1 overflow-auto">{body}</div>
    </div>
  );
}
