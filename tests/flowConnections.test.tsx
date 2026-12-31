import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { changeFlowRefs, readFlowRefs } from '../src/shared/services/automation/FlowClientData';
import { FlowConnectionService as Svc, type FlowBackup, type SaveAs } from '../src/shared/services/automation/FlowConnectionService';
import { ExportService, ImportService } from '../src/shared/services/ExportService';
import { setTransport } from '../src/shared/services/clientFactory';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { useAppStore } from '../src/ui/state/appStore';
import FlowConnectionSwitcher from '../src/ui/features/flowConnections/FlowConnectionSwitcher';
import { ADMIN, MockTransport, dvError, header, json, makeClient, makeContext, makeEnv } from './helpers';
import { guid } from './fakeDataverse';

const SP = 'shared_sharepointonline';
/** A definition whose text would not survive parsing and writing again: spacing, a large number, the name in other places. */
const definition = (refs: Record<string, string>, api = SP) => `{ "properties": {"connectionReferences": {${Object.entries(refs).map(([k, n]) => `"${k}": {"runtimeSource":"embedded", "connection": {"connectionReferenceLogicalName" : "${n}"}, "api":{"name":"${api}"}}`).join(', ')}},
  "definition": {"actions": {"Note": {"inputs": "new_sp and \\"connectionReferenceLogicalName\\":\\"new_sp\\" }", "id": 12345678901234567890}, "x": {"connection": {"connectionReferenceLogicalName": "new_sp"}}}}}, "schemaVersion": "1.0.0.0" }`;

const OWNER = guid(50); const OID = guid(51); const TEAM = guid(60);
const F = { a: guid(1), b: guid(2), c: guid(3), d: guid(4) };
interface Flow { name: string; statecode: number; owner: string; team?: boolean; clientdata: string }
type Opts = { refuse?: Record<string, ReturnType<typeof dvError>>; ignoreHeader?: 'always' | 'tab'; onRead?: (id: string, n: number, flows: Record<string, Flow>) => void; onSave?: (f: Flow) => void; timeout?: boolean; roles?: string[]; teamRoles?: string[] };

function world(opts: Opts = {}) {
  const flows: Record<string, Flow> = {
    [F.a]: { name: 'Approve order', statecode: 1, owner: OWNER, clientdata: definition({ shared_sp: 'new_sp', shared_sp_1: 'new_sp_2' }) },
    [F.b]: { name: 'Sync files', statecode: 1, owner: ADMIN.userId, clientdata: definition({ shared_sp: 'new_sp' }) },
    [F.c]: { name: 'Team flow', statecode: 0, owner: TEAM, team: true, clientdata: definition({ shared_sp: 'NEW_SP' }) },
    [F.d]: { name: 'Orphan', statecode: 1, owner: OWNER, clientdata: definition({ shared_sp: 'gone_sp' }) },
  };
  const reads: Record<string, number> = {};
  const saves: { id: string; as: string }[] = [];
  const row = (id: string) => { const f = flows[id]; return { workflowid: id, name: f.name, statecode: f.statecode, ismanaged: false, clientdata: f.clientdata, _ownerid_value: f.owner, '_ownerid_value@OData.Community.Display.V1.FormattedValue': f.owner === OWNER ? 'Olga Owner' : f.team ? 'Sales' : ADMIN.name, '_ownerid_value@Microsoft.Dynamics.CRM.lookuplogicalname': f.team ? 'team' : 'systemuser' }; };
  const t = new MockTransport((r) => {
    const p = decodeURIComponent(r.url).split('/api/data/v9.2/')[1];
    const heard = opts.ignoreHeader === 'always' || (opts.ignoreHeader === 'tab' && !r.forceDirect) ? undefined : header(r, 'CallerObjectId');
    const as = heard === OID ? OWNER : ADMIN.userId;
    if (p === 'WhoAmI') return json({ UserId: as });
    if (p.includes('/systemuserroles_association')) return opts.roles?.includes('403') ? dvError(403, 'no read on role') : json({ value: (opts.roles ?? ['System Administrator']).map((name, i) => ({ roleid: guid(70 + i), name })) });
    if (p.includes('/teammembership_association')) return json({ value: opts.teamRoles ? [{ teamid: TEAM, name: 'Makers', teamroles_association: opts.teamRoles.map((name, i) => ({ roleid: guid(80 + i), name })) }] : [] });
    if (p.startsWith('systemusers?')) return json({ value: [{ systemuserid: as }] });
    if (p.startsWith(`systemusers(${OWNER})`)) return json({ systemuserid: OWNER, fullname: 'Olga Owner', azureactivedirectoryobjectid: OID, isdisabled: false });
    if (p.startsWith('connectionreferences?')) return json({ value: [
      { connectionreferencelogicalname: 'new_sp', connectionreferencedisplayname: 'SP old', connectorid: `/providers/Microsoft.PowerApps/apis/${SP}`, connectionid: 'c1', statecode: 0 },
      { connectionreferencelogicalname: 'new_sp_2', connectionreferencedisplayname: 'SP second', connectorid: `/providers/Microsoft.PowerApps/apis/${SP}`, connectionid: 'c2', statecode: 0 },
      { connectionreferencelogicalname: 'new_sp_main', connectionreferencedisplayname: 'SP main', connectorid: `/providers/Microsoft.PowerApps/apis/${SP}`, connectionid: 'c3', statecode: 0 },
      { connectionreferencelogicalname: 'new_dv', connectionreferencedisplayname: 'Dataverse', connectorid: '/providers/Microsoft.PowerApps/apis/shared_commondataserviceforapps', connectionid: null, statecode: 0 },
    ] });
    if (p.startsWith('workflows?')) return json({ value: Object.keys(flows).map(row) });
    const id = /^workflows\(([^)]+)\)/.exec(p)?.[1];
    if (id && r.method === 'GET') { reads[id] = (reads[id] ?? 0) + 1; opts.onRead?.(id, reads[id], flows); return json(row(id)); }
    if (id && r.method === 'PATCH') {
      if (opts.refuse?.[id]) return opts.refuse[id];
      saves.push({ id, as });
      flows[id].clientdata = JSON.parse(r.bodyText!).clientdata;
      opts.onSave?.(flows[id]);
      return opts.timeout ? { status: 0, timedOut: true } : { status: 204 };
    }
    return json({ value: [] });
  });
  return { t, flows, saves, client: makeClient(makeEnv(), t) };
}
const go = (w: ReturnType<typeof world>, ids: string[], o: { saveAs?: SaveAs; signal?: AbortSignal; onBackup?: (b: FlowBackup) => void; sources?: string[] } = {}) =>
  Svc.run(w.client, ids.map((id) => Svc.switchJob({ id, name: w.flows[id].name }, o.sources ?? ['new_sp'], 'new_sp_main')), { saveAs: o.saveAs ?? 'me', signal: o.signal, onBackup: o.onBackup });
const names = (f: Flow) => readFlowRefs(f.clientdata).map((r) => r.name);

describe('the flow definition', () => {
  it('changes one value and leaves every other character as it was', () => {
    const text = definition({ shared_sp: 'new_sp', shared_sp_1: 'new_sp_2' });
    const out = changeFlowRefs(text, [{ key: 'shared_sp', from: 'new_sp', to: 'new_sp_main' }]);
    expect(out).toBe(text.replace('"connectionReferenceLogicalName" : "new_sp"', '"connectionReferenceLogicalName" : "new_sp_main"'));
    expect(out).toContain('12345678901234567890');
  });
  it('refuses a change that does not fit the flow, and reads flows without references', () => {
    expect(() => changeFlowRefs(definition({ a: 'x' }), [{ key: 'a', from: 'y', to: 'z' }])).toThrow(/does not use y/);
    expect(() => changeFlowRefs(definition({ a: 'x' }), [{ key: 'b', from: 'x', to: 'z' }])).toThrow(/does not use x/);
    expect(readFlowRefs('{"properties":{"connectionReferences":{"d":{"connection":{"name":"direct"},"api":{"name":"shared_sql"}}},"definition":{}}}')).toEqual([]);
    expect(readFlowRefs('{"connectionReferences":{"d":{"connection":{"connectionReferenceLogicalName":"q"},"api":{"name":"shared_sql"}}}}')).toEqual([{ key: 'd', name: 'q', connector: 'shared_sql' }]);
    expect(() => readFlowRefs('{')).toThrow();
  });
});

describe('switching flow connections', () => {
  it('counts the flows per reference and lists references that no longer exist', async () => {
    const w = world();
    w.flows[F.b].clientdata = '{broken';
    const inv = await Svc.load(w.client);
    expect(inv.refs.map((r) => [r.name, r.flows, r.connected, r.missing])).toEqual([['new_sp', 2, true, false], ['new_sp_2', 1, true, false], ['new_sp_main', 0, true, false], ['new_dv', 0, false, false], ['gone_sp', 1, false, true]]);
    expect(inv.refs.at(-1)!.connector).toBe(SP);
    expect(inv.unreadable).toEqual(['Sync files']);
  });
  it('saves each flow as its owner; own and team flows without impersonation', async () => {
    const w = world();
    const r = await go(w, [F.a, F.b, F.c], { saveAs: 'owner' });
    expect(r.map((x) => [x.status, x.savedAs])).toEqual([['switched', 'Olga Owner'], ['switched', 'Me'], ['switched', 'Me']]);
    expect(w.saves.map((s) => s.as)).toEqual([OWNER, ADMIN.userId, ADMIN.userId]);
    // A reference whose name only starts the same is not touched.
    expect(names(w.flows[F.a])).toEqual(['new_sp_main', 'new_sp_2']);
  });
  it('uses the background worker when the page drops the caller header, and saves nothing when no way works', async () => {
    const viaWorker = world({ ignoreHeader: 'tab' });
    expect((await go(viaWorker, [F.a], { saveAs: 'owner' }))[0].status).toBe('switched');
    expect(viaWorker.saves).toEqual([{ id: F.a, as: OWNER }]);
    const never = world({ ignoreHeader: 'always' });
    const r = await go(never, [F.a, F.b], { saveAs: 'owner' });
    expect(r.map((x) => x.status)).toEqual(['failed', 'switched']);
    expect(r[0].message).toMatch(/did not run the test request as Olga Owner/);
    expect(never.saves.map((s) => s.id)).toEqual([F.b]);
  });
  it('goes on after a refusal and explains it', async () => {
    const w = world({ refuse: { [F.c]: dvError(400, 'Invalid argument', '0x80040203'), [F.a]: dvError(400, 'ConnectionAuthorizationFailed: no access') } });
    const r = await go(w, [F.c, F.a, F.b]);
    expect(r.map((x) => x.status)).toEqual(['failed', 'failed', 'switched']);
    expect(r[0].message).toMatch(/while this flow is off/);
    expect(r[1].message).toMatch(/share that connection/);
  });
  it('does not overwrite a flow that was edited in the meantime', async () => {
    const w = world({ onRead: (id, n, flows) => { if (id === F.b && n === 2) flows[id].clientdata = flows[id].clientdata.replace('1.0.0.0', '1.0.0.1'); } });
    expect((await go(w, [F.b]))[0]).toMatchObject({ status: 'failed', message: expect.stringMatching(/Somebody changed/) });
    expect(w.saves).toEqual([]);
  });
  it('reads the flow back: after a timeout, when nothing changed, and when it was turned off', async () => {
    expect((await go(world({ timeout: true }), [F.b]))[0].status).toBe('switched');
    const before = world().flows[F.b].clientdata;
    expect((await go(world({ onSave: (f) => { f.clientdata = before; } }), [F.b]))[0]).toMatchObject({ status: 'failed', changes: [] });
    expect((await go(world({ onSave: (f) => { f.statecode = 0; } }), [F.b]))[0]).toMatchObject({ status: 'check', message: expect.stringMatching(/now off/) });
  });
  it('stops on cancel and in read-only mode', async () => {
    const stop = new AbortController();
    const w = world({ onSave: () => stop.abort() });
    expect((await go(w, [F.a, F.b], { signal: stop.signal })).map((x) => x.status)).toEqual(['switched', 'cancelled']);
    const ro = world();
    ro.client = makeClient(makeEnv(), ro.t, { settings: { readOnlyMode: true } });
    await expect(go(ro, [F.b])).rejects.toThrow(/read-only/);
  });
  it('hands out a backup before saving, and undoes only its own change', async () => {
    const w = world();
    const original = w.flows[F.a].clientdata;
    let backup: FlowBackup | undefined; let savedBefore = -1;
    await go(w, [F.a], { onBackup: (b) => { backup = b; savedBefore = w.saves.length; } });
    expect(savedBefore).toBe(0);
    expect(backup!.flows[0].clientdata).toBe(original);
    const file = Svc.parseBackup(JSON.stringify(backup), makeEnv().url);
    w.flows[F.a].clientdata = w.flows[F.a].clientdata.replace('1.0.0.0', '2.0.0.0');
    expect((await Svc.run(w.client, file.flows.map(Svc.undoJob), { saveAs: 'me' }))[0].status).toBe('switched');
    expect(w.flows[F.a].clientdata).toBe(original.replace('1.0.0.0', '2.0.0.0'));
    expect((await Svc.run(w.client, file.flows.map(Svc.undoJob), { saveAs: 'me' }))[0].status).toBe('unchanged');
    expect(() => Svc.parseBackup(JSON.stringify(backup), 'https://other.crm.dynamics.com')).toThrow(/belongs to/);
    expect(() => Svc.parseBackup('{"flows":[]}', makeEnv().url)).toThrow(/not a backup/);
  });
});

describe('Flow Connection Reference Switcher screen', () => {
  beforeEach(() => { vi.spyOn(ExportService, 'json').mockImplementation(() => undefined); });
  afterEach(() => { vi.restoreAllMocks(); useAppStore.setState({ environments: [], activeEnvId: null, impersonation: {} }); });
  it('guides from the reference to the flows, switches after confirmation and undoes', async () => {
    const env = makeEnv();
    const w = world();
    const before = w.flows[F.b].clientdata;
    setTransport(w.t);
    await StorageService.set(StorageKeys.environments, [env]);
    useAppStore.setState({ environments: [env], activeEnvId: env.id });
    render(<FlowConnectionSwitcher />);
    const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: 'Which connection reference do you want to replace?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.queryAllByRole('radio')).toEqual([]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'SP old' }));
    expect(screen.getByText('Missing')).toBeInTheDocument();
    next();
    expect(screen.getByRole('heading', { name: 'Which connection reference should the flows use instead?' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    // Only existing references of the same connector are offered.
    expect(screen.getAllByRole('radio').map((r) => r.getAttribute('aria-label'))).toEqual(['SP second', 'SP main']);
    fireEvent.click(screen.getByRole('radio', { name: 'SP main' }));
    next();
    fireEvent.change(screen.getByPlaceholderText('Search flow or owner…'), { target: { value: 'sync' } });
    expect(screen.queryByText('Approve order')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /Sync files/ }));
    next();
    // The review names the old and new connection and the flow; earlier answers can still be changed.
    expect(screen.getByRole('heading', { name: '1 flow will change' })).toBeInTheDocument();
    expect(screen.getByText('Sync files')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'The owner of each flow' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: /New reference/ }));
    expect(screen.getByRole('radio', { name: 'SP main' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: /Review/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Switch 1 flow' }));
    const dialog = await screen.findByRole('dialog');
    expect(w.saves).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Switch' }));
    expect(await screen.findByText('Switched: 1')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '1 flow now uses SP main' })).toBeInTheDocument();
    expect(names(w.flows[F.b])).toEqual(['new_sp_main']);
    expect(ExportService.json).toHaveBeenCalledWith('flow-connections-backup', expect.objectContaining({ format: 'ppsc-flow-connections' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo 1 flow' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(w.flows[F.b].clientdata).toBe(before));
    expect(await screen.findByRole('heading', { name: '1 flow put back' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Switch other flows' }));
    expect(await screen.findByRole('checkbox', { name: 'SP old' })).not.toBeChecked();
  });
  it('refuses a file that is not a backup', async () => {
    const env = makeEnv();
    const w = world();
    setTransport(w.t);
    useAppStore.setState({ environments: [env], activeEnvId: env.id });
    vi.spyOn(ImportService, 'pickText').mockResolvedValue({ name: 'x.json', text: '{}' });
    const notifyError = vi.spyOn(useAppStore.getState(), 'notifyError');
    render(<FlowConnectionSwitcher />);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo from file' }));
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('The backup cannot be used', expect.objectContaining({ message: expect.stringMatching(/not a backup/) })));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(w.saves).toEqual([]);
  });
  const show = (opts: Opts) => {
    const env = makeEnv();
    const w = world(opts);
    setTransport(w.t);
    useAppStore.setState({ environments: [env], activeEnvId: env.id });
    render(<FlowConnectionSwitcher />);
    return { env, w, read: () => w.t.calls.some((c) => /connectionreferences|workflows/.test(c.url)) };
  };
  it.each([['another role', { roles: ['Basic User', 'System Administrator (copy)'] }, /You have: Basic User, System Administrator \(copy\)/], ['no role', { roles: [] }, /no security role/], ['roles that cannot be read', { roles: ['403'] }, /could not be read/]])('is visible but locked with %s', async (_name, opts, text) => {
    const { read } = show(opts);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Only users with the security role System Administrator or System Customizer can use this tool.');
    expect(alert).toHaveTextContent(text);
    expect(alert.className).toMatch(/border-destructive.*text-destructive/);
    expect(screen.getByRole('heading', { name: 'Which connection reference do you want to replace?' })).toBeInTheDocument();
    // Only “Check again” can be used, and nothing was read.
    const usable = [...screen.getAllByRole('button'), ...screen.getAllByRole('textbox'), ...screen.getAllByRole('combobox'), ...screen.getAllByRole('checkbox')].filter((e) => !e.matches(':disabled'));
    expect(usable.map((e) => e.textContent?.trim())).toEqual(['Check again']);
    expect(read()).toBe(false);
  });
  it.each([['System Customizer', { roles: ['Basic User', 'system customizer'] }], ['a role through a team', { roles: [], teamRoles: ['System Administrator'] }]])('opens with %s', async (_name, opts) => {
    show(opts);
    expect(await screen.findByRole('checkbox', { name: 'SP old' })).toBeEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('opens after the role was given and checked again, and looks at the impersonated user', async () => {
    const opts: Opts = { roles: [] };
    const { env, w } = show(opts);
    await screen.findByRole('alert');
    opts.roles = ['System Customizer'];
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByRole('checkbox', { name: 'SP old' })).toBeInTheDocument();
    opts.roles = ['Salesperson'];
    const ctx = makeContext(env);
    act(() => useAppStore.setState({ impersonation: { [env.id]: ctx } }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sarah Developer (impersonated) has: Salesperson');
    expect(screen.queryByRole('checkbox', { name: 'SP old' })).toBeNull();
    expect(w.t.calls.some((c) => c.url.includes(`systemusers(${ctx.target.systemuserid})/systemuserroles_association`))).toBe(true);
  });
});
