import { sendBackground } from '../dataverse/transport';
import type { DataverseEnvironment } from '../types/environment';
import { isGuid, normalizeGuid } from '../utils/guid';
import { listUrl, recordUrl } from '../utils/url';

export const NavigationService = {
  /** Open a URL — in the given CRM tab when provided, otherwise a new tab. */
  async open(url: string, opts: { newTab?: boolean; tabId?: number } = {}): Promise<void> {
    await sendBackground({ type: 'navigate', url, newTab: opts.newTab ?? true, tabId: opts.tabId });
  },

  recordUrl(env: DataverseEnvironment, entity: string, id: string, appId?: string): string {
    if (!isGuid(id)) throw new Error('Record ID must be a GUID (e.g. 3f2504e0-4f89-11d3-9a0c-0305e82c3301).');
    if (!/^[a-z_][a-z0-9_]*$/i.test(entity)) throw new Error('Table logical name is invalid.');
    return recordUrl(env.url, entity.toLowerCase(), normalizeGuid(id), appId ?? env.lastAppId);
  },

  listUrl(env: DataverseEnvironment, entity: string, viewId?: string, appId?: string, personal = false): string {
    return listUrl(env.url, entity, appId ?? env.lastAppId, viewId, personal ? 4230 : 1039);
  },

  async openConsole(tool?: string, params?: Record<string, string>): Promise<void> {
    await sendBackground({ type: 'console.open', tool, params });
  },
};
