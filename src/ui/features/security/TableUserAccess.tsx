import * as React from 'react';
import { Download, Loader2, Play, UserSearch } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { matrixToRecords, DEPTH_LABEL, PRIV_VERBS, type Depth, type PrivVerb } from '../../../shared/services/security/SecurityRoleService';
import { UserSecurityService, type TableUserRow } from '../../../shared/services/security/UserSecurityService';
import { ExportService } from '../../../shared/services/ExportService';
import { Badge, Button, Checkbox, Select } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, PanelHeader, SearchInput } from '../../components/common';
import { EntityPicker } from '../../components/EnvironmentWidgets';
import { DepthLegend, VerbCells, VerbHeaders } from './shared';

const RANK: Record<Depth, number> = { None: 0, Basic: 1, Local: 2, Deep: 3, Global: 4 };

export default function TableUserAccess({ params, openTool, compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const [entity, setEntity] = React.useState(params?.entity ?? '');
  const [loaded, setLoaded] = React.useState('');
  const [rows, setRows] = React.useState<TableUserRow[] | null>(null);
  const [roleCount, setRoleCount] = React.useState(0);
  const [busy, setBusy] = React.useState('');
  const [error, setError] = React.useState<unknown>(null);
  const [includeDisabled, setIncludeDisabled] = React.useState(false);
  const [q, setQ] = React.useState('');
  const [verb, setVerb] = React.useState<PrivVerb | ''>('');
  const [minDepth, setMinDepth] = React.useState<Depth>('Basic');

  const load = React.useCallback(async (table: string, disabled = includeDisabled) => {
    if (!client || !table) return;
    setError(null); setRows(null); setBusy('Starting…');
    try {
      const r = await UserSecurityService.tableUsers(client, table, { includeDisabled: disabled }, setBusy);
      setRows(r.users); setRoleCount(r.roles.length); setLoaded(table);
    } catch (e) { setError(e); } finally { setBusy(''); }
  }, [client, includeDisabled]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  React.useEffect(() => { if (params?.entity && client) void load(params.entity); }, [client, params?.entity]);

  if (!client || !env) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;

  const t = q.trim().toLowerCase();
  const shown = (rows ?? []).filter((r) => {
    if (t && !r.user.name.toLowerCase().includes(t) && !(r.user.email ?? '').toLowerCase().includes(t) && !r.sources.some((s) => s.toLowerCase().includes(t))) return false;
    if (verb && RANK[r.perms[verb] ?? 'None'] < RANK[minDepth]) return false;
    return true;
  });
  const exportRows = () => matrixToRecords(shown.map((r) => ({ label: r.user.name, perms: r.perms, extra: { Email: r.user.email ?? '', 'Business unit': r.user.businessUnit ?? '', 'Through roles': r.sources.join('; ') } })), 'User');

  const body = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <div className="w-64"><EntityPicker value={entity} onChange={setEntity} placeholder="Table (logical name)…" /></div>
        <Checkbox checked={includeDisabled} onChange={setIncludeDisabled} label="Include disabled users" />
        <Button onClick={() => void load(entity)} disabled={!entity || !!busy}>{busy ? <Loader2 className="animate-spin" /> : <Play />} Find users</Button>
        {busy && <span className="text-xs text-muted-foreground">{busy}</span>}
      </div>
      {rows && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
          <SearchInput value={q} onChange={setQ} placeholder="Filter by user, e-mail or role" className="w-60" />
          <Select value={verb} onChange={(e) => setVerb(e.target.value as PrivVerb | '')} className="w-36" aria-label="Privilege filter"><option value="">Any privilege</option>{PRIV_VERBS.map((v) => <option key={v} value={v}>{v}</option>)}</Select>
          {verb && <Select value={minDepth} onChange={(e) => setMinDepth(e.target.value as Depth)} className="w-44" aria-label="Minimum access level">{(['Basic', 'Local', 'Deep', 'Global'] as Depth[]).map((d) => <option key={d} value={d}>at least {DEPTH_LABEL[d]}</option>)}</Select>}
          <span className="ml-auto flex items-center gap-1">
            <span className="text-xs text-muted-foreground">{shown.length} of {rows.length} user(s) · {roleCount} role(s)</span>
            <Button size="sm" variant="outline" disabled={!shown.length} onClick={() => ExportService.csv(`${loaded}-users-with-access`, exportRows())}><Download /> CSV</Button>
            <Button size="sm" variant="outline" disabled={!shown.length} onClick={() => ExportService.json(`${loaded}-users-with-access`, exportRows())}><Download /> JSON</Button>
          </span>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {busy && !rows ? <LoadingState label={busy} /> : error ? <div className="p-3"><ErrorState error={error} onRetry={() => void load(entity)} /></div> : !rows ? (
          <EmptyState title="Choose a table" message="See every user who can reach it — through a role or a team — and the privilege and access level they end up with." icon={<UserSearch className="size-8" />} />
        ) : (
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 z-10 bg-panel text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="px-3 py-1.5 text-left font-medium">User</th><th scope="col" className="px-2 py-1.5 text-left font-medium">Through</th><VerbHeaders /></tr></thead>
            <tbody>
              {shown.slice(0, 1500).map((r) => (
                <tr key={r.user.id} className="border-b border-border/50 align-top hover:bg-muted/30">
                  <td className="px-3 py-1"><button className="font-medium text-primary hover:underline" title="Show this user’s roles and table permissions" onClick={() => openTool?.('user-security', { userId: r.user.id })}>{r.user.name}</button>{r.user.disabled && <Badge variant="destructive" className="ml-1">Disabled</Badge>}<div className="text-[12px] text-muted-foreground">{r.user.email}{r.user.businessUnit ? ` · ${r.user.businessUnit}` : ''}</div></td>
                  <td className="px-2 py-1"><div className="flex flex-wrap gap-1">{r.sources.map((s) => <Badge key={s} variant="outline">{s}</Badge>)}</div></td>
                  <VerbCells perms={r.perms} />
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={10} className="p-6 text-center text-muted-foreground">{rows.length ? 'No user matches the filter.' : `Nobody has a privilege on “${loaded}”.`}</td></tr>}
            </tbody>
          </table>
        )}
      </div>
      {rows && (
        <div className="space-y-1 border-t border-border px-4 py-1.5">
          <DepthLegend />
          <div className="text-[12px] text-muted-foreground">Users are matched to roles directly and through team membership; per privilege the highest level of all their roles is shown. Members of Entra group teams appear once they have signed in.</div>
        </div>
      )}
    </div>
  );
  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<UserSearch className="size-5" />} title="Users with Table Access" subtitle="Every user who can reach a table — directly or through a team — with the privileges and access levels they hold." />
      {body}
    </div>
  );
}
