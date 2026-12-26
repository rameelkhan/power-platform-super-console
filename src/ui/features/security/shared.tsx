import * as React from 'react';
import { Loader2, Search, Users, User, X } from 'lucide-react';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import { SecurityRoleService, DEPTH_LABEL, DEPTH_SHORT, PRIV_VERBS, VERB_LABEL, type Depth, type Principal, type PrincipalKind, type RoleInfo, type TablePermission } from '../../../shared/services/security/SecurityRoleService';
import { describeError } from '../../../shared/dataverse/errors';
import { Badge, Input } from '../../components/ui/primitives';

const DEPTH_COLOR: Record<Depth, string> = { None: '#64748b', Basic: '#f59e0b', Local: '#eab308', Deep: '#38bdf8', Global: '#22c55e' };

/** Coloured access-level pill: User / BU / Parent:Child BU / Organization. */
export function DepthCell({ depth }: { depth?: Depth }) {
  const d = depth ?? 'None';
  if (d === 'None') return <span className="text-muted-foreground/50" aria-label="No access">—</span>;
  const c = DEPTH_COLOR[d];
  return <span title={DEPTH_LABEL[d]} aria-label={DEPTH_LABEL[d]} className="inline-flex min-w-[2.6rem] justify-center rounded-full border px-1.5 py-px text-[12px] font-medium leading-4" style={{ color: c, borderColor: `${c}88`, background: `${c}1f` }}>{DEPTH_SHORT[d]}</span>;
}

export function DepthLegend() {
  return (
    <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
      {(['Basic', 'Local', 'Deep', 'Global'] as Depth[]).map((d) => <span key={d} className="inline-flex items-center gap-1"><DepthCell depth={d} /> {DEPTH_LABEL[d]}</span>)}
      <span className="inline-flex items-center gap-1"><DepthCell depth="None" /> no access</span>
    </div>
  );
}

export const VerbHeaders = () => <>{PRIV_VERBS.map((v) => <th scope="col" key={v} className="px-2 py-1.5 text-center font-medium">{VERB_LABEL[v]}</th>)}</>;
export const VerbCells = ({ perms }: { perms: TablePermission }) => <>{PRIV_VERBS.map((v) => <td key={v} className="px-2 py-1 text-center"><DepthCell depth={perms[v]} /></td>)}</>;

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = React.useState(value);
  React.useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/** Search box + result list. Click a result to pick it. */
function SearchList<T>({ placeholder, search, render, onPick, disabled }: { placeholder: string; search: (term: string) => Promise<T[]>; render: (item: T) => React.ReactNode; onPick: (item: T) => void; disabled?: (item: T) => boolean }) {
  const [term, setTerm] = React.useState('');
  const [items, setItems] = React.useState<T[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  const seq = React.useRef(0);
  const run = React.useCallback(async (t: string) => {
    const my = ++seq.current;
    setBusy(true);
    setErr('');
    try {
      const r = await search(t);
      if (my === seq.current) setItems(r);
    } catch (e) {
      if (my === seq.current) setErr(`${describeError(e).title}: ${describeError(e).message}`);
    } finally {
      if (my === seq.current) setBusy(false);
    }
  }, [search]);
  const debounced = useDebounced(term, 350);
  React.useEffect(() => {
    if (debounced.trim().length >= 2 || (items !== null && !debounced.trim())) void run(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  return (
    <div className="space-y-1">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-2 size-4 text-muted-foreground" />
        <Input value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void run(term); }} placeholder={placeholder} className="pl-8" aria-label={placeholder} />
        {busy && <Loader2 className="absolute right-2 top-2 size-4 animate-spin text-muted-foreground" />}
      </div>
      {err && <div className="text-xs text-destructive">{err}</div>}
      {items && (
        <div className="max-h-48 overflow-auto rounded-md border border-border" role="listbox">
          {items.map((it, i) => (
            <button key={i} role="option" aria-selected={false} disabled={disabled?.(it)} onClick={() => onPick(it)} className="flex w-full items-center gap-2 border-b border-border/50 px-2 py-1 text-left text-[13px] last:border-0 hover:bg-secondary disabled:opacity-40">{render(it)}</button>
          ))}
          {!items.length && !busy && <div className="p-2 text-xs text-muted-foreground">No matches.</div>}
        </div>
      )}
    </div>
  );
}

export const PrincipalLine = ({ p }: { p: Principal }) => (
  <>
    {p.kind === 'user' ? <User className="size-3.5 shrink-0 text-muted-foreground" /> : <Users className="size-3.5 shrink-0 text-muted-foreground" />}
    <span className="font-medium">{p.name}</span>
    {p.detail && <span className="truncate text-xs text-muted-foreground">{p.detail}</span>}
    {p.businessUnitName && <Badge variant="outline" className="ml-auto shrink-0">{p.businessUnitName}</Badge>}
  </>
);

export const RoleLine = ({ r }: { r: RoleInfo }) => (
  <>
    <span className="font-medium">{r.name}</span>
    {r.managed && <Badge variant="secondary">managed</Badge>}
    {r.businessUnitName && <Badge variant="outline" className="ml-auto shrink-0">{r.businessUnitName}</Badge>}
  </>
);

/** Pick users or teams (one or many). */
export function PrincipalPicker({ client, kind, value, onChange, multi = true, label }: { client: DataverseClient; kind: PrincipalKind; value: Principal[]; onChange: (v: Principal[]) => void; multi?: boolean; label: string }) {
  const search = React.useCallback((t: string) => SecurityRoleService.search(client, kind, t), [client, kind]);
  return (
    <div className="space-y-1.5">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="flex flex-wrap gap-1">
        {value.map((p) => (
          <Badge key={p.id} variant="outline" className="gap-1 py-0.5 text-[12px]">{p.name}{p.businessUnitName ? <span className="text-muted-foreground"> · {p.businessUnitName}</span> : null}
            <button aria-label={`Remove ${p.name}`} onClick={() => onChange(value.filter((x) => x.id !== p.id))}><X className="size-3" /></button>
          </Badge>
        ))}
        {!value.length && <span className="text-xs text-muted-foreground">Nobody selected yet.</span>}
      </div>
      {(multi || !value.length) && (
        <SearchList<Principal> placeholder={kind === 'user' ? 'Search users by name, e-mail or GUID…' : 'Search teams by name…'} search={search} render={(p) => <PrincipalLine p={p} />}
          disabled={(p) => value.some((x) => x.id === p.id) || !!p.disabled}
          onPick={(p) => onChange(multi ? [...value, p] : [p])} />
      )}
    </div>
  );
}

/** Pick security roles by name (one or many). */
export function RolePicker({ client, value, onChange, multi = true, label }: { client: DataverseClient; value: RoleInfo[]; onChange: (v: RoleInfo[]) => void; multi?: boolean; label: string }) {
  const search = React.useCallback((t: string) => SecurityRoleService.searchRoles(client, t), [client]);
  return (
    <div className="space-y-1.5">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="flex flex-wrap gap-1">
        {value.map((r) => (
          <Badge key={r.roleid} variant="outline" className="gap-1 py-0.5 text-[12px]">{r.name}{r.businessUnitName ? <span className="text-muted-foreground"> · {r.businessUnitName}</span> : null}
            <button aria-label={`Remove ${r.name}`} onClick={() => onChange(value.filter((x) => x.roleid !== r.roleid))}><X className="size-3" /></button>
          </Badge>
        ))}
        {!value.length && <span className="text-xs text-muted-foreground">No role selected yet.</span>}
      </div>
      {(multi || !value.length) && (
        <SearchList<RoleInfo> placeholder="Search security roles by name…" search={search} render={(r) => <RoleLine r={r} />}
          disabled={(r) => value.some((x) => x.roleid === r.roleid)}
          onPick={(r) => onChange(multi ? [...value, r] : [r])} />
      )}
    </div>
  );
}

