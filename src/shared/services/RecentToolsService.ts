import { StorageKeys, StorageService } from '../storage/StorageService';

const KEEP = 8;

/** Most recent first, no duplicates. Pure. */
export function withRecent(list: string[], id: string): string[] {
  return [id, ...list.filter((x) => x !== id)].slice(0, KEEP);
}

/** The tools opened last, shared by every PPSC surface. Tool ids only: no tables, records or environments. */
export const RecentToolsService = {
  async list(): Promise<string[]> {
    const v = await StorageService.get<unknown>(StorageKeys.recentTools, []);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, KEEP) : [];
  },
  async add(id: string): Promise<void> {
    const cur = await RecentToolsService.list();
    if (cur[0] !== id) await StorageService.set(StorageKeys.recentTools, withRecent(cur, id));
  },
  async clear(): Promise<void> {
    await StorageService.set(StorageKeys.recentTools, []);
  },
};
