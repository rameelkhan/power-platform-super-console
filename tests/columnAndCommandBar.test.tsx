import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import * as page from '../src/injected/pageFunctions';
import { describeColumn } from '../src/shared/services/ColumnMetadataService';
import { CommandBarService, explainModern, explainRibbon, markLive, summarize, valueColumns, type LiveBar, type RuleFacts } from '../src/shared/services/CommandBarService';
import { ExportService } from '../src/shared/services/ExportService';
import { createZip } from '../src/shared/services/codegen/zip';
import { bytesToBase64 } from '../src/shared/utils/encoding';
import CommandBarExplainer from '../src/ui/features/commandBar/CommandBarExplainer';
import ColumnMetadata from '../src/ui/features/columnMetadata/ColumnMetadata';
import { Capped } from '../src/ui/components/common';
import { useClient } from '../src/ui/hooks/useEnv';
import { useAppStore } from '../src/ui/state/appStore';
import { MockTransport, json, makeClient, makeEnv } from './helpers';

/** Column Metadata, Explain Command Bar Buttons and the sliced form reading, against MOCKED Dataverse and Xrm. */
const isolated = <T extends (...a: any[]) => any>(fn: T): T => new Function(`return (${fn.toString()})`)() as T;
const RIBBON = `<RibbonDefinitions><RibbonDefinition><UI><Ribbon><Tabs><Tab Id="t"><Groups><Group Id="g"><Controls>
  <Button Id="Mscrm.Form.account.Save" Command="save" LabelText="$Resources:Save" />
  <Button Id="new.Approve" Command="approve" LabelText="Approve" />
  <FlyoutAnchor Id="new.More" Command="none" LabelText="More"><Menu><MenuSection><Controls><Button Id="new.Script" Command="script" LabelText="Scripted" /></Controls></MenuSection></Menu></FlyoutAnchor>
</Controls></Group></Groups></Tab></Tabs></Ribbon></UI>
<CommandDefinitions>
  <CommandDefinition Id="save"><EnableRules><EnableRule Id="state" /></EnableRules><DisplayRules><DisplayRule Id="write" /></DisplayRules><Actions /></CommandDefinition>
  <CommandDefinition Id="approve"><EnableRules><EnableRule Id="value" /></EnableRules><DisplayRules /><Actions><JavaScriptFunction FunctionName="A.go" Library="$webresource:a.js" /></Actions></CommandDefinition>
  <CommandDefinition Id="script"><EnableRules><EnableRule Id="js" /></EnableRules><DisplayRules /><Actions /></CommandDefinition>
  <CommandDefinition Id="none"><EnableRules /><DisplayRules /><Actions /></CommandDefinition>
</CommandDefinitions>
<RuleDefinitions><DisplayRules><DisplayRule Id="write"><EntityPrivilegeRule PrivilegeType="Write" PrivilegeDepth="Basic" /></DisplayRule></DisplayRules>
<EnableRules>
  <EnableRule Id="state"><OrRule><Or><FormStateRule State="Create" /></Or><Or><FormStateRule State="Existing" /></Or></OrRule></EnableRule>
  <EnableRule Id="value"><ValueRule Field="statuscode" Value="5" InvertResult="false" /></EnableRule>
  <EnableRule Id="js"><CustomRule FunctionName="S.can" Library="$webresource:s.js" /></EnableRule>
</EnableRules></RuleDefinitions></RibbonDefinition></RibbonDefinitions>`;
const facts: RuleFacts = { table: 'account', location: 'Form', formType: 2, values: { statuscode: 1 }, privileges: new Map([['prvwriteaccount', 4], ['prvreadaccount', 4]]), schemaOf: () => 'Account' };
const of = (f: Partial<RuleFacts> = {}) => Object.fromEntries(explainRibbon(RIBBON, { ...facts, ...f }).map((b) => [b.id, b]));

describe('Explain Command Bar Buttons', () => {
  it('checks form state, privileges and values, and never guesses about scripts', () => {
    const b = of();
    expect(b['Mscrm.Form.account.Save'].verdict).toBe('yes');
    expect(b['new.Approve']).toMatchObject({ verdict: 'no', action: 'A.go in a.js' });
    expect(summarize(b['new.Approve'])).toMatch(/not the case: statuscode is 5 \(now: 1\)/);
    expect(b['new.Script']).toMatchObject({ verdict: 'unknown', group: 'More', rules: [{ script: true, text: 'JavaScript S.can in s.js returns true' }] });
    expect(valueColumns(RIBBON)).toEqual(['statuscode']);
  });
  it('says not certain when a fact is missing, and no when the privilege is', () => {
    expect(of({ privileges: undefined })['Mscrm.Form.account.Save'].verdict).toBe('unknown');
    expect(of({ privileges: new Map([['prvreadaccount', 4]]) })['Mscrm.Form.account.Save'].verdict).toBe('no');
    expect(of({ values: {} })['new.Approve'].verdict).toBe('unknown');
    expect(of({ formType: 4 })['Mscrm.Form.account.Save'].verdict).toBe('no');
  });
  it('inverts a rule', () => {
    const b = explainRibbon(RIBBON.replace('InvertResult="false"', 'InvertResult="true"'), facts).find((x) => x.id === 'new.Approve')!;
    expect(b.verdict).toBe('yes');
  });
  it('trusts the page about what shows, only for the same table and place', () => {
    const live: LiveBar = { formType: 2, entityName: 'account', values: {}, buttons: [{ id: 'account|NoRelationship|Form|Mscrm.Form.account.Save', label: 'Save (CTRL+S)', disabled: false, shown: true }] };
    const list = markLive(Object.values(of()), live, 'account', 'Form');
    expect(list.find((b) => b.id === 'Mscrm.Form.account.Save')).toMatchObject({ live: 'shown', label: 'Save (CTRL+S)' });
    expect(summarize(list.find((b) => b.id === 'new.Script')!)).toMatch(/Most likely this check says no: JavaScript S.can/);
    expect(markLive(list.map((b) => ({ ...b, live: undefined })), live, 'contact', 'Form').every((b) => b.live === undefined)).toBe(true);
  });
  it('explains modern commands', () => {
    const [a, b] = explainModern([
      { appactionid: '1', name: 'a', buttonlabeltext: 'A', location: 0, hidden: true, visibilitytype: 1 },
      { appactionid: '2', name: 'b', location: 0, _appmoduleid_value: '11111111-1111-1111-1111-111111111111', _parentappactionid_value: '1' },
      { appactionid: '3', name: 'c', location: 1 },
    ], 'Form', '22222222-2222-2222-2222-222222222222');
    expect(a.verdict).toBe('no');
    expect(b).toMatchObject({ verdict: 'no', group: 'A' });
  });
  it('unpacks the ribbon and shows a button with its rules', async () => {
    const zip = bytesToBase64(createZip([{ path: '[Content_Types].xml', content: '<x/>' }, { path: 'RibbonXml.xml', content: RIBBON }]));
    const c = makeClient(makeEnv(), new MockTransport(() => json({ CompressedEntityXml: zip })) as any);
    expect(await CommandBarService.ribbonXml((c as any).client ?? c, 'account', 'Form')).toBe(RIBBON);
    await screenSetup((url) => (url.includes('RetrieveEntityRibbon') ? { CompressedEntityXml: zip } : undefined));
    render(<CommandBarExplainer compact params={{ entity: 'account' }} />);
    fireEvent.click(await screen.findByRole('button', { name: /Approve/ }));
    expect(screen.getByText(/statuscode is 5/)).toBeInTheDocument();
    expect(screen.getByText('A.go in a.js')).toBeInTheDocument();
  });
});

async function screenSetup(answer: (url: string) => unknown) {
  const env = makeEnv({ id: `https://t${Math.random().toString(36).slice(2, 8)}.crm.dynamics.com` } as any);
  env.url = env.id;
  (chrome.runtime.sendMessage as any).mockImplementation(async (msg: any) => {
    if (msg.type !== 'dv.fetch') return { ok: true, data: null };
    const url = decodeURIComponent(msg.request.url);
    const body = answer(url) ?? (/EntityDefinitions\?/.test(url) ? { value: [{ LogicalName: 'account', SchemaName: 'Account', EntitySetName: 'accounts' }] } : { value: [] });
    return { ok: true, data: { status: 200, statusText: 'OK', headers: { 'content-type': 'application/json' }, bodyText: JSON.stringify(body), durationMs: 1, via: 'tab-proxy' } };
  });
  await act(async () => { useAppStore.setState({ ready: true, surface: 'panel', environments: [env], activeEnvId: env.id, pageContext: null }); });
  return env;
}

describe('Column Metadata', () => {
  const raw = { LogicalName: 'name', SchemaName: 'Name', AttributeType: 'String', AttributeTypeName: { Value: 'StringType' }, DisplayName: { UserLocalizedLabel: { Label: 'Account Name', LanguageCode: 1033 }, LocalizedLabels: [{ Label: 'Account Name', LanguageCode: 1033 }] }, RequiredLevel: { Value: 'ApplicationRequired' }, MaxLength: 160, IsSecured: true, IsAuditEnabled: { Value: false }, SourceType: 0 } as any;
  const value = (label: string) => describeColumn(raw).flatMap((g) => g.facts).find((f) => f.label === label)?.value;
  it('describes a column and leaves out what its type does not have', () => {
    expect([value('Required'), value('Maximum length'), value('Column security'), value('Auditing'), value('Data type')]).toEqual(['Business required', '160', 'On', 'Off', 'String']);
    expect(value('Looks up')).toBeUndefined();
    expect(value('Smallest value')).toBeUndefined();
  });
  it('goes from the list to a column and back', async () => {
    await screenSetup((url) => (/Attributes\(LogicalName='name'\)/.test(url) ? raw : /\/Attributes\?/.test(url) ? { value: [raw] } : undefined));
    render(<ColumnMetadata compact params={{ entity: 'account' }} />);
    fireEvent.click(await screen.findByRole('button', { name: /Account Name/ }));
    expect(await screen.findByText('Business required')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /All columns/ }));
    expect(await screen.findByText('1 columns')).toBeInTheDocument();
  });
  it.each([['Picklist', 'PicklistType', 'PicklistAttributeMetadata'], ['Virtual', 'MultiSelectPicklistType', 'MultiSelectPicklistAttributeMetadata']])('copies a section, the choices and everything (%s, %s)', async (AttributeType, type, cast) => {
    const label = (Label: string) => ({ UserLocalizedLabel: { Label, LanguageCode: 1033 }, LocalizedLabels: [{ Label, LanguageCode: 1033 }] });
    const choice = { ...raw, AttributeType, AttributeTypeName: { Value: type }, FormulaDefinition: 'a\n+ b' };
    await screenSetup((url) => (url.includes(`CRM.${cast}?`) ? { value: [{ LogicalName: 'name', DisplayName: label('Account Name'), OptionSet: { Name: 'x', Options: [{ Value: 1, Label: label('Hot <1>') }, { Value: 2, Label: label('Cold') }] } }] }
      : /Attributes\(LogicalName='name'\)/.test(url) ? choice : /\/Attributes\?/.test(url) ? { value: [choice] } : undefined));
    const writeText = vi.fn(async (_: string) => undefined);
    vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }));
    try {
      render(<ColumnMetadata params={{ entity: 'account', column: 'name' }} />);
      const press = async (name: string) => { const n = writeText.mock.calls.length; fireEvent.click(await screen.findByRole('button', { name })); await vi.waitFor(() => expect(writeText.mock.calls.length).toBe(n + 1)); return writeText.mock.lastCall![0]; };
      expect(await press('Copy Choices')).toBe('Account Name (account.name)\r\nLabel\tValue\r\nHot <1>\t1\r\nCold\t2');
      const general = await press('Copy General');
      expect(general).toContain('Logical name\tname');
      expect(general).not.toContain('Cold');
      const all = await press('Copy all');
      for (const part of ['Logical name\tname', 'Maximum length\t160', 'Column security\tOn', 'Cold\t2', 'Formula\r\na\n+ b']) expect(all).toContain(part);
    } finally { vi.unstubAllGlobals(); }
  });
  it('lists and exports only logical columns, until told otherwise', async () => {
    const col = (LogicalName: string, AttributeOf: string | null = null) => ({ ...raw, LogicalName, DisplayName: undefined, AttributeOf });
    await screenSetup((url) => (/\/Attributes\?/.test(url) ? { value: [col('createdby'), col('createdbyname', 'createdby'), col('createdbyyominame', 'createdby')] } : undefined));
    const csv = vi.spyOn(ExportService, 'csv').mockImplementation(() => undefined as any);
    const names = () => (csv.mock.lastCall![1] as any[]).map((r) => r['Logical name']);
    render(<ColumnMetadata params={{ entity: 'account' }} />);
    expect(await screen.findByText('1 columns, 2 hidden')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /createdbyname/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /CSV/ }));
    expect(names()).toEqual(['createdby']);
    fireEvent.click(screen.getByRole('checkbox', { name: /Logical columns only/ }));
    expect(screen.getByText('3 columns')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /CSV/ }));
    expect(names()).toHaveLength(3);
    csv.mockRestore();
  });
});

describe('Reading a slow form', () => {
  const w = window as any;
  afterEach(() => { delete w.Xrm; delete w.__ppscStopReads; vi.restoreAllMocks(); });
  const form = (n: number, cost: number) => {
    const wait = () => { const e = performance.now() + cost; while (performance.now() < e); };
    const touched = { count: 0, values: 0 };
    const section: any = { getName: () => 's', getLabel: () => 'S', getVisible: () => true, controls: { forEach: (f: any) => controls.forEach(f) } };
    const attributes = Array.from({ length: n }, (_, i) => ({ getName: () => { touched.count++; wait(); return `c${i}`; }, getIsDirty: () => false, getRequiredLevel: () => 'none', getValue: () => { touched.values++; return 1; }, getOptions: () => { touched.values++; return []; } }));
    const controls = attributes.map((a, i) => ({ getName: () => `c${i}`, getLabel: () => `C${i}`, getVisible: () => true, getDisabled: () => false, getAttribute: () => a }));
    w.Xrm = { Page: { data: { entity: { attributes: { forEach: (f: any) => attributes.forEach(f) }, getEntityName: () => 'account', getId: () => '', getIsDirty: () => false } }, ui: { controls: { forEach: (f: any) => controls.forEach(f) }, tabs: { forEach: (f: any) => [{ getName: () => 't', getLabel: () => 'T', getVisible: () => true, sections: { forEach: (g: any) => g(section) } }].forEach(f) }, getFormType: () => 2 } } };
    return touched;
  };
  it('lets the page work in between and reads no values', async () => {
    const touched = form(60, 2);
    let turns = 0;
    const timer = setInterval(() => { turns++; }, 1);
    const r = await isolated(page.pageGetFormMap)();
    clearInterval(timer);
    expect(r.controls).toHaveLength(60);
    expect(r.controls[0]).toMatchObject({ section: 's', tab: 't', attribute: 'c0' });
    expect(turns).toBeGreaterThan(3);
    expect(touched.values).toBe(0);
  });
  it('GOD Mode and field filling let the page work in between, and finish', async () => {
    form(40, 2);
    let turns = 0;
    const timer = setInterval(() => { turns++; }, 1);
    w.Xrm.Page.getAttribute = () => { const e = performance.now() + 2; while (performance.now() < e); return { setValue: () => undefined, fireOnChange: () => undefined }; };
    const r = await isolated(page.pageSetFieldValues)(Array.from({ length: 40 }, (_, i) => ({ name: `c${i}`, type: 'string', value: 'x' })));
    const god = await isolated(page.pageGodMode)(true);
    clearInterval(timer);
    expect(r.results).toHaveLength(40);
    expect(god.enabled).toBe(true);
    expect(turns).toBeGreaterThan(3);
  });
  it('stops when nobody waits any more', async () => {
    const touched = form(200, 2);
    const work = isolated(page.pageGetFormMap)(true);
    setTimeout(() => { w.__ppscStopReads = performance.now(); }, 30);
    const r = await work;
    expect(r.partial).toBe(true);
    expect(touched.count).toBeLessThan(200);
  });
});

describe('Environment list updates', () => {
  it('do not restart tools when only "last used" or the app changed', async () => {
    const env = await screenSetup(() => undefined);
    const { result } = renderHook(() => useClient());
    const first = result.current;
    act(() => { useAppStore.setState({ environments: [{ ...env, lastUsedOn: 'x', lastAppId: 'y' }] }); });
    expect(result.current).toBe(first);
    act(() => { useAppStore.setState({ environments: [{ ...env, readOnly: true }] }); });
    expect(result.current).not.toBe(first);
  });
});

describe('Long lists', () => {
  it('draw a part and grow on request', () => {
    render(<ul><Capped items={Array.from({ length: 450 }, (_, i) => i)}>{(i) => <li key={i}>row {i}</li>}</Capped></ul>);
    expect(screen.getAllByRole('listitem')).toHaveLength(200);
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(450);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });
});
