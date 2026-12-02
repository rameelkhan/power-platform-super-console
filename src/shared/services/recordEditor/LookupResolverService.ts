import type { DataverseClient } from '../../dataverse/DataverseClient';
import { odataString } from '../../dataverse/DataverseClient';
import { isGuid, normalizeGuid } from '../../utils/guid';
import { labelText } from '../../utils/format';
import { MetadataService } from '../MetadataService';
import type { EditorAttribute, LookupValue } from './types';

export interface LookupCandidate {
  entity: string;
  entityDisplayName: string;
  id: string;
  name: string;
}

export interface LookupSearchPage {
  candidates: LookupCandidate[];
  nextLink?: string;
}

export const LookupResolverService = {
  /** Eligible targets for a lookup come only from metadata (Targets ∩ relationships). */
  targets(attr: EditorAttribute): string[] {
    return (attr.targets ?? []).filter((t) => !!attr.navigationProperties?.[t]);
  },

  /** Server-side search of one target table by primary name or GUID, with paging. */
  async search(client: DataverseClient, target: string, term: string, pageSize = 25, nextLink?: string): Promise<LookupSearchPage> {
    const meta = await MetadataService.getEntity(client, target);
    let path = nextLink;
    if (!path) {
      const t = term.trim();
      const filters: string[] = [];
      if (t) filters.push(isGuid(t) ? `${meta.PrimaryIdAttribute} eq ${normalizeGuid(t)}` : `contains(${meta.PrimaryNameAttribute},${odataString(t)})`);
      if (target === 'systemuser') filters.push('isdisabled eq false');
      path = `${meta.EntitySetName}?$select=${meta.PrimaryIdAttribute},${meta.PrimaryNameAttribute}${filters.length ? `&$filter=${encodeURIComponent(filters.join(' and '))}` : ''}&$orderby=${meta.PrimaryNameAttribute} asc`;
    }
    const page = await client.getPage<Record<string, any>>(path, pageSize);
    const display = labelText(meta.DisplayName) || target;
    return {
      candidates: page.value.map((r) => ({ entity: target, entityDisplayName: display, id: String(r[meta.PrimaryIdAttribute]).toLowerCase(), name: r[meta.PrimaryNameAttribute] ?? '(no name)' })),
      nextLink: page['@odata.nextLink'],
    };
  },

  /** Relationship compatibility check before binding. */
  validate(attr: EditorAttribute, v: LookupValue): string | null {
    if (!attr.targets?.includes(v.entity)) return `${v.entity} is not an eligible target of ${attr.logicalName}.`;
    if (!attr.navigationProperties?.[v.entity]) return `No navigation property resolves ${attr.logicalName} → ${v.entity}.`;
    if (!isGuid(v.id)) return 'Invalid record id.';
    return null;
  },
};
