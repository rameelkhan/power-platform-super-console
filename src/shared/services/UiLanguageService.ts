import type { DataverseClient } from '../dataverse/DataverseClient';
import { StorageKeys, StorageService } from '../storage/StorageService';
import { normalizeGuid } from '../utils/guid';
import { ImpersonationService } from './ImpersonationService';

/**
 * Dataverse returns the tab, section and field labels in a form's XML only in the display language of the user who asks,
 * and stores them for that language. The other languages are reached by switching the user's own display language
 * (`usersettings.uilanguageid`) for a moment. The original value is kept in local storage until it is set back, so an
 * interrupted run is repaired the next time.
 */
export const uiLanguageTiming = { settleMs: 2000, staleMs: 5 * 60_000 };

interface RestoreEntry { userId: string; language: number; at: number }
type RestoreMap = Record<string, RestoreEntry>;

export interface LanguageSession {
  /** Switches the display language and waits until Dataverse uses it. */
  use(language: number): Promise<void>;
  /** Extra wait, for when the answer still looks like the previous language. */
  settle(): Promise<void>;
}

const settle = () => new Promise<void>((r) => setTimeout(r, uiLanguageTiming.settleMs));
const write = (client: DataverseClient, userId: string, language: number) =>
  client.patch(`usersettingscollection(${userId})`, { uilanguageid: language }, { headers: { 'If-Match': '*' }, operation: 'Switch display language' });
const remember = (envId: string, entry: RestoreEntry | null) =>
  StorageService.update<RestoreMap>(StorageKeys.uiLanguageRestore, {}, (m) => {
    const next = { ...m };
    if (entry) next[envId] = entry;
    else delete next[envId];
    return next;
  });

let queue: Promise<unknown> = Promise.resolve();

export const UiLanguageService = {
  /**
   * Runs `work` with a session that can switch the signed-in user's display language, and always sets it back.
   * `restoreError` is filled when setting it back failed.
   */
  async withLanguages<T>(client: DataverseClient, base: number, work: (s: LanguageSession) => Promise<T>): Promise<{ value: T; restoreError?: string }> {
    const run = queue.then(async () => {
      if (await ImpersonationService.getActive(client.env.id)) throw new Error('Form labels in other languages are not available during impersonation, because the display language of the impersonated user would have to be changed. Stop impersonation first.');
      const userId = normalizeGuid((await client.whoAmI())?.UserId ?? '');
      if (!userId) throw new Error('The signed-in user could not be read.');
      const row = await client.get<{ uilanguageid?: number }>(`usersettingscollection(${userId})?$select=uilanguageid`);
      const pending = (await StorageService.get<RestoreMap>(StorageKeys.uiLanguageRestore, {}))[client.env.id];
      const original = pending?.userId === userId ? pending.language : row?.uilanguageid ?? 0;
      let current = row?.uilanguageid || base;
      let touched = false;
      let restoreError: string | undefined;
      let value: T;
      try {
        value = await work({
          use: async (language) => {
            if (language === current) return;
            await remember(client.env.id, { userId, language: original, at: Date.now() });
            // Before the request: a switch that timed out may still have happened.
            touched = true;
            await write(client, userId, language);
            current = language;
            await settle();
          },
          settle,
        });
      } finally {
        try {
          if (touched || pending) await write(client, userId, original);
          await remember(client.env.id, null);
        } catch (e) {
          restoreError = `Your display language could not be set back to ${original || base}: ${(e as Error).message} Set it in User Settings.`;
        }
      }
      return { value, restoreError };
    });
    queue = run.catch(() => undefined);
    return run;
  },

  /** Sets back a display language that an interrupted run left changed. Returns true when it did. */
  async recover(client: DataverseClient): Promise<boolean> {
    const entry = (await StorageService.get<RestoreMap>(StorageKeys.uiLanguageRestore, {}))[client.env.id];
    if (!entry || Date.now() - entry.at < uiLanguageTiming.staleMs) return false;
    if (await ImpersonationService.getActive(client.env.id)) return false;
    if (normalizeGuid((await client.whoAmI())?.UserId ?? '') !== entry.userId) return false;
    await write(client, entry.userId, entry.language);
    await remember(client.env.id, null);
    return true;
  },
};
