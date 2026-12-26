import * as React from 'react';
import { ArrowLeftRight, Download, GitCompare, Loader2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useClient } from '../../hooks/useEnv';
import { CompareService, type CompareRow, type Comparison } from '../../../shared/services/CompareService';
import { LookupResolverService, type LookupCandidate } from '../../../shared/services/recordEditor/LookupResolverService';
import type { Principal, RoleInfo } from '../../../shared/services/security/SecurityRoleService';
import { ExportService } from '../../../shared/services/ExportService';
import { isGuid, normalizeGuid } from '../../../shared/utils/guid';
import { matchesQuery } from '../../../shared/utils/search';
import { Badge, Button, Checkbox, Field, Input, Tabs, tabPanel } from '../../components/ui/primitives';
import { EmptyState, ErrorState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { EntityPicker } from '../../components/EnvironmentWidgets';
import { DataTable } from '../../components/DataTable';
import { PrincipalPicker, RolePicker, useDebounced } from '../security/shared';

type Mode = 'records' | 'users' | 'roles';

/** A record by name or GUID, within one table. */
function RecordSearch({ entity, label, value, onChange }: { entity: string; label: string; value: string; onChange: (id: string) => void }) {
  const client = useClient();
  const [term, setTerm] = React.useState(value);
  const [hits, setHits] = React.useState<LookupCandidate[] | null>(null);
  const [error, setError] = React.useState('');
  const wanted = useDebounced(term.trim());
  React.useEffect(() => { setTerm((t) => (value && !isGuid(t) ? t : value || t)); }, [value]);
  React.useEffect(() => {
    if (!client || !entity || wanted.length < 2 || isGuid(wanted) || value) { setHits(null); return; }
    let live = true;
    LookupResolverService.search(client, entity, wanted, 10).then((p) => { if (live) { setHits(p.candidates); setError(''); } }, (e) => { if (live) { setHits(null); setError((e as Error).message); } });
    return () => { live = false; };
  }, [client, entity, wanted, value]);
  return (
    <div className="w-80 space-y-1">
      <Field label={label} hint={value && term !== value ? value : 'Name or record ID'} error={error || undefined}>
        <Input value={term} disabled={!entity} onChange={(e) => { const t = e.target.value; setTerm(t); onChange(isGuid(t.trim()) ? normalizeGuid(t.trim()) : ''); }} />
      </Field>
      {hits && (
        <ul className="max-h-48 overflow-auto rounded-md border border-border" aria-label={`Matches for ${label}`}>
          {hits.map((h) => <li key={h.id}><button type="button" className="w-full px-2 py-1 text-left text-[13px] hover:bg-secondary" onClick={() => { setTerm(h.name); onChange(h.id); }}>{h.name} <span className="font-mono text-[12px] text-muted-foreground">{h.id.slice(0, 8)}</span></button></li>)}
          {!hits.length && <li className="px-2 py-1 text-xs text-muted-foreground">No match.</li>}
        </ul>
      )}
    </div>
  );
}

const Side = ({ v }: { v: string | null }) => (v === null ? <span className="italic text-muted-foreground">nothing</span> : <span className="whitespace-pre-wrap break-words">{v.length > 600 ? `${v.slice(0, 600)}…` : v}</span>);

/** Two records, users or security roles side by side. Reads only. */
export default function Compare({ params }: FeatureProps) {
  const client = useClient();
  const [mode, setMode] = React.useState<Mode>('records');
  const [entity, setEntity] = React.useState(params?.entity ?? '');
  const [a, setA] = React.useState(params?.id ?? '');
  const [b, setB] = React.useState('');
  const [users, setUsers] = React.useState<[Principal[], Principal[]]>([[], []]);
  const [roles, setRoles] = React.useState<[RoleInfo[], RoleInfo[]]>([[], []]);
  const [result, setResult] = React.useState<Comparison | null>(null);
  const [error, setError] = React.useState<unknown>(null);
  const [busy, setBusy] = React.useState('');
  const [onlyDiff, setOnlyDiff] = React.useState(true);
  const [system, setSystem] = React.useState(false);
  const [q, setQ] = React.useState('');
  const seq = React.useRef(0);

  // A result never outlives the choice it was made for, and a late answer is dropped.
  React.useEffect(() => { seq.current++; setResult(null); setError(null); setBusy(''); }, [mode, entity, a, b, users, roles, client]);
  React.useEffect(() => { setUsers([[], []]); setRoles([[], []]); }, [client?.env.id]);
  if (!client) return <EmptyState title="No environment selected" />;

  const ready = mode === 'records' ? !!entity && !!a && !!b : mode === 'users' ? !!users[0][0] && !!users[1][0] : !!roles[0][0] && !!roles[1][0];
  const run = async () => {
    const my = ++seq.current;
    setBusy('Reading both sides…');
    setError(null);
    try {
      const r = mode === 'records' ? await CompareService.records(client, entity, a, b)
        : mode === 'users' ? await CompareService.users(client, users[0][0], users[1][0], (m) => my === seq.current && setBusy(m))
          : await CompareService.roles(client, roles[0][0], roles[1][0]);
      if (my === seq.current) setResult(r);
    } catch (e) {
      if (my === seq.current) setError(e);
    } finally {
      if (my === seq.current) setBusy('');
    }
  };
  const swap = () => {
    if (mode === 'records') { setA(b); setB(a); } else if (mode === 'users') setUsers([users[1], users[0]]); else setRoles([roles[1], roles[0]]);
  };

  const all = (result?.rows ?? []).filter((r) => system || !r.system);
  const diff = all.filter((r) => !r.same).length;
  const rows = all.filter((r) => (!onlyDiff || !r.same) && matchesQuery(q, r.label, r.detail, r.a ?? '', r.b ?? ''));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<GitCompare className="size-5" />} title="Compare" subtitle="Two records, users or security roles side by side."
        actions={<Button size="sm" variant="outline" disabled={!rows.length} onClick={() => ExportService.csv('compare', rows.map((r) => ({ group: r.group, item: r.label, name: r.detail ?? '', [`A: ${result!.a}`]: r.a ?? '', [`B: ${result!.b}`]: r.b ?? '', same: r.same })))}><Download /> CSV</Button>} />
      <Tabs<Mode> panelId="compare" label="What to compare" className="px-4" value={mode} onChange={setMode} items={[{ value: 'records', label: 'Records' }, { value: 'users', label: 'Users' }, { value: 'roles', label: 'Security roles' }]} />
      <div className="flex min-h-0 flex-1 flex-col" {...tabPanel('compare', mode)}>
        <div className="space-y-3 border-b border-border p-4">
          {mode === 'records' && (
            <div className="flex flex-wrap items-start gap-4">
              <Field label="Table" className="w-56"><EntityPicker value={entity} onChange={(e) => { setEntity(e); setA(''); setB(''); }} /></Field>
              <RecordSearch key={`a${entity}`} entity={entity} label="Record A" value={a} onChange={setA} />
              <RecordSearch key={`b${entity}`} entity={entity} label="Record B" value={b} onChange={setB} />
            </div>
          )}
          {mode === 'users' && (
            <div className="grid gap-4 md:grid-cols-2">
              <PrincipalPicker client={client} kind="user" multi={false} label="User A" value={users[0]} onChange={(v) => setUsers([v, users[1]])} />
              <PrincipalPicker client={client} kind="user" multi={false} label="User B" value={users[1]} onChange={(v) => setUsers([users[0], v])} />
            </div>
          )}
          {mode === 'roles' && (
            <div className="grid gap-4 md:grid-cols-2">
              <RolePicker client={client} multi={false} label="Role A" value={roles[0]} onChange={(v) => setRoles([v, roles[1]])} />
              <RolePicker client={client} multi={false} label="Role B" value={roles[1]} onChange={(v) => setRoles([roles[0], v])} />
            </div>
          )}
          <div className="flex items-center gap-2">
            <Button disabled={!ready || !!busy} onClick={() => void run()}>{busy ? <Loader2 className="animate-spin" /> : <GitCompare />} Compare</Button>
            <Button variant="ghost" disabled={!!busy} onClick={swap}><ArrowLeftRight /> Swap sides</Button>
            <span role="status" className="text-xs text-muted-foreground">{busy || (result ? `${diff} difference${diff === 1 ? '' : 's'} in ${all.length}` : '')}</span>
          </div>
        </div>
        {error ? <ErrorState error={error} onRetry={() => void run()} /> : !result ? <EmptyState title="Choose both sides" message="PPSC only reads. Nothing is changed." /> : (
          <>
            <div className="flex flex-wrap items-center gap-4 border-b border-border px-4 py-2">
              <SearchInput value={q} onChange={setQ} placeholder="Search names and values" className="w-64" />
              <Checkbox checked={onlyDiff} onChange={setOnlyDiff} label="Only differences" />
              {mode === 'records' && <Checkbox checked={system} onChange={setSystem} label="System columns" />}
            </div>
            <DataTable<CompareRow> className="flex-1" rows={rows} rowKey={(r) => r.key}
              rowClassName={(r) => (r.same ? undefined : 'bg-warning/5')}
              empty={<EmptyState title={diff ? 'Nothing matches the search' : 'No differences'} />}
              columns={[
                { key: 'label', header: 'Item', width: '30%', render: (r) => <div>{r.label}<div className="text-[12px] text-muted-foreground">{r.detail && r.detail !== r.label ? <code className="font-mono">{r.detail}</code> : null}{mode !== 'records' && <> {r.group}</>}</div></div> },
                { key: 'a', header: `A: ${result.a}`, render: (r) => <Side v={r.a} /> },
                { key: 'b', header: `B: ${result.b}`, render: (r) => <Side v={r.b} /> },
                { key: 'same', header: 'Result', width: '100px', value: (r) => r.same, render: (r) => <Badge variant={r.same ? 'secondary' : 'warning'}>{r.same ? 'same' : r.a === null ? 'only B' : r.b === null ? 'only A' : 'different'}</Badge> },
              ]} />
            {result.notes.map((n) => <Notice key={n} tone="info" className="mx-4 my-1">{n}</Notice>)}
          </>
        )}
      </div>
    </div>
  );
}
