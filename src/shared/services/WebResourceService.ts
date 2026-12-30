import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import { StorageKeys, StorageService } from '../storage/StorageService';
import { base64ToUtf8, utf8ToBase64 } from '../utils/encoding';
import { newId, normalizeGuid } from '../utils/guid';
import { MetadataService } from './MetadataService';

export const WEB_RESOURCE_TYPES: Record<number, string> = {
  1: 'HTML', 2: 'CSS', 3: 'JavaScript', 4: 'XML', 5: 'PNG', 6: 'JPG', 7: 'GIF', 8: 'XAP', 9: 'XSL', 10: 'ICO', 11: 'SVG', 12: 'RESX',
};
export const TEXT_TYPES = [1, 2, 3, 4, 9, 11, 12];

export interface WebResourceSummary {
  webresourceid: string;
  name: string;
  displayname?: string;
  webresourcetype: number;
  modifiedon?: string;
  ismanaged?: boolean;
  iscustomizable?: { Value: boolean };
}

export interface CodeDraft {
  webResourceId: string;
  name: string;
  environmentId: string;
  content: string;
  /** Server content the draft was based on (for conflict detection). */
  baseHash: string;
  savedAt: string;
}

export interface CodeSnapshot {
  id: string;
  webResourceId: string;
  name: string;
  environmentId: string;
  content: string;
  reason: string;
  at: string;
}

/** Prefixes of web resources that Microsoft's solutions generate (the platform, Dynamics apps, Power Pages, controls). */
const MICROSOFT_NAME = /^\/?(msdyn_|msdynce_|msdyncrm_|msdynmkt_|msdyusd_|msft_|mscrm_|microsoft[._]|ms_|msfp_|mspp_|mspcat_|adx_|cc_mscrmcontrols|mscrmcontrols|clientglobalcontext)/i;
/** Scripts of the platform itself: also those that its command bar and its own forms load. */
export const isMicrosoftScript = (name: string) => MICROSOFT_NAME.test(name) || /^\/?_static\//i.test(name) || /_system_library\.js$/i.test(name);

/**
 * Why a web resource must not be edited, or undefined when it can be. Managed components (from a managed solution) and
 * Microsoft-generated code are STRICTLY read-only: the editor is locked and the service refuses to write them.
 */
export function readOnlyReason(w: Pick<WebResourceSummary, 'name' | 'ismanaged' | 'iscustomizable'>): string | undefined {
  if (w.ismanaged) return 'This is a managed component (it comes from a managed solution), so it cannot be edited here.';
  if (MICROSOFT_NAME.test(w.name ?? '')) return 'This is Microsoft-generated code, so it cannot be edited here.';
  if (w.iscustomizable && w.iscustomizable.Value === false) return 'This web resource is marked as not customizable, so it cannot be edited here.';
  return undefined;
}

export class ReadOnlyWebResourceError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'ReadOnlyWebResourceError';
  }
}

export function hashContent(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}

export const WebResourceService = {
  async list(client: DataverseClient, opts: { types?: number[]; search?: string } = {}): Promise<WebResourceSummary[]> {
    const f: string[] = ['ishidden/Value eq false'];
    if (opts.types?.length) f.push(`(${opts.types.map((t) => `webresourcetype eq ${t}`).join(' or ')})`);
    if (opts.search) f.push(`(contains(name,${odataString(opts.search)}) or contains(displayname,${odataString(opts.search)}))`);
    return client.getAll<WebResourceSummary>(
      `webresourceset?$select=webresourceid,name,displayname,webresourcetype,modifiedon,ismanaged,iscustomizable&$filter=${encodeURIComponent(f.join(' and '))}&$orderby=name`,
      { maxRecords: 5000 },
    );
  },

  async getContent(client: DataverseClient, id: string): Promise<{ content: string; summary: WebResourceSummary }> {
    const r = await client.get<WebResourceSummary & { content?: string }>(
      `webresourceset(${normalizeGuid(id)})?$select=webresourceid,name,displayname,webresourcetype,modifiedon,ismanaged,iscustomizable,content`,
    );
    return { content: r.content ? base64ToUtf8(r.content) : '', summary: r };
  },

  /** Save (not publish) new content. A version snapshot of the server content is taken first. */
  async save(client: DataverseClient, id: string, newContent: string, opts: { snapshotReason?: string } = {}): Promise<void> {
    const current = await WebResourceService.getContent(client, id);
    const locked = readOnlyReason(current.summary);
    if (locked) throw new ReadOnlyWebResourceError(locked);
    await WebResourceService.addSnapshot({
      id: newId(),
      webResourceId: normalizeGuid(id),
      name: current.summary.name,
      environmentId: client.env.id,
      content: current.content,
      reason: opts.snapshotReason ?? 'Before save',
      at: new Date().toISOString(),
    });
    await client.patch(`webresourceset(${normalizeGuid(id)})`, { content: utf8ToBase64(newContent) }, { operation: `Save web resource ${current.summary.name}`, headers: { 'If-Match': '*' } });
  },

  async publish(client: DataverseClient, ids: string[]): Promise<void> {
    for (const id of ids) {
      const s = (await WebResourceService.getContent(client, id)).summary;
      const locked = readOnlyReason(s);
      if (locked) throw new ReadOnlyWebResourceError(locked);
    }
    await MetadataService.publish(client, { webResourceIds: ids.map(normalizeGuid) });
  },

  // ---- local drafts & snapshots (chrome.storage.local) ----
  async getDraft(envId: string, id: string): Promise<CodeDraft | null> {
    const all = await StorageService.get<Record<string, CodeDraft>>(StorageKeys.codeDrafts, {});
    return all[`${envId}|${normalizeGuid(id)}`] ?? null;
  },
  async saveDraft(d: CodeDraft): Promise<void> {
    await StorageService.update<Record<string, CodeDraft>>(StorageKeys.codeDrafts, {}, (all) => ({ ...all, [`${d.environmentId}|${normalizeGuid(d.webResourceId)}`]: d }));
  },
  async deleteDraft(envId: string, id: string): Promise<void> {
    await StorageService.update<Record<string, CodeDraft>>(StorageKeys.codeDrafts, {}, (all) => {
      const next = { ...all };
      delete next[`${envId}|${normalizeGuid(id)}`];
      return next;
    });
  },
  async listDrafts(): Promise<CodeDraft[]> {
    return Object.values(await StorageService.get<Record<string, CodeDraft>>(StorageKeys.codeDrafts, {}));
  },
  async addSnapshot(s: CodeSnapshot): Promise<void> {
    await StorageService.update<CodeSnapshot[]>(StorageKeys.codeSnapshots, [], (list) => {
      const forRes = list.filter((x) => x.webResourceId === s.webResourceId && x.environmentId === s.environmentId);
      const others = list.filter((x) => !(x.webResourceId === s.webResourceId && x.environmentId === s.environmentId));
      return [s, ...forRes].slice(0, 20).concat(others).slice(0, 300);
    });
  },
  async snapshots(envId: string, id: string): Promise<CodeSnapshot[]> {
    const list = await StorageService.get<CodeSnapshot[]>(StorageKeys.codeSnapshots, []);
    return list.filter((s) => s.environmentId === envId && s.webResourceId === normalizeGuid(id));
  },
};
