import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SolutionMoverService, type MoverSolution } from '../src/shared/services/SolutionMoverService';
import { setTransport } from '../src/shared/services/clientFactory';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { useAppStore } from '../src/ui/state/appStore';
import SolutionComponentMover from '../src/ui/features/solutions/SolutionComponentMover';
import { MockTransport, dvError, json, makeClient, makeEnv } from './helpers';
import { guid } from './fakeDataverse';

type Comp = { solutioncomponentid: string; objectid: string; componenttype: number; rootcomponentbehavior?: number; rootsolutioncomponentid?: string };
const A = guid(1); const B = guid(2);
const TABLE = guid(11); const COLUMN = guid(12); const SCRIPT = guid(13);

/** Dataverse with solutions A and B that keep their component lists; `refuse` makes adding an object fail. */
function world(opts: { refuse?: string; ignore?: string; b?: Comp[] } = {}) {
  const store: Record<string, Comp[]> = {
    [A]: [
      { solutioncomponentid: guid(101), objectid: TABLE, componenttype: 1, rootcomponentbehavior: 1 },
      { solutioncomponentid: guid(102), objectid: COLUMN, componenttype: 2, rootsolutioncomponentid: guid(101) },
      { solutioncomponentid: guid(103), objectid: SCRIPT, componenttype: 61 },
    ],
    [B]: opts.b ?? [],
  };
  const ids: Record<string, string> = { a: A, b: B };
  let n = 200;
  const t = new MockTransport((r) => {
    const p = decodeURIComponent(r.url).split('/api/data/v9.2/')[1];
    const body = r.bodyText ? JSON.parse(r.bodyText) : {};
    if (p === 'AddSolutionComponent') {
      if (body.ComponentId === opts.refuse) return dvError(400, 'cannot add');
      if (body.ComponentId !== opts.ignore) store[ids[body.SolutionUniqueName]].push({ solutioncomponentid: guid(n++), objectid: body.ComponentId, componenttype: body.ComponentType, rootcomponentbehavior: body.DoNotIncludeSubcomponents ? 1 : 0 });
      return json({ id: guid(n) });
    }
    if (p === 'RemoveSolutionComponent') { const s = ids[body.SolutionUniqueName]; store[s] = store[s].filter((c) => c.objectid !== body.SolutionComponent.solutioncomponentid); return json({}); }
    if (p.startsWith('solutions?')) return json({ value: [
      { solutionid: A, uniquename: 'a', friendlyname: 'Alpha', version: '1.0', ismanaged: false }, { solutionid: B, uniquename: 'b', friendlyname: 'Beta', version: '1.0', ismanaged: false },
      { solutionid: guid(3), uniquename: 'm', friendlyname: 'Vendor', version: '1.0', ismanaged: true }, { solutionid: 'fd140aaf-4df4-11dd-bd17-0019b9312238', uniquename: 'Default', friendlyname: 'Default Solution', version: '1.0', ismanaged: false },
    ] });
    if (p.startsWith('solutioncomponents?')) return json({ value: store[p.includes(A) ? A : B] });
    if (p.startsWith('msdyn_solutioncomponentsummaries')) return json({ value: [{ msdyn_componenttype: 1, msdyn_objectid: TABLE, msdyn_displayname: 'Case', msdyn_name: 'incident' }, { msdyn_componenttype: 2, msdyn_objectid: COLUMN, msdyn_displayname: 'Title' }] });
    if (p.startsWith('webresourceset?')) return json({ value: [{ webresourceid: SCRIPT, name: 'new_/main.js' }] });
    return json({ value: [] });
  });
  return { t, store, client: makeClient(makeEnv(), t) };
}
const sol = (id: string, uniqueName: string, o: Partial<MoverSolution> = {}): MoverSolution => ({ id, uniqueName, name: uniqueName, version: '1', managed: false, publisher: '', ...o });
const go = async (w: ReturnType<typeof world>, pick: string[], move: boolean, signal?: AbortSignal) => {
  const all = await SolutionMoverService.components(w.client, A);
  const r = await SolutionMoverService.transfer(w.client, { source: sol(A, 'a'), target: sol(B, 'b'), all, selected: all.filter((c) => pick.includes(c.objectId)), move, addRequired: false, signal });
  return Object.fromEntries(r.map((x) => [x.component.objectId, x.status]));
};
const objects = (l: Comp[]) => l.map((c) => c.objectid).sort();

describe('moving solution components', () => {
  it('names components from the summary, else from their own table', async () => {
    const list = await SolutionMoverService.components(world().client, A);
    expect(list.map((c) => [c.typeName, c.name])).toEqual([['Column', 'Title'], ['Table', 'Case'], ['Web resource', 'new_/main.js']]);
  });
  it('copies only what was selected and leaves the source alone', async () => {
    const w = world();
    expect(await go(w, [TABLE], false)).toEqual({ [TABLE]: 'added' });
    expect(w.store[B]).toMatchObject([{ objectid: TABLE, rootcomponentbehavior: 1 }]);
    expect(w.store[A]).toHaveLength(3);
  });
  it('moves a table with its parts, removing only after the target was checked', async () => {
    const w = world();
    expect(await go(w, [TABLE], true)).toEqual({ [TABLE]: 'moved', [COLUMN]: 'moved' });
    expect(objects(w.store[B])).toEqual([TABLE, COLUMN].sort());
    expect(objects(w.store[A])).toEqual([SCRIPT]);
    const steps = w.t.calls.map((c) => c.url.split('/').pop()!.split('?')[0]);
    expect(steps.lastIndexOf('AddSolutionComponent')).toBeLessThan(steps.indexOf('RemoveSolutionComponent'));
    expect(steps.slice(steps.lastIndexOf('AddSolutionComponent'), steps.indexOf('RemoveSolutionComponent'))).toContain('solutioncomponents');
  });
  it('keeps a table in the source when one of its parts could not be added', async () => {
    const w = world({ refuse: COLUMN });
    expect(await go(w, [TABLE], true)).toEqual({ [TABLE]: 'kept', [COLUMN]: 'failed' });
    expect(w.store[A]).toHaveLength(3);
  });
  it('does not trust an answer without a result: nothing is removed', async () => {
    const w = world({ ignore: SCRIPT });
    expect(await go(w, [SCRIPT], true)).toEqual({ [SCRIPT]: 'failed' });
    expect(w.store[A]).toHaveLength(3);
  });
  it('recognises what the target has, also as part of a complete table, and widens an incomplete table', async () => {
    const full = world({ b: [{ solutioncomponentid: guid(90), objectid: TABLE, componenttype: 1, rootcomponentbehavior: 0 }] });
    expect(await go(full, [TABLE, COLUMN], false)).toEqual({ [TABLE]: 'already', [COLUMN]: 'already' });
    const shell = world({ b: [{ solutioncomponentid: guid(90), objectid: TABLE, componenttype: 1, rootcomponentbehavior: 2 }] });
    expect(await go(shell, [TABLE], false)).toEqual({ [TABLE]: 'added' });
  });
  it('removes nothing after a cancel', async () => {
    const w = world();
    expect(await go(w, [SCRIPT], true, AbortSignal.abort()).catch(() => 'aborted')).toBeTruthy();
    expect(w.store[A]).toHaveLength(3);
  });
  it('refuses managed or default targets, and moving out of them', async () => {
    const { client, t } = world();
    const base = { all: [], selected: [], addRequired: false };
    await expect(SolutionMoverService.transfer(client, { ...base, source: sol(A, 'a'), target: sol(B, 'b', { managed: true }), move: false })).rejects.toThrow(/unmanaged/);
    await expect(SolutionMoverService.transfer(client, { ...base, source: sol(A, 'Default'), target: sol(B, 'b'), move: true })).rejects.toThrow(/not moved/);
    expect(t.calls).toHaveLength(0);
  });
});

describe('Solution Component Mover screen', () => {
  afterEach(() => useAppStore.setState({ environments: [], activeEnvId: null }));
  it('moves after confirmation, and keeps a selection that a filter hides', async () => {
    const env = makeEnv();
    const w = world();
    setTransport(w.t);
    await StorageService.set(StorageKeys.environments, [env]);
    useAppStore.setState({ environments: [env], activeEnvId: env.id });
    render(<SolutionComponentMover />);
    const target = await screen.findByLabelText('Target solution');
    expect(Array.from(target.querySelectorAll('option')).map((o) => o.textContent)).toEqual(['Choose an unmanaged solution', 'Alpha (1.0)', 'Beta (1.0)']);
    fireEvent.change(screen.getByLabelText('Source solution'), { target: { value: A } });
    fireEvent.change(target, { target: { value: B } });
    await screen.findByText('new_/main.js');
    for (const type of ['Web resource', 'Table']) {
      fireEvent.change(screen.getByLabelText('Component type'), { target: { value: type } });
      fireEvent.click(screen.getAllByRole('checkbox').at(-1)!);
    }
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'move' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move 3' }));
    expect(w.store[A]).toHaveLength(3);
    fireEvent.click(await screen.findByRole('button', { name: 'Move' }));
    expect(await screen.findByText('Moved: 3')).toBeInTheDocument();
    await waitFor(() => expect(w.store[A]).toHaveLength(0));
  });
});
