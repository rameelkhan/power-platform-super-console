import * as React from 'react';
import { Download, Loader2, ShieldCheck, User as UserIcon, Users } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { SecurityRoleService, matrixToRecords, type Principal } from '../../../shared/services/security/SecurityRoleService';
import { UserSecurityService, grantsOfUser, type MergedTableRow, type UserRef, type UserRoleGrant, type UserRoleIndex } from '../../../shared/services/security/UserSecurityService';
import { ExportService } from '../../../shared/services/ExportService';
import { Badge, Button, Checkbox, Select, Tabs, tabPanel } from '../../components/ui/primitives';
import { Capped, EmptyState, ErrorState, LoadingState, PanelHeader, SearchInput } from '../../components/common';
import { DepthLegend, PrincipalPicker, VerbCells, VerbHeaders } from './shared';

type View = 'user' | 'all';

const RoleBadge = ({ g }: { g: UserRoleGrant }) => (
  <Badge variant={g.via === 'direct' ? 'secondary' : 'outline'} title={g.via === 'direct' ? 'Assigned directly' : `Through team ${g.via.team.name}`} className="gap-1">
    {g.role.name}{g.via !== 'direct' && <span className="text-muted-foreground">· team {g.via.team.name}</span>}
  </Badge>
);


/** The roles a user holds as a table: role, business unit, and whether it is assigned directly or through a team. */
function RolesPanel({ grants }: { grants: UserRoleGrant[] }) {
  const direct = grants.filter((g) => g.via === 'direct').length;
  return (
    <section className="border-b border-border" aria-label="Security roles">
      <div className="flex items-center gap-2 px-4 py-2">
        <ShieldCheck className="size-4 text-muted-foreground" />
        <h3 className="text-[13px] font-medium">Security roles</h3>
        <Badge variant="secondary">{grants.length}</Badge>
        {!!grants.length && <span className="text-xs text-muted-foreground">{direct} direct · {grants.length - direct} through teams</span>}
      </div>
      {grants.length ? (
        <div className="max-h-56 overflow-auto border-t border-border/60">
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 bg-panel text-left text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="px-4 py-1.5 font-medium">Role</th><th scope="col" className="px-2 py-1.5 font-medium">Business unit</th><th scope="col" className="px-2 py-1.5 font-medium">Granted via</th></tr></thead>
            <tbody>
              {grants.map((g, i) => (
                <tr key={`${g.role.roleid}${i}`} className="border-b border-border/40 hover:bg-muted/30">
                  <td className="px-4 py-1"><span className="font-medium">{g.role.name}</span>{g.role.managed && <Badge variant="secondary" className="ml-1.5">managed</Badge>}</td>
                  <td className="px-2 py-1 text-muted-foreground">{g.role.businessUnitName ?? '—'}</td>
                  <td className="px-2 py-1">{g.via === 'direct'
                    ? <span className="inline-flex items-center gap-1 text-foreground"><UserIcon className="size-3.5 text-muted-foreground" /> Assigned to the user</span>
                    : <span className="inline-flex items-center gap-1"><Users className="size-3.5 text-muted-foreground" /> Team <span className="font-medium">{g.via.team.name}</span></span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <div className="px-4 pb-3 text-xs text-muted-foreground">This user holds no security role.</div>}
    </section>
  );
}

export default function UserSecurity({ params, openTool, compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const [view, setView] = React.useState<View>('user');
  // ----- one user
  const [user, setUser] = React.useState<Principal[]>([]);
  const [access, setAccess] = React.useState<{ grants: UserRoleGrant[]; tables: MergedTableRow[] } | null>(null);
  const [busy, setBusy] = React.useState('');
  const [error, setError] = React.useState<unknown>(null);
  const [q, setQ] = React.useState('');
  // ----- all users
  const [idx, setIdx] = React.useState<UserRoleIndex | null>(null);
  const [includeDisabled, setIncludeDisabled] = React.useState(false);
  const [uq, setUq] = React.useState('');
  const [roleFilter, setRoleFilter] = React.useState('');

  const loadUser = React.useCallback(async (u: Principal) => {
    if (!client) return;
    setBusy('Starting…'); setError(null); setAccess(null);
    try { setAccess(await UserSecurityService.userAccess(client, u, setBusy)); } catch (e) { setError(e); } finally { setBusy(''); }
  }, [client]);

  const loadAll = React.useCallback(async (disabled: boolean) => {
    if (!client) return;
    setBusy('Starting…'); setError(null); setIdx(null);
    try { setIdx(await UserSecurityService.loadIndex(client, { includeDisabled: disabled }, setBusy)); } catch (e) { setError(e); } finally { setBusy(''); }
  }, [client]);

  React.useEffect(() => {
    if (!client || !params?.userId) return;
    let live = true;
    SecurityRoleService.searchUsers(client, params.userId).then((r) => { if (live && r[0]) { setUser([r[0]]); void loadUser(r[0]); } }, (e) => live && setError(e));
    return () => { live = false; };
  }, [client, params?.userId, loadUser]);

  if (!client || !env) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;

  const open = (u: UserRef) => { const p: Principal = { kind: 'user', id: u.id, name: u.name, detail: u.email, businessUnitName: u.businessUnit, disabled: u.disabled }; setUser([p]); setView('user'); void loadUser(p); };

  const t = q.trim().toLowerCase();
  const tables = (access?.tables ?? []).filter((r) => !t || r.table.includes(t) || r.displayName.toLowerCase().includes(t));
  const exportTables = () => matrixToRecords(tables.map((r) => ({ label: r.table, perms: r.perms, extra: { 'Display name': r.displayName } })), 'Table');

  const roleNames = idx ? Array.from(new Set(Array.from(idx.roles.values()).map((r) => r.name))).sort() : [];
  const ut = uq.trim().toLowerCase();
  const people = idx ? Array.from(idx.users.values()).map((u) => ({ u, grants: grantsOfUser(idx, u.id) }))
    .filter(({ u, grants }) => (!ut || u.name.toLowerCase().includes(ut) || (u.email ?? '').toLowerCase().includes(ut)) && (!roleFilter || grants.some((g) => g.role.name === roleFilter))) : [];
  const exportPeople = () => people.map(({ u, grants }) => ({
    User: u.name, Email: u.email ?? '', 'Business unit': u.businessUnit ?? '', Disabled: u.disabled ? 'yes' : 'no',
    'Direct roles': grants.filter((g) => g.via === 'direct').map((g) => g.role.name).join('; '),
    'Roles through teams': grants.filter((g) => g.via !== 'direct').map((g) => `${g.role.name} (team ${(g.via as { team: { name: string } }).team.name})`).join('; '),
  }));

  const body = (
    <div className="flex min-h-0 flex-1 flex-col">
      <Tabs panelId="user-security" value={view} onChange={(v) => { setView(v); setError(null); if (v === 'all' && !idx && !busy) void loadAll(includeDisabled); }} className="px-3"
        items={[{ value: 'user', label: 'One user' }, { value: 'all', label: 'All users and their roles', count: idx?.users.size }]} />
      <div className="contents" {...tabPanel('user-security', view)}>
      {view === 'user' ? (
        <>
          <div className="border-b border-border px-4 py-2"><PrincipalPicker client={client} kind="user" multi={false} label="User" value={user} onChange={(v) => { setUser(v); if (v[0]) void loadUser(v[0]); else setAccess(null); }} /></div>
          <div className="min-h-0 flex-1 overflow-auto">
            {busy ? <LoadingState label={busy} /> : error ? <div className="p-3"><ErrorState error={error} /></div> : !access ? (
              <EmptyState title="Choose a user" message="See every security role they hold — directly and through teams — and the table permissions those roles add up to." icon={<Users className="size-8" />} />
            ) : (
              <>
                <RolesPanel grants={access.grants} />
                <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
                  <SearchInput value={q} onChange={setQ} placeholder="Filter tables" className="w-56" />
                  <span className="ml-auto flex items-center gap-1">
                    <span className="text-xs text-muted-foreground">{tables.length} of {access.tables.length} table(s)</span>
                    <Button size="sm" variant="outline" disabled={!tables.length} onClick={() => ExportService.csv(`${user[0]?.name ?? 'user'}-table-permissions`, exportTables())}><Download /> CSV</Button>
                    <Button size="sm" variant="outline" disabled={!tables.length} onClick={() => ExportService.json(`${user[0]?.name ?? 'user'}-table-permissions`, exportTables())}><Download /> JSON</Button>
                  </span>
                </div>
                <table className="w-full text-[12px]">
                  <thead className="sticky top-0 z-10 bg-panel text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="px-3 py-1.5 text-left font-medium">Table</th><VerbHeaders /></tr></thead>
                  <tbody>
                    <Capped items={tables} colSpan={9}>{(r) => (
                      <tr key={r.table} className="border-b border-border/50 hover:bg-muted/30" title={Object.entries(r.grantedBy).map(([v, n]) => `${v}: ${n!.join(', ')}`).join('\n')}>
                        <td className="px-3 py-1"><button className="font-medium text-primary hover:underline" title="Show every user and role with access to this table" onClick={() => openTool?.('table-user-access', { entity: r.table })}>{r.displayName}</button><div className="font-mono text-[12px] text-muted-foreground">{r.table}</div></td>
                        <VerbCells perms={r.perms} />
                      </tr>
                    )}</Capped>
                    {!tables.length && <tr><td colSpan={9} className="p-6 text-center text-muted-foreground">{access.tables.length ? 'No table matches the filter.' : 'These roles grant no table privileges.'}</td></tr>}
                  </tbody>
                </table>
              </>
            )}
          </div>
          {access && <div className="space-y-1 border-t border-border px-4 py-1.5"><DepthLegend /><div className="text-[12px] text-muted-foreground">Per privilege the highest access level of all the user’s roles wins. Hover a row to see which roles give it.</div></div>}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
            <SearchInput value={uq} onChange={setUq} placeholder="Filter by name or e-mail" className="w-60" />
            <Select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className="w-64" aria-label="Security role filter"><option value="">Any security role</option>{roleNames.map((n) => <option key={n} value={n}>{n}</option>)}</Select>
            <Checkbox checked={includeDisabled} onChange={(v) => { setIncludeDisabled(v); void loadAll(v); }} label="Include disabled users" />
            <span className="ml-auto flex items-center gap-1">
              <span className="text-xs text-muted-foreground">{people.length} of {idx?.users.size ?? 0} user(s)</span>
              <Button size="sm" variant="outline" disabled={!people.length} onClick={() => ExportService.csv('users-and-roles', exportPeople())}><Download /> CSV</Button>
              <Button size="sm" variant="outline" disabled={!people.length} onClick={() => ExportService.json('users-and-roles', exportPeople())}><Download /> JSON</Button>
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {busy ? <LoadingState label={busy} /> : error ? <div className="p-3"><ErrorState error={error} onRetry={() => void loadAll(includeDisabled)} /></div> : !idx ? (
              <div className="p-6 text-center"><Button onClick={() => void loadAll(includeDisabled)}>{busy ? <Loader2 className="animate-spin" /> : <Users />} Load all users</Button></div>
            ) : (
              <table className="w-full text-[12px]">
                <thead className="sticky top-0 z-10 bg-panel text-left text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="px-3 py-1.5 font-medium">User</th><th scope="col" className="px-2 py-1.5 font-medium">Business unit</th><th scope="col" className="px-2 py-1.5 font-medium">Security roles</th></tr></thead>
                <tbody>
                  {people.slice(0, 1500).map(({ u, grants }) => (
                    <tr key={u.id} className="border-b border-border/50 align-top hover:bg-muted/30">
                      <td className="px-3 py-1"><button className="font-medium text-primary hover:underline" title="Show this user’s table permissions" onClick={() => open(u)}>{u.name}</button>{u.disabled && <Badge variant="destructive" className="ml-1">Disabled</Badge>}<div className="text-[12px] text-muted-foreground">{u.email}</div></td>
                      <td className="px-2 py-1 text-muted-foreground">{u.businessUnit ?? '—'}</td>
                      <td className="px-2 py-1"><div className="flex flex-wrap gap-1">{grants.map((g, i) => <RoleBadge key={`${g.role.roleid}${i}`} g={g} />)}{!grants.length && <span className="text-muted-foreground">none</span>}</div></td>
                    </tr>
                  ))}
                  {!people.length && <tr><td colSpan={3} className="p-6 text-center text-muted-foreground">No user matches the filter.</td></tr>}
                </tbody>
              </table>
            )}
            {people.length > 1500 && <div className="p-3 text-center text-xs text-muted-foreground">Showing the first 1500 of {people.length}. Narrow the filter, or export to get all of them.</div>}
          </div>
          {idx && <div className="border-t border-border px-4 py-1.5 text-[12px] text-muted-foreground">Grey badges are roles a user holds directly; outlined badges come from a team. Non-interactive (application) users are left out.</div>}
        </>
      )}
      </div>
    </div>
  );
  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Users className="size-5" />} title="User Security Explorer" subtitle="The security roles of a user or of everybody, and the table permissions those roles add up to." />
      {body}
    </div>
  );
}
