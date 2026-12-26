import * as React from 'react';
import { Download, Loader2, Play, ShieldCheck } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { SecurityRoleService, matrixToRecords, DEPTH_LABEL, PRIV_VERBS, type Depth, type PrivVerb, type TableRoleRow } from '../../../shared/services/security/SecurityRoleService';
import { ExportService } from '../../../shared/services/ExportService';
import { Badge, Button, Checkbox, Select } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, PanelHeader, SearchInput } from '../../components/common';
import { EntityPicker } from '../../components/EnvironmentWidgets';
import { DepthLegend, VerbCells, VerbHeaders } from './shared';

const RANK: Record<Depth, number> = { None: 0, Basic: 1, Local: 2, Deep: 3, Global: 4 };

export default function TableRolePermissions({ params, openTool, compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const [entity, setEntity] = React.useState(params?.entity ?? '');
  const [loaded, setLoaded] = React.useState('');
  const [rows, setRows] = React.useState<TableRoleRow[] | null>(null);
  const [busy, setBusy] = React.useState('');
  const [error, setError] = React.useState<unknown>(null);
  const [method, setMethod] = React.useState('');
  const [q, setQ] = React.useState('');
  const [verb, setVerb] = React.useState<PrivVerb | ''>('');
  const [minDepth, setMinDepth] = React.useState<Depth>('Basic');
  const [hideManaged, setHideManaged] = React.useState(false);

  const load = React.useCallback(async (table: string) => {
    if (!client || !table) return;
    setError(null);
    setRows(null);
    setBusy('Starting…');
    try {
      const r = await SecurityRoleService.tableRoles(client, table, setBusy);
      setRows(r.rows);
      setMethod(r.method);
      setLoaded(table);
    } catch (e) {
      setError(e);
    } finally {
      setBusy('');
    }
  }, [client]);

  React.useEffect(() => {
    if (params?.entity && client) void load(params.entity);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, params?.entity]);

  if (!client || !env) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;

  const t = q.trim().toLowerCase();
  const shown = (rows ?? []).filter((r) => {
    if (t && !r.role.name.toLowerCase().includes(t) && !(r.role.businessUnitName ?? '').toLowerCase().includes(t)) return false;
    if (hideManaged && r.role.managed) return false;
    if (verb && RANK[r.perms[verb] ?? 'None'] < RANK[minDepth]) return false;
    return true;
  });

  const exportRows = () => matrixToRecords(shown.map((r) => ({ label: r.role.name, perms: r.perms, extra: { 'Security role id': r.role.roleid, 'Business unit': r.role.businessUnitName ?? '', Managed: r.role.managed ? 'yes' : 'no' } })), 'Security role');

  const body = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <div className="w-64"><EntityPicker value={entity} onChange={setEntity} placeholder="Table (logical name)…" /></div>
        <Button onClick={() => void load(entity)} disabled={!entity || !!busy}>{busy ? <Loader2 className="animate-spin" /> : <Play />} Find roles</Button>
        {busy && <span className="text-xs text-muted-foreground">{busy}</span>}
      </div>
      {rows && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
          <SearchInput value={q} onChange={setQ} placeholder="Filter by role or business unit" className="w-60" />
          <Select value={verb} onChange={(e) => setVerb(e.target.value as PrivVerb | '')} className="w-36" aria-label="Privilege filter"><option value="">Any privilege</option>{PRIV_VERBS.map((v) => <option key={v} value={v}>{v}</option>)}</Select>
          {verb && <Select value={minDepth} onChange={(e) => setMinDepth(e.target.value as Depth)} className="w-44" aria-label="Minimum access level">{(['Basic', 'Local', 'Deep', 'Global'] as Depth[]).map((d) => <option key={d} value={d}>at least {DEPTH_LABEL[d]}</option>)}</Select>}
          <Checkbox checked={hideManaged} onChange={setHideManaged} label="Hide managed roles" />
          <span className="ml-auto flex items-center gap-1">
            <span className="text-xs text-muted-foreground">{shown.length} of {rows.length} role(s)</span>
            <Button size="sm" variant="outline" disabled={!shown.length} onClick={() => ExportService.csv(`${loaded}-role-permissions`, exportRows())}><Download /> CSV</Button>
            <Button size="sm" variant="outline" disabled={!shown.length} onClick={() => ExportService.json(`${loaded}-role-permissions`, exportRows())}><Download /> JSON</Button>
          </span>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {busy && !rows ? <LoadingState label={busy} /> : error ? <div className="p-3"><ErrorState error={error} onRetry={() => void load(entity)} /></div> : !rows ? (
          <EmptyState title="Choose a table" message="See every security role that grants a privilege on it, and at which access level." icon={<ShieldCheck className="size-8" />} />
        ) : (
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 z-10 bg-panel text-muted-foreground">
              <tr className="border-b border-border"><th scope="col" className="px-3 py-1.5 text-left font-medium">Security role</th><th scope="col" className="px-2 py-1.5 text-left font-medium">Business unit</th><VerbHeaders /></tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.role.roleid} className="border-b border-border/50 hover:bg-muted/30">
                  <td className="px-3 py-1">
                    <button className="font-medium text-primary hover:underline" title="Show every table this role grants" onClick={() => openTool?.('role-tables', { roleId: r.role.roleid })}>{r.role.name}</button>
                    {r.role.managed && <Badge variant="secondary" className="ml-1">managed</Badge>}
                  </td>
                  <td className="px-2 py-1 text-muted-foreground">{r.role.businessUnitName ?? '—'}</td>
                  <VerbCells perms={r.perms} />
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={10} className="p-6 text-center text-muted-foreground">{rows.length ? 'No role matches the filter.' : `No security role grants any privilege on “${loaded}”.`}</td></tr>}
            </tbody>
          </table>
        )}
      </div>
      {rows && (
        <div className="space-y-1 border-t border-border px-4 py-1.5">
          <DepthLegend />
          <div className="text-[12px] text-muted-foreground">
            Roles are listed per business unit (each business unit has its own copy). {method === 'per-role-scan' ? 'This environment does not expose role privileges for a direct query, so every role was scanned individually.' : ''} Privileges on the table are read from the role privilege assignments; roles granted through a team are the same roles shown here.
          </div>
        </div>
      )}
    </div>
  );
  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<ShieldCheck className="size-5" />} title="Table Permissions by Role" subtitle="Every security role with a privilege on a table — Create, Read, Write, Delete, Append, Append To, Assign and Share, with the access level of each." />
      {body}
    </div>
  );
}
