import { describe, expect, it } from 'vitest';
import { computePopupSize, POPUP_MAX } from '../src/apps/popup/popupSize';
import { MockTransport, json, makeClient, makeEnv } from './helpers';
import { RequestTimeoutError } from '../src/shared/dataverse/errors';
import { DEFAULT_SETTINGS } from '../src/shared/types/settings';
import { mergeSettings } from '../src/shared/services/SettingsService';

describe('Popup sizing', () => {
  it('auto mode scales with the screen resolution within Chrome limits', () => {
    expect(computePopupSize({ mode: 'auto', width: 0, height: 0 }, { availWidth: 1920, availHeight: 1040 })).toEqual({ width: 576, height: 600 });
    expect(computePopupSize({ mode: 'auto', width: 0, height: 0 }, { availWidth: 1280, availHeight: 680 })).toEqual({ width: 420, height: 544 });
    expect(computePopupSize({ mode: 'auto', width: 0, height: 0 }, { availWidth: 3840, availHeight: 2100 })).toEqual(POPUP_MAX);
  });
  it('custom mode is clamped to the allowed range', () => {
    expect(computePopupSize({ mode: 'custom', width: 2000, height: 100 }, { availWidth: 1920, availHeight: 1080 })).toEqual({ width: 800, height: 420 });
    expect(computePopupSize({ mode: 'custom', width: 500, height: 550 }, { availWidth: 1920, availHeight: 1080 })).toEqual({ width: 500, height: 550 });
  });
  it('settings default to auto and validate popup options', () => {
    expect(DEFAULT_SETTINGS.popup.mode).toBe('dock');
    // Saved before the side panel existed: moved once. Chosen again afterwards: kept.
    expect(mergeSettings({ popup: { mode: 'auto', width: 520, height: 600 } }).popup.mode).toBe('dock');
    expect(mergeSettings({ dockMigrated: true, popup: { mode: 'auto', width: 520, height: 600 } }).popup.mode).toBe('auto');
    expect(mergeSettings({ popup: { mode: 'window', width: 520, height: 600 } }).popup.mode).toBe('window');
    expect(mergeSettings({ popup: { mode: 'giant', width: 1, height: 1 } }).popup).toEqual(DEFAULT_SETTINGS.popup);
  });
});

describe('Transport resilience', () => {
  const env = makeEnv();
  it('never retries a timed-out request (no multiplied waits) and includes the attempt trail', async () => {
    const t = new MockTransport(() => ({ status: 0, timedOut: true, diagnostics: ['content-script tab 7: timeout (30001 ms)'] }));
    const err: any = await makeClient(env, t, { settings: { maxRetries: 3 } }).get('WhoAmI').catch((e) => e);
    expect(err).toBeInstanceOf(RequestTimeoutError);
    expect(err.message).toContain('content-script tab 7');
    expect(err.hint).toMatch(/Connection Diagnostics/);
    expect(t.calls).toHaveLength(1);
  });
  it('retries a network error only once', async () => {
    const t = new MockTransport(() => ({ status: 0, networkError: 'Failed to fetch' }));
    await expect(makeClient(env, t, { settings: { maxRetries: 3 } }).get('WhoAmI')).rejects.toMatchObject({ status: 0 });
    expect(t.calls).toHaveLength(2);
    const ok = new MockTransport((_r, n) => (n === 1 ? { status: 0, networkError: 'blip' } : json({ UserId: 'u' })));
    expect(await makeClient(env, ok).get<{ UserId: string }>('WhoAmI')).toEqual({ UserId: 'u' });
  });
  it('defaults to a 30 s timeout', async () => {
    const t = new MockTransport(() => json({}));
    await makeClient(env, t).get('WhoAmI');
    expect(t.last.timeoutMs).toBe(30_000);
  });
});
