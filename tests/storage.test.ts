import { describe, expect, it, vi } from 'vitest';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { SettingsService, mergeSettings } from '../src/shared/services/SettingsService';
import { ConfigService } from '../src/shared/services/ConfigService';
import { EnvironmentService } from '../src/shared/services/EnvironmentService';
import { OperationLogService } from '../src/shared/services/OperationLogService';
import { DEFAULT_SETTINGS } from '../src/shared/types/settings';

describe('StorageService (chrome.storage mock)', () => {
  it('gets/sets/updates/removes in local and session areas and notifies subscribers', async () => {
    const listener = vi.fn();
    const unsub = StorageService.subscribe(listener);
    await StorageService.set('k', { a: 1 });
    expect(await StorageService.get('k', null)).toEqual({ a: 1 });
    await StorageService.update<number[]>('n', [], (l) => [...l, 1]);
    expect(await StorageService.get('n', [])).toEqual([1]);
    await StorageService.set('s', 'session-only', 'session');
    expect(await StorageService.get('s', null, 'local')).toBeNull();
    expect(await StorageService.get('s', null, 'session')).toBe('session-only');
    await StorageService.remove('k');
    expect(await StorageService.get('k', 'fallback')).toBe('fallback');
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ s: expect.anything() }), 'session');
    unsub();
  });
});

describe('Settings', () => {
  it('merges partial/invalid settings with defaults', () => {
    expect(mergeSettings({ theme: 'light', maxRetries: 99 })).toMatchObject({ theme: 'dark', maxRetries: 3 }); // invalid → whole partial rejected
    expect(mergeSettings({ theme: 'light' }).theme).toBe('light');
    expect(mergeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
  });
  it('persists updates and keeps nested impersonation defaults', async () => {
    await SettingsService.update({ readOnlyMode: true, impersonation: { ...DEFAULT_SETTINGS.impersonation, allowLegacyHeader: true } });
    const s = await SettingsService.get();
    expect(s.readOnlyMode).toBe(true);
    expect(s.impersonation).toMatchObject({ allowLegacyHeader: true, headerMode: 'CallerObjectId', sessionOnly: true });
  });
});

describe('Environments', () => {
  it('validates URLs and saves environments with detected type/colour', async () => {
    await expect(EnvironmentService.save({ url: 'https://example.com' })).rejects.toThrow();
    const e = await EnvironmentService.save({ url: 'contoso-uat.crm4.dynamics.com' });
    expect(e).toMatchObject({ id: 'https://contoso-uat.crm4.dynamics.com', type: 'UAT', color: '#f97316', apiVersion: 'v9.2', authStrategy: 'browser-session' });
  });
  it('auto-detection never overwrites user-set name/type/colour', async () => {
    await EnvironmentService.save({ url: 'https://contoso.crm.dynamics.com', name: 'My Prod', type: 'PROD', color: '#123456' });
    const d = await EnvironmentService.upsertDetected('https://contoso.crm.dynamics.com/main.aspx', { organizationId: 'org', uniqueName: 'unq', name: 'unq', appId: 'app' });
    expect(d).toMatchObject({ name: 'My Prod', type: 'PROD', color: '#123456', organizationId: 'org', lastAppId: 'app' });
    const n = await EnvironmentService.upsertDetected('https://new-dev.crm.dynamics.com', { name: 'newdev' });
    expect(n).toMatchObject({ autoDetected: true, type: 'DEV', name: 'newdev' });
  });
  it('switches and removes the active environment', async () => {
    const e = await EnvironmentService.save({ url: 'https://a-dev.crm.dynamics.com' });
    await EnvironmentService.setActive(e.id);
    expect((await EnvironmentService.getActive())?.id).toBe(e.id);
    await EnvironmentService.remove(e.id);
    expect(await EnvironmentService.getActiveId()).toBeNull();
  });
});

describe('Configuration export/import', () => {
  it('exports only exportable keys (never session data) and re-imports', async () => {
    await EnvironmentService.save({ url: 'https://x-dev.crm.dynamics.com' });
    await StorageService.set(StorageKeys.impersonationActive, { x: 1 }, 'session');
    await StorageService.set(StorageKeys.operations, [{ id: 'op' }]);
    const text = await ConfigService.export();
    const parsed = JSON.parse(text);
    expect(parsed.format).toBe('ppsc-config');
    expect(Object.keys(parsed.data)).toContain(StorageKeys.environments);
    expect(text).not.toContain(StorageKeys.impersonationActive);
    expect(text).not.toContain(StorageKeys.operations);
    await StorageService.set(StorageKeys.environments, []);
    await ConfigService.import(text, 'merge');
    expect(await EnvironmentService.list()).toHaveLength(1);
    expect(() => ConfigService.parse('{"format":"other"}')).toThrow();
  });
});

describe('Operation log', () => {
  it('stores entries newest-first, capped, without bodies', async () => {
    await SettingsService.update({ operationLogLimit: 2 });
    for (const i of [1, 2, 3]) OperationLogService.log({ id: String(i), at: '', environmentId: 'e', method: 'GET', path: 'p', status: 200, durationMs: 1, identity: 'authenticated', ok: true });
    await OperationLogService.flush();
    expect((await OperationLogService.list()).map((e) => e.id)).toEqual(['3', '2']);
  });
});
