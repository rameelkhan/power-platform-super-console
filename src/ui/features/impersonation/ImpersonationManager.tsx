import * as React from 'react';
import { History, Loader2, Play, RefreshCw, Search, ShieldCheck, Square, UserCheck, Users } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useActiveImpersonation, useAsync, useClient } from '../../hooks/useEnv';
import { UserService } from '../../../shared/services/UserService';
import { ImpersonationActivationError, ImpersonationService, validateTarget } from '../../../shared/services/ImpersonationService';
import type { DataverseUser, ImpersonationFailure, ImpersonationHistoryEntry } from '../../../shared/types/impersonation';
import { Badge, Button, Card, Select, Switch, Tabs, tabPanel } from '../../components/ui/primitives';
import { EmptyState, ErrorState, GuidText, KeyValueGrid, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { cn } from '../../lib/cn';
import { sameGuid } from '../../../shared/utils/guid';

function UserRow({ u, selected, onSelect, compact }: { u: DataverseUser; selected: boolean; onSelect: () => void; compact?: boolean }) {
  return (
    <button onClick={onSelect} className={cn('flex w-full items-start gap-2 border-b border-border/60 px-3 py-2 text-left hover:bg-secondary/60', selected && 'bg-primary/10', u.isdisabled && 'opacity-60')}>
      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/20 text-xs font-semibold text-primary">
        {u.fullname.split(' ').map((p) => p[0]).slice(0, 2).join('')}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-medium">{u.fullname}</span>
          {u.isdisabled && <Badge variant="destructive">Disabled</Badge>}
          {!u.azureactivedirectoryobjectid && <Badge variant="warning">No Entra ID</Badge>}
          {u.accessmode === 4 && <Badge variant="secondary">App/Non-interactive</Badge>}
        </div>
        <div className="truncate text-xs text-muted-foreground">{u.internalemailaddress || u.domainname || u.systemuserid}</div>
        {!compact && <div className="truncate text-[12px] text-muted-foreground">{u.businessUnitName}</div>}
      </div>
    </button>
  );
}

function FailurePanel({ f }: { f: ImpersonationFailure }) {
  return (
    <div className="space-y-2 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-[13px]" role="alert">
      <div className="font-semibold text-destructive">Impersonation was NOT activated</div>
      <KeyValueGrid
        items={[
          ['Attempted target', <span key="t">{f.targetName} <code className="font-mono text-xs">{f.targetId}</code></span>],
          ['Authenticated user', f.authenticatedUserName],
          ['HTTP status', <Badge key="s" variant="destructive">{f.status || 'network'}</Badge>],
          ['Dataverse message', <span key="m" className="break-words">{f.message}{f.code ? ` (${f.code})` : ''}</span>],
        ]}
      />
      <div>
        <div className="text-xs font-semibold text-muted-foreground">Troubleshooting</div>
        <ul className="ml-4 list-disc space-y-0.5 text-xs">
          {f.troubleshooting.map((t) => <li key={t}>{t}</li>)}
        </ul>
      </div>
    </div>
  );
}

export default function ImpersonationManager({ compact }: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  const active = useActiveImpersonation();
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const loadIdentity = useAppStore((s) => s.loadIdentity);
  const identity = useAppStore((s) => (env ? s.identities[env.id] : undefined));
  const notify = useAppStore((s) => s.notify);

  const [term, setTerm] = React.useState('');
  const [status, setStatus] = React.useState<'active' | 'disabled' | 'all'>('active');
  const [users, setUsers] = React.useState<DataverseUser[]>([]);
  const [nextLink, setNextLink] = React.useState<string | undefined>();
  const [total, setTotal] = React.useState<number | undefined>();
  const [searching, setSearching] = React.useState(false);
  const [searchError, setSearchError] = React.useState<unknown>(null);
  const [selected, setSelected] = React.useState<DataverseUser | null>(null);
  const [failure, setFailure] = React.useState<ImpersonationFailure | null>(null);
  const [activating, setActivating] = React.useState(false);
  const [tab, setTab] = React.useState<'select' | 'history'>('select');

  React.useEffect(() => {
    if (env) void loadIdentity(env.id);
  }, [env, loadIdentity]);

  // Pre-select (never activate) the last target per environment.
  React.useEffect(() => {
    setSelected(null);
    setFailure(null);
    if (env && settings.impersonation.restoreLastTarget) void ImpersonationService.getLastTarget(env.id).then((u) => u && setSelected((cur) => cur ?? u));
  }, [env, settings.impersonation.restoreLastTarget]);

  const search = React.useCallback(
    async (more = false) => {
      if (!client) return;
      setSearching(true);
      setSearchError(null);
      try {
        const page = await UserService.search(client, term, status, compact ? 25 : 50, more ? nextLink : undefined);
        setUsers((cur) => (more ? [...cur, ...page.users] : page.users));
        setNextLink(page.nextLink);
        if (!more) setTotal(page.totalCount);
      } catch (e) {
        setSearchError(e);
      } finally {
        setSearching(false);
      }
    },
    [client, term, status, nextLink, compact],
  );

  React.useEffect(() => {
    const t = setTimeout(() => void search(false), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, term, status]);

  const details = useAsync(
    client && selected && !compact ? async () => ({ roles: await UserService.roles(client, selected.systemuserid).catch(() => null), teams: await UserService.teams(client, selected.systemuserid).catch(() => null) }) : null,
    [client, selected?.systemuserid, compact],
  );

  const history = useAsync<ImpersonationHistoryEntry[]>(tab === 'history' ? () => ImpersonationService.history() : null, [tab, active]);

  if (!env || !client) return <EmptyState title="No environment selected" message="Open a Dynamics 365 / model-driven app tab or add an environment first." />;

  const auth = identity && !('error' in identity) ? identity : null;
  const header = settings.impersonation.headerMode;
  const validation = selected ? validateTarget(selected, header, settings.impersonation.allowLegacyHeader) : null;

  const activate = async () => {
    if (!selected) return;
    setFailure(null);
    setActivating(true);
    try {
      const authId = auth ?? (await loadIdentity(env.id, true));
      if (!authId) throw new Error('Could not resolve the authenticated user (WhoAmI failed). Open a signed-in tab for this environment.');
      const ctx = await ImpersonationService.activate({
        client,
        target: selected,
        header,
        allowLegacyHeader: settings.impersonation.allowLegacyHeader,
        allowNetworkRule: settings.impersonation.allowNetworkRule !== false,
        authenticated: authId,
        sessionOnly: settings.impersonation.sessionOnly,
      });
      const how = ctx.delivery === 'network-rule'
        ? ' The CRM page also runs as this user; open CRM tabs were reloaded. Stop impersonation to return to your own identity.'
        : ctx.delivery === 'extension-worker' ? ' Requests are sent from the PPSC service worker.' : '';
      notify({ tone: 'success', title: 'Impersonation verified by Dataverse', message: `WhoAmI returned ${ctx.target.fullname} (${ctx.verifiedUserId}). Eligible PPSC requests now run on their behalf.${how}` });
    } catch (e) {
      if (e instanceof ImpersonationActivationError) setFailure(e.failure);
      else setFailure({ targetName: selected.fullname, targetId: selected.systemuserid, authenticatedUserName: auth?.fullName ?? 'unknown', status: 0, message: (e as Error).message, troubleshooting: ['Refresh the CRM tab of this environment and try again.'] });
    } finally {
      setActivating(false);
    }
  };

  const stop = async () => {
    await ImpersonationService.deactivate(env.id);
    notify({ tone: 'success', title: 'Impersonation stopped', message: 'Subsequent PPSC requests use your authenticated identity.' });
  };

  const enabledUsers = users.filter((u) => !u.isdisabled);
  const disabledUsers = users.filter((u) => u.isdisabled);

  const identities = (
    <div className={cn('grid gap-2', compact ? 'grid-cols-1' : 'md:grid-cols-2')}>
      <Card className="p-3">
        <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <ShieldCheck className="size-3.5 text-success" /> Authenticated user (real identity)
        </div>
        {identity && 'error' in identity ? (
          <div className="text-xs text-destructive">{identity.error}</div>
        ) : auth ? (
          <div className="space-y-0.5">
            <div className="font-medium">{auth.fullName ?? auth.userId}</div>
            <div className="text-xs text-muted-foreground">{auth.domainName}</div>
            {!compact && <GuidText value={auth.userId} label="user ID" />}
          </div>
        ) : (
          <Loader2 className="size-4 animate-spin" />
        )}
      </Card>
      <Card className={cn('p-3', active && 'border-impersonation/40 bg-impersonation/5')}>
        <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <UserCheck className={cn('size-3.5', active ? 'text-impersonation' : '')} /> Impersonated user (PPSC API only)
        </div>
        {active ? (
          <div className="space-y-1">
            <div className="font-medium">{active.target.fullname}</div>
            <div className="text-xs text-muted-foreground">
              {active.header} · verified {new Date(active.verifiedAt).toLocaleString()} · {active.sessionOnly ? 'session only' : 'persisted'}
            </div>
            <Button size="sm" variant="destructive" onClick={stop}>
              <Square /> Stop Impersonation
            </Button>
          </div>
        ) : (
          <div className="text-xs text-muted-foreground">Not active — requests run as the authenticated user.</div>
        )}
      </Card>
    </div>
  );

  const selector = (
    <div className={cn('grid min-h-0 gap-3', compact ? 'grid-cols-1' : 'lg:grid-cols-[minmax(320px,1fr)_minmax(320px,1fr)]')}>
      <Card className="flex min-h-0 flex-col">
        <div className="flex flex-wrap gap-2 border-b border-border p-2">
          <SearchInput value={term} onChange={setTerm} placeholder="Name, email, domain, SystemUser ID or Entra object ID" className="min-w-[200px] flex-1" autoFocus={!compact} />
          <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="w-28" aria-label="User status">
            <option value="active">Active</option>
            <option value="disabled">Disabled</option>
            <option value="all">All</option>
          </Select>
        </div>
        <div className={cn('min-h-0 flex-1 overflow-auto', compact ? 'max-h-56' : 'max-h-[460px]')}>
          {searchError ? (
            <ErrorState error={searchError} onRetry={() => void search(false)} />
          ) : searching && !users.length ? (
            <LoadingState label="Searching users…" />
          ) : !users.length ? (
            <EmptyState title="No users found" icon={<Search className="size-6" />} />
          ) : (
            <>
              {enabledUsers.map((u) => <UserRow key={u.systemuserid} u={u} compact={compact} selected={sameGuid(selected?.systemuserid, u.systemuserid)} onSelect={() => { setSelected(u); setFailure(null); }} />)}
              {disabledUsers.length > 0 && (
                <>
                  <div className="sticky top-0 bg-muted px-3 py-1 text-[12px] font-medium text-muted-foreground">Disabled users ({disabledUsers.length})</div>
                  {disabledUsers.map((u) => <UserRow key={u.systemuserid} u={u} compact={compact} selected={sameGuid(selected?.systemuserid, u.systemuserid)} onSelect={() => setSelected(u)} />)}
                </>
              )}
              {nextLink && (
                <div className="p-2 text-center">
                  <Button size="xs" variant="outline" onClick={() => void search(true)} disabled={searching}>
                    {searching ? <Loader2 className="animate-spin" /> : null} Load more{total !== undefined ? ` (${users.length} of ${total})` : ''}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </Card>

      <Card className="p-3">
        {!selected ? (
          <EmptyState title="Select a target user" message="Inspect the user before activating. Activation is verified by Dataverse (WhoAmI)." icon={<Users className="size-7" />} />
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <div className="text-[15px] font-semibold">{selected.fullname}</div>
              {selected.isdisabled ? <Badge variant="destructive">Disabled</Badge> : <Badge variant="success">Enabled</Badge>}
            </div>
            <KeyValueGrid
              items={[
                ['Primary email', selected.internalemailaddress ?? '—'],
                ['Domain name', selected.domainname ?? '—'],
                ['SystemUser ID', <GuidText key="s" value={selected.systemuserid} label="SystemUser ID" />],
                ['Entra object ID', <GuidText key="o" value={selected.azureactivedirectoryobjectid} label="Entra object ID" />],
                ['Business unit', selected.businessUnitName ?? '—'],
                ['Access mode', selected.accessModeLabel ?? '—'],
                ...(!compact
                  ? ([
                      ['Security roles', details.loading ? <Loader2 key="l" className="size-3.5 animate-spin" /> : details.data?.roles ? (details.data.roles.length ? details.data.roles.join(', ') : 'None') : 'Not readable'],
                      ['Teams', details.data?.teams ? details.data.teams.join(', ') || 'None' : '—'],
                    ] as [React.ReactNode, React.ReactNode][])
                  : []),
              ]}
            />
            {validation && <Notice tone="warning">{validation}</Notice>}
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={activate} disabled={!!validation || activating}>
                {activating ? <Loader2 className="animate-spin" /> : <Play />}
                {active ? (sameGuid(active.target.systemuserid, selected.systemuserid) ? 'Re-verify' : 'Switch to this user') : 'Activate impersonation'}
              </Button>
              <span className="text-xs text-muted-foreground">Header: <code className="font-mono">{header}</code></span>
            </div>
            {failure && <FailurePanel f={failure} />}
          </div>
        )}
      </Card>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!compact && (
        <PanelHeader
          icon={<UserCheck className="size-5" />}
          title="Impersonation Manager"
          subtitle="Run PPSC Dataverse Web API requests on behalf of another user (CallerObjectId). Requires prvActOnBehalfOfAnotherUser (Delegate role)."
          actions={
            <Button size="sm" variant="outline" onClick={() => env && void loadIdentity(env.id, true)}>
              <RefreshCw /> Refresh identity
            </Button>
          }
        />
      )}
      <div className={cn('min-h-0 flex-1 space-y-3 overflow-auto', compact ? 'p-2' : 'p-4')}>
        {identities}
        {!compact && (
          <Card className="flex flex-wrap items-center gap-x-6 gap-y-2 p-3 text-[13px]">
            <label className="flex items-center gap-2">
              <Switch checked={settings.impersonation.sessionOnly} onCheckedChange={(v) => void updateSettings({ impersonation: { ...settings.impersonation, sessionOnly: v } })} label="Session-only" />
              Session-only (cleared when the browser closes)
            </label>
            <label className="flex items-center gap-2">
              <Switch checked={settings.impersonation.restoreLastTarget} onCheckedChange={(v) => void updateSettings({ impersonation: { ...settings.impersonation, restoreLastTarget: v } })} label="Remember target" />
              Pre-select last target (never auto-activates)
            </label>
            <label className="flex items-center gap-2">
              Header
              <Select
                className="h-7 w-44"
                value={header}
                onChange={(e) => void updateSettings({ impersonation: { ...settings.impersonation, headerMode: e.target.value as typeof header } })}
              >
                <option value="CallerObjectId">CallerObjectId (preferred)</option>
                <option value="MSCRMCallerID" disabled={!settings.impersonation.allowLegacyHeader}>MSCRMCallerID (legacy)</option>
              </Select>
            </label>
            <label className="flex items-center gap-2">
              <Switch checked={settings.impersonation.allowLegacyHeader} onCheckedChange={(v) => void updateSettings({ impersonation: { ...settings.impersonation, allowLegacyHeader: v, headerMode: v ? settings.impersonation.headerMode : 'CallerObjectId' } })} label="Legacy header" />
              Allow legacy MSCRMCallerID
            </label>
            <label className="flex items-center gap-2" title="Sets the caller header at the network level for every /api/ request to this org (like SideKick). PPSC and the CRM page both run as the impersonated user; open CRM tabs are reloaded on start and stop. Off: only PPSC requests are impersonated.">
              <Switch checked={settings.impersonation.allowNetworkRule !== false} onCheckedChange={(v) => void updateSettings({ impersonation: { ...settings.impersonation, allowNetworkRule: v } })} label="Also impersonate the CRM page" />
              Also impersonate the CRM page (reloads CRM tabs)
            </label>
          </Card>
        )}
        {!compact && (
          <Tabs panelId="impersonation"
            value={tab}
            onChange={setTab}
            items={[
              { value: 'select', label: <span className="flex items-center gap-1"><Users className="size-3.5" /> Select user</span> },
              { value: 'history', label: <span className="flex items-center gap-1"><History className="size-3.5" /> Local history</span> },
            ]}
          />
        )}
        <div className="contents" {...tabPanel('impersonation', tab)}>
        {tab === 'select' || compact ? (
          selector
        ) : (
          <Card>
            {history.loading ? (
              <LoadingState />
            ) : !history.data?.length ? (
              <EmptyState title="No impersonation history yet" />
            ) : (
              <div className="divide-y divide-border">
                {history.data.map((h, i) => (
                  <div key={i} className="flex items-center gap-3 px-3 py-1.5 text-[13px]">
                    <Badge variant={h.action === 'failed' ? 'destructive' : h.action === 'deactivated' ? 'secondary' : 'success'}>{h.action}</Badge>
                    <span className="font-medium">{h.targetName}</span>
                    <span className="truncate text-xs text-muted-foreground">{h.environmentId.replace('https://', '')}</span>
                    <span className="truncate text-xs text-muted-foreground">{h.detail}</span>
                    <span className="ml-auto whitespace-nowrap text-xs text-muted-foreground">{new Date(h.at).toLocaleString()}</span>
                  </div>
                ))}
                <div className="p-2 text-right">
                  <Button size="xs" variant="ghost" onClick={async () => { await ImpersonationService.clearHistory(); history.reload(); }}>Clear history</Button>
                </div>
              </div>
            )}
          </Card>
        )}
        </div>
        {!compact && (
          <Notice tone="info" title="What impersonation does — and does not — do">
            PPSC adds the caller header only to Dataverse Web API requests that PPSC itself sends (Playground, record operations, cloning, env vars, metadata…).
            Your browser session, the native CRM UI, Microsoft identity endpoints and navigation are not impersonated, unless “Also impersonate the CRM page” is on (then the CRM page’s Web API requests also run as the user until you stop impersonation). To test the native UI as another user, sign in with that user's own account (e.g. an InPrivate window or a separate browser profile).
          </Notice>
        )}
      </div>
    </div>
  );
}
