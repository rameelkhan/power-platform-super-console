import * as React from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import { PortalSecurityService, PAGE_VERBS, PAGE_VERB_LABEL, SCOPE_HELP, type PagesPermission, type PagesSecurity } from '../../../shared/services/portal/PortalSecurityService';
import { useAsync } from '../../hooks/useEnv';
import { Badge, Button, Select } from '../../components/ui/primitives';
import { EmptyState, ErrorState } from '../../components/common';

const KEY = (m: string, id: string) => `${m}|${id}`;

/** The site to select first: the preferred one (id or `model|id`) when the environment has it, else the first. */
export function pickSite<T extends { id: string }>(sites: T[], preferred?: string): T {
  const want = (preferred ?? '').split('|').pop()?.toLowerCase();
  return (want && sites.find((s) => s.id === want)) || sites[0];
}

/** Detect the Power Pages sites of the environment, let the user pick one and load its web roles and table permissions. */
/** `preferredSite` (a site id or `model|id`, e.g. from the tool that opened this one) is selected first when the environment has several sites. */
export function usePagesSecurity(client: DataverseClient | null, preferredSite?: string) {
  const sites = useAsync(client ? () => PortalSecurityService.sites(client) : null, [client]);
  const [key, setKey] = React.useState('');
  const [sec, setSec] = React.useState<PagesSecurity | null>(null);
  const [busy, setBusy] = React.useState('');
  const [error, setError] = React.useState<unknown>(null);

  React.useEffect(() => {
    if (key || !sites.data?.length) return;
    const hit = pickSite(sites.data, preferredSite);
    setKey(KEY(hit.model, hit.id));
  }, [sites.data, key, preferredSite]);

  const load = React.useCallback(async (k: string) => {
    if (!client || !k) return;
    const [model, id] = k.split('|');
    setBusy('Starting…'); setError(null); setSec(null);
    try { setSec(await PortalSecurityService.load(client, model as PagesSecurity['model'], id, setBusy)); } catch (e) { setError(e); } finally { setBusy(''); }
  }, [client]);

  React.useEffect(() => { if (key) void load(key); }, [key, load]);

  const bar = (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
      {sites.loading ? <span className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> Looking for Power Pages sites…</span>
        : sites.data?.length ? (
          <>
            <Select value={key} onChange={(e) => setKey(e.target.value)} className="w-96" aria-label="Power Pages site">
              {sites.data.map((s) => <option key={KEY(s.model, s.id)} value={KEY(s.model, s.id)}>{s.name} — {s.label}</option>)}
            </Select>
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void load(key)}><RefreshCw className={busy ? 'animate-spin' : ''} /> Reload</Button>
            {busy && <span className="text-xs text-muted-foreground">{busy}</span>}
            {sec && <span className="text-xs text-muted-foreground">{sec.roles.length} web role(s) · {sec.permissions.length} table permission(s)</span>}
          </>
        ) : null}
    </div>
  );
  const gate = sites.error ? <div className="p-3"><ErrorState error={sites.error} /></div>
    : !sites.loading && !sites.data?.length ? <EmptyState title="No Power Pages site found" message="This environment has no website (adx_, mspp_ or enhanced data model)." /> : null;
  return { bar, gate, sec, busy, error, siteKey: key, reload: () => void load(key) };
}

export function ScopeBadge({ p }: { p: PagesPermission }) {
  return <Badge variant="outline" title={p.scope === 'Unknown' ? 'Scope not recognised' : SCOPE_HELP[p.scope]}>{p.scope}</Badge>;
}

export const PageVerbHeaders = () => <>{PAGE_VERBS.map((v) => <th scope="col" key={v} className="px-2 py-1.5 text-center font-medium">{PAGE_VERB_LABEL[v]}</th>)}</>;
export const PageVerbCells = ({ p }: { p: PagesPermission }) => <>{PAGE_VERBS.map((v) => <td key={v} className="px-2 py-1 text-center">{p.verbs[v] ? <span className="text-success" aria-label="allowed">●</span> : <span className="text-muted-foreground/40" aria-label="not allowed">—</span>}</td>)}</>;

/** Rows for CSV / JSON. */
export function permissionRecord(p: PagesPermission, extra: Record<string, string>, logic: string): Record<string, string> {
  return { ...extra, 'Table permission': p.name, Table: p.table, Scope: p.scope, Logic: logic, ...Object.fromEntries(PAGE_VERBS.map((v) => [PAGE_VERB_LABEL[v], p.verbs[v] ? 'yes' : 'no'])), Active: p.active ? 'yes' : 'no' };
}
