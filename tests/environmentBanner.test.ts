import { describe, expect, it } from 'vitest';
import { bannerModel, bannerModelForLocation, platformEnvIdFromPath, isPortalHost, readableTextColor } from '../src/shared/utils/banner';
import { guessEnvironmentType, isDataverseUrl } from '../src/shared/utils/url';
import { buildEnvironment } from '../src/shared/services/EnvironmentService';
import { ENVIRONMENT_TYPE_COLORS } from '../src/shared/types/environment';

describe('environment banner', () => {
  it('derives name, type and colour from a crm4 host with no saved environment', () => {
    expect(isDataverseUrl('https://contoso-uat.crm4.dynamics.com/main.aspx')).toBe(true);
    const m = bannerModel('https://contoso-uat.crm4.dynamics.com', [])!;
    expect(m.type).toBe('UAT');
    expect(m.text).toBe('UAT · contoso-uat');
    expect(m.color).toBe(ENVIRONMENT_TYPE_COLORS.UAT);
  });
  it('recognises dev / test / uat / stg / prod', () => {
    const t = (h: string) => guessEnvironmentType(`https://${h}.crm4.dynamics.com`);
    expect([t('acme-dev'), t('acme-test'), t('acme-uat'), t('acme-stg'), t('acme-staging'), t('acme-prod'), t('acme')]).toEqual(['DEV', 'TEST', 'UAT', 'STG', 'STG', 'PROD', 'OTHER']);
  });
  it('uses the saved environment (user-changed colour / label) and honours the off switches', () => {
    const env = { ...buildEnvironment({ url: 'https://acme.crm.dynamics.com', name: 'Acme Sandbox', type: 'DEV', color: '#123456' }), bannerLabel: 'DEV — safe to break' };
    const m = bannerModel('https://acme.crm.dynamics.com', [env])!;
    expect(m).toMatchObject({ text: 'DEV — safe to break', color: '#123456', name: 'Acme Sandbox' });
    expect(bannerModel('https://acme.crm.dynamics.com', [{ ...env, showBanner: false }])).toBeNull();
    expect(bannerModel('https://acme.crm.dynamics.com', [env], { enabled: false, position: 'top', style: 'bar' })).toBeNull();
  });
  it('picks readable text colour', () => {
    expect(readableTextColor('#eab308')).toBe('#111827');
    expect(readableTextColor('#ef4444')).toBe('#ffffff');
  });
  it('recognises portal pages by the environment GUID in the URL', () => {
    const G = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';
    expect(platformEnvIdFromPath(`/environments/${G.toUpperCase()}/home`)).toBe(G);
    expect(platformEnvIdFromPath(`/environments/environment/${G}/hub`)).toBe(G);
    expect(platformEnvIdFromPath(`/e/${G}/s/x`)).toBe(G);
    expect(platformEnvIdFromPath('/environments')).toBeUndefined();
    ['make.powerapps.com', 'make.powerautomate.com', 'make.powerpages.microsoft.com', 'admin.powerplatform.microsoft.com', 'make.preview.powerapps.com', 'make.preview.powerautomate.com'].forEach((h) => expect(isPortalHost(h)).toBe(true));
    const env = { ...buildEnvironment({ url: 'https://acme-uat.crm4.dynamics.com', type: 'UAT' }), powerPlatformEnvironmentId: G };
    const at = (hostname: string, pathname: string) => bannerModelForLocation({ hostname, origin: `https://${hostname}`, pathname }, [env]);
    expect(at('make.powerapps.com', `/environments/${G}/apps`)).toMatchObject({ type: 'UAT', text: 'UAT · acme-uat' });
    expect(at('make.powerapps.com', '/environments/11111111-1111-1111-1111-111111111111/apps')).toBeNull(); // unknown environment
    expect(at('make.powerapps.com', '/home')).toBeNull();
    expect(at('example.com', `/environments/${G}/`)).toBeNull();
    expect(at('acme-uat.crm4.dynamics.com', '/main.aspx')).toMatchObject({ type: 'UAT' });
  });
});

describe('banner default style', () => {
  it('is the thin line, and settings saved before the change get it once', async () => {
    const { DEFAULT_BANNER, migrateBannerStyle } = await import('../src/shared/utils/banner');
    const { mergeSettings } = await import('../src/shared/services/SettingsService');
    expect(DEFAULT_BANNER.style).toBe('line');
    expect(mergeSettings({}).banner.style).toBe('line');
    // an installed extension saved the old default (bar), without the flag
    expect(mergeSettings({ banner: { enabled: true, position: 'bottom', style: 'bar' } }).banner).toEqual({ enabled: true, position: 'bottom', style: 'line' });
    // a bar chosen afterwards (flag set) is kept
    expect(mergeSettings({ banner: { enabled: true, position: 'top', style: 'bar' }, bannerStyleMigrated: true }).banner.style).toBe('bar');
    expect(migrateBannerStyle({ enabled: true, position: 'top', style: 'bar' }, undefined).style).toBe('line');
  });
});
