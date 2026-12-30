import { beforeEach, describe, expect, it } from 'vitest';
import { DataverseClient } from '../src/shared/dataverse/DataverseClient';
import { MetadataService } from '../src/shared/services/MetadataService';
import { PortalService } from '../src/shared/services/portal/PortalService';
import { MockTransport, json, makeClient, makeEnv } from './helpers';

/** Code Studio must not wait for one table after another: with a slow environment that made it take many seconds. */
describe('Power Pages Code Studio loading', () => {
  beforeEach(() => MetadataService.clearCache());
  it('asks for the columns of all portal tables at once, one request per table', async () => {
    const tables = ['webtemplate', 'webpage', 'webfile', 'contentsnippet', 'sitesetting'].map((t) => `mspp_${t}`);
    let running = 0; let most = 0;
    const t = new MockTransport(async (req) => {
      if (req.url.includes('EntityDefinitions?')) return json({ value: tables.map((n) => ({ LogicalName: n, EntitySetName: `${n}s` })) });
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return json({ value: ['name', 'source', 'copy', 'value', 'websiteid'].map((c) => ({ LogicalName: `mspp_${c}` })) });
    });
    const client = makeClient(makeEnv(), t as never) as DataverseClient;
    const comps = await PortalService.availableComponents(client, 'mspp');
    expect(comps.map((c) => c.key)).toEqual(['webtemplate', 'webpage', 'webfile', 'contentsnippet', 'sitesetting'].filter((k) => comps.some((c) => c.key === k)));
    expect(comps).toHaveLength(tables.length);
    expect(comps.every((c) => c.hasWebsite)).toBe(true);
    expect([most, t.calls.filter((c) => c.url.includes('/Attributes')).length]).toEqual([tables.length, tables.length]);
  });
});
