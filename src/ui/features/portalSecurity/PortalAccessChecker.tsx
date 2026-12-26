import * as React from 'react';
import { ShieldCheck } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { PAGE_VERBS, PAGE_VERB_LABEL, PortalSecurityService, implicitRoleIds, verbList, type PagesContact, type WebRole } from '../../../shared/services/portal/PortalSecurityService';
import { PortalAccessService, evaluatePage, type PageRule, type PortalPage, type SignInFacts, type TableCheck, type Visitor } from '../../../shared/services/portal/PortalAccessService';
import { isGuid } from '../../../shared/utils/guid';
import { Badge, Button, Field, Input, Select, Tabs, tabPanel } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { ScopeBadge, usePagesSecurity } from './shared';

type Result = 'yes' | 'no' | 'some' | 'unsure';
const LABEL: Record<Result, string> = { yes: 'Yes', no: 'No', some: 'Some records', unsure: 'Not certain' };
const TONE: Record<Result, 'success' | 'destructive' | 'warning'> = { yes: 'success', no: 'destructive', some: 'warning', unsure: 'warning' };
const Verdict = ({ v }: { v: Result }) => <Badge variant={TONE[v]}>{LABEL[v]}</Badge>;

interface Person { contact: PagesContact; direct: WebRole[]; viaAccount: { account: string; role: WebRole }[]; facts: SignInFacts & { accountId?: string } }

export default function PortalAccessChecker({ params, openTool }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const { bar, gate, sec, busy, error, siteKey, reload } = usePagesSecurity(client, params?.site);
  const [mode, setMode] = React.useState<'contact' | 'anonymous'>('contact');
  const [term, setTerm] = React.useState('');
  const [found, setFound] = React.useState<PagesContact[] | null>(null);
  const [person, setPerson] = React.useState<Person | null>(null);
  const [work, setWork] = React.useState('');
  const [problem, setProblem] = React.useState<unknown>(null);
  const [view, setView] = React.useState<'table' | 'page'>('table');
  const [table, setTable] = React.useState('');
  const [recordId, setRecordId] = React.useState('');
  const [check, setCheck] = React.useState<TableCheck | null>(null);
  const [site, setSite] = React.useState<{ pages: PortalPage[]; rules: PageRule[] } | null>(null);
  const [pageId, setPageId] = React.useState('');
  /** Answers that arrive after the visitor or site changed are dropped. */
  const run = React.useRef(0);

  React.useEffect(() => { run.current++; setPerson(null); setFound(null); setCheck(null); setSite(null); setPageId(''); setWork(''); setProblem(null); }, [sec]);

  const act = async <T,>(label: string, job: () => Promise<T>, done: (r: T) => void) => {
    const mine = ++run.current;
    setWork(label); setProblem(null);
    try { const r = await job(); if (mine === run.current) done(r); } catch (e) { if (mine === run.current) setProblem(e); } finally { if (mine === run.current) setWork(''); }
  };

  if (!client || !env) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;

  const search = () => act('Searching…', () => PortalSecurityService.searchContacts(client, term), setFound);
  const choose = (c: PagesContact) => {
    if (!sec) return;
    setFound(null); setPerson(null); setCheck(null);
    void act('Reading web roles…', async () => {
      const [held, facts] = await Promise.all([PortalSecurityService.contactRoles(client, sec, c.id), PortalAccessService.signIn(client, c.id)]);
      return { contact: c, ...held, facts };
    }, setPerson);
  };

  const automatic = sec ? sec.roles.filter((r) => implicitRoleIds(sec, mode === 'contact').includes(r.id)) : [];
  const who: Visitor | null = !sec ? null : mode === 'anonymous' ? PortalAccessService.anonymous(sec)
    : person ? { contactId: person.contact.id, accountId: person.facts.accountId, roleIds: Array.from(new Set([...person.direct, ...person.viaAccount.map((x) => x.role), ...automatic].map((r) => r.id))) } : null;

  const badId = !!recordId.trim() && !isGuid(recordId.trim().replace(/[{}]/g, ''));
  const runCheck = () => { if (sec && who && table.trim() && !badId) { setCheck(null); void act('Checking…', () => PortalAccessService.checkTable(client, sec, who, table, recordId), setCheck); } };
  const loadPages = () => { if (sec) void act('Reading pages and access rules…', () => PortalAccessService.loadPages(client, sec), (s) => { setSite(s); setPageId((p) => p || s.pages[0]?.id || ''); }); };
  const page = sec && who && site && pageId ? evaluatePage(pageId, site.pages, site.rules, sec.roles, who.roleIds) : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<ShieldCheck className="size-5" />} title="Portal User Access Checker" subtitle="Can this site visitor use a table, a record or a page — and what decides it. Read-only." />
      {bar}
      {gate}
      {error ? <div className="p-3"><ErrorState error={error} onRetry={reload} /></div> : busy ? <LoadingState label={busy} /> : sec && (
        <div className="min-h-0 flex-1 overflow-auto">
          <div className="space-y-2 border-b border-border px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <Select value={mode} onChange={(e) => { run.current++; setWork(''); setMode(e.target.value as typeof mode); setCheck(null); setProblem(null); }} className="w-52" aria-label="Visitor">
                <option value="contact">Signed-in contact</option>
                <option value="anonymous">Anonymous visitor</option>
              </Select>
              {mode === 'contact' && (
                <>
                  <SearchInput value={term} onChange={setTerm} placeholder="Search contacts by name or e-mail…" className="w-72" onEnter={() => void search()} />
                  <Button size="sm" onClick={() => void search()} disabled={!!work}>Search</Button>
                </>
              )}
              {mode === 'contact' && person && <span className="text-[13px] font-medium">{person.contact.name} <span className="font-normal text-muted-foreground">{person.contact.email}</span></span>}
            </div>
            {mode === 'contact' && found && (
              <div className="max-h-40 overflow-auto rounded-md border border-border">
                {found.map((c) => <button key={c.id} className="flex w-full items-center gap-2 border-b border-border/50 px-2 py-1 text-left text-[13px] last:border-0 hover:bg-secondary" onClick={() => choose(c)}><span className="font-medium">{c.name}</span><span className="text-xs text-muted-foreground">{c.email}</span></button>)}
                {!found.length && <div className="p-2 text-xs text-muted-foreground">No matching contact.</div>}
              </div>
            )}
            {who && (
              <div className="flex flex-wrap items-center gap-1 text-xs">
                <span className="text-muted-foreground">Web roles:</span>
                {mode === 'contact' && person?.direct.map((r) => <Badge key={r.id} variant="secondary">{r.name}</Badge>)}
                {mode === 'contact' && person?.viaAccount.map((x) => <Badge key={`a${x.role.id}`} variant="outline">{x.role.name} · account {x.account}</Badge>)}
                {automatic.map((r) => <Badge key={`i${r.id}`} variant="outline">{r.name} · automatic</Badge>)}
                {!who.roleIds.length && <span>none</span>}
              </div>
            )}
            {mode === 'contact' && person && !person.facts.active && <Notice tone="warning">This contact is inactive, so they cannot sign in. The results show what their web roles would allow.</Notice>}
            {mode === 'contact' && person?.facts.lockedUntil && <Notice tone="warning">Sign-in is locked until {new Date(person.facts.lockedUntil).toLocaleString()}.</Notice>}
            {mode === 'contact' && person?.facts.localLogin === false && <Notice>Local sign-in (user name and password) is off for this contact. They may still sign in with an external provider.</Notice>}
          </div>
          {who ? (
            <>
              <Tabs panelId="portal-access" value={view} onChange={setView} className="px-3" items={[{ value: 'table', label: 'Table or record' }, { value: 'page', label: 'Page' }]} />
              <div className="contents" {...tabPanel('portal-access', view)}>
              {view === 'table' ? (
                <div className="space-y-3 p-4">
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="Table (logical name)"><Input list="pp-access-tables" value={table} onChange={(e) => { setTable(e.target.value); setCheck(null); }} onKeyDown={(e) => { if (e.key === 'Enter') runCheck(); }} placeholder="e.g. incident" className="w-64" aria-label="Table" /></Field>
                    <datalist id="pp-access-tables">{PortalSecurityService.tablesWithPermissions(sec).map((t) => <option key={t} value={t} />)}</datalist>
                    <Field label="Record id (optional)"><Input value={recordId} onChange={(e) => { setRecordId(e.target.value); setCheck(null); }} onKeyDown={(e) => { if (e.key === 'Enter') runCheck(); }} placeholder="Check one record" className="w-80 font-mono" aria-label="Record id" /></Field>
                    <Button onClick={runCheck} disabled={!!work || !table.trim() || badId}>Check access</Button>
                    {badId && <span className="text-xs text-destructive">This is not a record id (GUID).</span>}
                  </div>
                  {check && (
                    <>
                      <div className="flex flex-wrap gap-2" data-testid="verdicts">
                        {PAGE_VERBS.map((v) => <div key={v} className="min-w-28 rounded-md border border-border px-3 py-2"><div className="mb-1 text-xs text-muted-foreground">{PAGE_VERB_LABEL[v]}</div><Verdict v={check.verbs[v]} /></div>)}
                      </div>
                      {check.recordId && <p className="text-xs text-muted-foreground">Create is about new records, so for Create the answer only tells whether a permission that reaches this record also allows creating.</p>}
                      {check.checks.length ? (
                        <table className="w-full text-[12px]">
                          <thead className="bg-panel text-left text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="px-2 py-1.5 font-medium">Table permission</th><th scope="col" className="px-2 font-medium">Through</th><th scope="col" className="px-2 font-medium">Scope</th><th scope="col" className="px-2 font-medium">Allows</th><th scope="col" className="px-2 font-medium">{check.recordId ? 'Reaches this record' : 'Reaches'}</th><th scope="col" className="px-2 font-medium">Why</th></tr></thead>
                          <tbody>
                            {check.checks.map((c) => (
                              <tr key={c.permission.id} className="border-b border-border/50 align-top">
                                <td className="px-2 py-1 font-medium">{c.permission.name}</td>
                                <td className="px-2 py-1">{c.via.map((r) => r.name).join(', ')}{c.inherited && <span className="text-muted-foreground"> (from the parent permission)</span>}</td>
                                <td className="px-2 py-1"><ScopeBadge p={c.permission} /></td>
                                <td className="px-2 py-1">{verbList(c.permission).join(', ') || 'nothing'}</td>
                                <td className="px-2 py-1"><Verdict v={c.reach} /></td>
                                <td className="px-2 py-1">{c.why}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : <Notice title={`No active table permission on ${check.table} for this visitor`}>None of their web roles carries one, so forms, lists and the portal Web API give them no access to this table. <button className="text-primary hover:underline" onClick={() => openTool?.('pp-table-permissions', { entity: check.table, site: siteKey })}>See which web roles have access</button></Notice>}
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-3 p-4">
                  {!site ? <Button onClick={loadPages} disabled={!!work}>Load pages</Button> : (
                    <>
                      <Field label="Page"><Select value={pageId} onChange={(e) => setPageId(e.target.value)} className="w-96" aria-label="Page">{site.pages.map((p) => <option key={p.id} value={p.id}>{p.name}{p.url && p.url !== '/' ? ` (${p.url})` : ''}</option>)}</Select></Field>
                      {page && (
                        <>
                          <div className="flex items-start gap-2 text-[13px]" data-testid="page-verdict"><Verdict v={page.answer} /><span>{page.why}</span></div>
                          <div className="space-y-1 text-xs">
                            <div className="font-medium text-muted-foreground">Page and the pages above it</div>
                            {page.chain.map((s) => <div key={s.page.id}><b>{s.page.name}</b>: {s.rules.length ? s.rules.map((r) => `${r.rule.name} (${r.rule.right === 'grant' ? 'grant change' : r.rule.right === 'restrict' ? 'restrict read' : 'unknown type'}; ${r.rule.rolesKnown ? r.rule.roleIds.map((id) => sec.roles.find((x) => x.id === id)?.name ?? 'inactive or unknown role').join(', ') || 'no web roles' : 'web roles not readable'})`).join('; ') : 'no rule'}</div>)}
                          </div>
                          <p className="text-xs text-muted-foreground">This covers page access rules only. Data on the page also needs table permissions.</p>
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
              </div>
            </>
          ) : !work && !problem && !found && <EmptyState title="Choose a contact" message="Search for the person who has the access problem, or switch to Anonymous visitor." icon={<ShieldCheck className="size-8" />} />}
          {work && <LoadingState label={work} />}
          {!!problem && <div className="p-3"><ErrorState error={problem} /></div>}
        </div>
      )}
    </div>
  );
}
