import * as React from 'react';
import { Download, Loader2, ShieldQuestion, Table2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { SecurityRoleService, matrixToRecords, DEPTH_LABEL, PRIV_VERBS, type RoleInfo, type RoleMatrix } from '../../../shared/services/security/SecurityRoleService';
import { orderKeys } from '../../../shared/utils/csv';
import { ExportService } from '../../../shared/services/ExportService';
import { Badge, Button, Checkbox, Tabs, tabPanel } from '../../components/ui/primitives';
import { Capped, EmptyState, ErrorState, LoadingState, PanelHeader, SearchInput } from '../../components/common';
import { DepthCell, DepthLegend, RolePicker, VerbCells, VerbHeaders } from './shared';

type View = 'tables' | 'others';

export default function RoleTables({ params, openTool, compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const [role, setRole] = React.useState<RoleInfo[]>([]);
  const [matrix, setMatrix] = React.useState<RoleMatrix | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [view, setView] = React.useState<View>('tables');
  const [q, setQ] = React.useState('');
  const [customOnly, setCustomOnly] = React.useState(false);
  const [fullOnly, setFullOnly] = React.useState(false);

  const load = React.useCallback(async (r: RoleInfo) => {
    if (!client) return;
    setBusy(true);
    setError(null);
    setMatrix(null);
    try {
      setMatrix(await SecurityRoleService.roleMatrix(client, r));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }, [client]);

  // Opened from another tool with ?roleId=…
  React.useEffect(() => {
    if (!client || !params?.roleId) return;
    let live = true;
    SecurityRoleService.getRole(client, params.roleId).then((r) => { if (live) { setRole([r]); void load(r); } }, (e) => { if (live) setError(e); });
    return () => { live = false; };
  }, [client, params?.roleId, load]);

  if (!client || !env) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;

  const t = q.trim().toLowerCase();
  const tables = (matrix?.tables ?? []).filter((r) => {
    if (customOnly && !r.custom) return false;
    if (fullOnly && !PRIV_VERBS.every((v) => r.perms[v] === 'Global')) return false;
    return !t || r.table.includes(t) || r.displayName.toLowerCase().includes(t);
  });
  const others = (matrix?.others ?? []).filter((p) => !t || p.name.toLowerCase().includes(t));

  const exportTables = () => matrixToRecords(tables.map((r) => ({ label: r.table, perms: r.perms, extra: { 'Display name': r.displayName, Custom: r.custom ? 'yes' : 'no' } })), 'Table').map((r) => orderKeys(r, ['Display name', 'Table']));

  const body = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 border-b border-border px-4 py-2">
        <RolePicker client={client} value={role} multi={false} label="Security role" onChange={(v) => { setRole(v); if (v[0]) void load(v[0]); else setMatrix(null); }} />
      </div>
      {matrix && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
          <Tabs panelId="role-tables" value={view} onChange={(v) => setView(v as View)} className="border-0" items={[{ value: 'tables', label: 'Tables', count: matrix.tables.length }, { value: 'others', label: 'Other privileges', count: matrix.others.length }]} />
          <SearchInput value={q} onChange={setQ} placeholder={view === 'tables' ? 'Filter tables' : 'Filter privileges'} className="w-56" />
          {view === 'tables' && (
            <>
              <Checkbox checked={customOnly} onChange={setCustomOnly} label="Custom tables only" />
              <Checkbox checked={fullOnly} onChange={setFullOnly} label="Full access (Organization on all 8)" />
            </>
          )}
          <span className="ml-auto flex items-center gap-1">
            <span className="text-xs text-muted-foreground">{view === 'tables' ? `${tables.length} of ${matrix.tables.length} table(s)` : `${others.length} privilege(s)`} · {matrix.totalPrivileges} privileges in total</span>
            <Button size="sm" variant="outline" disabled={view !== 'tables' || !tables.length} onClick={() => ExportService.csv(`${matrix.role.name}-tables`, exportTables())}><Download /> CSV</Button>
            <Button size="sm" variant="outline" disabled={view !== 'tables' || !tables.length} onClick={() => ExportService.json(`${matrix.role.name}-tables`, exportTables())}><Download /> JSON</Button>
          </span>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto" {...tabPanel('role-tables', view)}>
        {busy ? <LoadingState label="Reading role privileges…" /> : error ? <div className="p-3"><ErrorState error={error} /></div> : !matrix ? (
          <EmptyState title="Choose a security role" message="See every table it has permissions on, and at which access level." icon={<ShieldQuestion className="size-8" />} />
        ) : view === 'tables' ? (
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 z-10 bg-panel text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="px-3 py-1.5 text-left font-medium">Table</th><VerbHeaders /></tr></thead>
            <tbody>
              <Capped items={tables} colSpan={9}>{(r) => (
                <tr key={r.table} className="border-b border-border/50 hover:bg-muted/30">
                  <td className="px-3 py-1">
                    <button className="font-medium text-primary hover:underline" title="Show every role with permissions on this table" onClick={() => openTool?.('table-role-permissions', { entity: r.table })}>{r.displayName}</button>
                    <div className="font-mono text-[12px] text-muted-foreground">{r.table}{r.custom && <Badge variant="outline" className="ml-1">custom</Badge>}</div>
                  </td>
                  <VerbCells perms={r.perms} />
                </tr>
              )}</Capped>
              {!tables.length && <tr><td colSpan={9} className="p-6 text-center text-muted-foreground"><Table2 className="mx-auto mb-1 size-5" />{matrix.tables.length ? 'No table matches the filter.' : 'This role grants no table privileges.'}</td></tr>}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 bg-panel text-left text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="px-3 py-1.5 font-medium">Privilege</th><th scope="col" className="px-2 py-1.5 font-medium">Access level</th></tr></thead>
            <tbody>
              {others.map((p) => <tr key={p.privilegeId} className="border-b border-border/50"><td className="px-3 py-1 font-mono">{p.name}</td><td className="px-2 py-1"><DepthCell depth={p.depth} /> <span className="text-muted-foreground">{DEPTH_LABEL[p.depth]}</span></td></tr>)}
              {!others.length && <tr><td colSpan={2} className="p-6 text-center text-muted-foreground">No other privileges.</td></tr>}
            </tbody>
          </table>
        )}
      </div>
      {matrix && <div className="border-t border-border px-4 py-1.5"><DepthLegend /></div>}
    </div>
  );
  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<ShieldQuestion className="size-5" />} title="Role Tables" subtitle="Every table a security role has permissions on — with the access level of each privilege — plus its non-table privileges." actions={busy ? <Loader2 className="size-4 animate-spin" /> : undefined} />
      {body}
    </div>
  );
}
