import type { DataverseClient } from '../../dataverse/DataverseClient';
import { labelText } from '../../utils/format';
import { normalizeGuid } from '../../utils/guid';
import { MetadataService } from '../MetadataService';
import type { IntelColumn, IntelTable, NameKind, PortalIntel } from './PortalIntellisense';
import type { PortalModel } from './PortalService';

/** Where the names of portal records come from for the site being edited (standard or classic tables). */
export interface IntelSite { model: PortalModel; websiteId: string }

const TABLE_FOR: Record<NameKind, string> = { snippet: 'contentsnippet', webtemplate: 'webtemplate', sitesetting: 'sitesetting', weblinkset: 'weblinkset', sitemarker: 'sitemarker' };

/**
 * Live, cached knowledge of the environment for IntelliSense: every table and its columns, and the names of the site's
 * snippets, web templates, site settings, link sets and site markers. Nothing is loaded until a suggestion needs it.
 */
export function createPortalIntel(client: DataverseClient, site: () => IntelSite | undefined): PortalIntel {
  let tables: Promise<IntelTable[]> | undefined;
  const columns = new Map<string, Promise<IntelColumn[]>>();
  const names = new Map<string, Promise<string[]>>();
  return {
    tables() {
      tables ??= MetadataService.listEntities(client).then((list) => list.map((e) => ({ name: e.LogicalName, set: e.EntitySetName, display: labelText(e.DisplayName) || undefined })));
      return tables.catch(() => []);
    },
    columns(table) {
      if (!columns.has(table)) {
        columns.set(table, MetadataService.getAttributes(client, table).then((attrs) => attrs
          .filter((a) => !a.IsLogical && !a.AttributeOf)
          .map((a) => ({ name: a.LogicalName, type: a.AttributeType, display: labelText(a.DisplayName) || undefined, lookup: /^(Lookup|Customer|Owner)$/.test(a.AttributeType) }))).catch(() => []));
      }
      return columns.get(table)!;
    },
    names(kind) {
      const s = site();
      if (!s) return Promise.resolve([]);
      const key = `${s.model}|${s.websiteId}|${kind}`;
      if (!names.has(key)) {
        const table = `${s.model}_${TABLE_FOR[kind]}`;
        const nameCol = `${s.model}_name`;
        names.set(key, (async () => {
          const set = await MetadataService.entitySetName(client, table);
          const rows = await client.getAll<Record<string, string>>(`${set}?$select=${nameCol}&$filter=${encodeURIComponent(`_${s.model}_websiteid_value eq ${normalizeGuid(s.websiteId)}`)}&$orderby=${nameCol}`, { pageSize: 500, maxRecords: 2000 });
          return Array.from(new Set(rows.map((r) => r[nameCol]).filter(Boolean)));
        })().catch(() => []));
      }
      return names.get(key)!;
    },
  };
}
