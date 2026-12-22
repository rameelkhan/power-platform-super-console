import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useAppStore } from '../src/ui/state/appStore';
import { ConsoleShell } from '../src/ui/layout/ConsoleShell';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { CATEGORIES, FEATURES } from '../src/ui/features/registry';
import { placeholderForAttribute, placeholdersForTable, placeholdersToText } from '../src/shared/services/emailTemplate/EmailTemplateService';
import { describeLogic, mapPermission, parseScope, permissionsForRoles, permissionsForTable, parseContent, type PagesSecurity } from '../src/shared/services/portal/PortalSecurityService';
import { buildUserRoleIndex, grantsOfUser, mergeMatrices, usersForTable } from '../src/shared/services/security/UserSecurityService';
import type { RoleInfo, RoleMatrix, TableRoleRow } from '../src/shared/services/security/SecurityRoleService';
import { makeEnv } from './helpers';

const attr = (o: Record<string, unknown>) => ({ MetadataId: 'x', SchemaName: 'x', ...o }) as any;

describe('Email template placeholders', () => {
  it('uses /@name for lookups and choices, /@date and /@time for dates, plain for text', () => {
    expect(placeholderForAttribute('contact', 'Contact', attr({ LogicalName: 'parentcustomerid', AttributeType: 'Customer' }))!.placeholder).toBe('{!contact:parentcustomerid/@name;}');
    expect(placeholderForAttribute('contact', 'Contact', attr({ LogicalName: 'gendercode', AttributeType: 'Picklist' }))!.placeholder).toBe('{!contact:gendercode/@name;}');
    const d = placeholderForAttribute('contact', 'Contact', attr({ LogicalName: 'birthdate', AttributeType: 'DateTime' }))!;
    expect(d.variants.map((v) => v.text)).toEqual(['{!contact:birthdate/@date;}', '{!contact:birthdate/@time;}']);
    expect(placeholderForAttribute('contact', 'Contact', attr({ LogicalName: 'firstname', AttributeType: 'String', DisplayName: { UserLocalizedLabel: { Label: 'First Name' } } }))).toMatchObject({ placeholder: '{!contact:firstname;}', displayName: 'First Name', type: 'Text' });
    expect(placeholderForAttribute('x', 'X', attr({ LogicalName: 'tags', AttributeType: 'Virtual', AttributeTypeName: { Value: 'MultiSelectPicklistType' } }))!.placeholder).toBe('{!x:tags/@name;}');
  });
  it('skips ids, files, companion name columns and unreadable columns', () => {
    const rows = placeholdersForTable('contact', 'Contact', [
      attr({ LogicalName: 'contactid', AttributeType: 'Uniqueidentifier' }), attr({ LogicalName: 'entityimage', AttributeType: 'Image' }),
      attr({ LogicalName: 'owneridname', AttributeType: 'String', AttributeOf: 'ownerid' }), attr({ LogicalName: 'secret', AttributeType: 'String', IsValidForRead: false }),
      attr({ LogicalName: 'lastname', AttributeType: 'String' }),
    ]);
    expect(rows.map((r) => r.column)).toEqual(['lastname']);
    expect(placeholdersToText(rows)).toContain('# Contact (contact)');
  });
});

describe('Power Pages permissions', () => {
  const sec: PagesSecurity = {
    model: 'mspp', siteId: 's', roles: [{ id: 'r1', name: 'Admin', authenticated: false, anonymous: false }, { id: 'r2', name: 'Authenticated Users', authenticated: true, anonymous: false }],
    permissions: [
      { ...mapPermission('p1', 'Cases global', { mspp_entitylogicalname: 'Incident', mspp_scope: 756150000, mspp_read: true, mspp_write: true }), roleIds: ['r1', 'r2'] },
      { ...mapPermission('p2', 'Case notes', { mspp_entitylogicalname: 'annotation', mspp_scope: 756150003, mspp_read: true, _mspp_parententitypermission_value: 'P1', mspp_parentrelationship: 'incident_notes' }), roleIds: ['r1'] },
    ],
  };
  it('reads scope numbers and labels', () => {
    expect(parseScope(756150001)).toBe('Contact'); expect(parseScope('756150004')).toBe('Self'); expect(parseScope('Account access')).toBe('Account'); expect(parseScope(5)).toBe('Unknown');
  });
  it('maps classic and enhanced shapes and describes the logic', () => {
    const byId = new Map(sec.permissions.map((p) => [p.id, p]));
    expect(sec.permissions[0]).toMatchObject({ table: 'incident', scope: 'Global', verbs: { read: true, write: true, create: false } });
    expect(describeLogic(sec.permissions[1], byId)).toBe('Parent · child of “Cases global” · relationship incident_notes');
    const enh = mapPermission('e1', 'X', parseContent('{"entitylogicalname":"contact","scope":756150004,"read":true,"appendto":true}'));
    expect(enh).toMatchObject({ table: 'contact', scope: 'Self', verbs: { read: true, appendTo: true } });
  });
  it('finds permissions by table and by role', () => {
    expect(permissionsForTable(sec, 'INCIDENT')[0].roles.map((r) => r.name)).toEqual(['Admin', 'Authenticated Users']);
    expect(permissionsForRoles(sec, ['r2']).map((x) => x.permission.id)).toEqual(['p1']);
    expect(permissionsForRoles(sec, ['r1']).map((x) => x.permission.table)).toEqual(['annotation', 'incident']);
  });
});

describe('Dataverse user security', () => {
  const role = (id: string, name: string): RoleInfo => ({ roleid: id, name, businessUnitId: 'b', rootId: id, managed: false });
  const matrix = (r: RoleInfo, perms: Record<string, Record<string, any>>): RoleMatrix => ({ role: r, others: [], totalPrivileges: 0, tables: Object.entries(perms).map(([t, p]) => ({ table: t, displayName: t, custom: false, perms: p })) });
  const idx = buildUserRoleIndex({
    users: [{ id: 'u1', name: 'Ann', disabled: false }, { id: 'u2', name: 'Bob', disabled: false }, { id: 'u3', name: 'Cy', disabled: false }],
    roles: [role('r1', 'Sales'), role('r2', 'Support')], teams: [{ id: 't1', name: 'Helpdesk' }],
    userRoles: [{ systemuserid: 'u1', roleid: 'r1' }], memberships: [{ systemuserid: 'u2', teamid: 't1' }], teamRoles: [{ teamid: 't1', roleid: 'r2' }],
  });
  it('knows direct roles and roles through teams', () => {
    expect(grantsOfUser(idx, 'u1').map((g) => [g.role.name, g.via])).toEqual([['Sales', 'direct']]);
    expect(grantsOfUser(idx, 'u2').map((g) => g.role.name)).toEqual(['Support']);
    expect(grantsOfUser(idx, 'u3')).toEqual([]);
  });
  it('merges roles with the highest level winning', () => {
    const m = mergeMatrices([matrix(role('r1', 'Sales'), { account: { Read: 'Local', Write: 'Basic' } }), matrix(role('r2', 'Support'), { account: { Read: 'Global' }, contact: { Read: 'Basic' } })]);
    expect(m.find((r) => r.table === 'account')).toMatchObject({ perms: { Read: 'Global', Write: 'Basic' }, grantedBy: { Read: ['Support'], Write: ['Sales'] } });
    expect(m.map((r) => r.table)).toEqual(['account', 'contact']);
  });
  it('lists users with access to a table, directly or through a team', () => {
    const rows: TableRoleRow[] = [{ role: role('r1', 'Sales'), perms: { Read: 'Local' } }, { role: role('r2', 'Support'), perms: { Read: 'Global', Delete: 'Basic' } }];
    const users = usersForTable(rows, idx);
    expect(users.map((u) => u.user.name)).toEqual(['Ann', 'Bob']);
    expect(users[1]).toMatchObject({ perms: { Read: 'Global', Delete: 'Basic' }, sources: ['Support (team Helpdesk)'] });
  });
});

describe('Tool grouping and collapsible sections', () => {
  beforeEach(async () => {
    localStorage.clear();
    const env = makeEnv();
    (chrome.runtime.sendMessage as any).mockImplementation(async (msg: any) => (msg.type === 'page.context' ? { ok: true, data: { tabId: 1, url: env.url, origin: env.url, isCrmPage: false, hasXrm: false } } : { ok: true, data: { status: 200, statusText: 'OK', headers: {}, bodyText: '{"value":[]}', durationMs: 1, via: 'tab-proxy' } }));
    await StorageService.set(StorageKeys.environments, [env]);
    await StorageService.set(StorageKeys.activeEnvironmentId, env.id);
    await act(async () => { await useAppStore.getState().init('console'); });
  });
  it('has a Power Pages section with all Power Pages tools', () => {
    expect(CATEGORIES).toContain('Power Pages');
    const ids = FEATURES.filter((f) => f.category === 'Power Pages').map((f) => f.id).sort((a, b) => a.localeCompare(b));
    expect(ids).toEqual(['portal-editor', 'portal-mover', 'pp-contact-access', 'pp-role-permissions', 'pp-table-permissions']);
  });
  it('collapses and expands one section, all sections, and remembers the choice', () => {
    const { unmount } = render(<ConsoleShell />);
    const nav = screen.getByRole('navigation', { name: 'Tools' });
    const toggle = (name: string) => Array.from(nav.querySelectorAll('button[aria-expanded]')).find((b) => b.textContent?.startsWith(name)) as HTMLElement;
    expect(toggle('Power Pages').getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle('Power Pages'));
    expect(toggle('Power Pages').getAttribute('aria-expanded')).toBe('false');
    expect(toggle('Metadata').getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getAllByRole('button', { name: 'Collapse all sections' })[0]);
    expect(Array.from(nav.querySelectorAll('button[aria-expanded]')).every((b) => b.getAttribute('aria-expanded') === 'false')).toBe(true);
    unmount();
    render(<ConsoleShell />); // state survives a reload
    expect(Array.from(screen.getByRole('navigation', { name: 'Tools' }).querySelectorAll('button[aria-expanded]')).every((b) => b.getAttribute('aria-expanded') === 'false')).toBe(true);
    fireEvent.click(screen.getAllByRole('button', { name: 'Expand all sections' })[0]);
    expect(Array.from(screen.getByRole('navigation', { name: 'Tools' }).querySelectorAll('button[aria-expanded]')).every((b) => b.getAttribute('aria-expanded') === 'true')).toBe(true);
  });
});
