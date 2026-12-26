import * as React from 'react';
import { Download, ShieldHalf, Table2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { describeLogic, permissionsForTable, type PagesSecurity } from '../../../shared/services/portal/PortalSecurityService';
import { MetadataService } from '../../../shared/services/MetadataService';
import { ExportService } from '../../../shared/services/ExportService';
import { cn } from '../../lib/cn';
import { Badge, Button } from '../../components/ui/primitives';
import { CopyButton, EmptyState, ErrorState, LoadingState, PanelHeader, SearchInput } from '../../components/common';
import { PageVerbCells, PageVerbHeaders, ScopeBadge, permissionRecord, usePagesSecurity } from './shared';

interface TableStat { table: string; display: string; permissions: number; roles: number; scopes: string[] }

/** One entry per table that has at least one table permission, with counts. Pure. */
export function tableStats(sec: PagesSecurity, display: Map<string, string>): TableStat[] {
  const by = new Map<string, { perms: number; roles: Set<string>; scopes: Set<string> }>();
  for (const p of sec.permissions) {
    if (!p.table) continue;
    const e = by.get(p.table) ?? { perms: 0, roles: new Set<string>(), scopes: new Set<string>() };
    e.perms++;
    p.roleIds.forEach((r) => e.roles.add(r));
    if (p.scope !== 'Unknown') e.scopes.add(p.scope);
    by.set(p.table, e);
  }
  return Array.from(by, ([table, e]) => ({ table, display: display.get(table) ?? table, permissions: e.perms, roles: e.roles.size, scopes: Array.from(e.scopes) }))
    .sort((a, b) => a.display.localeCompare(b.display) || a.table.localeCompare(b.table));
}

export default function PagesTablePermissions({ params, openTool, compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const { bar, gate, sec, busy, error, siteKey, reload } = usePagesSecurity(client, params?.site);
  const entities = useAsync(client ? () => MetadataService.listEntities(client) : null, [client]);
  const [table, setTable] = React.useState((params?.entity ?? '').toLowerCase());
  const [tq, setTq] = React.useState('');
  const [q, setQ] = React.useState('');

  const display = React.useMemo(() => new Map((entities.data ?? []).map((e) => [e.LogicalName, e.DisplayName?.UserLocalizedLabel?.Label ?? e.LogicalName])), [entities.data]);
  const stats = React.useMemo(() => (sec ? tableStats(sec, display) : []), [sec, display]);

  if (!client || !env) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;

  const tf = tq.trim().toLowerCase();
  const listed = stats.filter((s) => !tf || s.table.includes(tf) || s.display.toLowerCase().includes(tf));
  const t = table;
  const all = sec && t ? permissionsForTable(sec, t) : [];
  const f = q.trim().toLowerCase();
  const shown = all.filter(({ permission: p, roles }) => !f || p.name.toLowerCase().includes(f) || roles.some((r) => r.name.toLowerCase().includes(f)));
  const byId = new Map((sec?.permissions ?? []).map((p) => [p.id, p]));
  const records = () => shown.flatMap(({ permission: p, roles }) => (roles.length ? roles : [undefined]).map((r) => permissionRecord(p, { 'Web role': r?.name ?? '(not assigned to any role)' }, describeLogic(p, byId))));
  const current = stats.find((s) => s.table === t);

  const body = (
    <div className="flex min-h-0 flex-1 flex-col">
      {bar}
      {gate}
      {busy ? <LoadingState label={busy} /> : error ? <div className="p-3"><ErrorState error={error} onRetry={reload} /></div> : !sec ? null : (
        <div className="flex min-h-0 flex-1">
          {/* Tables that have permissions */}
          <aside className="flex w-72 shrink-0 flex-col border-r border-border" aria-label="Tables with permissions">
            <div className="space-y-1.5 border-b border-border p-2">
              <div className="flex items-center justify-between px-1 text-xs font-medium text-muted-foreground"><span>Tables with permissions</span><span className="font-mono">{listed.length}{listed.length !== stats.length ? ` / ${stats.length}` : ''}</span></div>
              <SearchInput value={tq} onChange={setTq} placeholder="Search tables" />
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-1" role="listbox" aria-label="Tables">
              {listed.map((s) => (
                <button key={s.table} role="option" aria-selected={s.table === t} onClick={() => { setTable(s.table); setQ(''); }}
                  className={cn('flex w-full flex-col gap-1 rounded-md border px-2.5 py-2 text-left transition-colors', s.table === t ? 'border-primary/50 bg-secondary' : 'border-transparent hover:bg-secondary/60')}>
                  <div className="flex items-center gap-2"><Table2 className={cn('size-3.5 shrink-0', s.table === t ? 'text-primary' : 'text-muted-foreground')} /><span className="truncate text-[13px] font-medium">{s.display}</span></div>
                  <div className="truncate pl-5 font-mono text-[12px] text-muted-foreground">{s.table}</div>
                  <div className="flex flex-wrap items-center gap-1 pl-5 text-[12px] text-muted-foreground">
                    <span>{s.permissions} permission{s.permissions === 1 ? '' : 's'}</span><span aria-hidden>·</span><span>{s.roles} role{s.roles === 1 ? '' : 's'}</span>
                    {s.scopes.map((x) => <Badge key={x} variant="outline" className="px-1 py-0 text-[12px]">{x}</Badge>)}
                  </div>
                </button>
              ))}
              {!listed.length && <div className="p-4 text-center text-xs text-muted-foreground">{stats.length ? 'No table matches.' : 'This site has no table permission yet.'}</div>}
            </div>
          </aside>

          {/* Selected table */}
          <section className="flex min-w-0 flex-1 flex-col">
            {!t ? (
              <EmptyState title="Choose a table" message="Pick a table on the left to see its table permissions, the web roles that carry them, and the scope and logic of each." icon={<ShieldHalf className="size-8" />} />
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1 text-[14px] font-medium">{display.get(t) ?? t}<CopyButton value={t} label="logical name" /></div>
                    <div className="font-mono text-[12px] text-muted-foreground">{t}{current ? ` · ${current.permissions} permission(s) · ${current.roles} web role(s)` : ''}</div>
                  </div>
                  <SearchInput value={q} onChange={setQ} placeholder="Filter by permission or role" className="ml-4 w-56" />
                  <span className="ml-auto flex items-center gap-1">
                    <span className="text-xs text-muted-foreground">{shown.length} shown</span>
                    <Button size="sm" variant="outline" disabled={!shown.length} onClick={() => ExportService.csv(`${t}-web-role-permissions`, records())}><Download /> CSV</Button>
                    <Button size="sm" variant="outline" disabled={!shown.length} onClick={() => ExportService.json(`${t}-web-role-permissions`, records())}><Download /> JSON</Button>
                  </span>
                </div>
                <div className="min-h-0 flex-1 overflow-auto">
                  <table className="w-full text-[12px]">
                    <thead className="sticky top-0 z-10 bg-panel text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="px-3 py-1.5 text-left font-medium">Table permission</th><th scope="col" className="px-2 py-1.5 text-left font-medium">Web roles</th><th scope="col" className="px-2 py-1.5 text-left font-medium">Scope &amp; logic</th><PageVerbHeaders /></tr></thead>
                    <tbody>
                      {shown.map(({ permission: p, roles }) => (
                        <tr key={p.id} className="border-b border-border/50 align-top hover:bg-muted/30">
                          <td className="px-3 py-1.5"><div className="font-medium">{p.name}</div>{!p.active && <Badge variant="destructive">Inactive</Badge>}</td>
                          <td className="px-2 py-1.5"><div className="flex flex-wrap gap-1">{roles.map((r) => <button key={r.id} onClick={() => openTool?.('pp-role-permissions', { roleId: r.id, site: siteKey })} title="Show everything this web role may do"><Badge variant="outline" className="hover:bg-secondary">{r.name}{r.authenticated ? ' · authenticated' : r.anonymous ? ' · anonymous' : ''}</Badge></button>)}{!roles.length && <span className="text-muted-foreground">not assigned to any role</span>}</div></td>
                          <td className="px-2 py-1.5"><ScopeBadge p={p} /> <span className="text-muted-foreground">{describeLogic(p, byId).replace(/^[A-Za-z]+( · )?/, '')}</span></td>
                          <PageVerbCells p={p} />
                        </tr>
                      ))}
                      {!shown.length && <tr><td colSpan={9} className="p-6 text-center text-muted-foreground">{all.length ? 'Nothing matches the filter.' : `No table permission exists for “${t}” on this site, so no web role can reach it.`}</td></tr>}
                    </tbody>
                  </table>
                </div>
                <div className="border-t border-border px-4 py-1.5 text-[12px] text-muted-foreground">A visitor gets the union of the permissions of all their web roles. Scope: Global = all records · Contact / Account = records related to the signed-in contact or its account · Parent = child records of a parent permission · Self = the contact’s own record.</div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<ShieldHalf className="size-5" />} title="Table Permissions by Table" subtitle="Power Pages: which web roles have permissions on a table, with privileges, scope and logic." />
      {body}
    </div>
  );
}
