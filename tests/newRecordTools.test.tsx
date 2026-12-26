import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MetadataService } from '../src/shared/services/MetadataService';
import { BulkFetchService, assignmentProblems, hasFilter, onlyTargets, selectionXml, uniqueTargets } from '../src/shared/services/BulkFetchService';
import { parseFetchXml } from '../src/shared/services/fetchxml/FetchXmlModel';
import { previewDml, runDml } from '../src/shared/services/sql/engine';
import { compareRecords, compareRoles, compareUsers } from '../src/shared/services/CompareService';
import { canRestore, isCut, planRestore, restoreChanges, toggleRestore } from '../src/shared/services/AuditRestoreService';
import { diffAuditValues, type AuditEntry } from '../src/shared/services/AuditService';
import { buildUpdatePayload, type InspectedRecord } from '../src/shared/services/recordEditor/RecordEditorService';
import type { EditorAttribute, EditorKind } from '../src/shared/services/recordEditor/types';
import { explainForm, type LiveForm } from '../src/shared/services/FindOnFormService';
import { parseFormLayout } from '../src/shared/services/recordEditor/FormLayoutService';
import type { RoleInfo } from '../src/shared/services/security/SecurityRoleService';
import { useAppStore } from '../src/ui/state/appStore';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import BulkFetch from '../src/ui/features/bulkFetch/BulkFetch';
import Compare from '../src/ui/features/compare/Compare';
import { RestoreDialog } from '../src/ui/features/audit/RestoreDialog';
import { MockTransport, header, json, makeClient, makeEnv } from './helpers';

/** Bulk Update from FetchXML, Compare, Audit restore and Find on Form against MOCKED Dataverse. */
const env = makeEnv();
const G1 = '11111111-1111-1111-1111-111111111111';
const G2 = '22222222-2222-2222-2222-222222222222';
const G3 = '33333333-3333-3333-3333-333333333333';
const ENTITIES = { value: [
  { LogicalName: 'account', EntitySetName: 'accounts', PrimaryIdAttribute: 'accountid', PrimaryNameAttribute: 'name', ObjectTypeCode: 1 },
  { LogicalName: 'contact', EntitySetName: 'contacts', PrimaryIdAttribute: 'contactid', PrimaryNameAttribute: 'fullname', ObjectTypeCode: 2 },
] };
const attr = (logicalName: string, valueKind: EditorKind, extra: Partial<EditorAttribute> = {}): EditorAttribute => ({
  logicalName, schemaName: logicalName, displayName: logicalName, attributeType: valueKind, typeName: valueKind, valueKind, kind: valueKind, editable: true, createEditable: true,
  requiredLevel: 'None', isSecured: false, isPrimaryId: false, isPrimaryName: false, isCustom: false, ...extra,
});
const F = '@OData.Community.Display.V1.FormattedValue';
const L = '@Microsoft.Dynamics.CRM.lookuplogicalname';
const STATE = attr('statecode', 'state', { options: [{ value: 0, label: 'Active' }, { value: 1, label: 'Inactive' }] });
const STATUS = attr('statuscode', 'status', { options: [{ value: 1, label: 'Open', state: 0 }, { value: 2, label: 'Closed', state: 1 }] });
const CUSTOMER = attr('customerid', 'customer', { targets: ['account', 'contact'], navigationProperties: { account: 'customerid_account', contact: 'customerid_contact' } });

beforeEach(() => MetadataService.clearCache());

describe('Bulk change from FetchXML', () => {
  const xml = '<fetch count="50" page="2" distinct="true"><entity name="account"><all-attributes /><attribute name="revenue" /><filter><condition attribute="name" operator="like" value="A%" /></filter><link-entity name="contact" from="parentcustomerid" to="accountid" alias="c"><attribute name="fullname" /></link-entity></entity></fetch>';

  it('keeps the selection but only asks for the needed columns, all pages and a fixed order', () => {
    const out = selectionXml(xml, 'accountid', ['name', 'accountid']);
    const doc = new DOMParser().parseFromString(out, 'text/xml');
    expect(Array.from(doc.getElementsByTagName('attribute')).map((a) => a.getAttribute('name'))).toEqual(['accountid', 'name']);
    expect(doc.getElementsByTagName('all-attributes')).toHaveLength(0);
    expect(doc.documentElement.getAttribute('count')).toBeNull();
    expect(doc.documentElement.getAttribute('page')).toBeNull();
    expect(doc.documentElement.getAttribute('distinct')).toBe('true');
    expect(doc.getElementsByTagName('condition')).toHaveLength(1);
    expect(doc.getElementsByTagName('link-entity')).toHaveLength(1);
    expect(doc.getElementsByTagName('order')[0].getAttribute('attribute')).toBe('accountid');
  });

  it('never adds an order to a top query: that would pick other records', () => {
    const out = selectionXml('<fetch top="5"><entity name="account"><filter><condition attribute="name" operator="not-null" /></filter></entity></fetch>', 'accountid', []);
    expect(out).toContain('top="5"');
    expect(out).not.toContain('<order');
  });

  it('knows when a query does not limit the main table', () => {
    const has = (inner: string) => hasFilter(parseFetchXml(`<fetch><entity name="account">${inner}</entity></fetch>`).model!);
    const cond = '<filter><condition attribute="fullname" operator="eq" value="x" /></filter>';
    expect(has('')).toBe(false);
    expect(has('<filter></filter>')).toBe(false);
    expect(has(cond)).toBe(true);
    expect(has(`<link-entity name="contact" from="a" to="b" link-type="outer">${cond}</link-entity>`)).toBe(false);
    expect(has(`<link-entity name="contact" from="a" to="b" link-type="inner">${cond}</link-entity>`)).toBe(true);
  });

  it('checks values, and pairs status with its reason', () => {
    expect(assignmentProblems([{ attribute: STATE, value: 1 }]).statecode).toMatch(/Status Reason/);
    expect(assignmentProblems([{ attribute: STATE, value: 1 }, { attribute: STATUS, value: 1 }]).statuscode).toMatch(/does not belong/);
    expect(assignmentProblems([{ attribute: STATE, value: 1 }, { attribute: STATUS, value: 2 }])).toEqual({});
    expect(assignmentProblems([{ attribute: attr('n', 'integer', { maxValue: 5 }), value: 9 }]).n).toBeTruthy();
  });

  it('refuses aggregates and empty changes before any data request', async () => {
    const t = new MockTransport(() => json(ENTITIES));
    const c = makeClient(env, t);
    await expect(BulkFetchService.plan(c, '<fetch aggregate="true"><entity name="account"><attribute name="accountid" alias="n" aggregate="count" /></entity></fetch>', { kind: 'delete' })).rejects.toThrow(/totals, not records/);
    await expect(BulkFetchService.plan(c, xml, { kind: 'update', assignments: [] })).rejects.toThrow(/at least one column/);
    expect(t.calls.every((r) => r.url.includes('EntityDefinitions'))).toBe(true);
  });

  it('changes each ticked record once, with a lookup bound to its table', async () => {
    const t = new MockTransport((r) => {
      if (r.url.includes('EntityDefinitions')) return json(ENTITIES);
      if (r.method === 'PATCH') return { status: 204, bodyText: '' };
      return json({ value: [{ accountid: G1, name: 'A' }, { accountid: G1, name: 'A' }, { accountid: G2, name: 'B' }, { accountid: G3, name: 'C' }] });
    });
    const c = makeClient(env, t);
    const plan = await BulkFetchService.plan(c, xml, { kind: 'update', assignments: [{ attribute: attr('telephone1', 'text'), value: '9' }, { attribute: CUSTOMER, value: { entity: 'contact', id: G3 } }] });
    expect(plan.hasWhere).toBe(true);
    expect(plan.warnings[0]).toMatch(/page size/);
    const p = uniqueTargets(await previewDml(c, plan, { allowWithoutWhere: true }));
    expect(p.targets.map((x) => x.id)).toEqual([G1, G2, G3]);
    const o = await runDml(c, onlyTargets(p, new Set([G1, G3])));
    expect(o).toMatchObject({ total: 2, succeeded: 2, failed: [] });
    const patches = t.calls.filter((r) => r.method === 'PATCH');
    expect(patches.map((r) => /\((.+)\)/.exec(r.url)![1])).toEqual([G1, G3]);
    expect(JSON.parse(patches[0].bodyText!)).toEqual({ telephone1: '9', 'customerid_contact@odata.bind': `/contacts(${G3})` });
  });
});

const record = (attributes: EditorAttribute[], data: Record<string, unknown>, id = G1): InspectedRecord => ({ entity: 'account', entitySet: 'accounts', id, primaryName: 'A', etag: 'W/"5"', record: data, attributes, entitySets: { account: 'accounts', contact: 'contacts' } });

describe('Compare', () => {
  it('compares stored values, not labels, and marks system columns', () => {
    const attrs = [attr('name', 'text'), CUSTOMER, attr('modifiedon', 'datetime'), attr('notes', 'memo'), attr('customeridname', 'text', { attributeOf: 'customerid' })];
    const rows = compareRecords(
      record(attrs, { name: 'X', _customerid_value: G1, [`_customerid_value${F}`]: 'Same name', modifiedon: '2026-01-01T00:00:00Z', notes: '' }),
      record(attrs, { name: 'X', _customerid_value: G2, [`_customerid_value${F}`]: 'Same name', modifiedon: '2026-01-02T00:00:00Z', notes: null }, G2),
    );
    const by = Object.fromEntries(rows.map((r) => [r.detail, r]));
    expect(by.name.same).toBe(true);
    expect(by.customerid).toMatchObject({ same: false, a: 'Same name', b: 'Same name' });
    expect(by.notes.same).toBe(true);
    expect(by.modifiedon.system).toBe(true);
    expect(by.customeridname).toBeUndefined();
  });

  const role = (id: string, name: string, rootId = id): RoleInfo => ({ roleid: id, name, businessUnitId: 'b', rootId, managed: false });
  it('compares role privileges, including those only one role has', () => {
    const rows = compareRoles(
      { role: role('a', 'A'), tables: [{ table: 'account', displayName: 'Account', custom: false, perms: { Read: 'Global', Write: 'Basic' } }], others: [{ privilegeId: '1', name: 'prvExport', depth: 'Global' }], totalPrivileges: 3 },
      { role: role('b', 'B'), tables: [{ table: 'account', displayName: 'Account', custom: false, perms: { Read: 'Global', Write: 'Local' } }], others: [], totalPrivileges: 2 },
    );
    expect(rows.filter((r) => !r.same).map((r) => [r.label, r.a, r.b])).toEqual([['Export', 'Organization', null], ['Account: Write', 'User', 'Business Unit']]);
  });

  it('treats the business-unit copies of one role as the same role and shows where it comes from', () => {
    const rows = compareUsers(
      { name: 'U1', businessUnit: 'Root', grants: [{ role: role('r1', 'Sales', 'root'), via: 'direct' }], tables: [] },
      { name: 'U2', businessUnit: 'Child', grants: [{ role: role('r2', 'Sales', 'root'), via: { team: { id: 't', name: 'North' } } }], tables: [] },
    );
    expect(rows.find((r) => r.label === 'Sales')).toMatchObject({ a: 'Direct', b: 'Team North', same: false });
    expect(rows.filter((r) => r.group === 'Security roles')).toHaveLength(1);
  });
});

describe('Audit restore', () => {
  const now = record([attr('name', 'text'), attr('telephone1', 'text'), CUSTOMER, STATE, STATUS, attr('total', 'money', { editable: false, readOnlyReason: 'Calculated' }), attr('due', 'datetime'), attr('memo', 'memo')], {
    name: 'New', telephone1: 'newer', _customerid_value: G2, [`_customerid_value${L}`]: 'account', statecode: 1, statuscode: 2, total: 5, due: '2026-01-01T10:00:00Z', memo: 'x',
  });
  const changes = diffAuditValues(
    { name: 'Old', _customerid_value: G3, [`_customerid_value${L}`]: 'contact', statecode: 0, statuscode: 1, total: 1, due: '2026-01-01T10:00:00.000Z', memo: `${'a'.repeat(4999)}…` },
    { name: 'New', telephone1: 'new', _customerid_value: G2, [`_customerid_value${L}`]: 'account', statecode: 1, statuscode: 2, total: 5, due: null, memo: 'x', gone: 1 },
  );
  const rows = planRestore(changes, now);
  const by = Object.fromEntries(rows.map((r) => [r.attribute, r]));

  it('says what can be restored and why the rest cannot', () => {
    expect(by.name).toMatchObject({ status: 'ready', before: 'Old', now: 'New', changedSince: false });
    expect(by.telephone1).toMatchObject({ status: 'ready', before: null, changedSince: true });
    expect(by.due.status).toBe('same');
    expect(by.total.reason).toMatch(/Calculated/);
    expect(by.memo.reason).toMatch(/only the beginning/);
    expect(by.gone.status).toBe('blocked');
    expect(isCut('Wait...')).toBe(false);
  });

  it('writes only the ticked columns, and a lookup back to its old table', () => {
    const cs = restoreChanges(rows, new Set(['name', 'customerid', 'telephone1', 'total']));
    expect(buildUpdatePayload(cs, now.attributes, now.entitySets).payload).toEqual({ name: 'Old', telephone1: null, 'customerid_contact@odata.bind': `/contacts(${G3})` });
  });

  it('keeps Status and Status Reason together', () => {
    const on = toggleRestore(rows, new Set(), 'statecode', true);
    expect([...on].sort()).toEqual(['statecode', 'statuscode']);
    expect(toggleRestore(rows, on, 'statuscode', false).size).toBe(0);
  });

  it('is offered for updates only', () => {
    const e = { operation: 2, changes, objectId: G1 } as unknown as AuditEntry;
    expect(canRestore(e)).toBe(true);
    expect(canRestore({ ...e, operation: 1 })).toBe(false);
    expect(canRestore({ ...e, operation: 3 })).toBe(false);
  });
});

describe('Find on Form', () => {
  const formxml = `<form><tabs>
    <tab name="t1" id="{1}" visible="true"><labels><label description="General" languagecode="1033" /></labels><columns><column><sections>
      <section name="s1" id="{2}" visible="true"><labels /><rows><row>
        <cell id="{a}" visible="false"><labels /><control id="designhidden" datafieldname="designhidden" /></cell>
        <cell id="{b}"><labels /><control id="scripthidden" datafieldname="scripthidden" /></cell>
        <cell id="{c}"><labels /><control id="designlocked" datafieldname="designlocked" disabled="true" /></cell>
        <cell id="{d}"><labels /><control id="scriptlocked" datafieldname="scriptlocked" /></cell>
        <cell id="{e}"><labels /><control id="calc" datafieldname="calc" /></cell>
      </row></rows></section></sections></column></columns></tab>
    <tab name="t2" id="{3}" visible="false"><labels /><columns><column><sections><section name="s2" id="{4}" visible="true"><labels /><rows><row><cell id="{f}"><labels /><control id="intab" datafieldname="intab" /></cell></row></rows></section></sections></column></columns></tab>
  </tabs></form>`;
  const ctl = (name: string, x: Partial<LiveForm['controls'][number]> = {}) => ({ name, visible: true, disabled: false, attribute: name, section: 's1', tab: 't1', ...x });
  const live: LiveForm = {
    entity: { name: 'account', id: G1 }, form: { id: G1, name: 'Main', formType: 2 },
    attributes: ['designhidden', 'scripthidden', 'designlocked', 'scriptlocked', 'calc', 'intab', 'secured'].map((name) => ({ name })),
    controls: [ctl('designhidden', { visible: false }), ctl('scripthidden', { visible: false }), ctl('designlocked', { disabled: true }), ctl('scriptlocked', { disabled: true }), ctl('calc', { disabled: true }), ctl('secured', { disabled: true, privilege: { canUpdate: false } }), ctl('intab', { tab: 't2', section: 's2' })],
    tabs: [{ name: 't1', label: 'General', visible: true, sections: [{ name: 's1', visible: true }] }, { name: 't2', label: 'Hidden', visible: false, sections: [{ name: 's2', visible: true }] }],
  };
  const cols = [attr('calc', 'money', { editable: false, readOnlyReason: 'Calculated column' }), attr('elsewhere', 'text')];
  const out: Record<string, any> = Object.fromEntries(explainForm(live, parseFormLayout(formxml), cols).map((f) => [f.column, f]));

  it('tells the form design from scripts', () => {
    expect(out.designhidden.hiddenBecause.map((r: { from: string }) => r.from)).toEqual(['design']);
    expect(out.scripthidden.hiddenBecause.map((r: { from: string }) => r.from)).toEqual(['runtime']);
    expect(out.designlocked.lockedBecause.map((r: { from: string }) => r.from)).toEqual(['design']);
    expect(out.scriptlocked.lockedBecause.map((r: { from: string }) => r.from)).toEqual(['runtime']);
    expect(out.intab).toMatchObject({ visible: false, where: 'Hidden › s2' });
    expect(out.intab.hiddenBecause).toHaveLength(1);
    expect(out.intab.hiddenBecause[0]).toMatchObject({ from: 'design' });
  });
  it('knows platform rules and columns that are not on the form', () => {
    expect(out.calc.lockedBecause[0]).toMatchObject({ from: 'rule', text: expect.stringMatching(/calculated/) });
    expect(out.secured.lockedBecause[0].text).toMatch(/Column security/);
    expect(out.elsewhere).toMatchObject({ onForm: false, visible: false });
  });
  it('does not blame a script when the form definition is unknown', () => {
    const f = explainForm(live, null, []).find((x) => x.column === 'scripthidden')!;
    expect(f.hiddenBecause[0].text).toMatch(/form design, a script or a business rule/);
  });
  it('explains a read-only form', () => {
    const f = explainForm({ ...live, form: { ...live.form, formType: 4, formTypeLabel: 'Disabled' } }, null, []).find((x) => x.column === 'scriptlocked')!;
    expect(f.lockedBecause[0].text).toMatch(/whole form/);
  });
});

describe('Screens (jsdom, mocked)', () => {
  const ATTRS = { value: [
    { MetadataId: 'a1', LogicalName: 'accountid', AttributeType: 'Uniqueidentifier', IsPrimaryId: true, IsValidForRead: true },
    { MetadataId: 'a2', LogicalName: 'name', AttributeType: 'String', IsPrimaryName: true, IsValidForRead: true, IsValidForUpdate: true, DisplayName: { UserLocalizedLabel: { Label: 'Account Name' } } },
  ] };
  const sent: { method: string; url: string; bodyText?: string; headers: Record<string, string> }[] = [];
  async function setup(patchStatus = 204) {
    sent.length = 0;
    (chrome.runtime.sendMessage as any).mockImplementation(async (msg: any) => {
      if (msg.type === 'page.context') return { ok: true, data: { tabId: 1, url: env.url, origin: env.url, isCrmPage: true, hasXrm: true } };
      if (msg.type !== 'dv.fetch') return { ok: true, data: true };
      const url = decodeURIComponent(msg.request.url);
      sent.push({ ...msg.request, url });
      const reply = (body: unknown, status = 200) => ({ ok: true, data: { status, statusText: '', headers: { 'content-type': 'application/json' }, bodyText: body ? JSON.stringify(body) : '', durationMs: 1, via: 'tab-proxy' } });
      if (msg.request.method === 'PATCH') return patchStatus < 300 ? reply(null, patchStatus) : reply({ error: { code: '0x80060882', message: 'version mismatch' } }, patchStatus);
      if (msg.request.method === 'DELETE') return reply(null, 204);
      if (url.includes('WhoAmI')) return reply({ UserId: G1, BusinessUnitId: 'b', OrganizationId: 'o' });
      if (/EntityDefinitions\?/.test(url)) return reply(ENTITIES);
      if (/Attributes\?\$select/.test(url)) return reply(ATTRS);
      if (/accounts\(/.test(url)) return reply({ '@odata.etag': 'W/"7"', accountid: G1, name: url.includes(G2) ? 'Beta' : 'Alpha' });
      if (/accounts\?fetchXml/.test(url)) return reply({ value: [{ accountid: G1, name: 'Alpha' }, { accountid: G2, name: 'Beta' }] });
      return reply({ value: [] });
    });
    await StorageService.set(StorageKeys.environments, [env]);
    await StorageService.set(StorageKeys.activeEnvironmentId, env.id);
    await act(async () => { await useAppStore.getState().init('console'); });
  }

  it('Bulk: finds, lets the user untick a record, asks, and deletes only the ticked one', async () => {
    await setup();
    render(<BulkFetch params={{ xml: '<fetch><entity name="account"><filter><condition attribute="name" operator="not-null" /></filter></entity></fetch>' }} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Find the records' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: /Alpha/ }));
    expect(screen.getByText('1', { selector: 'b' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Delete 1 record…/ }));
    expect(sent.some((r) => r.method === 'DELETE')).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete 1' }));
    await waitFor(() => expect(screen.getByText('1 of 1 deleted')).toBeInTheDocument());
    expect(sent.filter((r) => r.method === 'DELETE').map((r) => r.url)).toEqual([expect.stringContaining(`accounts(${G2})`)]);
  });

  it('Bulk: an unfiltered query needs a typed confirmation', async () => {
    await setup();
    render(<BulkFetch params={{ xml: '<fetch><entity name="account" /></fetch>' }} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Find the records' }));
    fireEvent.click(await screen.findByRole('button', { name: /Delete 2 records…/ }));
    const go = await screen.findByRole('button', { name: 'Delete 2' });
    expect(go).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Type to confirm'), { target: { value: 'DELETE' } });
    expect(go).toBeEnabled();
  });

  it('Compare: shows the differing columns of two records', async () => {
    await setup();
    render(<Compare params={{ entity: 'account', id: G1 }} />);
    fireEvent.change(await screen.findByLabelText('Record B'), { target: { value: G2 } });
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
    expect(await screen.findByText('Account Name')).toBeInTheDocument();
    expect(screen.getByText('1 difference in 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'A: Alpha' })).toBeInTheDocument();
  });

  const entry = { auditId: 'x', createdOn: '2026-01-01T00:00:00Z', operation: 2, operationLabel: 'Update', action: 2, actionLabel: 'Update', objectId: G1, changes: diffAuditValues({ name: 'Before' }, { name: 'Alpha' }) } as AuditEntry;
  it('Restore: sends the old value with If-Match', async () => {
    await setup();
    let done = false;
    render(<RestoreDialog entry={entry} entity="account" id={G1} onClose={() => undefined} onRestored={() => { done = true; }} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Restore Account Name' }));
    fireEvent.click(screen.getByRole('button', { name: /Restore 1 column$/ }));
    await waitFor(() => expect(done).toBe(true));
    const p = sent.find((r) => r.method === 'PATCH')!;
    expect(JSON.parse(p.bodyText!)).toEqual({ name: 'Before' });
    expect(header(p as any, 'If-Match')).toBe('W/"7"');
  });
  it('Restore: a record changed in between is left alone and explained', async () => {
    await setup(412);
    render(<RestoreDialog entry={entry} entity="account" id={G1} onClose={() => undefined} onRestored={() => { throw new Error('must not be called'); }} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Restore Account Name' }));
    fireEvent.click(screen.getByRole('button', { name: /Restore 1 column$/ }));
    expect(await screen.findByText(/Someone changed the record/)).toBeInTheDocument();
    expect(sent.filter((r) => r.method === 'PATCH')).toHaveLength(1);
  });
});
