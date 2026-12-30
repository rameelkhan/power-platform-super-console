import { ANY_DATE, dateRange, inRange, localDay, type DateCondition } from '../../utils/dateCondition';
import type { DataverseClient } from '../../dataverse/DataverseClient';
import { DataverseError } from '../../dataverse/errors';
import { normalizeGuid } from '../../utils/guid';
import { MetadataService } from '../MetadataService';
import { RecordService } from '../RecordService';
import { FetchXmlService, escapeXml, withPaging } from '../migration/FetchXmlService';
import { MigrationMetadata } from '../migration/MigrationMetadata';
import { MigrationEngine, RunController, sourceRecords, type RecordSource, type RunOptions } from '../migration/MigrationEngine';
import { createTableConfig, newPlan, resequence } from '../migration/MigrationPlanService';
import type { LookupRule, MigrationPlan, MigrationReport, RecordLog, TableConfig } from '../migration/types';
import { PortalClassicMover } from './PortalClassicMover';
import { PortalPageMover, type PageRepair } from './PortalPageMover';
import { componentsByIds, PortalShellRepair } from './PortalShellRepair';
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

export interface FetchedRecord { id: string; name: string; createdon?: string; modifiedon?: string; /** Names of the records it belongs to, nearest first (same order as `parentLabels`). */ parents?: string[] }

const PARENT_LABEL: Record<string, string> = { entityform: 'Basic form', webformstep: 'Advanced form step', webform: 'Advanced form', weblinkset: 'Web link set' };
/** Column titles for the parents of a table: advanced form metadata has a step and a form. */
export const parentLabels = (def: MoverTableDef): string[] => (def.via ?? []).map((v) => PARENT_LABEL[v.table] ?? v.table);

export interface RecordFilter { any?: string; name?: string; parents?: string[]; createdon?: DateCondition; modifiedon?: DateCondition }

/** The day of a record date as shown: the local day. */
export const recordDay = (v?: string) => (v && !Number.isNaN(Date.parse(v)) ? localDay(new Date(v)) : '');

/** Filters over the columns as shown: `any` looks in every column, the others in their own; all given filters must match. Pure. */
export function filterRecords(rows: FetchedRecord[], f: RecordFilter, now = new Date()): FetchedRecord[] {
  const has = (value: string | undefined, want: string | undefined) => !want?.trim() || (value ?? '').toLowerCase().includes(want.trim().toLowerCase());
  const created = dateRange(f.createdon ?? ANY_DATE, now), modified = dateRange(f.modifiedon ?? ANY_DATE, now);
  return rows.filter((r) => has(r.name, f.name) && inRange(r.createdon, created) && inRange(r.modifiedon, modified)
    && (f.parents ?? []).every((want, i) => has(r.parents?.[i], want))
    && (!f.any?.trim() || [r.name, recordDay(r.createdon), recordDay(r.modifiedon), ...(r.parents ?? [])].some((v) => has(v, f.any))));
}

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
  /** mspp_ only: fill records that exist in the target with an id but no data (left by an interrupted import). */
  fillEmpty: boolean;
}

export const DEFAULT_MOVER_OPTIONS: MoverOptions = { existing: 'update', applyState: true, fileContents: true, associations: true, bypassCustomLogic: false, fillEmpty: true };

/**
 * Links between portal records are followed by id only: names such as “Home” repeat within and across sites, so a name could
 * attach a record to the wrong one. A missing required link stops the record; a missing optional one is left empty and reported.
 * Users, teams and other tables outside the portal keep the usual rules, because their ids differ between environments.
 */
export function portalLookupRules(model: PortalModel, t: TableConfig): LookupRule[] {
  return t.lookupRules.map((r) => {
    if (!r.targetEntity.startsWith(`${model}_`)) return r;
    const required = /Required$/.test(t.attributeInfo?.find((a) => a.logicalName === r.attribute)?.required ?? '') || r.attribute === prefixed(model, 'parentpageid');
    return { ...r, strategy: 'guid', matchAttribute: undefined, alternateKey: undefined, onUnresolved: required ? 'fail' : 'omit' };
  });
}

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
      // The plain lookup (mspp_entityform) before longer variants of it (mspp_entityformforcreate).
      const rel = rels.filter((r) => r.ReferencingAttribute!.includes(h.table)).sort((a, b) => a.ReferencingAttribute!.length - b.ReferencingAttribute!.length)[0] ?? rels[0];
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
   * `mspp_` only: ids of the records of a child table (web links, form steps, form metadata) that really belong to the website.
   * The website of such a record is known only through its parent, and the virtual tables do not reliably apply a filter on a
   * joined table: with two sites in one environment the other site's records come back too. So the parents are followed by id here.
   * Undefined when nothing has to be checked, or when the parent column is not returned and nothing can be checked.
   */
  async ownedIds(client: DataverseClient, model: PortalModel, def: MoverTableDef, websiteId: string, signal?: AbortSignal): Promise<Set<string> | undefined> {
    if (model !== 'mspp' || !def.via?.length) return undefined;
    const hop = (await PortalMover.resolveHops(client, model, def))?.[0];
    if (!hop) return undefined;
    const parentDef = MOVER_TABLES.find((d) => d.suffix === def.via![0].table)!;
    const read = async (d: MoverTableDef, attrs: string[]) => {
      const f = await PortalMover.fetchXmlFor(client, model, d, websiteId, undefined, attrs);
      const rows: Record<string, any>[] = [];
      for await (const page of FetchXmlService.pages<Record<string, any>>(client, f.set, f.xml, { pageSize: 1000, signal })) rows.push(...page);
      return { rows, primaryId: f.primaryId };
    };
    let parents = await PortalMover.ownedIds(client, model, parentDef, websiteId, signal);
    if (!parents) {
      const p = await read(parentDef, []);
      parents = new Set(p.rows.map((r) => normalizeGuid(String(r[p.primaryId]))));
    }
    const { rows, primaryId } = await read(def, [hop.lookup]);
    const col = `_${hop.lookup}_value`;
    if (rows.length && !rows.some((r) => r[col])) return undefined;
    return new Set(rows.filter((r) => parents.has(normalizeGuid(r[col]))).map((r) => normalizeGuid(String(r[primaryId]))));
  },

  /**
   * The records of one table that match the (optional) date range. Always works with no filter: it then returns everything
   * (up to `limit`, so a huge table cannot freeze the page; the move itself is not limited).
   */
  async listRecords(client: DataverseClient, model: PortalModel, def: MoverTableDef, websiteId: string, dates: DateFilter | undefined, limit = 5000, signal?: AbortSignal): Promise<{ rows: FetchedRecord[]; truncated: boolean; note?: string }> {
    const base = await PortalMover.fetchXmlFor(client, model, def, websiteId);
    const want = [base.primaryName, 'createdon', 'modifiedon'].filter(Boolean);
    const owned = await PortalMover.ownedIds(client, model, def, websiteId, signal);
    const run = async (cols: string[]) => {
      const f = await PortalMover.fetchXmlFor(client, model, def, websiteId, dates, cols);
      const rows: FetchedRecord[] = [];
      let truncated = false;
      for await (const page of FetchXmlService.pages<Record<string, any>>(client, f.set, f.xml, { pageSize: 500, signal })) {
        for (const r of page) {
          if (owned && !owned.has(normalizeGuid(String(r[f.primaryId])))) continue;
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
   * Adds the names of the records each row belongs to (basic form metadata → form; advanced form metadata → step → form).
   * Read from the parent tables themselves, so it does not depend on formatted lookup values, which virtual tables may omit.
   */
  async addParents(client: DataverseClient, model: PortalModel, def: MoverTableDef, websiteId: string, rows: FetchedRecord[], signal?: AbortSignal): Promise<FetchedRecord[]> {
    if (!def.via?.length || !rows.length) return rows;
    const tableDef = (suffix: string) => MOVER_TABLES.find((d) => d.suffix === suffix)!;
    const linksOf = async (d: MoverTableDef) => {
      const hop = d.via?.length ? (await PortalMover.resolveHops(client, model, d))?.[0] : undefined;
      const primary = (await MetadataService.getEntity(client, prefixed(model, d.suffix))).PrimaryNameAttribute;
      const f = await PortalMover.fetchXmlFor(client, model, d, websiteId, undefined, [primary, ...(hop ? [hop.lookup] : [])]);
      const out = new Map<string, { name: string; parent?: string }>();
      for await (const page of FetchXmlService.pages<Record<string, any>>(client, f.set, f.xml, { pageSize: 1000, signal })) {
        for (const r of page) out.set(String(r[f.primaryId]).toLowerCase(), { name: String(r[primary] ?? '(no name)'), parent: hop && r[`_${hop.lookup}_value`] ? String(r[`_${hop.lookup}_value`]).toLowerCase() : undefined });
      }
      return out;
    };
    const levels = await Promise.all([def, ...def.via.map((v) => tableDef(v.table))].map(linksOf));
    return rows.map((row) => {
      const parents: string[] = [];
      let id: string | undefined = levels[0].get(row.id)?.parent;
      for (let i = 1; i < levels.length; i++) {
        const p: { name: string; parent?: string } | undefined = id ? levels[i].get(id) : undefined;
        parents.push(p?.name ?? '');
        id = p?.parent;
      }
      return { ...row, parents };
    });
  },

  /**
   * Record count for one table of the website. Reads at most one page of ids (aggregate queries are refused by some
   * environments), so it is fast and never freezes the page; "5,000+" means more than one page.
   */
  async count(client: DataverseClient, model: PortalModel, def: MoverTableDef, websiteId: string, dates?: DateFilter): Promise<{ count: number; capped: boolean }> {
    const f = await PortalMover.fetchXmlFor(client, model, def, websiteId, dates);
    const p = await FetchXmlService.page<Record<string, any>>(client, f.set, withPaging(f.xml, 1, 5000));
    const owned = await PortalMover.ownedIds(client, model, def, websiteId);
    return { count: owned ? p.rows.filter((r) => owned.has(normalizeGuid(String(r[f.primaryId])))).length : p.rows.length, capped: p.more };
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
        lookupRules: portalLookupRules(model, t),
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

  /** Portal-specific engine behaviour: empty records in the target, and children whose parent did not make it. */
  engineOptions(source: DataverseClient, target: DataverseClient, model: PortalModel, defs: MoverTableDef[], options: MoverOptions, signal?: AbortSignal): Pick<RunOptions, 'adoptHidden' | 'requiredParents'> {
    return {
      requiredParents: new Map(defs.filter((d) => d.via?.length).map((d) => [prefixed(model, d.suffix), prefixed(model, d.via![0].table)])),
      adoptHidden: model === 'mspp' ? (_t, missing) => PortalShellRepair.adopt(source, target, missing, { repair: options.fillEmpty, applyState: options.applyState, signal }) : undefined,
    };
  },

  /** `mspp_` only: pages of the target that an earlier move stored wrongly and that block the pages being moved. Reads only. */
  async pageRepair(source: DataverseClient, target: DataverseClient, model: PortalModel, websiteId: string, pageIds: string[]): Promise<PageRepair | null> {
    if (model !== 'mspp' || !pageIds.length) return null;
    const r = await PortalPageMover.assess(source, target, websiteId, new Set(pageIds.map((x) => normalizeGuid(x))));
    return r.relink.length ? r : null;
  },

  /**
   * Move the records of the plan. The Data Migrator engine writes every table except the web pages of an `mspp_` site,
   * which PortalPageMover writes between the tables they need and the tables that need them.
   */
  async move(o: { plan: MigrationPlan; source: DataverseClient; target: DataverseClient; model: PortalModel; websiteId: string; defs: MoverTableDef[]; options: MoverOptions; controller: RunController; records?: RecordSource; events?: RunOptions['events']; scope?: MoveScope; repair?: PageRepair | null }): Promise<MigrationReport> {
    const { source, target, model, controller } = o;
    // Records of another site in the same environment are never moved, whatever the query returned.
    const all = o.records ?? sourceRecords(source, async (t) => new Map((await MigrationMetadata.attributes(source, t.logicalName)).map((a) => [a.logicalName, a])));
    const records: RecordSource = async function* (t, ctx) {
      const def = o.defs.find((d) => prefixed(model, d.suffix) === t.logicalName);
      const owned = def && (await PortalMover.ownedIds(source, model, def, o.websiteId, ctx.signal));
      for await (const page of all(t, ctx)) yield owned ? page.filter((r) => owned.has(normalizeGuid(r.id))) : page;
    };
    const engine = (onlyTables?: string[]) => new MigrationEngine({ plan: o.plan, source, target, controller, records, events: o.events, onlyTables, ...PortalMover.engineOptions(source, target, model, o.defs, o.options, controller.signal) }).run();
    const names = [...o.plan.tables].sort((a, b) => a.sequence - b.sequence).map((t) => t.logicalName);
    if (model === 'adx' && names.includes('adx_webpage')) {
      return PortalClassicMover.move({
        source, target, websiteId: o.websiteId, controller, records,
        run: (to, from) => new MigrationEngine({ plan: o.plan, source, target: to, controller, records: from, events: o.events, ...PortalMover.engineOptions(source, target, model, o.defs, o.options, controller.signal) }).run(),
      });
    }
    const at = names.indexOf('mspp_webpage');
    if (model !== 'mspp' || at < 0) return engine();

    const started = Date.now();
    const before = names.slice(0, at);
    const after = names.slice(at + 1);
    const parts: MigrationReport[] = [];
    if (before.length) parts.push(await engine(before));
    o.events?.onPhase?.('mspp_webpage: moving web pages, parents first…');
    const def = MOVER_TABLES.find((d) => d.suffix === 'webpage')!;
    const selected = new Set<string>();
    let pages: Awaited<ReturnType<typeof PortalPageMover.move>> | null = null;
    if (!controller.cancelled) {
      const f = await PortalMover.fetchXmlFor(source, model, def, o.websiteId, o.scope?.dates);
      const allowed = o.scope?.allowed?.get('webpage');
      for await (const rows of FetchXmlService.pages<Record<string, any>>(source, f.set, f.xml, { pageSize: 500, signal: controller.signal })) {
        for (const r of rows) { const id = normalizeGuid(String(r[f.primaryId])); if (!allowed || allowed.has(id)) selected.add(id); }
      }
      const bypass = o.options.bypassCustomLogic;
      pages = await PortalPageMover.move(source, target, o.websiteId, selected, o.repair, {
        existing: o.options.existing, applyState: o.options.applyState, fillEmpty: o.options.fillEmpty,
        execution: bypass ? { bypassBusinessLogicExecution: { customSync: true, customAsync: true }, suppressCallbackRegistrationExpanderJob: true, concurrencyBehavior: 'default' } : undefined,
      }, controller, (s) => o.events?.onTable?.(s));
    }
    if (after.length && !controller.cancelled) parts.push(await engine(after));
    const links = pages?.moved.size && !controller.cancelled ? await PortalPageMover.missingLinks(source, target, pages.moved, controller.signal).catch((e): RecordLog[] => (controller.cancelled ? [] : [{ at: new Date().toISOString(), table: 'mspp_webpage', sourceId: '', name: 'Check of page links to forms, lists and web link sets', operation: 'table', status: 'failed', errorMessage: (e as Error).message }])) : [];

    const first = before.length ? parts[0] : undefined;
    const last = after.length ? parts[before.length ? 1 : 0] : undefined;
    const relinks = parts.flatMap((p) => (p.relinkPass ? [p.relinkPass] : []));
    return {
      planName: o.plan.name, mode: o.plan.mode, dryRun: false, source: parts[0]?.source, target: parts[0]?.target,
      startedAt: new Date(started).toISOString(), finishedAt: new Date().toISOString(), durationMs: Date.now() - started,
      tables: [...(first?.tables ?? []), ...(pages ? [pages.summary] : []), ...(last?.tables ?? [])],
      logs: [...(first?.logs ?? []), ...(pages?.logs ?? []), ...(last?.logs ?? []), ...links],
      logTruncated: parts.some((p) => p.logTruncated) || undefined,
      relinkPass: relinks.length ? relinks.reduce((a, b) => ({ attempted: a.attempted + b.attempted, succeeded: a.succeeded + b.succeeded, failed: a.failed + b.failed })) : undefined,
    };
  },

  /** What can be known before anything is written: names too long for the target, and empty records that will be filled. */
  async preflight(target: DataverseClient, model: PortalModel, tables: { def: MoverTableDef; rows: FetchedRecord[] }[]): Promise<{ empty: number; tooLong: { table: string; name: string; max: number }[] }> {
    const emptyIds = model === 'mspp' ? await PortalShellRepair.emptyIds(target).catch(() => new Set<string>()) : new Set<string>();
    const tooLong: { table: string; name: string; max: number }[] = [];
    let empty = 0;
    for (const { def, rows } of tables) {
      const table = prefixed(model, def.suffix);
      const meta = await MetadataService.getEntity(target, table);
      const max = (await MetadataService.getAttributes(target, table)).find((a) => a.LogicalName === meta.PrimaryNameAttribute)?.MaxLength;
      for (const r of rows) {
        if (emptyIds.has(r.id)) empty++;
        else if (max && r.name.length > max) tooLong.push({ table: def.label, name: r.name, max });
      }
    }
    return { empty, tooLong };
  },

  // ---------------- web file contents ----------------

  async webFileIds(client: DataverseClient, model: PortalModel, websiteId: string, signal?: AbortSignal, scope: MoveScope = {}): Promise<{ id: string; name: string }[]> {
    const def = MOVER_TABLES.find((d) => d.suffix === 'webfile')!;
    const f = await PortalMover.fetchXmlFor(client, model, def, websiteId, scope.dates, [(await MetadataService.getEntity(client, prefixed(model, 'webfile'))).PrimaryNameAttribute]);
    const allowed = scope.allowed?.get('webfile');
    const ids: { id: string; name: string }[] = [];
    for await (const rows of FetchXmlService.pages<Record<string, any>>(client, f.set, f.xml, { pageSize: 500, signal })) for (const r of rows) { const id = String(r[f.primaryId]).toLowerCase(); if (!allowed || allowed.has(id)) ids.push({ id, name: String(r[f.primaryName] ?? id) }); }
    return ids;
  },

  /**
   * Copy the content of every web file of the website. Classic portals keep it in a note (annotation) on the web file; an
   * `mspp_` site keeps it in the file column of the component row with the same id (a note is used only when that is empty).
   * A file without any content is reported, so a site without its styles and images never looks like a complete move. Files are moved one at a time (they can be large) and the
   * loop checks for cancel between files.
   */
  async copyFileContents(source: DataverseClient, target: DataverseClient, model: PortalModel, websiteId: string, controller: RunController, onProgress: (done: number, total: number, name: string) => void, scope: MoveScope = {}): Promise<{ copied: number; failed: RecordLog[]; storage: WebFileStorage }> {
    const column = model === 'mspp';
    const storage: WebFileStorage = column ? 'filecolumn' : await WebFileService.storage(source, model);
    const ids = await PortalMover.webFileIds(source, model, websiteId, controller.signal, scope);
    const failed: RecordLog[] = [];
    let copied = 0;
    let done = 0;
    for (const { id, name } of ids) {
      if (controller.cancelled) break;
      await controller.checkpoint();
      onProgress(done, ids.length, name);
      try {
        if (model === 'adx') {
          const r = await PortalClassicMover.copyNotes(source, target, id, controller.signal);
          copied += r.copied;
          if (!r.copied && !controller.cancelled) failed.push({ ...failure('adx_webfile', 'file', id, name, new Error('No content was found for this web file in the source.')), errorCode: 'NoFileContent' });
          if (r.warning) failed.push({ ...failure('adx_webfile', 'file', id, name, new Error(r.warning)), errorCode: 'AttachmentOrder' });
          done++;
          await new Promise((x) => setTimeout(x, 0));
          continue;
        }
        let items = column ? (await WebFileService.items(source, 'enhanced', id)).items : [];
        if (!items.length) items = (await WebFileService.items(source, model, id)).items;
        if (!items.length) failed.push({ ...failure(prefixed(model, 'webfile'), 'file', id, name, new Error('No content was found for this web file in the source.')), errorCode: 'NoFileContent' });
        for (const item of items) {
          const { base64 } = await WebFileService.readBase64(source, model, id, item);
          if (item.id === 'column') {
            await RecordService.uploadFile(target, 'powerpagecomponent', id, 'filecontent', item.filename, base64);
          } else {
            await copyAnnotation(source, target, model, id, item.id, base64);
          }
          copied++;
        }
      } catch (e) {
        if (controller.cancelled) break;
        failed.push(failure(prefixed(model, 'webfile'), 'file', id, name, e));
      }
      done++;
      // Yield so progress can render between large downloads.
      await new Promise((r) => setTimeout(r, 0));
    }
    onProgress(done, ids.length, '');
    return { copied, failed, storage };
  },

  // ---------------- many-to-many links ----------------

  /**
   * `mspp_` only: the web roles of table permissions and page access rules. Power Pages keeps them as a list of role ids in the
   * content of the permission or rule; the relationship tables of the virtual tables show only a few of them. Roles are added,
   * never removed, and the rest of the content stays as it is in the target.
   */
  async copyRoleLinks(source: DataverseClient, target: DataverseClient, suffix: string, ids: Map<string, string>, roles: Map<string, string>, controller: RunController): Promise<{ linked: number; alreadyLinked: number; failed: RecordLog[] }> {
    const out = { linked: 0, alreadyLinked: 0, failed: [] as RecordLog[] };
    const table = `mspp_${suffix}`;
    const isKey = (k: string) => k === `${suffix}_webrole` || k.endsWith(`_${suffix}_webrole`);
    const parse = (r: Record<string, any> | undefined): Record<string, any> => { const v = JSON.parse(r?.content || '{}'); return v && typeof v === 'object' ? v : {}; };
    // Normally a list of ids; text separated by commas and objects with an id are read as well, and written back as a list of ids.
    const idsIn = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map((x) => normalizeGuid(String(x && typeof x === 'object' ? x.id ?? x.powerpagecomponentid : x))).filter(Boolean);
    const rolesOf = (c: Record<string, any>) => new Set(Object.entries(c).filter(([k]) => isKey(k)).flatMap(([, v]) => idsIn(v)));
    const [from, to] = await Promise.all([componentsByIds(source, [...ids.keys()], controller.signal), componentsByIds(target, [...ids.keys()], controller.signal)]);
    const wanted = new Map<string, { key: string; roles: string[] }>();
    for (const [id, name] of ids) {
      try {
        const c = parse(from.get(id));
        const list = [...rolesOf(c)];
        if (list.length) wanted.set(id, { key: Object.keys(c).find((k) => isKey(k) && idsIn(c[k]).length)!, roles: list });
      } catch (e) {
        out.failed.push(failure(table, 'link', id, `Web roles of ${name}`, e));
      }
    }
    const inTarget = await componentsByIds(target, [...new Set([...wanted.values()].flatMap((w) => w.roles))], controller.signal);
    const list = [...wanted];
    for (let i = 0; i < list.length && !controller.cancelled; i += 4) {
      await controller.checkpoint();
      await Promise.all(list.slice(i, i + 4).map(async ([id, w]) => {
        const name = ids.get(id)!;
        try {
          for (const r of w.roles.filter((x) => !inTarget.has(x))) out.failed.push(failure(table, 'link', id, `${name} ↔ ${roles.get(r) ?? r}`, new Error(`The web role ${r} is not in the target.`), r));
          const row = to.get(id);
          if (!row) throw new Error('The record is not in the target.');
          const content = parse(row);
          const have = rolesOf(content);
          const add = w.roles.filter((r) => inTarget.has(r) && !have.has(r));
          if (add.length) {
            const key = Object.keys(content).find(isKey) ?? w.key;
            await target.request({ method: 'PATCH', path: `powerpagecomponents(${id})`, body: { content: JSON.stringify({ ...content, [key]: [...have, ...add] }) }, headers: { 'If-Match': row['@odata.etag'] ?? '*' }, operation: 'Link web roles', signal: controller.signal });
          }
          out.linked += add.length;
          out.alreadyLinked += w.roles.filter((r) => have.has(r)).length;
        } catch (e) {
          if (!controller.cancelled) out.failed.push(failure(table, 'link', id, `Web roles of ${name}`, e));
        }
      }));
    }
    return out;
  },

  /** Links between moved tables, e.g. web role ↔ table permission. Both ends keep their ids, so the link is re-created by id. */
  async copyAssociations(source: DataverseClient, target: DataverseClient, model: PortalModel, websiteId: string, defs: MoverTableDef[], controller: RunController, onProgress: (message: string) => void, scope: MoveScope = {}): Promise<{ linked: number; alreadyLinked: number; failed: RecordLog[]; relationships: number }> {
    const names = new Set(defs.map((d) => prefixed(model, d.suffix)));
    const seen = new Set<string>();
    const idsByTable = new Map<string, Map<string, string>>();
    const idsOf = async (suffix: string): Promise<Map<string, string>> => {
      const def = MOVER_TABLES.find((d) => d.suffix === suffix)!;
      const logical = prefixed(model, suffix);
      if (idsByTable.has(logical)) return idsByTable.get(logical)!;
      const f = await PortalMover.fetchXmlFor(source, model, def, websiteId, scope.dates, [(await MetadataService.getEntity(source, logical)).PrimaryNameAttribute]);
      const allowed = scope.allowed?.get(suffix);
      const set = new Map<string, string>();
      for await (const rows of FetchXmlService.pages<Record<string, any>>(source, f.set, f.xml, { pageSize: 1000, signal: controller.signal })) for (const r of rows) { const id = String(r[f.primaryId]).toLowerCase(); if (!allowed || allowed.has(id)) set.set(id, String(r[f.primaryName] ?? id)); }
      idsByTable.set(logical, set);
      return set;
    };
    const stats = { linked: 0, alreadyLinked: 0, failed: [] as RecordLog[], relationships: 0 };
    for (const def of defs) {
      const rels = await MetadataService.getManyToMany(source, prefixed(model, def.suffix));
      for (const rel of rels) {
        if (controller.cancelled) return stats;
        if (!rel.Entity1LogicalName || !rel.Entity2LogicalName || !rel.IntersectEntityName || seen.has(rel.SchemaName)) continue;
        if (!names.has(rel.Entity1LogicalName) || !names.has(rel.Entity2LogicalName)) continue;
        seen.add(rel.SchemaName);
        stats.relationships++;
        onProgress(`Linking ${rel.SchemaName}…`);
        try {
          const ends = [rel.Entity1LogicalName, rel.Entity2LogicalName];
          const holder = model === 'mspp' && ends.includes('mspp_webrole') ? ['entitypermission', 'webpageaccesscontrolrule'].find((x) => ends.includes(`mspp_${x}`)) : undefined;
          if (holder) {
            const r = await PortalMover.copyRoleLinks(source, target, holder, await idsOf(holder), await idsOf('webrole'), controller);
            stats.linked += r.linked;
            stats.alreadyLinked += r.alreadyLinked;
            stats.failed.push(...r.failed);
            continue;
          }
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
              else if (!controller.cancelled) stats.failed.push(failure(rel.Entity1LogicalName, 'link', a, `${ids1.get(a)} ↔ ${ids2.get(b)}`, e, b));
            }
          }
        } catch (e) {
          if (controller.cancelled) return stats;
          stats.failed.push(failure(rel.Entity1LogicalName, 'link', '', `All links of ${rel.SchemaName}`, e));
        }
      }
    }
    return stats;
  },
};

function failure(table: string, operation: 'file' | 'link', id: string, name: string, e: unknown, targetId?: string): RecordLog {
  return { at: new Date().toISOString(), table, sourceId: id, targetId, name, operation, status: 'failed', errorCode: e instanceof DataverseError ? e.code ?? `HTTP ${e.status}` : undefined, errorMessage: (e as Error).message };
}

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
