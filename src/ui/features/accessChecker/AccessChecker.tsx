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
import { Badge, Button, Card, Input } from '../../components/ui/primitives';
import { EmptyState, ErrorState, Notice, PanelHeader } from '../../components/common';
import { RecordTargetPicker } from '../../components/EnvironmentWidgets';
import { cn } from '../../lib/cn';
import { matchesQuery } from '../../../shared/utils/search';
import { Checkbox } from '../../components/ui/primitives';
import { SearchInput } from '../../components/common';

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
            <span className="flex size-6 items-center justify-center rounded-full border border-border bg-secondary text-[12px] font-medium text-foreground">{initials(value.fullname)}</span>
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{value.fullname}</span>
            <span className="hidden truncate text-[12px] text-muted-foreground sm:inline">{value.internalemailaddress}</span>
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
                <span className="flex size-6 items-center justify-center rounded-full bg-primary/20 text-[12px] font-bold text-primary">{initials(u.fullname)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px]">{u.fullname}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">{u.internalemailaddress ?? u.domainname} · {u.businessUnitName}</span>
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

/** Pick one, several or all model-driven apps (search by name or unique name). */
function AppPicker({ apps, selected, onChange, all, onAll, currentId }: { apps: { appmoduleid: string; name: string; uniquename?: string }[]; selected: Set<string>; onChange: (s: Set<string>) => void; all: boolean; onAll: (v: boolean) => void; currentId?: string }) {
  const [q, setQ] = React.useState('');
  const list = apps.filter((a) => matchesQuery(q, a.name, a.uniquename));
  const key = (a: { appmoduleid: string }) => a.appmoduleid.toLowerCase();
  const count = all ? apps.length : selected.size;
  return (
    <div className="space-y-1.5 rounded-lg border border-border p-2" data-testid="app-picker">
      <div className="flex flex-wrap items-center gap-2">
        <Checkbox checked={all} onChange={onAll} label={<span className="text-[13px] font-medium">All model-driven apps ({apps.length})</span>} />
        <span className="text-xs text-muted-foreground">{count} selected</span>
        {!all && (
          <span className="ml-auto flex gap-1">
            <Button size="xs" variant="outline" onClick={() => onChange(new Set([...selected, ...list.map(key)]))}>Select {q ? 'shown' : 'all'}</Button>
            <Button size="xs" variant="ghost" onClick={() => onChange(new Set())}>Clear</Button>
          </span>
        )}
      </div>
      {!all && (
        <>
          <SearchInput value={q} onChange={setQ} placeholder="Search apps by name or unique name" />
          <div className="max-h-44 space-y-0.5 overflow-auto">
            {list.map((a) => (
              <Checkbox key={a.appmoduleid} checked={selected.has(key(a))} onChange={(v) => { const n = new Set(selected); if (v) n.add(key(a)); else n.delete(key(a)); onChange(n); }}
                label={<span className="text-[13px]">{a.name}{a.uniquename && <span className="ml-1 font-mono text-[12px] text-muted-foreground">{a.uniquename}</span>}{key(a) === (currentId ?? '').toLowerCase() && <Badge variant="cyan" className="ml-1">current</Badge>}</span>} />
            ))}
            {!list.length && <div className="p-1 text-xs text-muted-foreground">No apps match.</div>}
          </div>
        </>
      )}
    </div>
  );
}

function RightTile({ label, description, granted }: { label: string; description: string; granted: boolean }) {
  return (
    <div className={cn('relative overflow-hidden rounded-xl border p-3 transition-colors', granted ? 'border-success/40 bg-success/[0.07]' : 'border-destructive/30 bg-destructive/[0.05]')}>
      <div className={cn('absolute inset-x-0 top-0 h-0.5', granted ? 'bg-success' : 'bg-destructive/60')} />
      <div className="flex items-center gap-2">
        <span className={cn('flex size-7 items-center justify-center rounded-full', granted ? 'bg-success text-background' : 'bg-destructive/20 text-destructive')}>
          {granted ? <Check className="size-4" /> : <X className="size-4" />}
        </span>
        <div>
          <div className="text-[13px] font-semibold">{label}</div>
          <div className="text-[12px] text-muted-foreground">{description}</div>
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
  const [selApps, setSelApps] = React.useState<Set<string>>(new Set());
  const [allApps, setAllApps] = React.useState(false);
  const [appFilter, setAppFilter] = React.useState<'all' | 'yes' | 'no'>('all');
  const [progress, setProgress] = React.useState('');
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
    const cur = (ctx?.origin === env?.id ? ctx?.appId : undefined) ?? env?.lastAppId;
    if (cur && !selApps.size && !allApps) setSelApps(new Set([cur.toLowerCase()]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, env]);
  React.useEffect(() => {
    if (!user && client && identity && !('error' in identity)) void UserService.get(client, identity.userId).then(setUser).catch(() => undefined);
  }, [client, identity, user]);

  if (!env || !client) return <EmptyState title="No environment selected" />;

  const run = async () => {
    if (!canRun) return;
    setBusy(true);
    setError(null);
    setProgress('');
    try {
      setResult(await AccessCheckerService.check(client, { userId: user!.systemuserid, entity: hasRec ? entity : undefined, recordId: hasRec ? id : undefined, appIds: allApps ? 'all' : Array.from(selApps) }, (d, t) => setProgress(`Apps ${d}/${t}…`)));
    } catch (e) {
      setError(e);
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  const hasRec = !!entity && isGuid(id);
  const wantsApps = allApps || selApps.size > 0;
  const canRun = !!user && (hasRec || wantsApps);
  const granted = result ? ACCESS_RIGHTS.filter((r) => result.rights.has(r.key)).length : 0;

  const form = (
    <Card className="space-y-4 p-4">
      <div className={cn('grid gap-3', compact ? 'grid-cols-1' : 'md:grid-cols-[minmax(240px,1fr)_minmax(240px,1fr)]')}>
        <div className="space-y-1">
          <div className="text-[12px] font-medium text-muted-foreground">User</div>
          <UserPicker value={user} onChange={(u) => { setUser(u); setResult(null); }} />
        </div>
        <div className="space-y-1">
          <div className="text-[12px] font-medium text-muted-foreground">Model-driven apps (one, several or all)</div>
          <AppPicker apps={apps.data ?? []} selected={selApps} onChange={(v) => { setSelApps(v); setResult(null); }} all={allApps} onAll={(v) => { setAllApps(v); setResult(null); }} currentId={ctx?.appId} />
        </div>
      </div>
      <div className="space-y-1">
        <div className="text-[12px] font-medium text-muted-foreground">Record <span className="font-normal">(optional when checking apps only)</span></div>
        {compact ? (
          <div className="text-[13px]">{entity && id ? <><code className="font-mono text-violet">{entity}</code> · <code className="font-mono text-xs">{id}</code></> : <span className="text-muted-foreground">Open a record in the CRM tab</span>}</div>
        ) : (
          <RecordTargetPicker entity={entity} id={id} onChange={(e, i) => { setEntity(e); setId(i); setResult(null); }} />
        )}
      </div>
      <Button onClick={() => void run()} disabled={busy || !canRun} className="w-full sm:w-auto">
        {busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Check access
      </Button>
      {busy && progress && <span className="ml-2 text-xs text-muted-foreground">{progress}</span>}
    </Card>
  );

  const results = result && user && (
    <div className="space-y-3">
      <Card className="flex flex-wrap items-center gap-4 p-4">
        <span className="flex size-12 items-center justify-center rounded-lg border border-border bg-secondary text-base font-medium text-foreground">{initials(user.fullname)}</span>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">{user.fullname}</div>
          <div className="truncate text-xs text-muted-foreground">{user.internalemailaddress} · {user.businessUnitName ?? 'Business unit'}</div>
          {result.hasRecord && <div className="mt-1 truncate text-xs">on <code className="font-mono text-violet">{entity}</code> <code className="font-mono text-muted-foreground">{id}</code></div>}
        </div>
        {result.hasRecord && <div className="text-right">
          <div className={cn('text-2xl font-bold', granted === ACCESS_RIGHTS.length ? 'text-success' : granted === 0 ? 'text-destructive' : 'text-warning')}>{granted}/{ACCESS_RIGHTS.length}</div>
          <div className="text-[12px] text-muted-foreground">record privileges</div>
        </div>}
      </Card>

      {(result.apps.length > 0 || result.appErrors.length > 0) && (
        <Card className="space-y-2 p-4" data-testid="app-results">
          <div className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">
            <AppWindow className="size-4 text-primary" /> Model-driven app access
            <Badge variant="success">{result.apps.filter((a) => a.hasAccess).length} can open</Badge>
            <Badge variant="destructive">{result.apps.filter((a) => !a.hasAccess).length} cannot</Badge>
            <span className="ml-auto flex gap-1">
              {(['all', 'yes', 'no'] as const).map((f) => <Button key={f} size="xs" variant={appFilter === f ? 'default' : 'outline'} onClick={() => setAppFilter(f)}>{f === 'all' ? 'All' : f === 'yes' ? 'Can open' : 'Cannot open'}</Button>)}
            </span>
          </div>
          {result.appErrors.map((e) => <Notice key={e.appId} tone="warning" title="An app could not be checked">{e.error}</Notice>)}
          <table className="w-full text-[12px]"><tbody>
            {result.apps.filter((a) => appFilter === 'all' || (appFilter === 'yes') === a.hasAccess).map((a) => (
              <tr key={a.appId} className="border-t border-border/50 align-top">
                <td className="w-6 py-1">{a.hasAccess ? <Check className="size-4 text-success" /> : <X className="size-4 text-destructive" />}</td>
                <td className="py-1 pr-2"><div className="font-medium">{a.appName}{a.appId === (ctx?.appId ?? '').toLowerCase() && <Badge variant="cyan" className="ml-1">current</Badge>}</div><div className="font-mono text-[12px] text-muted-foreground">{a.uniqueName}</div></td>
                <td className="py-1 text-muted-foreground">{a.reason}{a.matchedRoles.length > 0 && <div className="mt-0.5 flex flex-wrap gap-1">{a.matchedRoles.map((r) => <Badge key={r.roleid + r.via} variant="success">{r.name}{r.via === 'team' ? ` · ${r.teamName}` : ''}</Badge>)}</div>}</td>
              </tr>
            ))}
          </tbody></table>
        </Card>
      )}

      {result.hasRecord && <div className={cn('grid gap-2', compact ? 'grid-cols-2' : 'grid-cols-2 lg:grid-cols-4')}>
        {ACCESS_RIGHTS.map((r) => <RightTile key={r.key} label={r.label} description={r.description} granted={result.rights.has(r.key)} />)}
      </div>}

      {result.hasRecord && <Card className="p-4">
        <div className="mb-1 flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground"><Sparkles className="size-3.5 text-primary" /> Why this access</div>
        {result.origin ? <p className="whitespace-pre-wrap text-[13px] leading-relaxed">{result.origin}</p> : <p className="text-xs text-muted-foreground">Access origin is not available in this environment ({result.originError}). The rights above are still authoritative (RetrievePrincipalAccess).</p>}
      </Card>}

      <Card className="p-4">
        <div className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground"><KeyRound className="size-3.5 text-primary" /> Security roles</div>
        <div className="flex flex-wrap gap-1">
          {result.roles.filter((r) => r.via === 'direct').map((r) => <Badge key={r.roleid}>{r.name}</Badge>)}
          {result.roles.filter((r) => r.via === 'team').map((r) => <Badge key={r.roleid + r.teamName} variant="secondary" title={`Inherited from team ${r.teamName}`}>{r.name} · {r.teamName}</Badge>)}
          {!result.roles.length && <span className="text-xs text-muted-foreground">No roles</span>}
        </div>
        {result.teams.length > 0 && (
          <>
            <div className="mb-1 mt-3 flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground"><Users className="size-3.5 text-primary" /> Teams</div>
            <div className="flex flex-wrap gap-1">{result.teams.map((t) => <Badge key={t.teamid} variant="outline">{t.name}{t.teamType ? ` (${t.teamType})` : ''}</Badge>)}</div>
          </>
        )}
      </Card>
      <div className="text-[12px] text-muted-foreground">Checked {new Date(result.checkedAt).toLocaleString()} with RetrievePrincipalAccess (same source as the built-in Check Access) as {identity && !('error' in identity) ? identity.fullName : 'the authenticated user'}. Requires permission to read the user and the record's security information.</div>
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
