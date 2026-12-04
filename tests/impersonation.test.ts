import { describe, expect, it } from 'vitest';
import { ADMIN, MockTransport, dvError, header, json, makeClient, makeContext, makeEnv, makeUser } from './helpers';
import { applyImpersonation } from '../src/shared/dataverse/impersonationPolicy';
import { ImpersonationUnsupportedError } from '../src/shared/dataverse/errors';
import { ImpersonationActivationError, ImpersonationService, validateTarget } from '../src/shared/services/ImpersonationService';
import { UserService, buildUserFilter, mapUser } from '../src/shared/services/UserService';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { useAppStore } from '../src/ui/state/appStore';

const env = makeEnv();
const other = makeEnv({ url: 'https://contoso-prod.crm.dynamics.com', type: 'PROD' });
const api = (p: string) => `${env.url}/api/data/v9.2/${p}`;
const authenticated = { userId: ADMIN.userId, businessUnitId: 'b', organizationId: 'o', fullName: ADMIN.name, verifiedAt: '' };

describe('impersonation policy (central header injection)', () => {
  it('adds CallerObjectId with the Entra object id', () => {
    const h: Record<string, string> = {};
    const r = applyImpersonation(h, api('accounts'), env, makeContext(env), 'default', false);
    expect(r.applied).toBe(true);
    expect(h.CallerObjectId).toBe('cccccccc-0000-0000-0000-000000000003');
    expect(h.MSCRMCallerID).toBeUndefined();
  });

  it('uses MSCRMCallerID only when the legacy option is enabled', () => {
    const ctx = makeContext(env, { header: 'MSCRMCallerID' });
    expect(() => applyImpersonation({}, api('accounts'), env, ctx, 'default', false)).toThrow(ImpersonationUnsupportedError);
    const h: Record<string, string> = {};
    applyImpersonation(h, api('accounts'), env, ctx, 'default', true);
    expect(h.MSCRMCallerID).toBe(makeUser().systemuserid);
    expect(h.CallerObjectId).toBeUndefined();
  });

  it('never leaks headers to unrelated endpoints (identity, navigation, other hosts, web resources)', () => {
    for (const url of [
      'https://login.microsoftonline.com/organizations/oauth2/v2.0/token',
      `${env.url}/main.aspx?pagetype=entityrecord`,
      `${env.url}/WebResources/new_script.js`,
      'https://contoso-prod.crm.dynamics.com/api/data/v9.2/accounts',
    ]) {
      const h: Record<string, string> = { CallerObjectId: 'user-supplied', mscrmcallerid: 'x' };
      const r = applyImpersonation(h, url, env, makeContext(env), 'default', true);
      expect(r.applied).toBe(false);
      expect(Object.keys(h)).toHaveLength(0);
    }
  });

  it('isolates environments: a context for env A is not applied to env B', () => {
    const h: Record<string, string> = {};
    const r = applyImpersonation(h, `${other.url}/api/data/v9.2/accounts`, other, makeContext(env), 'default', false);
    expect(r.applied).toBe(false);
    expect(h.CallerObjectId).toBeUndefined();
  });

  it('explicit authenticated identity strips impersonation headers', () => {
    const h: Record<string, string> = { CallerObjectId: 'manual' };
    const r = applyImpersonation(h, api('accounts'), env, makeContext(env), 'authenticated', false);
    expect(r.applied).toBe(false);
    expect(r.reason).toMatch(/authenticated/);
    expect(h.CallerObjectId).toBeUndefined();
  });

  it('handles unsupported operations explicitly ($metadata, missing Entra id)', () => {
    expect(applyImpersonation({}, api('$metadata'), env, makeContext(env), 'default', false).applied).toBe(false);
    const ctx = makeContext(env, { target: makeUser({ azureactivedirectoryobjectid: null }) });
    expect(() => applyImpersonation({}, api('accounts'), env, ctx, 'default', false)).toThrow(/Entra object ID/);
  });

  it('is applied by the central client to every eligible operation type', async () => {
    const t = new MockTransport(() => json({}, 200, { 'odata-entityid': `${api('accounts')}(11111111-1111-1111-1111-111111111111)` }));
    const c = makeClient(env, t, { impersonation: makeContext(env) });
    await c.get('accounts');
    await c.create('accounts', { name: 'x' });
    await c.patch('accounts(11111111-1111-1111-1111-111111111111)', { name: 'y' });
    await c.delete('accounts(11111111-1111-1111-1111-111111111111)');
    await c.get("EntityDefinitions(LogicalName='account')");
    expect(t.calls.every((r) => header(r, 'CallerObjectId') === 'cccccccc-0000-0000-0000-000000000003')).toBe(true);
    const r = await c.request({ method: 'GET', path: 'WhoAmI', identity: 'authenticated' });
    expect(header(t.last, 'CallerObjectId')).toBeUndefined();
    expect(r.impersonation.applied).toBe(false);
  });
});

describe('ImpersonationService (mocked Dataverse)', () => {
  it('validates targets before activation', () => {
    expect(validateTarget(makeUser({ isdisabled: true }), 'CallerObjectId', false)).toMatch(/disabled/);
    expect(validateTarget(makeUser({ azureactivedirectoryobjectid: null }), 'CallerObjectId', false)).toMatch(/Entra/);
    expect(validateTarget(makeUser(), 'MSCRMCallerID', false)).toMatch(/legacy/);
    expect(validateTarget(makeUser(), 'CallerObjectId', false)).toBeNull();
  });

  it('activates only after WhoAmI confirms the target identity', async () => {
    const t = new MockTransport((r) => {
      expect(header(r, 'CallerObjectId')).toBe('cccccccc-0000-0000-0000-000000000003');
      return json({ UserId: makeUser().systemuserid.toUpperCase(), BusinessUnitId: 'b', OrganizationId: 'o' });
    });
    const client = makeClient(env, t, { impersonation: (id) => ImpersonationService.getActive(id) });
    const ctx = await ImpersonationService.activate({ client, target: makeUser(), header: 'CallerObjectId', allowLegacyHeader: false, authenticated, sessionOnly: true });
    expect(ctx.verifiedUserId).toBe(makeUser().systemuserid);
    expect(ctx.authenticatedUserName).toBe(ADMIN.name);
    expect(await ImpersonationService.getActive(env.id)).toMatchObject({ target: { fullname: 'Sarah Developer' } });
    // stored in session storage (session-only mode), not local
    expect(await StorageService.get(StorageKeys.impersonationActive, {}, 'session')).toHaveProperty([env.id]);
    expect(await StorageService.get(StorageKeys.impersonationPersisted, {}, 'local')).toEqual({});
    // subsequent requests from ANY client built on the shared provider carry the header
    await client.get('accounts');
    expect(header(t.last, 'CallerObjectId')).toBe('cccccccc-0000-0000-0000-000000000003');
  });

  it('does not claim success when Dataverse executes as someone else', async () => {
    const t = new MockTransport(() => json({ UserId: ADMIN.userId, BusinessUnitId: 'b', OrganizationId: 'o' }));
    const err = await ImpersonationService.activate({ client: makeClient(env, t), target: makeUser(), header: 'CallerObjectId', allowLegacyHeader: false, authenticated, sessionOnly: true }).catch((e) => e);
    expect(err).toBeInstanceOf(ImpersonationActivationError);
    expect(err.failure.code).toBe('PPSC_VERIFY_MISMATCH');
    expect(err.failure.troubleshooting.join(' ')).toMatch(/Also impersonate the CRM page/);
    // in-tab path then service-worker path, each WhoAmI + eq-userid query
    expect(t.calls).toHaveLength(4);
    expect(t.calls[1].url).toContain('eq-userid');
    expect(t.calls[2].forceDirect).toBe(true);
    expect(await ImpersonationService.getActive(env.id)).toBeNull();
  });

  it('accepts impersonation when WhoAmI reports the caller but queries run as the target (eq-userid)', async () => {
    const t = new MockTransport((r) => r.url.includes('WhoAmI')
      ? json({ UserId: ADMIN.userId, BusinessUnitId: 'b', OrganizationId: 'o' })
      : json({ value: [{ systemuserid: header(r, 'CallerObjectId') ? makeUser().systemuserid : ADMIN.userId }] }));
    const client = makeClient(env, t, { impersonation: (id) => ImpersonationService.getActive(id) });
    const ctx = await ImpersonationService.activate({ client, target: makeUser(), header: 'CallerObjectId', allowLegacyHeader: false, authenticated, sessionOnly: true });
    expect(ctx.delivery).toBe('fetch-header');
    expect(ctx.verifiedUserId).toBe(makeUser().systemuserid);
    expect(t.calls).toHaveLength(2);
    await ImpersonationService.deactivate(env.id);
  });

  it('falls back to the service worker when the CRM tab drops the header', async () => {
    // Simulates the Dynamics page stripping custom headers from in-tab fetches.
    const t = new MockTransport((r) => json({ UserId: r.forceDirect ? makeUser().systemuserid : ADMIN.userId, BusinessUnitId: 'b', OrganizationId: 'o' }));
    const client = makeClient(env, t, { impersonation: (id) => ImpersonationService.getActive(id) });
    const ctx = await ImpersonationService.activate({ client, target: makeUser(), header: 'CallerObjectId', allowLegacyHeader: false, authenticated, sessionOnly: true });
    expect(ctx.delivery).toBe('extension-worker');
    // later impersonated requests take the same path; authenticated ones do not
    await client.get('accounts');
    expect(t.last.forceDirect).toBe(true);
    await client.get('accounts', { identity: 'authenticated' });
    expect(t.last.forceDirect).toBeUndefined();
    await ImpersonationService.deactivate(env.id);
  });

  it('whole-tab mode installs the network rule, reloads CRM tabs, and removes it on deactivate', async () => {
    const rules = { set: [] as string[], cleared: 0, reloads: 0 };
    const networkRule = {
      async set(_u: string, h: string, v: string) { rules.set.push(`${h}=${v}`); },
      async clear() { rules.cleared++; },
      async reloadTabs() { rules.reloads++; },
    };
    const ruleOn = () => rules.set.length > rules.cleared;
    const t = new MockTransport(() => json({ UserId: ruleOn() ? makeUser().systemuserid : ADMIN.userId, BusinessUnitId: 'b', OrganizationId: 'o' }));
    const client = makeClient(env, t, { impersonation: (id) => ImpersonationService.getActive(id) });
    const ctx = await ImpersonationService.activate({ client, target: makeUser(), header: 'CallerObjectId', allowLegacyHeader: false, allowNetworkRule: true, networkRule, authenticated, sessionOnly: false });
    expect(ctx.delivery).toBe('network-rule');
    expect(ctx.sessionOnly).toBe(true); // session rules vanish with the browser, so the context must too
    expect(rules.set).toEqual(['CallerObjectId=cccccccc-0000-0000-0000-000000000003']);
    expect(t.calls[0].forceDirect).toBeUndefined(); // whole-tab mode goes straight to the rule
    expect(rules.reloads).toBe(1); // CRM tabs reloaded so the page picks up the identity
    await ImpersonationService.deactivate(env.id, networkRule);
    expect(rules.cleared).toBe(1);
    expect(rules.reloads).toBe(2);
  });

  it('reports permission failures with target, authenticated user, status, message and troubleshooting', async () => {
    const t = new MockTransport(() => dvError(403, "Principal user is missing prvActOnBehalfOfAnotherUser privilege."));
    const err = await ImpersonationService.activate({ client: makeClient(env, t), target: makeUser(), header: 'CallerObjectId', allowLegacyHeader: false, authenticated, sessionOnly: true }).catch((e) => e);
    expect(err.failure).toMatchObject({ targetName: 'Sarah Developer', authenticatedUserName: ADMIN.name, status: 403 });
    expect(err.failure.message).toMatch(/prvActOnBehalfOfAnotherUser/);
    expect(err.failure.troubleshooting.join(' ')).toMatch(/Delegate/);
    const hist = await ImpersonationService.history();
    expect(hist[0].action).toBe('failed');
  });

  it('handles expired authentication (401)', async () => {
    const t = new MockTransport(() => dvError(401, 'Unauthorized'));
    const err = await ImpersonationService.activate({ client: makeClient(env, t), target: makeUser(), header: 'CallerObjectId', allowLegacyHeader: false, authenticated, sessionOnly: true }).catch((e) => e);
    expect(err.failure.status).toBe(401);
    expect(err.failure.troubleshooting[0]).toMatch(/session expired/i);
  });

  it('switches users and records history, then deactivates and restores the authenticated identity', async () => {
    const second = makeUser({ systemuserid: 'dddddddd-0000-0000-0000-000000000004', fullname: 'Omar Tester', azureactivedirectoryobjectid: 'eeeeeeee-0000-0000-0000-000000000005' });
    let expected = makeUser().systemuserid;
    const t = new MockTransport(() => json({ UserId: expected, BusinessUnitId: 'b', OrganizationId: 'o' }));
    const client = makeClient(env, t, { impersonation: (id) => ImpersonationService.getActive(id) });
    await ImpersonationService.activate({ client, target: makeUser(), header: 'CallerObjectId', allowLegacyHeader: false, authenticated, sessionOnly: true });
    expected = second.systemuserid;
    await ImpersonationService.activate({ client, target: second, header: 'CallerObjectId', allowLegacyHeader: false, authenticated, sessionOnly: true });
    expect((await ImpersonationService.getActive(env.id))?.target.fullname).toBe('Omar Tester');
    expect((await ImpersonationService.history())[0]).toMatchObject({ action: 'switched', targetName: 'Omar Tester' });
    await client.get('accounts');
    expect(header(t.last, 'CallerObjectId')).toBe('eeeeeeee-0000-0000-0000-000000000005');

    await ImpersonationService.deactivate(env.id);
    expect(await ImpersonationService.getActive(env.id)).toBeNull();
    await client.get('accounts');
    expect(header(t.last, 'CallerObjectId')).toBeUndefined();
    expect((await ImpersonationService.history())[0].action).toBe('deactivated');
  });

  it('keeps contexts isolated per environment', async () => {
    await StorageService.set(StorageKeys.impersonationActive, { [env.id]: makeContext(env) }, 'session');
    const t = new MockTransport(() => json({}));
    const prodClient = makeClient(other, t, { impersonation: (id) => ImpersonationService.getActive(id) });
    await prodClient.get('accounts');
    expect(header(t.last, 'CallerObjectId')).toBeUndefined();
  });

  it('persisted mode stores the context in local storage; last target remembered', async () => {
    const t = new MockTransport(() => json({ UserId: makeUser().systemuserid, BusinessUnitId: 'b', OrganizationId: 'o' }));
    await ImpersonationService.activate({ client: makeClient(env, t), target: makeUser(), header: 'CallerObjectId', allowLegacyHeader: false, authenticated, sessionOnly: false });
    expect(await StorageService.get(StorageKeys.impersonationPersisted, {}, 'local')).toHaveProperty([env.id]);
    expect((await ImpersonationService.getLastTarget(env.id))?.fullname).toBe('Sarah Developer');
  });

  it('cross-interface sync: a change written by one surface updates the other surface’s store', async () => {
    await useAppStore.getState().init('console');
    expect(useAppStore.getState().impersonation[env.id]).toBeUndefined();
    // e.g. the popup activates impersonation (writes chrome.storage.session)
    await StorageService.set(StorageKeys.impersonationActive, { [env.id]: makeContext(env) }, 'session');
    await new Promise((r) => setTimeout(r, 0));
    expect(useAppStore.getState().impersonation[env.id]?.target.fullname).toBe('Sarah Developer');
    // and the console stops it
    await ImpersonationService.deactivate(env.id);
    await new Promise((r) => setTimeout(r, 0));
    expect(useAppStore.getState().impersonation[env.id]).toBeUndefined();
  });
});

describe('User discovery', () => {
  it('builds filters for name/email/domain, GUIDs and status', () => {
    expect(buildUserFilter("o'neil", 'active')).toBe("(contains(fullname,'o''neil') or contains(internalemailaddress,'o''neil') or contains(domainname,'o''neil')) and isdisabled eq false");
    expect(buildUserFilter('CCCCCCCC-0000-0000-0000-000000000003', 'all')).toBe('(systemuserid eq cccccccc-0000-0000-0000-000000000003 or azureactivedirectoryobjectid eq cccccccc-0000-0000-0000-000000000003)');
    expect(buildUserFilter('', 'disabled')).toBe('isdisabled eq true');
  });

  it('searches as the authenticated user with paging', async () => {
    const t = new MockTransport(() =>
      json({ value: [{ systemuserid: 'BBBBBBBB-0000-0000-0000-000000000002', fullname: 'Sarah', isdisabled: false, accessmode: 0, '_businessunitid_value@OData.Community.Display.V1.FormattedValue': 'Root BU' }], '@odata.nextLink': 'next', '@odata.count': 120 }),
    );
    const c = makeClient(env, t, { impersonation: makeContext(env) });
    const page = await UserService.search(c, 'sar', 'active', 25);
    expect(header(t.last, 'CallerObjectId')).toBeUndefined();
    expect(header(t.last, 'Prefer')).toContain('odata.maxpagesize=25');
    expect(page.users[0]).toMatchObject({ systemuserid: 'bbbbbbbb-0000-0000-0000-000000000002', businessUnitName: 'Root BU', accessModeLabel: 'Read-Write' });
    expect(page.totalCount).toBe(120);
    expect(page.nextLink).toBe('next');
  });

  it('maps disabled users', () => {
    expect(mapUser({ systemuserid: 'A', fullname: 'x', isdisabled: true }).isdisabled).toBe(true);
  });
});
