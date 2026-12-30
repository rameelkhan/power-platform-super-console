import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MetadataService } from '../src/shared/services/MetadataService';
import { PortalAccessService, combineVerbs, effectiveRoles, evaluatePage, type PageRule, type PortalPage } from '../src/shared/services/portal/PortalAccessService';
import { mapPermission, type PagesSecurity } from '../src/shared/services/portal/PortalSecurityService';
import { MOVER_TABLES, PortalMover, filterRecords, parentLabels } from '../src/shared/services/portal/PortalMoverService';
import { setTransport } from '../src/shared/services/clientFactory';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { useAppStore } from '../src/ui/state/appStore';
import PortalAccessChecker from '../src/ui/features/portalSecurity/PortalAccessChecker';
import { MockTransport, json, makeClient, makeEnv } from './helpers';
import { FakeDataverse, guid, type FakeEntity } from './fakeDataverse';

const ME = guid(1); const ACC = guid(2); const CASE = guid(3); const OTHER = guid(4); const NOTE = guid(5);
const perm = (id: string, table: string, scope: number, o: Record<string, unknown> = {}, roleIds: string[] = ['r1']) => ({ ...mapPermission(id, id, { mspp_entitylogicalname: table, mspp_scope: scope, mspp_read: true, ...o }), roleIds });
const role = (id: string, name: string, o = {}) => ({ id, name, authenticated: false, anonymous: false, ...o });
const sec: PagesSecurity = {
  model: 'mspp', siteId: guid(9), roles: [role('r1', 'Lawyers'), role('r2', 'Admins')],
  permissions: [
    perm('own', 'incident', 756150001, { mspp_contactrelationship: 'incident_customer_contacts', mspp_write: true }),
    perm('admin', 'incident', 756150000, { mspp_delete: true }, ['r2']),
    perm('notes', 'annotation', 756150003, { mspp_parententitypermission: 'own', mspp_parentrelationship: 'Incident_Annotation' }, []),
    perm('custom', 'lead', 756150005),
  ],
};
const table = (n: string, m1: [string, string, string][] = []): FakeEntity => ({ logicalName: n, set: `${n}s`, pk: `${n}id`, name: 'name', attributes: [{ LogicalName: `${n}id`, AttributeType: 'Uniqueidentifier' }], m1: m1.map(([schema, attr, to]) => ({ SchemaName: schema, ReferencingAttribute: attr, ReferencedEntity: to, ReferencingEntityNavigationPropertyName: attr }) as any) });

function world() {
  const f = new FakeDataverse('https://p.crm.dynamics.com', [table('contact'), table('lead'), table('incident', [['incident_customer_contacts', 'customerid', 'contact']]), table('annotation', [['Incident_Annotation', 'objectid', 'incident']])]);
  f.insert('incident', { incidentid: CASE, _customerid_value: ME });
  f.insert('incident', { incidentid: OTHER, _customerid_value: ACC });
  f.insert('annotation', { annotationid: NOTE, _objectid_value: CASE });
  f.insert('lead', { leadid: CASE });
  return f.client();
}
const who = { contactId: ME, accountId: ACC, roleIds: ['r1'] };
beforeEach(() => MetadataService.clearCache());

describe('portal user access: tables and records', () => {
  it('follows the contact relationship of a record', async () => {
    const c = world();
    const mine = await PortalAccessService.checkTable(c, sec, who, 'incident', CASE);
    expect(mine.verbs).toMatchObject({ read: 'yes', write: 'yes', delete: 'no' });
    const other = await PortalAccessService.checkTable(c, sec, who, 'incident', OTHER);
    expect(other.verbs.read).toBe('no');
    expect(other.checks).toHaveLength(1);
    expect((await PortalAccessService.checkTable(c, sec, who, 'incident')).verbs).toMatchObject({ read: 'some', delete: 'no' });
    expect((await PortalAccessService.checkTable(c, sec, { ...who, roleIds: ['r1', 'r2'] }, 'incident', OTHER)).verbs).toMatchObject({ read: 'yes', delete: 'yes', write: 'no' });
  });
  it('follows a parent permission and uses its web roles', async () => {
    expect(effectiveRoles(sec.permissions[2], new Map(sec.permissions.map((p) => [p.id, p])))).toEqual({ roleIds: ['r1'], inherited: true });
    const r = await PortalAccessService.checkTable(world(), sec, who, 'annotation', NOTE);
    expect(r.checks[0]).toMatchObject({ reach: 'yes', inherited: true, why: expect.stringContaining('own') });
  });
  it('does not guess: custom filters are unsure, a missing record is an error, a role without permission gives nothing', async () => {
    const c = world();
    expect((await PortalAccessService.checkTable(c, sec, who, 'lead', CASE)).verbs.read).toBe('unsure');
    await expect(PortalAccessService.checkTable(c, sec, who, 'incident', guid(77))).rejects.toThrow(/no incident record/);
    expect((await PortalAccessService.checkTable(c, sec, { roleIds: [] }, 'incident')).checks).toEqual([]);
    expect(combineVerbs([]).read).toBe('no');
  });
});

describe('portal user access: pages', () => {
  const pages: PortalPage[] = [{ id: 'home', name: 'Home', url: '/' }, { id: 'a', name: 'Cases', url: 'cases', parentId: 'home' }, { id: 'b', name: 'Case', url: 'case', parentId: 'a' }];
  const rule = (id: string, pageId: string, right: PageRule['right'], roleIds: string[], rolesKnown = true): PageRule => ({ id, name: id, pageId, right, roleIds, rolesKnown });
  const ask = (rules: PageRule[], ids: string[], p = 'b') => evaluatePage(p, pages, rules, sec.roles, ids).answer;
  it('applies the nearest restriction, inherited from above, and lets grant change win', () => {
    expect(ask([], [])).toBe('yes');
    expect(ask([rule('x', 'a', 'restrict', ['r1'])], ['r1'])).toBe('yes');
    expect(ask([rule('x', 'a', 'restrict', ['r1'])], ['r2'])).toBe('no');
    expect(ask([rule('x', 'a', 'restrict', ['r1'])], ['r2'], 'home')).toBe('yes');
    expect(ask([rule('x', 'a', 'restrict', ['r1']), rule('g', 'home', 'grant', ['r2'])], ['r2'])).toBe('yes');
  });
  it('is unsure when a rule above disagrees or its roles cannot be read', () => {
    expect(ask([rule('x', 'b', 'restrict', ['r1']), rule('y', 'home', 'restrict', ['r2'])], ['r1'])).toBe('unsure');
    expect(ask([rule('x', 'a', 'restrict', [], false)], ['r1'])).toBe('unsure');
  });
});

describe('Portal User Access Checker screen', () => {
  afterEach(() => useAppStore.setState({ environments: [], activeEnvId: null }));
  it('says so when the environment has no site', async () => {
    const env = makeEnv();
    setTransport(new MockTransport(() => json({ value: [] })));
    await StorageService.set(StorageKeys.environments, [env]);
    useAppStore.setState({ environments: [env], activeEnvId: env.id });
    render(<PortalAccessChecker />);
    expect(await screen.findByText('No Power Pages site found')).toBeInTheDocument();
  });
  it('checks a table for an anonymous visitor', async () => {
    const env = makeEnv();
    const ent = (n: string, pn = 'mspp_name') => ({ LogicalName: n, EntitySetName: `${n}s`, PrimaryIdAttribute: `${n}id`, PrimaryNameAttribute: pn });
    setTransport(new MockTransport((r) => {
      const u = decodeURIComponent(r.url);
      if (u.includes('EntityDefinitions')) return json({ value: u.includes(')/') ? [] : [ent('mspp_website'), ent('mspp_webrole'), ent('mspp_entitypermission'), ent('incident')] });
      if (u.includes('/mspp_websites')) return json({ value: [{ mspp_websiteid: guid(9), mspp_name: 'Site' }] });
      if (u.includes('/mspp_entitypermission_webrole')) return json({ value: [{ mspp_entitypermissionid: guid(21) }] });
      if (u.includes('/mspp_webroles')) return json({ value: [{ mspp_webroleid: guid(20), mspp_name: 'Public', mspp_anonymoususersrole: true }] });
      if (u.includes('/mspp_entitypermissions')) return json({ value: [{ mspp_entitypermissionid: guid(21), mspp_entityname: 'Read all', mspp_entitylogicalname: 'incident', mspp_scope: 756150000, mspp_read: true, statecode: 0 }] });
      return json({ value: [] });
    }));
    await StorageService.set(StorageKeys.environments, [env]);
    useAppStore.setState({ environments: [env], activeEnvId: env.id });
    render(<PortalAccessChecker />);
    fireEvent.change(await screen.findByLabelText('Visitor'), { target: { value: 'anonymous' } });
    fireEvent.change(await screen.findByLabelText('Table'), { target: { value: 'incident' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check access' }));
    expect(await screen.findByText('Read all')).toBeInTheDocument();
    expect(screen.getByTestId('verdicts').textContent).toBe('CreateNoReadYesWriteNoDeleteNoAppendNoAppend ToNo');
  });
});

describe('site transfer grid', () => {
  const rows = [{ id: '1', name: 'Name field', createdon: '2026-01-05T12:00:00Z', parents: ['Step 1', 'Apply'] }, { id: '2', name: 'Other', createdon: '2026-02-05T12:00:00Z', parents: ['Step 2', 'Renew'] }];
  it('filters every column', () => {
    const ids = (f: Parameters<typeof filterRecords>[1]) => filterRecords(rows, f).map((r) => r.id);
    expect(ids({ any: 'renew' })).toEqual(['2']);
    expect(ids({ parents: ['step', 'app'] })).toEqual(['1']);
    expect(ids({ any: '2026-02' })).toEqual(['2']);
    expect(ids({ createdon: { op: 'gt', date: '2026-01-05' } })).toEqual(['2']);
    expect(ids({ createdon: { op: 'le', date: '2026-01-05' } })).toEqual(['1']);
    expect(ids({ createdon: { op: 'on' } })).toEqual(['1', '2']); // nothing chosen yet
    expect(ids({ modifiedon: { op: 'ge', date: '2026-01-01' } })).toEqual([]); // no such date on these records
    expect(ids({ name: 'name', parents: ['', 'renew'] })).toEqual([]);
    expect(ids({})).toEqual(['1', '2']);
  });
  it('names the step and the form of advanced form metadata', async () => {
    const def = MOVER_TABLES.find((d) => d.suffix === 'webformmetadata')!;
    expect(parentLabels(def)).toEqual(['Advanced form step', 'Advanced form']);
    const names: Record<string, string> = { mspp_webformmetadata: 'mspp_webformstep', mspp_webformstep: 'mspp_webform' };
    const c = makeClient(makeEnv(), new MockTransport((r) => {
      const u = decodeURIComponent(r.url);
      const of = u.match(/LogicalName='(\w+)'/)?.[1] ?? '';
      if (u.includes('ManyToOneRelationships')) return json({ value: names[of] ? [{ SchemaName: 'x', ReferencedEntity: names[of], ReferencingAttribute: names[of] }] : [] });
      if (u.includes('/Attributes')) return json({ value: [] });
      if (u.includes('EntityDefinitions')) return json({ value: ['mspp_webformmetadata', 'mspp_webformstep', 'mspp_webform'].map((n) => ({ LogicalName: n, EntitySetName: `${n}s`, PrimaryIdAttribute: `${n}id`, PrimaryNameAttribute: 'mspp_name' })) });
      if (u.includes('/mspp_webformmetadatas')) return json({ value: [{ mspp_webformmetadataid: 'm1', _mspp_webformstep_value: 'S1' }, { mspp_webformmetadataid: 'm2' }] });
      if (u.includes('/mspp_webformsteps')) return json({ value: [{ mspp_webformstepid: 's1', mspp_name: 'Step 1', _mspp_webform_value: 'f1' }] });
      return json({ value: [{ mspp_webformid: 'f1', mspp_name: 'Apply' }] });
    }));
    const out = await PortalMover.addParents(c, 'mspp', def, guid(9), [{ id: 'm1', name: 'a' }, { id: 'm2', name: 'b' }]);
    expect(out.map((r) => r.parents)).toEqual([['Step 1', 'Apply'], ['', '']]);
  });
});
