import * as React from 'react';
import { Check, Loader2, ShieldPlus, Users } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { SecurityRoleService, countPlan, type ApplyOutcome, type AssignmentPlan, type PlanAction, type Principal, type PrincipalKind, type RoleInfo } from '../../../shared/services/security/SecurityRoleService';
import { ExportService } from '../../../shared/services/ExportService';
import { Badge, Button, Card, Checkbox, Tabs, tabPanel } from '../../components/ui/primitives';
import { EmptyState, ErrorState, Notice, PanelHeader } from '../../components/common';
import { PrincipalPicker, RolePicker } from './shared';

type SourceMode = 'pick' | 'clone-user' | 'clone-team';

const ACTION_BADGE: Record<PlanAction, { label: string; variant: 'success' | 'secondary' | 'destructive' | 'warning' }> = {
  add: { label: 'Assign', variant: 'success' },
  has: { label: 'Already has', variant: 'secondary' },
  remove: { label: 'Remove', variant: 'destructive' },
  unmapped: { label: 'No match in BU', variant: 'warning' },
};

export default function RoleAssignment({ compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const [mode, setMode] = React.useState<SourceMode>('pick');
  const [targetKind, setTargetKind] = React.useState<PrincipalKind>('user');
  const [targets, setTargets] = React.useState<Principal[]>([]);
  const [picked, setPicked] = React.useState<RoleInfo[]>([]);
  const [source, setSource] = React.useState<Principal[]>([]);
  const [sourceRoles, setSourceRoles] = React.useState<RoleInfo[] | null>(null);
  const [chosen, setChosen] = React.useState<Set<string>>(new Set());
  const [replace, setReplace] = React.useState(false);
  const [plan, setPlan] = React.useState<AssignmentPlan | null>(null);
  const [outcomes, setOutcomes] = React.useState<ApplyOutcome[] | null>(null);
  const [busy, setBusy] = React.useState('');
  const [error, setError] = React.useState<unknown>(null);

  const sourceKind: PrincipalKind = mode === 'clone-team' ? 'team' : 'user';

  // Reading the source principal's roles whenever the source changes.
  React.useEffect(() => {
    setSourceRoles(null);
    setPlan(null);
    setOutcomes(null);
    if (!client || mode === 'pick' || !source[0]) return;
    let live = true;
    setBusy(`Reading roles of ${source[0].name}…`);
    SecurityRoleService.principalRoles(client, source[0]).then(
      (r) => { if (live) { setSourceRoles(r); setChosen(new Set(r.map((x) => x.roleid))); } },
      (e) => { if (live) setError(e); },
    ).finally(() => { if (live) setBusy(''); });
    return () => { live = false; };
  }, [client, mode, source]);

  if (!client || !env) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;

  const wanted: RoleInfo[] = mode === 'pick' ? picked : (sourceRoles ?? []).filter((r) => chosen.has(r.roleid));
  const reset = () => { setPlan(null); setOutcomes(null); setError(null); };
  const canPlan = targets.length > 0 && wanted.length > 0 && !busy;

  const buildPlan = async () => {
    reset();
    setBusy('Planning…');
    try {
      setPlan(await SecurityRoleService.plan(client, targets, wanted, replace, setBusy));
    } catch (e) {
      setError(e);
    } finally {
      setBusy('');
    }
  };

  const execute = async () => {
    if (!plan) return;
    setBusy('Applying…');
    setError(null);
    try {
      const out = await SecurityRoleService.apply(client, plan.items, (d, t) => setBusy(`Applying ${d} of ${t}…`));
      setOutcomes(out);
      const failed = out.filter((o) => !o.ok).length;
      notify({ tone: failed ? 'warning' : 'success', title: failed ? `${out.length - failed} applied, ${failed} failed` : `${out.length} role change(s) applied` });
    } catch (e) {
      setError(e);
    } finally {
      setBusy('');
    }
  };

  const outcomeOf = (i: number) => outcomes?.find((o) => o.item === plan?.items[i]);
  const changes = plan ? plan.counts.add + plan.counts.remove : 0;

  const body = (
    <div className="grid min-h-0 flex-1 gap-3 overflow-auto p-4 lg:grid-cols-[minmax(340px,440px)_1fr]">
      <div className="space-y-3">
        <Card className="space-y-3 p-3">
          <div className="text-[13px] font-semibold">1 · Who should receive the roles?</div>
          <Tabs value={targetKind} onChange={(v) => { setTargetKind(v as PrincipalKind); setTargets([]); reset(); }} className="border-0" items={[{ value: 'user', label: 'Users' }, { value: 'team', label: 'Teams' }]} />
          <PrincipalPicker client={client} kind={targetKind} value={targets} onChange={(v) => { setTargets(v); reset(); }} label={targetKind === 'user' ? 'Target users' : 'Target teams (owner and Entra group teams)'} />
        </Card>
        <Card className="space-y-3 p-3">
          <div className="text-[13px] font-semibold">2 · Which roles?</div>
          <Tabs panelId="role-source" value={mode} onChange={(v) => { setMode(v as SourceMode); setSource([]); reset(); }} className="border-0" items={[{ value: 'pick', label: 'Pick roles' }, { value: 'clone-user', label: 'Clone from a user' }, { value: 'clone-team', label: 'Clone from a team' }]} />
          <div className="space-y-3" {...tabPanel('role-source', mode)}>
          {mode === 'pick' ? (
            <RolePicker client={client} value={picked} onChange={(v) => { setPicked(v); reset(); }} label="Security roles to assign" />
          ) : (
            <>
              <PrincipalPicker client={client} kind={sourceKind} value={source} onChange={(v) => setSource(v)} multi={false} label={sourceKind === 'user' ? 'Copy roles from this user' : 'Copy roles from this team'} />
              {sourceRoles && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{sourceRoles.length} role(s) assigned directly{sourceKind === 'user' ? ' (roles inherited through teams are not copied)' : ''}</span>
                    <span><button className="text-primary hover:underline" onClick={() => setChosen(new Set(sourceRoles.map((r) => r.roleid)))}>all</button> · <button className="text-primary hover:underline" onClick={() => setChosen(new Set())}>none</button></span>
                  </div>
                  <div className="max-h-48 overflow-auto rounded-md border border-border p-1">
                    {sourceRoles.map((r) => <div key={r.roleid}><Checkbox checked={chosen.has(r.roleid)} onChange={(v) => { const n = new Set(chosen); if (v) n.add(r.roleid); else n.delete(r.roleid); setChosen(n); reset(); }} label={<span>{r.name} <span className="text-muted-foreground">· {r.businessUnitName ?? 'BU'}</span></span>} /></div>)}
                    {!sourceRoles.length && <div className="p-2 text-xs text-muted-foreground">This {sourceKind} has no directly assigned roles.</div>}
                  </div>
                </div>
              )}
            </>
          )}
          </div>
        </Card>
        <Card className="space-y-2 p-3">
          <div className="text-[13px] font-semibold">3 · Options</div>
          <Checkbox checked={replace} onChange={(v) => { setReplace(v); reset(); }} label="Replace — also remove roles the target has that are not in the list above" />
          <p className="text-xs text-muted-foreground">Roles belong to a business unit. Each role is matched to its copy in the target’s own business unit; if that copy does not exist the role is reported, never assigned from another business unit.</p>
          <div className="flex items-center gap-2">
            <Button onClick={() => void buildPlan()} disabled={!canPlan}>{busy.startsWith('Planning') || busy.startsWith('Reading') ? <Loader2 className="animate-spin" /> : <ShieldPlus />} Preview changes</Button>
            {busy && <span className="text-xs text-muted-foreground">{busy}</span>}
          </div>
        </Card>
      </div>

      <div className="min-w-0 space-y-3">
        {error ? <ErrorState error={error} /> : null}
        {!plan && !error && <EmptyState title="Preview before anything changes" message="Choose the targets and the roles, then press Preview changes. Nothing is written until you confirm." icon={<Users className="size-8" />} />}
        {plan && (
          <Card className="space-y-2 p-3">
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <b>Plan</b>
              {(Object.keys(plan.counts) as PlanAction[]).filter((k) => plan.counts[k]).map((k) => <Badge key={k} variant={ACTION_BADGE[k].variant}>{plan.counts[k]} {ACTION_BADGE[k].label.toLowerCase()}</Badge>)}
              <span className="ml-auto flex gap-1">
                <Button size="sm" variant="outline" onClick={() => ExportService.csv('role-assignment-plan', plan.items.map((i) => ({ target: i.target.name, targetId: i.target.id, kind: i.target.kind, role: i.role.name, roleId: i.role.roleid, businessUnit: i.role.businessUnitName ?? '', businessUnitId: i.role.businessUnitId, action: i.action, note: i.reason ?? '' })))}>CSV</Button>
                <Button size="sm" disabled={!changes || !!busy || !!outcomes} onClick={() => void execute()}>{busy.startsWith('Applying') ? <Loader2 className="animate-spin" /> : <Check />} Apply {changes} change(s)</Button>
              </span>
            </div>
            {plan.counts.remove > 0 && <Notice tone="warning" title={`${plan.counts.remove} role(s) will be removed`}>Replace mode removes every role the target holds that is not in your list. Roles are added first, then removed.</Notice>}
            {plan.counts.unmapped > 0 && <Notice tone="warning" title={`${plan.counts.unmapped} role(s) cannot be assigned`}>The target’s business unit has no copy of these roles. Create or import the role in that business unit first.</Notice>}
            <div className="max-h-[60vh] overflow-auto rounded-md border border-border">
              <table className="w-full text-[12px]">
                <thead className="sticky top-0 bg-panel text-left text-muted-foreground"><tr><th scope="col" className="px-2 py-1">{targetKind === 'user' ? 'User' : 'Team'}</th><th scope="col" className="px-2 py-1">Role</th><th scope="col" className="px-2 py-1">Business unit</th><th scope="col" className="px-2 py-1">Action</th><th scope="col" className="px-2 py-1">Result</th></tr></thead>
                <tbody>
                  {plan.items.map((it, i) => {
                    const o = outcomeOf(i);
                    return (
                      <tr key={i} className="border-t border-border/50 align-top">
                        <td className="px-2 py-1">{it.target.name}</td>
                        <td className="px-2 py-1 font-medium">{it.role.name}</td>
                        <td className="px-2 py-1 text-muted-foreground">{it.role.businessUnitName ?? '—'}</td>
                        <td className="px-2 py-1"><Badge variant={ACTION_BADGE[it.action].variant}>{ACTION_BADGE[it.action].label}</Badge>{it.reason && it.action !== 'has' && <div className="text-[12px] text-muted-foreground">{it.reason}</div>}</td>
                        <td className="px-2 py-1">{o ? (o.ok ? <span className="text-success">✓ done{o.error ? ` (${o.error})` : ''}</span> : <span className="text-destructive">✖ {o.error}</span>) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {outcomes && <div className="text-xs text-muted-foreground">{countPlan(outcomes.map((o) => o.item)).add} assigned, {countPlan(outcomes.map((o) => o.item)).remove} removed, {outcomes.filter((o) => !o.ok).length} failed.</div>}
          </Card>
        )}
      </div>
    </div>
  );

  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<ShieldPlus className="size-5" />} title="Security Role Assignment" subtitle="Assign roles to users and teams, or clone the roles of a user or team onto others — previewed first, matched per business unit." />
      {body}
    </div>
  );
}
