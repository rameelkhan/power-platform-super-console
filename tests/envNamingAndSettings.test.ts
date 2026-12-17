import { describe, expect, it } from 'vitest';
import { guessEnvironmentType } from '../src/shared/utils/url';
import { buildEnvironment, EnvironmentService } from '../src/shared/services/EnvironmentService';
import { ENVIRONMENT_TYPE_COLORS } from '../src/shared/types/environment';
import { UserSettingsService } from '../src/shared/services/UserSettingsService';
import { ImpersonationService } from '../src/shared/services/ImpersonationService';
import { MockTransport, json, makeClient, makeEnv } from './helpers';
import { ADMIN } from './helpers';

describe('environment defaults from the URL', () => {
  it('names the environment after the host, not the org unique name', () => {
    expect(buildEnvironment({ url: 'https://rk-imm-dev.crm4.dynamics.com' }).name).toBe('rk-imm-dev');
  });

  it('detects production and staging anywhere in the host, keeping the existing rules', () => {
    const t = (h: string) => guessEnvironmentType(`https://${h}.crm.dynamics.com`);
    expect([t('rk-prd'), t('rk-prod'), t('prdrk'), t('contoso-prod-eu'), t('acme-stg'), t('acmestg'), t('acme-preprod')]).toEqual(['PROD', 'PROD', 'PROD', 'PROD', 'STG', 'STG', 'STG']);
    expect([t('acme-dev'), t('acme-uat'), t('acme-test'), t('acme')]).toEqual(['DEV', 'UAT', 'TEST', 'OTHER']);
  });

  it('gives staging its own colour', () => {
    const c = ENVIRONMENT_TYPE_COLORS;
    expect(new Set([c.DEV, c.UAT, c.PROD, c.STG, c.TEST]).size).toBe(5);
    expect(buildEnvironment({ url: 'https://acme-stg.crm.dynamics.com' }).color).toBe(c.STG);
    expect(buildEnvironment({ url: 'https://acme-prd.crm.dynamics.com' })).toMatchObject({ type: 'PROD', color: c.PROD });
  });

  it('a detected environment is named from the URL and an old unique-name label is corrected', async () => {
    const env = await EnvironmentService.upsertDetected('https://rk-imm-dev.crm4.dynamics.com', { organizationId: 'x', uniqueName: 'unq479a7cf380d0f111be87000g7j990' });
    expect(env.name).toBe('rk-imm-dev');
    expect(env.autoDetected).toBe(true);
  });
});

describe('user settings target', () => {
  it('uses the signed-in user when impersonation is off', async () => {
    const t = new MockTransport((r) => (r.url.includes('WhoAmI') ? json({ UserId: ADMIN.userId, BusinessUnitId: 'b', OrganizationId: 'o' }) : json({ fullname: 'John Administrator' })));
    const target = await UserSettingsService.target(makeClient(makeEnv(), t));
    expect(target).toMatchObject({ userId: ADMIN.userId, name: 'John Administrator', impersonated: false });
  });

  it('uses the impersonated user when impersonation is on, and writes to that user', async () => {
    const env = makeEnv();
    const other = 'bbbbbbbb-0000-0000-0000-000000000002';
    const t = new MockTransport(() => json({}));
    const spy = async () => ({ environmentId: env.id, target: { systemuserid: other, fullname: 'Jane Sales', isdisabled: false }, header: 'CallerObjectId', authenticatedUserId: ADMIN.userId, authenticatedUserName: 'John Administrator', activatedAt: '', verifiedUserId: other, verifiedAt: '', sessionOnly: true }) as never;
    const orig = ImpersonationService.getActive;
    ImpersonationService.getActive = spy;
    try {
      const client = makeClient(env, t);
      const target = await UserSettingsService.target(client);
      expect(target).toMatchObject({ userId: other, name: 'Jane Sales', impersonated: true, signedInName: 'John Administrator' });
      await UserSettingsService.save(client, target.userId, { paginglimit: 100 });
      expect(t.last.method).toBe('PATCH');
      expect(t.last.url).toContain(`usersettingscollection(${other})`);
      expect(JSON.parse(t.last.bodyText!)).toEqual({ paginglimit: 100 });
    } finally {
      ImpersonationService.getActive = orig;
    }
  });
});

import { PluginTraceService } from '../src/shared/services/PluginTraceService';

describe('plug-in trace logging level', () => {
  it('patches the organization and reads the value back', async () => {
    let level = 0;
    const t = new MockTransport((r) => {
      if (r.method === 'PATCH') { level = JSON.parse(r.bodyText!).plugintracelogsetting; return json({}, 204); }
      if (r.url.includes('plugintracelogsetting')) return json({ value: [{ plugintracelogsetting: level }] });
      return json({ value: [{ organizationid: 'aaaaaaaa-0000-0000-0000-000000000009' }] });
    });
    const c = makeClient(makeEnv(), t);
    expect(await PluginTraceService.setLevel(c, 2)).toBe(2);
    const patch = t.calls.find((x) => x.method === 'PATCH')!;
    expect(patch.url).toContain('organizations(aaaaaaaa-0000-0000-0000-000000000009)');
    expect(JSON.parse(patch.bodyText!)).toEqual({ plugintracelogsetting: 2 });
  });
});
