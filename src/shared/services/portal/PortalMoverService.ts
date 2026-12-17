import type { DataverseClient } from '../../dataverse/DataverseClient';
import { DataverseError } from '../../dataverse/errors';
import { normalizeGuid } from '../../utils/guid';
import { MetadataService } from '../MetadataService';
import { RecordService } from '../RecordService';
import { FetchXmlService, escapeXml, withPaging } from '../migration/FetchXmlService';
import { RunController } from '../migration/MigrationEngine';
import { createTableConfig, newPlan, resequence } from '../migration/MigrationPlanService';
import type { MigrationPlan, TableConfig } from '../migration/types';
import { WebFileService, type WebFileStorage } from './PortalAuthoring';
import { PortalService, prefixed, type PortalModel } from './PortalService';

/**
 * Power Pages Site Transfer: moves one website's records between environments.
 *
 * Works for both data models (adx_ classic, mspp_ enhanced): every table name and column is built from the prefix and
 * verified against the environment's own metadata, so a table or relationship that does not exist is left out instead of
 * failing. Records keep their ids (so references between portal records stay valid) and existing ones are updated.
 *
 * The heavy lifting (paging, bounded parallelism, lookup resolution, retry on throttling, cancel) is done by the shared
 * Data Migrator engine; this file adds what is portal-specific: which tables, how each one belongs to a website, web file
 * content, and many-to-many links (web roles ↔ permissions ↔ page rules).
 */

export type MoverGroup = 'site' | 'content' | 'forms' | 'security';
export const GROUP_LABEL: Record<MoverGroup, string> = { site: 'Site', content: 'Content', forms: 'Forms & lists', security: 'Security' };

export interface MoverTableDef {
  suffix: string;
  label: string;
  group: MoverGroup;
  /** The website table itself: matched by its own id. */
  self?: boolean;
  /**
   * How the table reaches its website when it has no website column: a chain of (lookup on this table → parent table).
   * e.g. web link → web link set (which has the website column).
   */
  via?: { lookup: string; table: string }[];
  /** Web file: the content (attachment / file column) is moved by a separate step. */
  hasFileContent?: boolean;
}

/** In dependency order: a table always comes after the tables it points to. */
export const MOVER_TABLES: MoverTableDef[] = [
  { suffix: 'website', label: 'Website', group: 'site', self: true },
  { suffix: 'publishingstate', label: 'Publishing states', group: 'site' },
  { suffix: 'websitelanguage', label: 'Website languages', group: 'site' },
  { suffix: 'webtemplate', label: 'Web templates', group: 'content' },
  { suffix: 'pagetemplate', label: 'Page templates', group: 'content' },
  { suffix: 'webpage', label: 'Web pages', group: 'content' },
  { suffix: 'webfile', label: 'Web files', group: 'content', hasFileContent: true },
  { suffix: 'contentsnippet', label: 'Content snippets', group: 'content' },
  { suffix: 'sitesetting', label: 'Site settings', group: 'site' },
  { suffix: 'weblinkset', label: 'Web link sets', group: 'content' },
  { suffix: 'weblink', label: 'Web links', group: 'content', via: [{ lookup: 'weblinksetid', table: 'weblinkset' }] },
  { suffix: 'sitemarker', label: 'Site markers', group: 'content' },
  { suffix: 'shortcut', label: 'Shortcuts', group: 'content' },
  { suffix: 'redirect', label: 'Redirects', group: 'content' },
  { suffix: 'entityform', label: 'Basic forms', group: 'forms' },
  { suffix: 'entityformmetadata', label: 'Basic form metadata', group: 'forms', via: [{ lookup: 'entityformid', table: 'entityform' }] },
  { suffix: 'webform', label: 'Advanced forms', group: 'forms' },
  { suffix: 'webformstep', label: 'Advanced form steps', group: 'forms', via: [{ lookup: 'webformid', table: 'webform' }] },
  { suffix: 'webformmetadata', label: 'Advanced form metadata', group: 'forms', via: [{ lookup: 'webformstepid', table: 'webformstep' }, { lookup: 'webformid', table: 'webform' }] },
  { suffix: 'entitylist', label: 'Lists', group: 'forms' },
  { suffix: 'webrole', label: 'Web roles', group: 'security' },
  { suffix: 'entitypermission', label: 'Table permissions', group: 'security' },
  { suffix: 'webpageaccesscontrolrule', label: 'Page access rules', group: 'security' },
];

export interface DateFilter {
  /** Which date the range applies to. */
  field: 'createdon' | 'modifiedon';
  /** yyyy-mm-dd, inclusive. */
  from?: string;
  to?: string;
}

export const hasDateFilter = (d?: DateFilter) => !!d && !!(d.from || d.to);

/**
 * FetchXML that selects exactly one website's rows of a table, optionally limited to a created-on / modified-on range.
 * The website table itself is never date-filtered (it is the root of the move). Pure (unit tested).
 */
export function websiteFilterFetchXml(model: PortalModel, def: MoverTableDef, websiteId: string, entityName: string, primaryId: string, opts: { dates?: DateFilter; attrs?: string[]; hops?: { lookup: string; table: string }[] } = {}): string {
  const id = normalizeGuid(websiteId);
  const wcol = prefixed(model, 'websiteid');
  const attrs = Array.from(new Set([primaryId, ...(opts.attrs ?? [])])).map((a) => `    <attribute name="${escapeXml(a)}" />`).join('\n') + `\n    <order attribute="${escapeXml(primaryId)}" />`;
  const cond = (attr: string, op: string, value: string) => `<condition attribute="${escapeXml(attr)}" operator="${op}" value="${escapeXml(value)}" />`;
  const root: string[] = [];
  if (def.self) root.push(cond(primaryId, 'eq', id));
  else {
    if (!def.via?.length) root.push(cond(wcol, 'eq', id));
    const d = opts.dates;
    // on-or-after / on-or-before take a plain date and cover the whole day; no time value to mis-convert.
    if (d?.from) root.push(cond(d.field, 'on-or-after', d.from));
    if (d?.to) root.push(cond(d.field, 'on-or-before', d.to));
  }
  const rootFilter = root.length ? `<filter type="and">${root.join('')}</filter>` : '';
  if (def.self || !def.via?.length) return `<fetch>\n  <entity name="${escapeXml(entityName)}">\n${attrs}\n    ${rootFilter}\n  </entity>\n</fetch>`;
  // Nested inner joins up to the table that carries the website column.
  const hops = opts.hops ?? def.via.map((h) => ({ lookup: prefixed(model, h.lookup), table: prefixed(model, h.table) }));
  let inner = `<filter>${cond(wcol, 'eq', id)}</filter>`;
  for (let i = hops.length - 1; i >= 0; i--) {
    const h = hops[i];
    inner = `<link-entity name="${escapeXml(h.table)}" from="${escapeXml(`${h.table}id`)}" to="${escapeXml(h.lookup)}" link-type="inner">${inner}</link-entity>`;
  }
  return `<fetch>\n  <entity name="${escapeXml(entityName)}">\n${attrs}\n    ${rootFilter}\n    ${inner}\n  </entity>\n</fetch>`;
}

/** What is being moved beyond the tables: the date range and, per table, the exact records the user kept ticked. */
export interface MoveScope { dates?: DateFilter; allowed?: Map<string, Set<string>> }

export interface FetchedRecord { id: string; name: string; createdon?: string; modifiedon?: string }

export interface AvailableTable { def: MoverTableDef; logicalName: string; reason?: string }

export interface MoverOptions {
  /** Records that already exist in the target: update them, or leave them untouched. */
  existing: 'update' | 'skip';
  /** Carry active / inactive state. */
  applyState: boolean;
  /** Move the contents of web files (attachments or file column). */
  fileContents: boolean;
  /** Re-create many-to-many links between the moved records (web roles ↔ permissions, …). */
  associations: boolean;
  /** Skip custom plug-ins / flows during the import when the user has the privilege. */
  bypassCustomLogic: boolean;
}

export const DEFAULT_MOVER_OPTIONS: MoverOptions = { existing: 'update', applyState: true, fileContents: true, associations: true, bypassCustomLogic: false };

export const PortalMover = {
  /** Tables of the model that exist in BOTH environments, in dependency order (one metadata request per environment). */
  async availableTables(source: DataverseClient, target: DataverseClient | null, model: PortalModel): Promise<AvailableTable[]> {
    const srcEntities = new Set((await MetadataService.listEntities(source)).map((e) => e.LogicalName));
    const tgtEntities = target ? new Set((await MetadataService.listEntities(target)).map((e) => e.LogicalName)) : null;
    const out: AvailableTable[] = [];
    for (const def of MOVER_TABLES) {
      const name = prefixed(model, def.suffix);
      if (!srcEntities.has(name)) continue;
      if (tgtEntities && !tgtEntities.has(name)) {
        out.push({ def, logicalName: name, reason: 'Not in the target environment' });
        continue;
      }
      // Whether a table can be tied to the website (website column / parent link) is checked when its records are first read,
      // so this list appears at once instead of after dozens of metadata calls.
      out.push({ def, logicalName: name });
    }
    return out;
  },

  /**
   * The lookup columns that lead from a child table to its website, read from the relationships of the environment
   * (their names differ between models and versions). Undefined when a link cannot be found.
   */
  async resolveHops(client: DataverseClient, model: PortalModel, def: MoverTableDef): Promise<{ lookup: string; table: string }[] | undefined> {
    if (!def.via?.length) return [];
    const out: { lookup: string; table: string }[] = [];
    let child = prefixed(model, def.suffix);
    for (const h of def.via) {
      const parent = prefixed(model, h.table);
      const rels = (await MetadataService.getManyToOne(client, child)).filter((r) => r.ReferencedEntity === parent && r.ReferencingAttribute);
      const rel = rels.find((r) => r.ReferencingAttribute!.includes(h.table)) ?? rels[0];
      if (!rel) return undefined;
      out.push({ lookup: rel.ReferencingAttribute!, table: parent });
      child = parent;
    }
    return out;
  },

  /**
   * The real column behind "created on" / "modified on". The standard portal tables carry their own copies
   * (`mspp_createdon`, `mspp_modifiedon`, which are the ones the portal maintains); the system columns are used when a table has none.
   */
  dateColumn(have: Set<string>, model: PortalModel, field: DateFilter['field']): string | undefined {
    return [prefixed(model, field), field].find((c) => have.has(c));
  },

  /** Date range mapped to the table's real columns; a table lacking the chosen one uses the other, and none means no date limit. */
  async effectiveDates(client: DataverseClient, model: PortalModel, table: string, dates?: DateFilter): Promise<{ dates?: DateFilter; note?: string }> {
    if (!hasDateFilter(dates)) return {};
    const have = new Set((await MetadataService.getAttributes(client, table)).map((a) => a.LogicalName));
    const own = PortalMover.dateColumn(have, model, dates!.field);
    if (own) return { dates: { ...dates!, field: own as DateFilter['field'] } };
    const otherField = dates!.field === 'modifiedon' ? 'createdon' : 'modifiedon';
    const other = PortalMover.dateColumn(have, model, otherField);
    if (other) return { dates: { ...dates!, field: other as DateFilter['field'] }, note: `no ${dates!.field} column: using ${other}` };
    return { note: 'no date columns: all records' };
  },

  async fetchXmlFor(client: DataverseClient, model: PortalModel, def: MoverTableDef, websiteId: string, dates?: DateFilter, attrs?: string[]): Promise<{ xml: string; set: string; primaryId: string; primaryName: string; logicalName: string; dateNote?: string; createdCol?: string; modifiedCol?: string }> {
    const logicalName = prefixed(model, def.suffix);
    const meta = await MetadataService.getEntity(client, logicalName);
    const hops = def.self ? undefined : await PortalMover.resolveHops(client, model, def);
    if (def.via?.length && !hops) throw new Error('Cannot tell which website this table belongs to.');
    const eff = def.self ? {} : await PortalMover.effectiveDates(client, model, logicalName, dates);
    const have = new Set((await MetadataService.getAttributes(client, logicalName)).map((x) => x.LogicalName));
    const createdCol = PortalMover.dateColumn(have, model, 'createdon');
    const modifiedCol = PortalMover.dateColumn(have, model, 'modifiedon');
    const wanted = (attrs ?? []).filter((a) => a !== 'createdon' && a !== 'modifiedon');
    if (attrs?.includes('createdon') && createdCol) wanted.push(createdCol);
    if (attrs?.includes('modifiedon') && modifiedCol) wanted.push(modifiedCol);
    return { xml: websiteFilterFetchXml(model, def, websiteId, logicalName, meta.PrimaryIdAttribute, { dates: eff.dates, attrs: wanted, hops }), set: meta.EntitySetName, primaryId: meta.PrimaryIdAttribute, primaryName: meta.PrimaryNameAttribute, logicalName, dateNote: eff.note, createdCol, modifiedCol };
  },

  /**
   * The records of one table that match the (optional) date range. Always works with no filter: it then returns everything
   * (up to `limit`, so a huge table cannot freeze the page; the move itself is not limited).
   */
  async listRecords(client: DataverseClient, model: PortalModel, def: MoverTableDef, websiteId: string, dates: DateFilter | undefined, limit = 5000, signal?: AbortSignal): Promise<{ rows: FetchedRecord[]; truncated: boolean; note?: string }> {
    const base = await PortalMover.fetchXmlFor(client, model, def, websiteId);
    const want = [base.primaryName, 'createdon', 'modifiedon'].filter(Boolean);
    const run = async (cols: string[]) => {
      const f = await PortalMover.fetchXmlFor(client, model, def, websiteId, dates, cols);
      const rows: FetchedRecord[] = [];
      let truncated = false;
      for await (const page of FetchXmlService.pages<Record<string, any>>(client, f.set, f.xml, { pageSize: 500, signal })) {
        for (const r of page) {
          if (rows.length >= limit) { truncated = true; break; }
          rows.push({ id: String(r[f.primaryId]).toLowerCase(), name: String(r[f.primaryName] ?? '(no name)'), createdon: f.createdCol ? r[f.createdCol] : undefined, modifiedon: f.modifiedCol ? r[f.modifiedCol] : undefined });
        }
        if (truncated) break;
      }
      return { rows, truncated, note: f.dateNote };
    };
    try {
      return await run(want);
    } catch (e) {
      // A column the server refuses must not hide the records: retry with just the name, unless a date filter needs the columns.
      if (dates && (dates.from || dates.to)) throw e;
      return run([base.primaryName]);
    }
  },

  /**
   * Record count for one table of the website. Reads at most one page of ids (aggregate queries are refused by some
   * environments), so it is fast and never freezes the page; "5,000+" means more than one page.
   */
  async count(client: DataverseClient, model: PortalModel, def: MoverTableDef, websiteId: string, dates?: DateFilter): Promise<{ count: number; capped: boolean }> {
    const f = await PortalMover.fetchXmlFor(client, model, def, websiteId, dates);
    const p = await FetchXmlService.page(client, f.set, withPaging(f.xml, 1, 5000));
    return { count: p.rows.length, capped: p.more };
  },

  /** Build the Data Migrator plan for the chosen tables (the engine does the actual move). */
  async buildPlan(source: DataverseClient, model: PortalModel, websiteId: string, websiteName: string, defs: MoverTableDef[], options: MoverOptions, dates: DateFilter | undefined, onProgress?: (done: number, total: number, label: string) => void): Promise<MigrationPlan> {
    const plan = newPlan('direct', `Portal records: ${websiteName}`);
    const tables: TableConfig[] = [];
    let i = 0;
    for (const def of defs) {
      onProgress?.(i, defs.length, def.label);
      const f = await PortalMover.fetchXmlFor(source, model, def, websiteId, dates);
      const t = await createTableConfig(source, f.logicalName, ++i);
      tables.push({
        ...t,
        filter: { mode: 'fetchxml', builder: { type: 'and', conditions: [] }, fetchXml: f.xml },
        operation: {
          ...t.operation,
          identity: 'preserve',
          onExisting: options.existing,
          applyState: options.applyState,
          pageSize: 100,
          parallelism: 4,
          bypassCustomLogic: options.bypassCustomLogic,
          suppressFlows: options.bypassCustomLogic,
        },
      });
      // Let the browser paint between metadata reads so the page never looks frozen.
      await new Promise((r) => setTimeout(r, 0));
    }
    onProgress?.(defs.length, defs.length, '');
    return { ...plan, tables: resequence(tables) };
  },

  // ---------------- web file contents ----------------

  async webFileIds(client: DataverseClient, model: PortalModel, websiteId: string, signal?: AbortSignal, scope: MoveScope = {}): Promise<string[]> {
    const def = MOVER_TABLES.find((d) => d.suffix === 'webfile')!;
    const f = await PortalMover.fetchXmlFor(client, model, def, websiteId, scope.dates);
    const allowed = scope.allowed?.get('webfile');
    const ids: string[] = [];
    for await (const rows of FetchXmlService.pages<Record<string, any>>(client, f.set, f.xml, { pageSize: 500, signal })) for (const r of rows) { const id = String(r[f.primaryId]).toLowerCase(); if (!allowed || allowed.has(id)) ids.push(id); }
    return ids;
  },

  /**
   * Copy the content of every web file of the website. Classic portals keep it in a note (annotation) on the web file;
   * the enhanced model keeps it in the web file's file column. Files are moved one at a time (they can be large) and the
   * loop checks for cancel between files.
   */
  async copyFileContents(source: DataverseClient, target: DataverseClient, model: PortalModel, websiteId: string, controller: RunController, onProgress: (done: number, total: number, name: string) => void, scope: MoveScope = {}): Promise<{ copied: number; failed: { id: string; name: string; error: string }[]; storage: WebFileStorage }> {
    const storage = await WebFileService.storage(source, model);
    const ids = await PortalMover.webFileIds(source, model, websiteId, controller.signal, scope);
    const failed: { id: string; name: string; error: string }[] = [];
    let copied = 0;
    let done = 0;
    for (const id of ids) {
      if (controller.cancelled) break;
      await controller.checkpoint();
      onProgress(done, ids.length, id);
      try {
        const { items } = await WebFileService.items(source, model, id);
        for (const item of items) {
          const { base64 } = await WebFileService.readBase64(source, model, id, item);
          if (storage === 'filecolumn') {
            await RecordService.uploadFile(target, prefixed(model, 'webfile'), id, prefixed(model, 'filecontent'), item.filename, base64);
          } else {
            await copyAnnotation(source, target, model, id, item.id, base64);
          }
          copied++;
        }
      } catch (e) {
        failed.push({ id, name: id, error: (e as Error).message });
      }
      done++;
      // Yield so progress can render between large downloads.
      await new Promise((r) => setTimeout(r, 0));
    }
    onProgress(done, ids.length, '');
    return { copied, failed, storage };
  },

  // ---------------- many-to-many links ----------------

  /** Links between moved tables, e.g. web role ↔ table permission. Both ends keep their ids, so the link is re-created by id. */
  async copyAssociations(source: DataverseClient, target: DataverseClient, model: PortalModel, websiteId: string, defs: MoverTableDef[], controller: RunController, onProgress: (message: string) => void, scope: MoveScope = {}): Promise<{ linked: number; alreadyLinked: number; failed: number; relationships: number }> {
    const names = new Set(defs.map((d) => prefixed(model, d.suffix)));
    const seen = new Set<string>();
    const idsByTable = new Map<string, Set<string>>();
    const idsOf = async (suffix: string): Promise<Set<string>> => {
      const def = MOVER_TABLES.find((d) => d.suffix === suffix)!;
      const logical = prefixed(model, suffix);
      if (idsByTable.has(logical)) return idsByTable.get(logical)!;
      const f = await PortalMover.fetchXmlFor(source, model, def, websiteId, scope.dates);
      const allowed = scope.allowed?.get(suffix);
      const set = new Set<string>();
      for await (const rows of FetchXmlService.pages<Record<string, any>>(source, f.set, f.xml, { pageSize: 1000, signal: controller.signal })) for (const r of rows) { const id = String(r[f.primaryId]).toLowerCase(); if (!allowed || allowed.has(id)) set.add(id); }
      idsByTable.set(logical, set);
      return set;
    };
    const stats = { linked: 0, alreadyLinked: 0, failed: 0, relationships: 0 };
    for (const def of defs) {
      const rels = await MetadataService.getManyToMany(source, prefixed(model, def.suffix));
      for (const rel of rels) {
        if (controller.cancelled) return stats;
        if (!rel.Entity1LogicalName || !rel.Entity2LogicalName || !rel.IntersectEntityName || seen.has(rel.SchemaName)) continue;
        if (!names.has(rel.Entity1LogicalName) || !names.has(rel.Entity2LogicalName)) continue;
        seen.add(rel.SchemaName);
        stats.relationships++;
        onProgress(`Linking ${rel.SchemaName}…`);
        const e1 = await MetadataService.getEntity(source, rel.Entity1LogicalName);
        const e2 = await MetadataService.getEntity(source, rel.Entity2LogicalName);
        const ids1 = await idsOf(rel.Entity1LogicalName.slice(model.length + 1));
        const ids2 = await idsOf(rel.Entity2LogicalName.slice(model.length + 1));
        const intersectSet = await intersectSetName(source, rel.IntersectEntityName);
        const rows = await source.getAll<Record<string, any>>(`${intersectSet}?$select=${e1.PrimaryIdAttribute},${e2.PrimaryIdAttribute}`, { pageSize: 5000, maxRecords: 200_000, signal: controller.signal });
        const t1 = await MetadataService.entitySetName(target, rel.Entity1LogicalName);
        const t2 = await MetadataService.entitySetName(target, rel.Entity2LogicalName);
        const nav = rel.Entity1NavigationPropertyName ?? rel.SchemaName;
        for (const row of rows) {
          if (controller.cancelled) return stats;
          const a = String(row[e1.PrimaryIdAttribute]).toLowerCase();
          const b = String(row[e2.PrimaryIdAttribute]).toLowerCase();
          if (!ids1.has(a) || !ids2.has(b)) continue;
          try {
            await target.request({ method: 'POST', path: `${t1}(${a})/${nav}/$ref`, body: { '@odata.id': `${target.env.url}/api/data/${target.env.apiVersion}/${t2}(${b})` }, operation: `Link ${rel.SchemaName}`, noRetry: false });
            stats.linked++;
          } catch (e) {
            if (isAlreadyLinked(e)) stats.alreadyLinked++;
            else stats.failed++;
          }
        }
      }
    }
    return stats;
  },
};

function isAlreadyLinked(e: unknown): boolean {
  const msg = `${(e as Error).message ?? ''} ${e instanceof DataverseError ? e.code ?? '' : ''}`;
  return /duplicate|already exists|0x80040237|0x80060892|cannot insert duplicate/i.test(msg);
}

async function intersectSetName(client: DataverseClient, intersect: string): Promise<string> {
  try {
    return await MetadataService.entitySetName(client, intersect);
  } catch {
    return `${intersect}set`;
  }
}

/** Copy one note to the target: create it with its id; when it already exists, update the content in place. */
async function copyAnnotation(source: DataverseClient, target: DataverseClient, model: PortalModel, webFileId: string, annotationId: string, base64: string): Promise<void> {
  const meta = await source.get<Record<string, any>>(`annotations(${normalizeGuid(annotationId)})?$select=subject,filename,mimetype,filesize,notetext,isdocument`);
  const set = await MetadataService.entitySetName(target, prefixed(model, 'webfile'));
  const common = { subject: meta.subject, filename: meta.filename, mimetype: meta.mimetype, filesize: meta.filesize, notetext: meta.notetext, isdocument: true, documentbody: base64 };
  try {
    await target.request({
      method: 'PATCH',
      path: `annotations(${normalizeGuid(annotationId)})`,
      body: { ...common, [`objectid_${prefixed(model, 'webfile')}@odata.bind`]: `/${set}(${normalizeGuid(webFileId)})` },
      headers: { 'If-None-Match': '*' },
      operation: 'Create web file attachment',
      timeoutMs: 300_000,
    });
  } catch (e) {
    if (!/412|precondition|already exists|duplicate/i.test(`${(e as Error).message} ${(e as { status?: number }).status ?? ''}`)) throw e;
    await target.request({ method: 'PATCH', path: `annotations(${normalizeGuid(annotationId)})`, body: common, headers: { 'If-Match': '*' }, operation: 'Update web file attachment', timeoutMs: 300_000 });
  }
}

export { PortalService };
