import { StorageKeys, StorageService } from '../storage/StorageService';
import type { ApiCollection, ApiFolder, ApiRequestDefinition, KeyValue, RequestHistoryEntry } from '../types/collections';
import { newId } from '../utils/guid';

type FolderLike = { folders: ApiFolder[]; requests: ApiRequestDefinition[] };

export function emptyRequest(partial: Partial<ApiRequestDefinition> = {}): ApiRequestDefinition {
  const now = new Date().toISOString();
  return {
    id: newId(),
    name: 'New request',
    method: 'GET',
    url: 'WhoAmI',
    headers: [],
    query: [],
    body: '',
    bodyMode: 'none',
    createdOn: now,
    modifiedOn: now,
    ...partial,
  };
}

export function emptyCollection(name = 'New collection'): ApiCollection {
  const now = new Date().toISOString();
  return { id: newId(), name, variables: [], folders: [], requests: [], createdOn: now, modifiedOn: now };
}

/** Depth-first search for the container (collection or folder) with the given id. */
export function findContainer(root: FolderLike & { id: string }, id: string): FolderLike | null {
  if (root.id === id) return root;
  for (const f of root.folders) {
    const hit = findContainer(f, id);
    if (hit) return hit;
  }
  return null;
}

export function findRequest(root: FolderLike, requestId: string): { parent: FolderLike; request: ApiRequestDefinition } | null {
  const r = root.requests.find((x) => x.id === requestId);
  if (r) return { parent: root, request: r };
  for (const f of root.folders) {
    const hit = findRequest(f, requestId);
    if (hit) return hit;
  }
  return null;
}

export function removeFolder(root: FolderLike, folderId: string): boolean {
  const i = root.folders.findIndex((f) => f.id === folderId);
  if (i >= 0) {
    root.folders.splice(i, 1);
    return true;
  }
  return root.folders.some((f) => removeFolder(f, folderId));
}

export function allRequests(root: FolderLike): ApiRequestDefinition[] {
  return [...root.requests, ...root.folders.flatMap(allRequests)];
}

function cloneDeep<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

/** Persists collections in chrome.storage.local; secret variable values are stored in session storage only. */
export const CollectionService = {
  async list(): Promise<ApiCollection[]> {
    const list = await StorageService.get<ApiCollection[]>(StorageKeys.collections, []);
    const secrets = await StorageService.get<Record<string, string>>(StorageKeys.secretVariables, {}, 'session');
    return list.map((c) => ({ ...c, variables: c.variables.map((v) => (v.secret ? { ...v, value: secrets[`${c.id}|${v.id}`] ?? '' } : v)) }));
  },

  async saveAll(list: ApiCollection[]): Promise<void> {
    const secrets: Record<string, string> = await StorageService.get<Record<string, string>>(StorageKeys.secretVariables, {}, 'session');
    const persisted = list.map((c) => ({
      ...c,
      variables: c.variables.map((v: KeyValue) => {
        if (!v.secret) return v;
        secrets[`${c.id}|${v.id}`] = v.value;
        return { ...v, value: '' };
      }),
    }));
    await StorageService.set(StorageKeys.secretVariables, secrets, 'session');
    await StorageService.set(StorageKeys.collections, persisted);
  },

  async upsert(c: ApiCollection): Promise<void> {
    const list = await CollectionService.list();
    const next = { ...c, modifiedOn: new Date().toISOString() };
    await CollectionService.saveAll(list.some((x) => x.id === c.id) ? list.map((x) => (x.id === c.id ? next : x)) : [...list, next]);
  },

  async remove(id: string): Promise<void> {
    await CollectionService.saveAll((await CollectionService.list()).filter((c) => c.id !== id));
  },

  /** Apply a mutation to one collection atomically. */
  async mutate(collectionId: string, fn: (c: ApiCollection) => void): Promise<ApiCollection> {
    const list = await CollectionService.list();
    const c = list.find((x) => x.id === collectionId);
    if (!c) throw new Error('Collection not found');
    const copy = cloneDeep(c);
    fn(copy);
    await CollectionService.upsert(copy);
    return copy;
  },

  addFolder(collectionId: string, parentId: string, name: string) {
    return CollectionService.mutate(collectionId, (c) => {
      const parent = findContainer(c, parentId);
      if (!parent) throw new Error('Parent folder not found');
      parent.folders.push({ id: newId(), name, folders: [], requests: [] });
    });
  },

  renameFolder(collectionId: string, folderId: string, name: string) {
    return CollectionService.mutate(collectionId, (c) => {
      const f = findContainer(c, folderId) as ApiFolder | null;
      if (f && 'name' in f) f.name = name;
    });
  },

  deleteFolder(collectionId: string, folderId: string) {
    return CollectionService.mutate(collectionId, (c) => {
      removeFolder(c, folderId);
    });
  },

  saveRequest(collectionId: string, parentId: string, req: ApiRequestDefinition) {
    return CollectionService.mutate(collectionId, (c) => {
      const existing = findRequest(c, req.id);
      const next = { ...req, modifiedOn: new Date().toISOString() };
      if (existing) {
        const i = existing.parent.requests.findIndex((r) => r.id === req.id);
        existing.parent.requests[i] = next;
      } else {
        const parent = findContainer(c, parentId) ?? c;
        parent.requests.push(next);
      }
    });
  },

  duplicateRequest(collectionId: string, requestId: string) {
    return CollectionService.mutate(collectionId, (c) => {
      const hit = findRequest(c, requestId);
      if (!hit) return;
      const now = new Date().toISOString();
      hit.parent.requests.push({ ...cloneDeep(hit.request), id: newId(), name: `${hit.request.name} (copy)`, createdOn: now, modifiedOn: now });
    });
  },

  deleteRequest(collectionId: string, requestId: string) {
    return CollectionService.mutate(collectionId, (c) => {
      const hit = findRequest(c, requestId);
      if (hit) hit.parent.requests = hit.parent.requests.filter((r) => r.id !== requestId);
    });
  },

  // ---- history ----
  async history(): Promise<RequestHistoryEntry[]> {
    return StorageService.get<RequestHistoryEntry[]>(StorageKeys.requestHistory, []);
  },
  async addHistory(e: RequestHistoryEntry): Promise<void> {
    await StorageService.update<RequestHistoryEntry[]>(StorageKeys.requestHistory, [], (h) => [e, ...h].slice(0, 100));
  },
  async clearHistory(): Promise<void> {
    await StorageService.set(StorageKeys.requestHistory, []);
  },
};
