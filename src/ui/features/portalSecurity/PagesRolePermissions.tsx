import * as React from 'react';
import { Download, KeyRound } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { PortalSecurityService, describeLogic, permissionsForRoles, type PagesContact } from '../../../shared/services/portal/PortalSecurityService';
import { ExportService } from '../../../shared/services/ExportService';
import { Badge, Button, Select, Tabs, tabPanel } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, PanelHeader, SearchInput } from '../../components/common';
import { PageVerbCells, PageVerbHeaders, ScopeBadge, permissionRecord, usePagesSecurity } from './shared';

type View = 'permissions' | 'contacts';

export default function PagesRolePermissions({ params, openTool, compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const { bar, gate, sec, busy, error, siteKey, reload } = usePagesSecurity(client, params?.site);
  const [roleId, setRoleId] = React.useState(params?.roleId ?? '');
  const [view, setView] = React.useState<View>('permissions');
  const [q, setQ] = React.useState('');
  const [contacts, setContacts] = React.useState<PagesContact[] | null>(null);
  const [cBusy, setCBusy] = React.useState(false);
  const [cError, setCError] = React.useState<unknown>(null);

  React.useEffect(() => { setContacts(null); setCError(null); }, [roleId, sec]);
  React.useEffect(() => {
    if (view !== 'contacts' || !client || !sec || !roleId || contacts || cBusy || cError) return;
    setCBusy(true);
    PortalSecurityService.roleContacts(client, sec, roleId).then(setContacts, setCError).finally(() => setCBusy(false));
  }, [view, client, sec, roleId, contacts, cBusy, cError]);

  if (!client || !env) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;

  const role = sec?.roles.find((r) => r.id === roleId);
  const perms = sec && role ? permissionsForRoles(sec, [role.id]) : [];
  const byId = new Map((sec?.permissions ?? []).map((p) => [p.id, p]));
  const f = q.trim().toLowerCase();
  const shown = perms.filter(({ permission: p }) => !f || p.name.toLowerCase().includes(f) || p.table.includes(f));
  const shownContacts = (contacts ?? []).filter((c) => !f || c.name.toLowerCase().includes(f) || (c.email ?? '').toLowerCase().includes(f));
  const records = () => shown.map(({ permission: p }) => permissionRecord(p, { 'Web role': role!.name }, describeLogic(p, byId)));

  const body = (
    <div className="flex min-h-0 flex-1 flex-col">
      {bar}
      {gate}
      {sec && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
          <Select value={roleId} onChange={(e) => setRoleId(e.target.value)} className="w-72" aria-label="Web role"><option value="">Choose a web role…</option>{sec.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
          {role?.authenticated && <Badge variant="secondary" title="Every signed-in visitor gets this role">authenticated users</Badge>}
          {role?.anonymous && <Badge variant="secondary" title="Every anonymous visitor gets this role">anonymous users</Badge>}
          {role && (
            <>
              <Tabs panelId="pages-roles" value={view} onChange={(v) => { setView(v); setQ(''); }} className="border-0" items={[{ value: 'permissions', label: 'Table permissions', count: perms.length }, { value: 'contacts', label: 'Contacts', count: contacts?.length }]} />
              <SearchInput value={q} onChange={setQ} placeholder={view === 'permissions' ? 'Filter by permission or table' : 'Filter contacts'} className="w-56" />
              {view === 'permissions' && (
                <span className="ml-auto flex items-center gap-1">
                  <span className="text-xs text-muted-foreground">{shown.length} permission(s)</span>
                  <Button size="sm" variant="outline" disabled={!shown.length} onClick={() => ExportService.csv(`${role.name}-table-permissions`, records())}><Download /> CSV</Button>
                  <Button size="sm" variant="outline" disabled={!shown.length} onClick={() => ExportService.json(`${role.name}-table-permissions`, records())}><Download /> JSON</Button>
                </span>
              )}
            </>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto" {...tabPanel('pages-roles', view)}>
        {busy ? <LoadingState label={busy} /> : error ? <div className="p-3"><ErrorState error={error} onRetry={reload} /></div> : !sec ? null : !role ? (
          <EmptyState title="Choose a web role" message="See every table it has permissions on — with scope, privileges and logic — and the contacts that hold it." icon={<KeyRound className="size-8" />} />
        ) : view === 'permissions' ? (
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 z-10 bg-panel text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="px-3 py-1.5 text-left font-medium">Table</th><th scope="col" className="px-2 py-1.5 text-left font-medium">Table permission</th><th scope="col" className="px-2 py-1.5 text-left font-medium">Scope &amp; logic</th><PageVerbHeaders /></tr></thead>
            <tbody>
              {shown.map(({ permission: p }) => (
                <tr key={p.id} className="border-b border-border/50 align-top hover:bg-muted/30">
                  <td className="px-3 py-1"><button className="font-mono text-[12px] font-medium text-primary hover:underline" title="Show every web role with permissions on this table" onClick={() => openTool?.('pp-table-permissions', { entity: p.table, site: siteKey })}>{p.table || '—'}</button></td>
                  <td className="px-2 py-1">{p.name}{!p.active && <Badge variant="destructive" className="ml-1">Inactive</Badge>}</td>
                  <td className="px-2 py-1"><ScopeBadge p={p} /> <span className="text-muted-foreground">{describeLogic(p, byId).replace(/^[A-Za-z]+( · )?/, '')}</span></td>
                  <PageVerbCells p={p} />
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={9} className="p-6 text-center text-muted-foreground">{perms.length ? 'Nothing matches the filter.' : 'This web role has no table permission.'}</td></tr>}
            </tbody>
          </table>
        ) : cBusy ? <LoadingState label="Reading contacts…" /> : cError ? <div className="p-3"><ErrorState error={cError} /></div> : (
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 bg-panel text-left text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="px-3 py-1.5 font-medium">Contact</th><th scope="col" className="px-2 py-1.5 font-medium">E-mail</th></tr></thead>
            <tbody>
              {shownContacts.map((c) => <tr key={c.id} className="border-b border-border/50 hover:bg-muted/30"><td className="px-3 py-1"><button className="font-medium text-primary hover:underline" title="Show this contact’s web roles and access" onClick={() => openTool?.('pp-contact-access', { contactId: c.id, site: siteKey })}>{c.name}</button></td><td className="px-2 py-1 text-muted-foreground">{c.email ?? '—'}</td></tr>)}
              {!shownContacts.length && <tr><td colSpan={2} className="p-6 text-center text-muted-foreground">{role.authenticated || role.anonymous ? 'This role is given automatically, not assigned to contacts.' : 'No contact holds this role directly (contacts of an account that holds it are not listed).'}</td></tr>}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<KeyRound className="size-5" />} title="Web Role Permissions" subtitle="Power Pages: what a web role may do — every table permission it carries, with scope, privileges and logic — and who holds it." />
      {body}
    </div>
  );
}
