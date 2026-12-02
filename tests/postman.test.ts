import { describe, expect, it } from 'vitest';
import { exportPostmanCollection, importPostmanCollection, POSTMAN_V21_SCHEMA, splitUrl } from '../src/shared/services/PostmanService';
import { CollectionService, allRequests, emptyCollection, emptyRequest, findRequest } from '../src/shared/services/CollectionService';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';

const SAMPLE = {
  info: { _postman_id: 'abc', name: 'Dataverse samples', description: 'Collection desc', schema: POSTMAN_V21_SCHEMA },
  auth: { type: 'oauth2' },
  event: [{ listen: 'prerequest', script: { exec: ['pm.environment.set("x", 1)'] } }],
  variable: [{ key: 'webapiurl', value: 'https://x/api/data/v9.2/' }, { key: 'top', value: '5', disabled: true }],
  item: [
    {
      name: 'Accounts',
      description: 'Folder desc',
      item: [
        {
          name: 'List accounts',
          request: {
            method: 'GET',
            header: [{ key: 'Prefer', value: 'odata.maxpagesize=10' }, { key: 'X-Off', value: '1', disabled: true }],
            url: { raw: '{{webapiurl}}accounts?$select=name&$top=5', host: ['{{webapiurl}}accounts'], query: [{ key: '$select', value: 'name' }, { key: '$top', value: '5' }] },
            description: 'List',
          },
          response: [{ name: 'example', body: '{}' }],
        },
        {
          name: 'Create account',
          event: [{ listen: 'test', script: { exec: ['pm.test()'] } }],
          request: { method: 'POST', header: [], url: '{{webapiurl}}accounts', body: { mode: 'raw', raw: '{"name":"x"}', options: { raw: { language: 'json' } } } },
        },
        { name: 'Upload', request: { method: 'POST', url: 'https://x/upload', body: { mode: 'formdata', formdata: [{ key: 'f', type: 'file' }] } } },
        { name: 'Head', request: { method: 'HEAD', url: 'https://x/' } },
      ],
    },
    { name: 'WhoAmI', request: { method: 'GET', url: { raw: '{{webapiurl}}WhoAmI' } } },
  ],
};

describe('Postman import (v2.1 / v2.0)', () => {
  const { collection, warnings } = importPostmanCollection(JSON.stringify(SAMPLE));

  it('preserves folder hierarchy, method, URL, headers, query, body and descriptions', () => {
    expect(collection.name).toBe('Dataverse samples');
    expect(collection.description).toBe('Collection desc');
    expect(collection.importedFrom).toBe('postman-v2.1');
    expect(collection.folders[0].name).toBe('Accounts');
    expect(collection.folders[0].description).toBe('Folder desc');
    const list = collection.folders[0].requests[0];
    expect(list).toMatchObject({ name: 'List accounts', method: 'GET', url: '{{webapiurl}}accounts', description: 'List' });
    expect(list.query.map((q) => [q.key, q.value])).toEqual([['$select', 'name'], ['$top', '5']]);
    expect(list.headers.find((h) => h.key === 'X-Off')?.enabled).toBe(false);
    const create = collection.folders[0].requests[1];
    expect(create).toMatchObject({ method: 'POST', body: '{"name":"x"}', bodyMode: 'json' });
    expect(collection.requests[0].name).toBe('WhoAmI');
    expect(collection.variables.find((v) => v.key === 'top')?.enabled).toBe(false);
  });

  it('warns about unsupported features instead of silently discarding them', () => {
    const w = warnings.join('\n');
    expect(w).toMatch(/Collection-level auth/);
    expect(w).toMatch(/Collection-level scripts/);
    expect(w).toMatch(/Create account: Pre-request\/test scripts/);
    expect(w).toMatch(/Upload: Body mode "formdata"/);
    expect(w).toMatch(/Head: Method HEAD is not supported/);
    expect(collection.folders[0].requests[3].method).toBe('GET');
  });

  it('round-trips through export (v2.1) and re-import, preserving extras', () => {
    const out = exportPostmanCollection(collection) as any;
    expect(out.info.schema).toBe(POSTMAN_V21_SCHEMA);
    expect(out.auth).toEqual({ type: 'oauth2' });
    const folder = out.item[0];
    expect(folder.item[0].request.url.raw).toBe('{{webapiurl}}accounts?$select=name&$top=5');
    expect(folder.item[0].response).toHaveLength(1);
    expect(folder.item[1].event[0].listen).toBe('test');
    expect(folder.item[2].request.body.mode).toBe('formdata');
    expect(folder.item[3].request.method).toBe('HEAD');
    const again = importPostmanCollection(out).collection;
    expect(allRequests(again).map((r) => `${r.method} ${r.url}`)).toEqual(allRequests(collection).map((r) => `${r.method} ${r.url}`));
  });

  it('accepts v2.0 string URLs and splits query strings', () => {
    const v20 = { info: { name: 'Old', schema: 'https://schema.getpostman.com/json/collection/v2.0.0/collection.json' }, item: [{ name: 'q', request: { method: 'GET', url: 'https://x/api/data/v9.2/contacts?$filter=fullname%20eq%20%27A%27&$top=1' } }] };
    const c = importPostmanCollection(v20).collection;
    expect(c.importedFrom).toBe('postman-v2.0');
    expect(c.requests[0].url).toBe('https://x/api/data/v9.2/contacts');
    expect(c.requests[0].query[0]).toMatchObject({ key: '$filter', value: "fullname eq 'A'" });
    expect(splitUrl('a?b').query[0]).toMatchObject({ key: 'b', value: '' });
  });

  it('rejects non-Postman input with a clear error', () => {
    expect(() => importPostmanCollection('{"foo":1}')).toThrow(/Not a Postman collection/);
    expect(() => importPostmanCollection({ info: { name: 'x', schema: 'https://schema.getpostman.com/json/collection/v1.0.0/collection.json' }, item: [] })).toThrow(/Unsupported/);
  });

  it('blanks secret variable values on export', () => {
    const c = emptyCollection('s');
    c.variables = [{ id: '1', key: 'token', value: 'supersecret', enabled: true, secret: true }];
    expect(JSON.stringify(exportPostmanCollection(c))).not.toContain('supersecret');
  });
});

describe('CollectionService (chrome.storage mock)', () => {
  it('creates folders, saves/renames/duplicates/deletes requests', async () => {
    const c = emptyCollection('Test');
    await CollectionService.upsert(c);
    let cur = await CollectionService.addFolder(c.id, c.id, 'F1');
    const folderId = cur.folders[0].id;
    const r = emptyRequest({ name: 'R1', url: 'accounts' });
    cur = await CollectionService.saveRequest(c.id, folderId, r);
    expect(cur.folders[0].requests[0].name).toBe('R1');
    cur = await CollectionService.saveRequest(c.id, folderId, { ...r, name: 'R1 renamed' });
    expect(cur.folders[0].requests).toHaveLength(1);
    expect(cur.folders[0].requests[0].name).toBe('R1 renamed');
    cur = await CollectionService.duplicateRequest(c.id, r.id);
    expect(cur.folders[0].requests.map((x) => x.name)).toEqual(['R1 renamed', 'R1 renamed (copy)']);
    cur = await CollectionService.deleteRequest(c.id, r.id);
    expect(findRequest(cur, r.id)).toBeNull();
    cur = await CollectionService.renameFolder(c.id, folderId, 'Renamed');
    expect(cur.folders[0].name).toBe('Renamed');
    cur = await CollectionService.deleteFolder(c.id, folderId);
    expect(cur.folders).toHaveLength(0);
  });

  it('keeps secret variables out of persistent storage', async () => {
    const c = emptyCollection('Sec');
    c.variables = [{ id: 'v1', key: 'clientSecret', value: 'abc123', enabled: true, secret: true }];
    await CollectionService.upsert(c);
    const persisted = JSON.stringify(await StorageService.get(StorageKeys.collections, []));
    expect(persisted).not.toContain('abc123');
    const session = await StorageService.get<Record<string, string>>(StorageKeys.secretVariables, {}, 'session');
    expect(Object.values(session)).toContain('abc123');
    expect((await CollectionService.list())[0].variables[0].value).toBe('abc123');
  });
});
