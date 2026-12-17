import { describe, expect, it } from 'vitest';
import { buildRequest, coerce, kindFromXaml, parseActionXaml, type Operation } from '../src/shared/services/ActionTesterService';

const ctx = (boundId?: string) => ({ boundId, entity: (l: string) => ({ set: `${l}s`, primaryId: `${l}id` }) });
const G = '11111111-2222-3333-4444-555555555555';
const op = (o: Partial<Operation>): Operation => ({ source: 'customapi', id: 'x', name: 'new_Do', display: 'Do', binding: 'Global', isFunction: false, active: true, request: [], response: [], ...o });

describe('custom action / API tester', () => {
  it('reads action parameters from the process XAML', () => {
    const xaml = '<x:Members><x:Property Name="Amount" Type="InArgument(mxs:Money)" /><x:Property Name="Account" Type="InArgument(mxs:EntityReference)" /><x:Property Name="Note" Type="InArgument(x:String)" /><x:Property Name="Result" Type="OutArgument(x:Int32)" /></x:Members>';
    const p = parseActionXaml(xaml);
    expect(p.request.map((r) => [r.name, r.kind])).toEqual([['Amount', 'Money'], ['Account', 'EntityReference'], ['Note', 'String']]);
    expect(p.response).toEqual([{ name: 'Result', kind: 'Integer', entity: undefined }]);
    expect(kindFromXaml('mxs:OptionSetValue')).toBe('Picklist');
  });

  it('builds a global action as POST with typed values', () => {
    const r = buildRequest(op({ request: [
      { name: 'Count', kind: 'Integer', optional: false }, { name: 'Flag', kind: 'Boolean', optional: true }, { name: 'Tags', kind: 'StringArray', optional: true },
      { name: 'Owner', kind: 'EntityReference', optional: true, entity: 'contact' }, { name: 'Note', kind: 'String', optional: true },
    ] }), { Count: '3', Flag: 'TRUE', Tags: 'a, b', Owner: G, Note: '' }, ctx());
    expect(r).toMatchObject({ ok: true, request: { method: 'POST', path: 'new_Do', body: { Count: 3, Flag: true, Tags: ['a', 'b'], Owner: { '@odata.type': 'Microsoft.Dynamics.CRM.contact', contactid: G } } } });
    expect((r as { request: { body: object } }).request.body).not.toHaveProperty('Note'); // empty optional = omitted
  });

  it('reports every problem instead of sending a bad request', () => {
    const r = buildRequest(op({ request: [{ name: 'Count', kind: 'Integer', optional: false }, { name: 'When', kind: 'DateTime', optional: true }] }), { When: 'not a date', Count: '' }, ctx());
    expect(r).toMatchObject({ ok: false });
    expect((r as { errors: string[] }).errors.join(' ')).toMatch(/Count is required/);
    expect((r as { errors: string[] }).errors.join(' ')).toMatch(/When/);
  });

  it('puts the record id into a bound action and the table into a collection-bound one', () => {
    const bound = op({ binding: 'Entity', boundEntity: 'account' });
    expect(buildRequest(bound, {}, ctx())).toMatchObject({ ok: false });
    expect(buildRequest(bound, {}, ctx(G))).toMatchObject({ ok: true, request: { path: `accounts(${G})/Microsoft.Dynamics.CRM.new_Do` } });
    expect(buildRequest(op({ binding: 'EntityCollection', boundEntity: 'account' }), {}, ctx())).toMatchObject({ ok: true, request: { path: 'accounts/Microsoft.Dynamics.CRM.new_Do' } });
  });

  it('calls a function with GET and parameter aliases', () => {
    const r = buildRequest(op({ isFunction: true, request: [{ name: 'Name', kind: 'String', optional: false }, { name: 'Max', kind: 'Integer', optional: true }, { name: 'Id', kind: 'Guid', optional: true }] }), { Name: "O'Neil", Max: '5', Id: G }, ctx());
    expect(r).toMatchObject({ ok: true, request: { method: 'GET' } });
    const path = (r as { request: { path: string } }).request.path;
    expect(path.startsWith('new_Do(Name=@p1,Max=@p2,Id=@p3)?')).toBe(true);
    expect(decodeURIComponent(path)).toContain("@p1='O''Neil'");
    expect(path).toContain('@p2=5');
    expect(path).toContain(`@p3=${G}`);
    expect(buildRequest(op({ isFunction: true }), {}, ctx())).toMatchObject({ ok: true, request: { path: 'new_Do()' } });
  });

  it('validates entity references and JSON parameters', () => {
    expect(coerce({ name: 'R', kind: 'EntityReference', optional: true }, G, ctx())).toMatchObject({ ok: false }); // no table to infer
    expect(coerce({ name: 'R', kind: 'EntityReference', optional: true }, `account:${G}`, ctx())).toMatchObject({ ok: true, value: { accountid: G } });
    expect(coerce({ name: 'E', kind: 'Entity', optional: true, entity: 'account' }, '{"name":"X"}', ctx())).toMatchObject({ ok: true, value: { '@odata.type': 'Microsoft.Dynamics.CRM.account', name: 'X' } });
    expect(coerce({ name: 'E', kind: 'Entity', optional: true }, '{bad', ctx())).toMatchObject({ ok: false });
  });
});
