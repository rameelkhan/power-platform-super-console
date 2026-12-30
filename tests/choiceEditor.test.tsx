import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ChoiceService, type ChoiceSet } from '../src/shared/services/ChoiceService';
import { ChoiceEditService, draftsOf, planChanges, rebase, suggestValue, type OptionDraft } from '../src/shared/services/ChoiceEditService';
import { MetadataService } from '../src/shared/services/MetadataService';
import { setTransport } from '../src/shared/services/clientFactory';
import { useAppStore } from '../src/ui/state/appStore';
import OptionSetExplorer from '../src/ui/features/optionSets/OptionSetExplorer';
import { MockTransport, dvError, header, json, makeClient, makeEnv } from './helpers';

type Row = Record<string, any>;
const label = (t: Record<number, string>) => ({ UserLocalizedLabel: t[1033] ? { Label: t[1033], LanguageCode: 1033 } : null, LocalizedLabels: Object.entries(t).map(([l, x]) => ({ Label: x, LanguageCode: Number(l) })) });
const option = (Value: number, t: Record<number, string>, more: Row = {}): Row => ({ Value, Label: label(t), Description: label({}), Color: null, ...more });
const texts = (l: Row): Record<number, string> => Object.fromEntries((l?.LocalizedLabels ?? []).map((x: Row) => [x.LanguageCode, x.Label]));

/** A small Dataverse that keeps its choices, with English, Arabic and French enabled. */
function world(opts: { fail?: string; ignore?: string; failPublish?: boolean; used?: number; falseGlobal?: boolean; records?: Row[]; lockedRecord?: string; languages?: number[] } = {}) {
  const sets: Record<string, Row> = {
    new_tier: { Name: 'new_tier', MetadataId: '11111111-0000-0000-0000-000000000001', IsGlobal: true, IsCustomizable: { Value: true }, DisplayName: label({ 1033: 'Tier' }), Options: [option(1, { 1033: 'Gold', 1025: 'ذهبي' }), option(2, { 1033: 'Silver' })] },
    new_category: { Name: 'new_request_new_category', MetadataId: 'c', IsGlobal: false, Options: [option(100, { 1033: 'A', 1025: 'أ', 1036: 'A-fr' }, { Description: label({ 1033: 'First' }) }), option(101, { 1033: 'B' }), option(102, { 1033: 'C' })] },
    statuscode: { Name: 's', IsGlobal: false, Options: [option(1, { 1033: 'Active' }, { State: 0 }), option(2, { 1033: 'Inactive' }, { State: 1 })] },
    statecode: { Name: 't', IsGlobal: false, Options: [option(0, { 1033: 'Active' }), option(1, { 1033: 'Inactive' })] },
  };
  const kinds: Record<string, string> = { Picklist: 'new_category', Status: 'statuscode', State: 'statecode' };
  const attribute = (name: string) => ({ LogicalName: name, DisplayName: label({ 1033: name }), IsCustomizable: { Value: true }, OptionSet: sets[name], GlobalOptionSet: null });
  const sent: { action: string; body: Row }[] = [];
  const t = new MockTransport((r) => {
    const p = decodeURIComponent(r.url).split('/api/data/v9.2/')[1];
    const body = r.bodyText ? JSON.parse(r.bodyText) : undefined;
    if (r.method === 'PATCH') {
      const id = p.match(/\((.+)\)/)![1];
      sent.push({ action: `PATCH ${id}`, body });
      if (id === opts.lockedRecord) return dvError(400, 'record is locked');
      Object.assign(opts.records!.find((x) => x.new_requestid === id)!, body);
      return { status: 204 };
    }
    if (r.method === 'POST') {
      sent.push({ action: p, body });
      if (p === 'PublishXml') return opts.failPublish ? dvError(400, 'locked') : { status: 204 };
      if (opts.falseGlobal && body.OptionSetName) return dvError(400, 'Cannot access directly the option set because the option set is not Global');
      if (p === opts.fail) return dvError(400, 'refused');
      if (p === opts.ignore) return { status: 204 };
      const set = sets[body.OptionSetName ?? body.AttributeLogicalName];
      const at = set.Options.findIndex((o: Row) => o.Value === body.Value);
      if (p === 'InsertOptionValue' || p === 'InsertStatusValue') set.Options.push(option(body.Value, texts(body.Label), { Description: label(texts(body.Description)), Color: body.Color ?? null, ...(p === 'InsertStatusValue' ? { State: body.StateCode } : {}) }));
      if (p === 'DeleteOptionValue') set.Options.splice(at, 1);
      if (p === 'OrderOption') set.Options = body.Values.map((v: number) => set.Options.find((o: Row) => o.Value === v));
      if (p === 'UpdateOptionValue' || p === 'UpdateStateValue') {
        const o = set.Options[at];
        const merged = (old: Row, now?: Row) => label(body.MergeLabels ? { ...texts(old), ...texts(now ?? {}) } : texts(now ?? {}));
        set.Options[at] = { ...o, Label: merged(o.Label, body.Label), Description: merged(o.Description, body.Description), Color: body.Color ?? o.Color };
      }
      return json({});
    }
    if (p.startsWith('RetrieveProvisionedLanguages')) return json({ RetrieveProvisionedLanguages: opts.languages ?? [1025, 1033, 1036] });
    if (p.startsWith('organizations?')) return json({ value: [{ languagecode: 1033 }] });
    if (p.startsWith('solutions?')) return json({ value: [{ uniquename: 'core', friendlyname: 'Core', publisherid: { customizationoptionvalueprefix: 72700 } }] });
    if (p.startsWith('GlobalOptionSetDefinitions(')) return json(sets.new_tier);
    if (p.startsWith('GlobalOptionSetDefinitions')) return json({ value: [sets.new_tier] });
    if (p.startsWith('RetrieveDependentComponents')) return json({ value: [{ dependentcomponenttype: 2, dependentcomponentobjectid: 'aaaa', dependentcomponentparentid: 'eeee' }, { dependentcomponenttype: 26, dependentcomponentobjectid: 'view' }] });
    if (p.startsWith('EntityDefinitions(eeee)/Attributes(aaaa)')) return json({ LogicalName: 'new_tiers', AttributeTypeName: { Value: 'MultiSelectPicklistType' } });
    const one = p.match(/Attributes\(LogicalName='(\w+)'\)/);
    if (one) return json(attribute(one[1]));
    const cast = p.match(/Attributes\/Microsoft\.Dynamics\.CRM\.(\w+?)AttributeMetadata/);
    if (cast) return json({ value: kinds[cast[1]] ? [attribute(kinds[cast[1]])] : [] });
    if (/^EntityDefinitions\((eeee|LogicalName='new_request')\)\?/.test(p)) return json({ LogicalName: 'new_request', EntitySetName: 'new_requests', PrimaryIdAttribute: 'new_requestid' });
    if (p.startsWith('new_requests?') && opts.records) {
      const [, col, value] = p.match(/filter=(\w+) eq (\d+)/) ?? p.match(/PropertyName='(\w+)',PropertyValues=\['(\d+)'\]/)!;
      const found = opts.records.filter((x) => String(x[col] ?? '').split(',').includes(value));
      return json({ '@odata.count': found.length, value: p.includes('$top=1') ? found.slice(0, 1) : found });
    }
    if (p.startsWith('new_requests?')) return json({ '@odata.count': opts.used ?? 0, value: opts.used ? [{}] : [] });
    return json({ value: [] });
  });
  return { t, sets, sent, client: makeClient(makeEnv(), t) };
}

const globalOf = async (w: ReturnType<typeof world>) => (await ChoiceService.listGlobal(w.client))[0];
const localOf = async (w: ReturnType<typeof world>, name = 'new_category') => (await ChoiceService.listForEntity(w.client, 'new_request')).find((c) => c.name === name)!;
const added = (more: Partial<OptionDraft> = {}): OptionDraft => ({ id: 'n1', isNew: true, value: '', labels: { 1033: 'New', 1025: 'جديد', 1036: 'Nouveau' }, descriptions: {}, color: '', ...more });
const plan = (c: ChoiceSet, rows: OptionDraft[], prefix?: number) => { const p = planChanges(c, rows, 1033, prefix); expect(p.problems).toEqual([]); return p.changes; };
const actions = (w: ReturnType<typeof world>) => w.sent.map((s) => s.action);

afterEach(() => { MetadataService.clearCache(); useAppStore.setState({ environments: [], activeEnvId: null }); });

describe('planning the changes', () => {
  it('suggests a free value in the range of the publisher', () => {
    expect([suggestValue([]), suggestValue([5, 9]), suggestValue([5], 72700), suggestValue([727000000, 727000004], 72700), suggestValue([727009999], 72700)]).toEqual([100000000, 10, 727000000, 727000005, 727000000]);
  });
  it('finds nothing to do, and reports what is missing or wrong', async () => {
    const c = await localOf(world()); const rows = draftsOf(c);
    expect(planChanges(c, rows, 1033)).toEqual({ changes: [], problems: [] });
    const problems = (r: OptionDraft[]) => planChanges(c, r, 1033).problems.join(' ');
    expect(problems([...rows, added({ labels: { 1025: 'جديد' } })])).toMatch(/base language, English/);
    expect(problems([...rows, added({ value: '101' })])).toMatch(/already used/);
    expect(problems([...rows.map((r) => (r.value === '101' ? { ...r, removed: true } : r)), added({ value: '101' })])).toMatch(/option you are removing/);
    expect(problems([...rows, added({ value: '1.5' })])).toMatch(/whole number/);
    expect(problems([...rows, added({ color: 'red' })])).toMatch(/colour/);
    expect(problems(rows.map((r) => ({ ...r, removed: true })))).toMatch(/at least one option/);
  });
  it('needs a status for a new status reason and keeps one per status', async () => {
    const c = await localOf(world(), 'statuscode'); const rows = draftsOf(c);
    expect(planChanges(c, [...rows, added()], 1033).problems.join()).toMatch(/choose the status/);
    expect(planChanges(c, [{ ...rows[0], removed: true }, rows[1]], 1033).problems.join()).toMatch(/Status 0 needs/);
  });
});

describe('saving', () => {
  it('adds, changes, removes and orders the options of a local choice in every language', async () => {
    const w = world(); const c = await localOf(w); const [a, b, last] = draftsOf(c);
    const rows = [added({ color: '#112233', descriptions: { 1036: 'Texte' } }), { ...a, labels: { ...a.labels, 1025: 'ألف' } }, { ...b, removed: true }, last];
    const r = await ChoiceEditService.apply(w.client, c, plan(c, rows, 72700), { solution: 'core' });
    expect(r.results.map((x) => [x.change.type, x.ok])).toEqual([['add', true], ['update', true], ['remove', true], ['order', true]]);
    expect(actions(w)).toEqual(['InsertOptionValue', 'UpdateOptionValue', 'DeleteOptionValue', 'OrderOption', 'PublishXml']);
    expect(w.sent.slice(0, 4).every((s) => s.body.EntityLogicalName === 'new_request' && s.body.AttributeLogicalName === 'new_category' && s.body.SolutionUniqueName === 'core' && !('OptionSetName' in s.body))).toBe(true);
    expect(texts(w.sent[0].body.Label)).toEqual({ 1033: 'New', 1025: 'جديد', 1036: 'Nouveau' });
    expect(w.sent[1].body).toMatchObject({ MergeLabels: true, Label: { LocalizedLabels: [{ Label: 'ألف', LanguageCode: 1025 }] } });
    expect(w.sent[4].body.ParameterXml).toContain('<entity>new_request</entity>');
    expect(r.current!.options.map((o) => o.value)).toEqual([727000000, 100, 102]);
    expect(r.current!.options[1].labels).toEqual({ 1033: 'A', 1025: 'ألف', 1036: 'A-fr' });
  });
  it('changes a global choice by its name and publishes it', async () => {
    const w = world(); const c = await globalOf(w); const rows = draftsOf(c);
    const r = await ChoiceEditService.apply(w.client, c, plan(c, [{ ...rows[0], removed: true }, { ...rows[1], labels: { ...rows[1].labels, 1025: 'فضي' } }, added({ value: '7' })]));
    expect(r.results.every((x) => x.ok)).toBe(true);
    expect(w.sent.slice(0, 3).every((s) => s.body.OptionSetName === 'new_tier' && !('EntityLogicalName' in s.body))).toBe(true);
    expect(w.sent.at(-1)!.body.ParameterXml).toContain('<optionset>new_tier</optionset>');
    expect(r.current!.options.map((o) => [o.value, o.labels[1025]])).toEqual([[2, 'فضي'], [7, 'جديد']]);
  });
  it('sends all texts when one is cleared, so that the others stay', async () => {
    const w = world(); const c = await localOf(w); const [a, ...rest] = draftsOf(c);
    const r = await ChoiceEditService.apply(w.client, c, plan(c, [{ ...a, labels: { ...a.labels, 1036: '' } }, ...rest]));
    expect(w.sent[0].body.MergeLabels).toBe(false);
    expect(r.results[0].ok).toBe(true);
    expect(r.current!.options[0]).toMatchObject({ labels: { 1033: 'A', 1025: 'أ' }, descriptions: { 1033: 'First' } });
  });
  it('uses the status actions for status reasons and statuses', async () => {
    const w = world(); const reasons = await localOf(w, 'statuscode'); const states = await localOf(w, 'statecode');
    await ChoiceEditService.apply(w.client, reasons, plan(reasons, [...draftsOf(reasons), added({ state: 1 })]));
    expect(w.sent[0]).toMatchObject({ action: 'InsertStatusValue', body: { StateCode: 1 } });
    await ChoiceEditService.apply(w.client, states, plan(states, draftsOf(states).map((r) => ({ ...r, labels: { ...r.labels, 1036: 'x' } }))), { solution: 'core' });
    expect(w.sent[2].action).toBe('UpdateStateValue');
    expect(w.sent[2].body).not.toHaveProperty('SolutionUniqueName');
  });
  it('falls back to the column when Dataverse says that the choice is not global', async () => {
    const w = world({ falseGlobal: true }); const c = { ...(await localOf(w)), isGlobal: true, globalName: 'new_request_new_category' };
    const r = await ChoiceEditService.apply(w.client, c, plan(c, [...draftsOf(c), added()]));
    expect(r.results[0].ok).toBe(true);
    expect(w.sent.at(-1)!.body.ParameterXml).not.toContain('optionset');
  });
  it('continues after a failure and orders only what exists', async () => {
    const w = world({ fail: 'InsertOptionValue' }); const c = await localOf(w); const [a, b, d] = draftsOf(c); const rows = [added(), b, a, d];
    const r = await ChoiceEditService.apply(w.client, c, plan(c, rows));
    expect(r.results.map((x) => [x.ok, x.message])).toEqual([[false, 'refused'], [true, undefined]]);
    expect(w.sent[1].body.Values).toEqual([101, 100, 102]);
    expect(rebase(rows, r.current!, r.applied).filter((x) => x.isNew)).toHaveLength(1);
  });
  it('reports a change that did not stick and a failed publish', async () => {
    const w = world({ ignore: 'DeleteOptionValue' }); const c = await localOf(w); const [a, ...rest] = draftsOf(c);
    expect((await ChoiceEditService.apply(w.client, c, plan(c, [{ ...a, removed: true }, ...rest]))).results[0]).toMatchObject({ ok: false, message: expect.stringMatching(/still reports/) });
    const v = world({ failPublish: true }); const d = await localOf(v);
    expect(await ChoiceEditService.apply(v.client, d, plan(d, [...draftsOf(d), added()]))).toMatchObject({ publishError: 'locked', results: [{ ok: true }] });
  });
  it('refuses to save over a change made by someone else', async () => {
    const w = world(); const c = await localOf(w); w.sets.new_category.Options.push(option(500, { 1033: 'Other' }));
    await expect(ChoiceEditService.apply(w.client, c, plan(c, [...draftsOf(c), added()]))).rejects.toThrow(/someone else/);
    expect(w.sent).toEqual([]);
  });
  it('finds the columns of a global choice and counts the records', async () => {
    const w = world({ used: 5000 }); const cols = await ChoiceEditService.columnsOf(w.client, await globalOf(w));
    expect(cols).toEqual([{ table: 'new_request', column: 'new_tiers', multi: true, entitySet: 'new_requests', idColumn: 'new_requestid' }]);
    expect(await ChoiceEditService.usage(w.client, cols, [1])).toEqual([{ value: 1, column: 'new_request.new_tiers', count: 5000, more: true }]);
    expect(decodeURIComponent(w.t.last.url)).toContain("ContainValues(PropertyName='new_tiers',PropertyValues=['1'])");
  });
});

describe('changing the value of an option', () => {
  const renumber = (rows: OptionDraft[], from: number, to: string) => rows.map((r) => (r.from === from ? { ...r, value: to } : r));
  it('accepts only a free whole number', async () => {
    const c = await localOf(world()); const rows = draftsOf(c);
    const problems = (to: string) => planChanges(c, renumber(rows, 100, to), 1033).problems.join();
    expect([problems(''), problems('x'), problems('101'), problems('200')]).toEqual([expect.stringMatching(/whole number/), expect.stringMatching(/whole number/), expect.stringMatching(/already used/), '']);
    expect(planChanges(c, renumber(rows, 100, '200'), 1033).changes.map((x) => x.type)).toEqual(['renumber', 'order']);
  });
  it('adds the new value, publishes, moves the records, then removes the old value and keeps its place and texts', async () => {
    const records = [{ new_requestid: 'r1', new_category: 100 }, { new_requestid: 'r2', new_category: 101 }, { new_requestid: 'r3', new_category: 100 }];
    const w = world({ records }); w.sets.new_category.Options[0].ExternalValue = 'ext'; const c = await localOf(w);
    const r = await ChoiceEditService.apply(w.client, c, plan(c, renumber(draftsOf(c), 100, '200')), { execution: { bypassBusinessLogicExecution: { customSync: true, customAsync: true }, suppressCallbackRegistrationExpanderJob: false } });
    expect(r.results.every((x) => x.ok)).toBe(true);
    expect(actions(w)).toEqual(['InsertOptionValue', 'PublishXml', 'PATCH r1', 'PATCH r3', 'DeleteOptionValue', 'OrderOption', 'PublishXml']);
    expect(w.sent[0].body).toMatchObject({ Value: 200, ExternalValue: 'ext' });
    expect(records.map((x) => x.new_category)).toEqual([200, 101, 200]);
    expect(r.current!.options.map((o) => o.value)).toEqual([200, 101, 102]);
    expect(r.current!.options[0]).toMatchObject({ labels: { 1033: 'A', 1025: 'أ', 1036: 'A-fr' }, descriptions: { 1033: 'First' } });
    const patch = w.t.calls.find((x) => x.method === 'PATCH')!;
    expect([header(patch, 'If-Match'), header(patch, 'MSCRM.BypassBusinessLogicExecution')]).toEqual(['*', 'CustomSync,CustomAsync']);
  });
  it('changes one value inside a multi-select column of a global choice', async () => {
    const records = [{ new_requestid: 'r1', new_tiers: '1,2' }, { new_requestid: 'r2', new_tiers: '2' }];
    const w = world({ records }); const c = await globalOf(w);
    const r = await ChoiceEditService.apply(w.client, c, plan(c, renumber(draftsOf(c), 1, '50')));
    expect(r.results.every((x) => x.ok)).toBe(true);
    expect(records.map((x) => x.new_tiers)).toEqual(['50,2', '2']);
    expect(w.sent[0].body).toMatchObject({ OptionSetName: 'new_tier', Value: 50 });
  });
  it('sends the status with a status reason', async () => {
    const w = world({ records: [{ new_requestid: 'r1', statuscode: 2 }] }); const c = await localOf(w, 'statuscode');
    await ChoiceEditService.apply(w.client, c, plan(c, renumber(draftsOf(c), 2, '9')));
    expect(w.sent[0]).toMatchObject({ action: 'InsertStatusValue', body: { StateCode: 1 } });
    expect(w.sent.find((s) => s.action === 'PATCH r1')!.body).toEqual({ statecode: 1, statuscode: 9 });
  });
  it('keeps the old option when a record cannot be changed, when publishing fails and when cancelled', async () => {
    const make = () => [{ new_requestid: 'r1', new_category: 100 }, { new_requestid: 'r2', new_category: 100 }];
    const w = world({ records: make(), lockedRecord: 'r1' }); const c = await localOf(w); const rows = renumber(draftsOf(c), 100, '200');
    const r = await ChoiceEditService.apply(w.client, c, plan(c, rows));
    expect(r.results[0]).toMatchObject({ ok: false, message: expect.stringMatching(/1 record\(s\).*record is locked.*old option 100 was kept/) });
    expect(actions(w)).not.toContain('DeleteOptionValue');
    expect(r.current!.options.map((o) => o.value).sort()).toEqual([100, 101, 102, 200]);
    expect(rebase(rows, r.current!, r.applied).map((x) => [x.from, x.value])).toEqual([[100, '100'], [101, '101'], [102, '102'], [200, '200']]);

    const v = world({ records: make(), failPublish: true }); const d = await localOf(v);
    expect((await ChoiceEditService.apply(v.client, d, plan(d, renumber(draftsOf(d), 100, '200')))).results[0].message).toMatch(/not published.*100 was kept/);
    expect(actions(v).some((a) => a.startsWith('PATCH') || a === 'DeleteOptionValue')).toBe(false);

    const x = world({ records: make() }); const e = await localOf(x); const stop = new AbortController();
    const cancelled = await ChoiceEditService.apply(x.client, e, plan(e, renumber(draftsOf(e), 100, '200')), { signal: stop.signal, onProgress: (t) => { if (t.includes('record(s)')) stop.abort(); } });
    expect(cancelled.results[0].message).toMatch(/kept/);
    expect(actions(x)).not.toContain('DeleteOptionValue');
  });
  const setValues = (rows: OptionDraft[], to: Record<number, string>) => rows.map((r) => (to[r.from!] ? { ...r, value: to[r.from!] } : r));
  const dm = (more: Parameters<typeof world>[0] = {}) => {
    const records = [{ new_requestid: 'r1', new_category: 0 }, { new_requestid: 'r2', new_category: 1 }];
    const w = world({ records, ...more });
    w.sets.new_category.Options = [option(0, { 1033: 'DM-1' }), option(1, { 1033: 'DM-2' })];
    return { w, records };
  };
  it('moves values up in one save: 0 to 1 while 1 becomes 2', async () => {
    const { w, records } = dm(); const c = await localOf(w);
    const r = await ChoiceEditService.apply(w.client, c, plan(c, setValues(draftsOf(c), { 0: '1', 1: '2' })));
    expect(r.results.every((x) => x.ok)).toBe(true);
    expect(records.map((x) => x.new_category)).toEqual([1, 2]);
    expect(r.current!.options.map((o) => [o.value, o.label])).toEqual([[1, 'DM-1'], [2, 'DM-2']]);
    expect(actions(w).filter((a) => a.startsWith('PATCH'))).toEqual(['PATCH r2', 'PATCH r1']);
  });
  it('exchanges two values through a temporary one', async () => {
    const { w, records } = dm(); const c = await localOf(w);
    const r = await ChoiceEditService.apply(w.client, c, plan(c, setValues(draftsOf(c), { 0: '1', 1: '0' })));
    expect(r.results.every((x) => x.ok)).toBe(true);
    expect(records.map((x) => x.new_category)).toEqual([1, 0]);
    expect(r.current!.options.map((o) => [o.value, o.label])).toEqual([[1, 'DM-1'], [0, 'DM-2']]);
  });
  it('never mixes records when the first of two dependent changes fails', async () => {
    const { w, records } = dm({ lockedRecord: 'r2' }); const c = await localOf(w); const rows = setValues(draftsOf(c), { 0: '1', 1: '2' });
    const r = await ChoiceEditService.apply(w.client, c, plan(c, rows));
    expect(r.results.filter((x) => x.change.type === 'renumber').every((x) => !x.ok)).toBe(true);
    expect(records.map((x) => x.new_category)).toEqual([0, 1]);
    expect(actions(w)).not.toContain('DeleteOptionValue');
  });
  it('keeps every label with its own value when the second change fails', async () => {
    const { w, records } = dm({ lockedRecord: 'r1' }); const c = await localOf(w); const rows = setValues(draftsOf(c), { 0: '1', 1: '2' });
    const r = await ChoiceEditService.apply(w.client, c, plan(c, rows));
    expect(records.map((x) => x.new_category)).toEqual([0, 2]);
    const after = rebase(rows, r.current!, r.applied);
    expect(after.map((x) => [x.from, x.labels[1033]])).toEqual([[0, 'DM-1'], [2, 'DM-2'], [1, 'DM-1']]);
    expect(new Set(after.map((x) => x.id)).size).toBe(3);
  });
  it('still refuses two options with the same final value', async () => {
    const { w } = dm(); const c = await localOf(w);
    expect(planChanges(c, setValues(draftsOf(c), { 0: '2', 1: '2' }), 1033).problems.join()).toMatch(/2 is already used/);
  });
  it('checks the column itself too when a choice is wrongly reported as global', async () => {
    const w = world(); const c = { ...(await localOf(w)), isGlobal: true, globalName: 'x' };
    expect((await ChoiceEditService.columnsOf(w.client, c)).map((x) => x.column)).toEqual(['new_category', 'new_tiers']);
  });
});

describe('Option Set Explorer: auto-translate', () => {
  afterEach(() => { delete (globalThis as any).Translator; vi.unstubAllGlobals(); });
  const chrome = () => { (globalThis as any).Translator = { availability: async () => 'available', create: async (o: any) => ({ translate: async (t: string) => `${o.targetLanguage}:${t}` }) }; };
  const edit = async (w: ReturnType<typeof world>) => {
    const env = makeEnv(); setTransport(w.t); useAppStore.setState({ environments: [env], activeEnvId: env.id });
    render(<OptionSetExplorer params={{ entity: 'new_request' }} />);
    const button = await screen.findByRole('button', { name: 'Edit options of new_category' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    return screen.findByRole('button', { name: 'Auto-translate' });
  };
  const box = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
  it('fills only what is missing, marks it, and saves it after the review', async () => {
    chrome(); const w = world(); fireEvent.click(await edit(w));
    // Arabic and French of B and C, and of the only description. Existing translations stay.
    fireEvent.click(await screen.findByRole('button', { name: 'Translate 6 labels' }));
    await waitFor(() => expect(box('Arabic label of option 101').value).toBe('ar:B'));
    expect([box('Arabic label of option 100').value, box('French label of option 102').value]).toEqual(['أ', 'fr:C']);
    expect(box('French description of option 100').value).toBe('fr:First'); // opened by itself
    expect(w.sent).toEqual([]);
    expect(screen.getAllByText('auto')).toHaveLength(6);
    fireEvent.change(box('Arabic label of option 101'), { target: { value: 'ب' } });
    expect(screen.getAllByText('auto')).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Review and save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(texts(w.sets.new_category.Options[1].Label)).toEqual({ 1033: 'B', 1025: 'ب', 1036: 'fr:B' });
    expect(texts(w.sets.new_category.Options[0].Description)).toEqual({ 1033: 'First', 1025: 'ar:First', 1036: 'fr:First' });
  });
  it('translates the ticked options, a new one too, and leaves out removed ones', async () => {
    chrome(); const w = world(); const auto = await edit(w);
    fireEvent.click(screen.getByRole('button', { name: 'Add option' }));
    fireEvent.change(box('English label of new option 103'), { target: { value: 'New' } });
    for (const n of ['Select option 101', 'Select option 102', 'Select new option 103']) fireEvent.click(screen.getByLabelText(n));
    fireEvent.click(screen.getByRole('button', { name: 'Remove option 102' }));
    fireEvent.click(auto);
    expect(await screen.findByText('Selected rows (2)')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Translate 4 labels' }));
    await waitFor(() => expect(box('French label of new option 103').value).toBe('fr:New'));
    expect([box('French label of option 101').value, box('French label of option 102').value]).toEqual(['fr:B', '']);
  });
  it('needs consent for the web service, and a second language', async () => {
    const fetched = vi.fn(); vi.stubGlobal('fetch', fetched);
    fireEvent.click(await edit(world()));
    expect(await screen.findByRole('button', { name: 'Translate 6 labels' })).toBeDisabled();
    expect(fetched).not.toHaveBeenCalled();
    cleanup(); MetadataService.clearCache();
    const auto = await edit(world({ languages: [1033] }));
    expect(auto).toBeDisabled();
    expect(auto).toHaveAttribute('title', 'Only one language is provisioned');
    expect(screen.queryByLabelText('Select all options')).toBeNull();
  });
});

describe('Option Set Explorer: editing', () => {
  const start = (w: ReturnType<typeof world>, entity?: string, env = makeEnv()) => {
    setTransport(w.t); useAppStore.setState({ environments: [env], activeEnvId: env.id });
    render(<OptionSetExplorer params={entity ? { entity } : undefined} />);
  };
  it('adds an option with a label for each enabled language', async () => {
    const w = world(); start(w, 'new_request');
    const button = await screen.findByRole('button', { name: 'Edit options of new_category' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole('button', { name: 'Add option' }));
    for (const [l, t] of [['English', 'New'], ['Arabic', 'جديد'], ['French', 'Nouveau']]) fireEvent.change(screen.getByLabelText(`${l} label of new option 103`), { target: { value: t } });
    fireEvent.click(screen.getByRole('button', { name: 'Review and save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(texts(w.sets.new_category.Options[3].Label)).toEqual({ 1033: 'New', 1025: 'جديد', 1036: 'Nouveau' });
    expect(screen.getByText('103')).toBeInTheDocument();
  });
  it('warns about records and columns before an option of a global choice is removed', async () => {
    const w = world({ used: 12 }); start(w);
    fireEvent.click(await screen.findByText('new_tier'));
    const button = await screen.findByRole('button', { name: 'Edit options of Tier' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByText(/Used by 1 column/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove option 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review and save' }));
    expect(await screen.findByText('Removed options are still used')).toBeInTheDocument();
    expect(screen.getByText(/12 record/)).toBeInTheDocument();
    expect(w.sent).toEqual([]);
    fireEvent.click(within(screen.getAllByRole('dialog').at(-1)!).getByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(w.sets.new_tier.Options).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('says how many records get the new value before it is changed', async () => {
    const records = [{ new_requestid: 'r1', new_category: 100 }]; const w = world({ records }); start(w, 'new_request');
    const button = await screen.findByRole('button', { name: 'Edit options of new_category' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    fireEvent.change(await screen.findByLabelText('Value of option 100'), { target: { value: '200' } });
    expect(screen.getByLabelText('Suppress Power Automate flows')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Review and save' }));
    expect(await screen.findByText(/1 record\(s\) from 100 to 200/)).toBeInTheDocument();
    expect(w.sent).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(records[0].new_category).toBe(200);
    expect(w.sets.new_category.Options.map((o: Row) => o.Value)).toEqual([200, 101, 102]);
  });
  it('is not available in read-only mode', async () => {
    start(world(), 'new_request', makeEnv({ readOnly: true }));
    expect(await screen.findByRole('button', { name: 'Edit options of new_category' })).toBeDisabled();
  });
});
