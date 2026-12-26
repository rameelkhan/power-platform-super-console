import * as React from 'react';
import { Download, UserCog } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { PortalSecurityService, describeLogic, implicitRoleIds, permissionsForRoles, type PagesContact, type WebRole } from '../../../shared/services/portal/PortalSecurityService';
import { ExportService } from '../../../shared/services/ExportService';
import { Badge, Button, Select, Tabs, tabPanel } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, PanelHeader, SearchInput } from '../../components/common';
import { PageVerbCells, PageVerbHeaders, ScopeBadge, permissionRecord, usePagesSecurity } from './shared';

type View = 'one' | 'all';
interface Held { direct: WebRole[]; viaAccount: { account: string; role: WebRole }[] }

export default function PagesContactAccess({ params, openTool, compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const { bar, gate, sec, busy, error, siteKey, reload } = usePagesSecurity(client, params?.site);
  const [view, setView] = React.useState<View>('one');
  const [term, setTerm] = React.useState('');
  const [found, setFound] = React.useState<PagesContact[] | null>(null);
  const [contact, setContact] = React.useState<PagesContact | null>(null);
  const [held, setHeld] = React.useState<Held | null>(null);
  const [cBusy, setCBusy] = React.useState('');
  const [cError, setCError] = React.useState<unknown>(null);
  const [all, setAll] = React.useState<{ contact: PagesContact; roles: WebRole[] }[] | null>(null);
  const [roleFilter, setRoleFilter] = React.useState('');
  const [who, setWho] = React.useState<'signed' | 'anonymous'>('signed');
  const [q, setQ] = React.useState('');

  const search = async () => {
    if (!client) return;
    setCBusy('Searching…'); setCError(null);
    try { setFound(await PortalSecurityService.searchContacts(client, term)); } catch (e) { setCError(e); } finally { setCBusy(''); }
  };
  const pick = React.useCallback(async (c: PagesContact) => {
    if (!client || !sec) return;
    setContact(c); setHeld(null); setCBusy('Reading web roles…'); setCError(null);
    try { setHeld(await PortalSecurityService.contactRoles(client, sec, c.id)); } catch (e) { setCError(e); } finally { setCBusy(''); }
  }, [client, sec]);
  const loadAll = async () => {
    if (!client || !sec) return;
    setCBusy('Starting…'); setCError(null); setAll(null);
    try { setAll(await PortalSecurityService.contactsByRole(client, sec, setCBusy)); } catch (e) { setCError(e); } finally { setCBusy(''); }
  };

  React.useEffect(() => { setHeld(null); setContact(null); setAll(null); }, [sec]);
  React.useEffect(() => {
    if (!client || !sec || !params?.contactId || contact) return;
    client.get<any>(`contacts(${params.contactId})?$select=contactid,fullname,emailaddress1`, { identity: 'authenticated' })
      .then((x) => void pick({ id: String(x.contactid).toLowerCase(), name: x.fullname ?? '(no name)', email: x.emailaddress1 }), setCError);
  }, [client, sec, params?.contactId, contact, pick]);

  if (!client || !env) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;

  const byId = new Map((sec?.permissions ?? []).map((p) => [p.id, p]));
  const implicit = sec ? sec.roles.filter((r) => implicitRoleIds(sec, true).includes(r.id)) : [];
  const roleIds = held ? Array.from(new Set([...held.direct.map((r) => r.id), ...held.viaAccount.map((x) => x.role.id), ...implicit.map((r) => r.id)])) : [];
  // Roles flagged "Authenticated Users" / "Anonymous Users" on the web role itself are read from that flag.
  const anonymous = sec ? sec.roles.filter((r) => implicitRoleIds(sec, false).includes(r.id)) : [];
  const perms = sec && held ? permissionsForRoles(sec, who === 'anonymous' ? anonymous.map((r) => r.id) : roleIds) : [];
  const records = () => perms.map(({ permission: p, via }) => permissionRecord(p, { Contact: contact?.name ?? '', 'Through web roles': via.map((r) => r.name).join('; ') }, describeLogic(p, byId)));

  const f = q.trim().toLowerCase();
  const people = (all ?? []).filter((e) => (!f || e.contact.name.toLowerCase().includes(f) || (e.contact.email ?? '').toLowerCase().includes(f)) && (!roleFilter || e.roles.some((r) => r.id === roleFilter)));
  const peopleRecords = () => people.map((e) => ({ Contact: e.contact.name, Email: e.contact.email ?? '', 'Web roles': e.roles.map((r) => r.name).join('; ') }));

  const body = (
    <div className="flex min-h-0 flex-1 flex-col">
      {bar}
      {gate}
      {sec && (
        <>
          <Tabs panelId="pages-contacts" value={view} onChange={setView} className="px-3" items={[{ value: 'one', label: 'One contact' }, { value: 'all', label: 'All contacts with web roles', count: all?.length }]} />
          <div className="contents" {...tabPanel('pages-contacts', view)}>
          {view === 'one' ? (
            <>
              <div className="space-y-1 border-b border-border px-4 py-2">
                <div className="flex items-center gap-2">
                  <SearchInput value={term} onChange={setTerm} placeholder="Search contacts by name or e-mail…" className="w-72" onEnter={() => void search()} />
                  <Button size="sm" onClick={() => void search()} disabled={!!cBusy}>Search</Button>
                  {contact && <Badge variant="outline">{contact.name}</Badge>}
                </div>
                {found && (
                  <div className="max-h-40 overflow-auto rounded-md border border-border">
                    {found.map((c) => <button key={c.id} className="flex w-full items-center gap-2 border-b border-border/50 px-2 py-1 text-left text-[13px] last:border-0 hover:bg-secondary" onClick={() => { setFound(null); void pick(c); }}><span className="font-medium">{c.name}</span><span className="text-xs text-muted-foreground">{c.email}</span></button>)}
                    {!found.length && <div className="p-2 text-xs text-muted-foreground">No matching contact.</div>}
                  </div>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-auto">
                {busy ? <LoadingState label={busy} /> : error ? <div className="p-3"><ErrorState error={error} onRetry={reload} /></div> : cBusy ? <LoadingState label={cBusy} /> : cError ? <div className="p-3"><ErrorState error={cError} /></div> : !held ? (
                  <EmptyState title="Choose a contact" message="See the web roles they hold — directly, through their account, and automatically — and the table permissions those roles add up to." icon={<UserCog className="size-8" />} />
                ) : (
                  <>
                    <div className="space-y-1 border-b border-border px-4 py-2">
                      <div className="text-xs font-medium text-muted-foreground">Web roles</div>
                      <div className="flex flex-wrap gap-1">
                        {held.direct.map((r) => <Badge key={r.id} variant="secondary" title="Assigned to the contact">{r.name}</Badge>)}
                        {held.viaAccount.map((x) => <Badge key={x.role.id} variant="outline" title={`Assigned to the contact’s account ${x.account}`}>{x.role.name} · account {x.account}</Badge>)}
                        {implicit.map((r) => <Badge key={r.id} variant="outline" title="Every signed-in visitor gets this role">{r.name} · automatic</Badge>)}
                        {!roleIds.length && <span className="text-xs text-muted-foreground">No web role.</span>}
                      </div>
                      <div className="pt-1 text-[12px] text-muted-foreground">
                        Read from the web role flags: <b>Authenticated Users</b> role → {implicit.length ? implicit.map((r) => r.name).join(', ') : 'none flagged'} · <b>Anonymous Users</b> role → {anonymous.length ? anonymous.map((r) => r.name).join(', ') : 'none flagged'}.
                      </div>
                    </div>
                    <div className="flex items-center gap-1 border-b border-border px-4 py-2">
                      <Tabs value={who} onChange={setWho} className="border-0" items={[{ value: 'signed', label: 'Signed in as this contact' }, { value: 'anonymous', label: 'Anonymous visitor', count: anonymous.length ? permissionsForRoles(sec, anonymous.map((r) => r.id)).length : 0 }]} />
                      <span className="text-xs text-muted-foreground">{perms.length} table permission(s){who === 'anonymous' ? ' for visitors who are not signed in' : ''}</span>
                      <span className="ml-auto flex gap-1">
                        <Button size="sm" variant="outline" disabled={!perms.length} onClick={() => ExportService.csv(`${contact?.name ?? 'contact'}-table-permissions`, records())}><Download /> CSV</Button>
                        <Button size="sm" variant="outline" disabled={!perms.length} onClick={() => ExportService.json(`${contact?.name ?? 'contact'}-table-permissions`, records())}><Download /> JSON</Button>
                      </span>
                    </div>
                    <table className="w-full text-[12px]">
                      <thead className="sticky top-0 z-10 bg-panel text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="px-3 py-1.5 text-left font-medium">Table</th><th scope="col" className="px-2 py-1.5 text-left font-medium">Table permission</th><th scope="col" className="px-2 py-1.5 text-left font-medium">Through</th><th scope="col" className="px-2 py-1.5 text-left font-medium">Scope &amp; logic</th><PageVerbHeaders /></tr></thead>
                      <tbody>
                        {perms.map(({ permission: p, via }) => (
                          <tr key={p.id} className="border-b border-border/50 align-top hover:bg-muted/30">
                            <td className="px-3 py-1"><button className="font-mono font-medium text-primary hover:underline" onClick={() => openTool?.('pp-table-permissions', { entity: p.table, site: siteKey })}>{p.table}</button></td>
                            <td className="px-2 py-1">{p.name}</td>
                            <td className="px-2 py-1"><div className="flex flex-wrap gap-1">{via.map((r) => <Badge key={r.id} variant="outline">{r.name}</Badge>)}</div></td>
                            <td className="px-2 py-1"><ScopeBadge p={p} /> <span className="text-muted-foreground">{describeLogic(p, byId).replace(/^[A-Za-z]+( · )?/, '')}</span></td>
                            <PageVerbCells p={p} />
                          </tr>
                        ))}
                        {!perms.length && <tr><td colSpan={10} className="p-6 text-center text-muted-foreground">No table permission applies.</td></tr>}
                      </tbody>
                    </table>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
                <Button size="sm" onClick={() => void loadAll()} disabled={!!cBusy}>{all ? 'Reload' : 'Load all contacts'}</Button>
                {all && (
                  <>
                    <SearchInput value={q} onChange={setQ} placeholder="Filter by name or e-mail" className="w-60" />
                    <Select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className="w-64" aria-label="Web role filter"><option value="">Any web role</option>{sec.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
                    <span className="ml-auto flex items-center gap-1">
                      <span className="text-xs text-muted-foreground">{people.length} of {all.length} contact(s)</span>
                      <Button size="sm" variant="outline" disabled={!people.length} onClick={() => ExportService.csv('contacts-web-roles', peopleRecords())}><Download /> CSV</Button>
                      <Button size="sm" variant="outline" disabled={!people.length} onClick={() => ExportService.json('contacts-web-roles', peopleRecords())}><Download /> JSON</Button>
                    </span>
                  </>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-auto">
                {cBusy ? <LoadingState label={cBusy} /> : cError ? <div className="p-3"><ErrorState error={cError} /></div> : !all ? (
                  <EmptyState title="Every contact with a web role" message="Reads the contacts of each web role of the site. Roles given through an account, and the automatic authenticated / anonymous roles, are not listed." icon={<UserCog className="size-8" />} />
                ) : (
                  <table className="w-full text-[12px]">
                    <thead className="sticky top-0 bg-panel text-left text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="px-3 py-1.5 font-medium">Contact</th><th scope="col" className="px-2 py-1.5 font-medium">Web roles</th></tr></thead>
                    <tbody>
                      {people.slice(0, 1500).map((e) => (
                        <tr key={e.contact.id} className="border-b border-border/50 align-top hover:bg-muted/30">
                          <td className="px-3 py-1"><button className="font-medium text-primary hover:underline" title="Show this contact’s table permissions" onClick={() => { setView('one'); void pick(e.contact); }}>{e.contact.name}</button><div className="text-[12px] text-muted-foreground">{e.contact.email}</div></td>
                          <td className="px-2 py-1"><div className="flex flex-wrap gap-1">{e.roles.map((r) => <Badge key={r.id} variant="secondary">{r.name}</Badge>)}</div></td>
                        </tr>
                      ))}
                      {!people.length && <tr><td colSpan={2} className="p-6 text-center text-muted-foreground">No contact matches.</td></tr>}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}
          </div>
        </>
      )}
    </div>
  );
  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<UserCog className="size-5" />} title="Contact Web Roles & Access" subtitle="Power Pages: the web roles of a site visitor and the table permissions they add up to — or every contact with its roles." />
      {body}
    </div>
  );
}
