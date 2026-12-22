import * as React from 'react';
import { Download, ShieldHalf } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { PortalSecurityService, describeLogic, permissionsForTable } from '../../../shared/services/portal/PortalSecurityService';
import { ExportService } from '../../../shared/services/ExportService';
import { Badge, Button } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, PanelHeader, SearchInput } from '../../components/common';
import { EntityPicker } from '../../components/EnvironmentWidgets';
import { PageVerbCells, PageVerbHeaders, ScopeBadge, permissionRecord, usePagesSecurity } from './shared';

export default function PagesTablePermissions({ params, openTool, compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const { bar, gate, sec, busy, error, reload } = usePagesSecurity(client);
  const [table, setTable] = React.useState(params?.entity ?? '');
  const [q, setQ] = React.useState('');

  if (!client || !env) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;

  const known = sec ? PortalSecurityService.tablesWithPermissions(sec) : [];
  const t = table.trim().toLowerCase();
  const all = sec && t ? permissionsForTable(sec, t) : [];
  const f = q.trim().toLowerCase();
  const shown = all.filter(({ permission: p, roles }) => !f || p.name.toLowerCase().includes(f) || roles.some((r) => r.name.toLowerCase().includes(f)));
  const byId = new Map((sec?.permissions ?? []).map((p) => [p.id, p]));
  const records = () => shown.flatMap(({ permission: p, roles }) => (roles.length ? roles : [undefined]).map((r) => permissionRecord(p, { 'Web role': r?.name ?? '(not assigned to any role)' }, describeLogic(p, byId))));

  const body = (
    <div className="flex min-h-0 flex-1 flex-col">
      {bar}
      {gate}
      {sec && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
          <div className="w-64"><EntityPicker value={table} onChange={setTable} placeholder="Table (logical name)…" /></div>
          <div className="flex flex-wrap gap-1">{known.slice(0, 12).map((k) => <button key={k} className="rounded border border-border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-secondary" onClick={() => setTable(k)}>{k}</button>)}{known.length > 12 && <span className="text-[11px] text-muted-foreground">+{known.length - 12} more tables have permissions</span>}</div>
          {t && (
            <>
              <SearchInput value={q} onChange={setQ} placeholder="Filter by permission or role" className="w-56" />
              <span className="ml-auto flex items-center gap-1">
                <span className="text-xs text-muted-foreground">{shown.length} permission(s)</span>
                <Button size="sm" variant="outline" disabled={!shown.length} onClick={() => ExportService.csv(`${t}-web-role-permissions`, records())}><Download /> CSV</Button>
                <Button size="sm" variant="outline" disabled={!shown.length} onClick={() => ExportService.json(`${t}-web-role-permissions`, records())}><Download /> JSON</Button>
              </span>
            </>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {busy ? <LoadingState label={busy} /> : error ? <div className="p-3"><ErrorState error={error} onRetry={reload} /></div> : !sec ? null : !t ? (
          <EmptyState title="Choose a table" message="See every table permission on it and which web roles carry it, with the scope and logic of each." icon={<ShieldHalf className="size-8" />} />
        ) : (
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 z-10 bg-panel text-muted-foreground"><tr className="border-b border-border"><th className="px-3 py-1.5 text-left font-medium">Table permission</th><th className="px-2 py-1.5 text-left font-medium">Web roles</th><th className="px-2 py-1.5 text-left font-medium">Scope &amp; logic</th><PageVerbHeaders /></tr></thead>
            <tbody>
              {shown.map(({ permission: p, roles }) => (
                <tr key={p.id} className="border-b border-border/50 align-top hover:bg-muted/30">
                  <td className="px-3 py-1"><div className="font-medium">{p.name}</div>{!p.active && <Badge variant="secondary">inactive</Badge>}</td>
                  <td className="px-2 py-1"><div className="flex flex-wrap gap-1">{roles.map((r) => <button key={r.id} onClick={() => openTool?.('pp-role-permissions', { roleId: r.id })} title="Show everything this web role may do"><Badge variant="outline" className="hover:bg-secondary">{r.name}{r.authenticated ? ' · authenticated' : r.anonymous ? ' · anonymous' : ''}</Badge></button>)}{!roles.length && <span className="text-muted-foreground">not assigned to any role</span>}</div></td>
                  <td className="px-2 py-1"><ScopeBadge p={p} /> <span className="text-muted-foreground">{describeLogic(p, byId).replace(/^[A-Za-z]+( · )?/, '')}</span></td>
                  <PageVerbCells p={p} />
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={9} className="p-6 text-center text-muted-foreground">{all.length ? 'Nothing matches the filter.' : `No table permission exists for “${t}” on this site, so no web role can reach it.`}</td></tr>}
            </tbody>
          </table>
        )}
      </div>
      {sec && t && <div className="border-t border-border px-4 py-1.5 text-[11px] text-muted-foreground">A visitor gets the union of the permissions of all their web roles. Scope: Global = all records · Contact / Account = records related to the signed-in contact or its account · Parent = child records of a parent permission · Self = the contact’s own record.</div>}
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
