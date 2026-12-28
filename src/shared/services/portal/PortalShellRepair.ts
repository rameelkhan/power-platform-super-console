import type { DataverseClient } from '../../dataverse/DataverseClient';
import { DataverseError } from '../../dataverse/errors';
import { normalizeGuid } from '../../utils/guid';
import { resolveNavigation } from '../CloneService';
import { MetadataService } from '../MetadataService';
import type { HiddenRecord } from '../migration/MigrationEngine';

/**
 * The `mspp_` tables are a virtual view over `powerpagecomponent`. An interrupted or partial site import can leave rows
 * there that have an id but no name, type, website or content ("empty records"). The view does not return them, yet their
 * id is taken, so creating the real record through `mspp_` is refused, and everything below it fails too.
 *
 * This finds such rows for the records being moved and fills them from the source. Only a row that is completely empty is
 * ever written, and only if it has not changed since it was read; a row holding anything is reported instead.
 */

const SET = 'powerpagecomponents';
const ID = 'powerpagecomponentid';
const CHUNK = 50;
type Row = Record<string, any>;

const blank = (v: unknown) => v === null || v === undefined || v === '';
export const isEmptyComponent = (r: Row): boolean => blank(r.name) && blank(r.content) && blank(r.powerpagecomponenttype) && blank(r._powerpagesiteid_value);

export async function componentsByIds(client: DataverseClient, ids: string[], signal?: AbortSignal): Promise<Map<string, Row>> {
  const out = new Map<string, Row>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const values = ids.slice(i, i + CHUNK).map((x) => `'${normalizeGuid(x)}'`).join(',');
    const filter = `Microsoft.Dynamics.CRM.In(PropertyName='${ID}',PropertyValues=[${values}])`;
    for (const r of await client.getAll<Row>(`${SET}?$filter=${encodeURIComponent(filter)}`, { pageSize: 500, signal })) out.set(normalizeGuid(String(r[ID])), r);
  }
  return out;
}

export const PortalShellRepair = {
  /** Ids of all empty records in an environment (used for the summary before the move). */
  async emptyIds(client: DataverseClient): Promise<Set<string>> {
    const filter = `powerpagecomponenttype eq null and _powerpagesiteid_value eq null and name eq null`;
    const rows = await client.getAll<Row>(`${SET}?$select=${ID}&$filter=${encodeURIComponent(filter)}`, { pageSize: 5000 });
    return new Set(rows.map((r) => normalizeGuid(String(r[ID]))));
  },

  /** For records the `mspp_` table does not show in the target: which ids are taken, and fill the empty ones. */
  async adopt(source: DataverseClient, target: DataverseClient, missing: string[], opts: { repair: boolean; applyState: boolean; signal?: AbortSignal }): Promise<Map<string, HiddenRecord>> {
    const out = new Map<string, HiddenRecord>();
    const hidden = await componentsByIds(target, missing, opts.signal);
    if (!hidden.size) return out;
    const empty: string[] = [];
    for (const [id, r] of hidden) {
      if (isEmptyComponent(r)) empty.push(id);
      else out.set(id, { status: 'blocked', code: 'IdInUse', message: `This id is already used in the target by another Power Pages component${r.name ? ` (“${r.name}”)` : ''}. It was left untouched.` });
    }
    if (!empty.length) return out;
    if (!opts.repair) {
      for (const id of empty) out.set(id, { status: 'blocked', code: 'EmptyRecord', message: 'The target holds an empty record with this id, and filling empty records is switched off.' });
      return out;
    }
    const [originals, rels] = await Promise.all([componentsByIds(source, empty, opts.signal), MetadataService.getManyToOne(target, 'powerpagecomponent')]);
    for (const id of empty) {
      if (opts.signal?.aborted) break;
      const from = originals.get(id);
      if (!from || isEmptyComponent(from) || blank(from.powerpagecomponenttype) || blank(from._powerpagesiteid_value)) {
        out.set(id, { status: 'blocked', code: 'EmptyRecord', message: 'The target holds an empty record with this id, and the full record could not be read from the source.' });
        continue;
      }
      const body: Row = { name: from.name, content: from.content, powerpagecomponenttype: from.powerpagecomponenttype };
      const site = resolveNavigation('powerpagesiteid', 'powerpagesite', rels) ?? 'powerpagesiteid';
      body[`${site}@odata.bind`] = `/powerpagesites(${normalizeGuid(from._powerpagesiteid_value)})`;
      if (from._powerpagesitelanguageid_value) {
        const lang = resolveNavigation('powerpagesitelanguageid', 'powerpagesitelanguage', rels) ?? 'powerpagesitelanguageid';
        body[`${lang}@odata.bind`] = `/powerpagesitelanguages(${normalizeGuid(from._powerpagesitelanguageid_value)})`;
      }
      try {
        // The version read above: if anybody filled the row meanwhile, nothing is overwritten.
        await target.request({ method: 'PATCH', path: `${SET}(${id})`, body, headers: { 'If-Match': hidden.get(id)!['@odata.etag'] ?? '*' }, operation: 'Fill empty Power Pages record', signal: opts.signal });
      } catch (e) {
        if (opts.signal?.aborted) break;
        out.set(id, { status: 'blocked', code: 'RepairFailed', message: `The target holds an empty record with this id and it could not be filled: ${(e as Error).message}${e instanceof DataverseError && e.code ? ` (${e.code})` : ''}` });
        continue;
      }
      let note = '';
      if (opts.applyState && from.statecode === 1) {
        try {
          await target.request({ method: 'PATCH', path: `${SET}(${id})`, body: { statecode: from.statecode, statuscode: from.statuscode }, headers: { 'If-Match': '*' }, operation: 'Fill empty Power Pages record (status)', signal: opts.signal });
        } catch (e) {
          note = ` Its inactive status was not applied: ${(e as Error).message}`;
        }
      }
      out.set(id, { status: 'repaired', message: `Filled an empty record that an earlier import had left in the target.${note}` });
    }
    return out;
  },
};
