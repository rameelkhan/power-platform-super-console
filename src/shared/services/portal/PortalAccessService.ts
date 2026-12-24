import type { DataverseClient } from '../../dataverse/DataverseClient';
import { DataverseError } from '../../dataverse/errors';
import { normalizeGuid } from '../../utils/guid';
import { MetadataService } from '../MetadataService';
import { getAllAsMe } from '../security/SecurityRoleService';
import { enhancedComponentType } from './PortalService';
import { PAGE_VERBS, implicitRoleIds, parseContent, pick, type PageVerb, type PagesPermission, type PagesSecurity, type WebRole } from './PortalSecurityService';

/**
 * Answers "can this site visitor do this, and why": for a table, for one record of it, and for a page.
 * Read-only, as the signed-in user. Where the answer cannot be worked out from Dataverse it says so ("unsure") instead of guessing.
 */

export type Answer = 'yes' | 'no' | 'unsure';
const clean = (g: unknown) => String(g ?? '').replace(/[{}]/g, '').toLowerCase();
const ME = { identity: 'authenticated' } as const;

export interface Visitor {
  /** Undefined = not signed in. */
  contactId?: string;
  accountId?: string;
  roleIds: string[];
}

export interface SignInFacts { active: boolean; localLogin?: boolean; lockedUntil?: string }

export interface PermissionCheck { permission: PagesPermission; via: WebRole[]; inherited: boolean; /** Whether it reaches the records asked about. */ reach: Answer | 'some'; why: string }

export interface TableCheck { table: string; recordId?: string; checks: PermissionCheck[]; verbs: Record<PageVerb, Answer | 'some'> }

/** A child permission without web roles of its own takes those of the permission it hangs under. Pure. */
export function effectiveRoles(p: PagesPermission, byId: Map<string, PagesPermission>): { roleIds: string[]; inherited: boolean } {
  let cur: PagesPermission | undefined = p;
  const seen = new Set<string>();
  while (cur && !cur.roleIds.length && cur.scope === 'Parent' && cur.parentPermissionId && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = byId.get(cur.parentPermissionId);
  }
  return { roleIds: cur?.roleIds ?? [], inherited: !!cur && cur !== p && cur.roleIds.length > 0 };
}

/** The best result wins: permissions only ever add access. Pure. */
export function combineVerbs(checks: PermissionCheck[]): Record<PageVerb, Answer | 'some'> {
  const rank = { no: 0, unsure: 1, some: 2, yes: 3 } as const;
  return Object.fromEntries(PAGE_VERBS.map((v) => [v, checks.filter((c) => c.permission.verbs[v]).reduce<Answer | 'some'>((best, c) => (rank[c.reach] > rank[best] ? c.reach : best), 'no')])) as Record<PageVerb, Answer | 'some'>;
}

/** Ids on the other side of a relationship, or null when the relationship cannot be found or read. */
async function relatedIds(client: DataverseClient, table: string, id: string, relationship: string | undefined, other: string): Promise<string[] | null> {
  if (!relationship) return null;
  const is = (r: { SchemaName: string }) => r.SchemaName.toLowerCase() === relationship.toLowerCase();
  const meta = await MetadataService.getEntity(client, table);
  const up = (await MetadataService.getManyToOne(client, table)).find((r) => is(r) && r.ReferencedEntity === other);
  if (up?.ReferencingAttribute) {
    const row = await client.get<Record<string, unknown>>(`${meta.EntitySetName}(${id})?$select=_${up.ReferencingAttribute}_value`, ME);
    const v = row[`_${up.ReferencingAttribute}_value`];
    return v ? [clean(v)] : [];
  }
  const otherMeta = await MetadataService.getEntity(client, other);
  const down = (await MetadataService.getManyToOne(client, other)).find((r) => is(r) && r.ReferencedEntity === table);
  if (down?.ReferencingAttribute) {
    const rows = await getAllAsMe<any>(client, `${otherMeta.EntitySetName}?$select=${otherMeta.PrimaryIdAttribute}&$filter=${encodeURIComponent(`_${down.ReferencingAttribute}_value eq ${id}`)}`, 5000);
    return rows.map((r) => clean(r[otherMeta.PrimaryIdAttribute]));
  }
  const nn = (await MetadataService.getManyToMany(client, table)).find((r) => is(r) && [r.Entity1LogicalName, r.Entity2LogicalName].includes(other));
  if (nn) {
    const nav = (nn.Entity1LogicalName === table ? nn.Entity1NavigationPropertyName : nn.Entity2NavigationPropertyName) ?? nn.SchemaName;
    const rows = await getAllAsMe<any>(client, `${meta.EntitySetName}(${id})/${nav}?$select=${otherMeta.PrimaryIdAttribute}`, 5000);
    return rows.map((r) => clean(r[otherMeta.PrimaryIdAttribute]));
  }
  return null;
}

/** Whether one permission reaches one record for this visitor. */
async function reachRecord(client: DataverseClient, p: PagesPermission, byId: Map<string, PagesPermission>, id: string, who: Visitor, depth = 0): Promise<{ reach: Answer; why: string }> {
  const linked = async (kind: 'contact' | 'account', target: string | undefined, rel: string | undefined): Promise<{ reach: Answer; why: string }> => {
    if (!target) return { reach: 'no', why: kind === 'contact' ? 'The visitor is not signed in.' : 'The contact has no account.' };
    if (p.table === kind && id === target && !rel) return { reach: 'yes', why: `This is the visitor’s own ${kind}.` };
    const ids = await relatedIds(client, p.table, id, rel, kind);
    if (!ids) return { reach: 'unsure', why: `The relationship ${rel ?? '(not set)'} was not found between ${p.table} and ${kind}.` };
    return ids.includes(target) ? { reach: 'yes', why: `The record is linked to the visitor’s ${kind} through ${rel}.` } : { reach: 'no', why: `The record is not linked to the visitor’s ${kind} through ${rel}.` };
  };
  switch (p.scope) {
    case 'Global': return { reach: 'yes', why: 'Global: reaches every record.' };
    case 'Self': return who.contactId === id && p.table === 'contact' ? { reach: 'yes', why: 'This is the visitor’s own contact.' } : { reach: 'no', why: 'Self reaches only the visitor’s own contact.' };
    case 'Contact': return linked('contact', who.contactId, p.contactRelationship);
    case 'Account': return linked('account', who.accountId, p.accountRelationship);
    case 'Parent': {
      const parent = p.parentPermissionId ? byId.get(p.parentPermissionId) : undefined;
      if (!parent) return { reach: 'unsure', why: 'The parent permission was not found.' };
      if (!parent.active) return { reach: 'no', why: `The parent permission “${parent.name}” is inactive.` };
      if (depth > 8) return { reach: 'unsure', why: 'The chain of parent permissions is too deep or circular.' };
      const ids = await relatedIds(client, p.table, id, p.parentRelationship, parent.table);
      if (!ids) return { reach: 'unsure', why: `The relationship ${p.parentRelationship ?? '(not set)'} was not found between ${p.table} and ${parent.table}.` };
      if (!ids.length) return { reach: 'no', why: `The record has no parent ${parent.table}.` };
      let unsure = '';
      for (const x of ids.slice(0, 25)) {
        const r = await reachRecord(client, parent, byId, x, who, depth + 1);
        if (r.reach === 'yes') return { reach: 'yes', why: `Its parent ${parent.table} is reached by “${parent.name}”: ${r.why}` };
        if (r.reach === 'unsure') unsure = r.why;
      }
      if (ids.length > 25) unsure ||= 'Only the first 25 parent records were checked.';
      return unsure ? { reach: 'unsure', why: unsure } : { reach: 'no', why: `“${parent.name}” does not reach its parent ${parent.table}.` };
    }
    default: return { reach: 'unsure', why: p.scope === 'Custom' ? 'Custom: decided by the permission’s FetchXML filter, which is not evaluated here.' : 'The scope is not recognised.' };
  }
}

// ---------------- pages ----------------

export interface PortalPage { id: string; name: string; url: string; parentId?: string }
export interface PageRule { id: string; name: string; pageId: string; right: 'grant' | 'restrict' | 'unknown'; roleIds: string[]; /** False when the roles of the rule could not be read. */ rolesKnown: boolean }
export interface PageStep { page: PortalPage; rules: { rule: PageRule; holds: WebRole[] }[] }
export interface PageCheck { answer: Answer; why: string; chain: PageStep[] }

/**
 * Page access: rules apply to the page and everything below it, and "grant change" beats "restrict read".
 * The nearest restricting page decides; when a page further up would refuse the visitor, the answer is "unsure". Pure.
 */
export function evaluatePage(pageId: string, pages: PortalPage[], rules: PageRule[], roles: WebRole[], roleIds: string[]): PageCheck {
  const pageById = new Map(pages.map((p) => [p.id, p]));
  const roleById = new Map(roles.map((r) => [r.id, r]));
  const mine = new Set(roleIds);
  const chain: PageStep[] = [];
  const seen = new Set<string>();
  for (let p = pageById.get(pageId); p && !seen.has(p.id); p = p.parentId ? pageById.get(p.parentId) : undefined) {
    seen.add(p.id);
    const here = p.id;
    chain.push({ page: p, rules: rules.filter((r) => r.pageId === here).map((rule) => ({ rule, holds: rule.roleIds.filter((x) => mine.has(x)).map((x) => roleById.get(x)).filter((x): x is WebRole => !!x) })) });
  }
  const all = chain.flatMap((s) => s.rules.map((r) => ({ ...r, page: s.page })));
  const grant = all.find((r) => r.rule.right === 'grant' && r.holds.length);
  if (grant) return { answer: 'yes', why: `“${grant.rule.name}” on ${grant.page.name} grants change to ${grant.holds.map((r) => r.name).join(', ')}, which includes reading.`, chain };
  const unread = all.find((r) => r.rule.right === 'unknown' || (!r.rule.rolesKnown && !r.holds.length));
  const restricting = chain.map((s) => ({ page: s.page, rules: s.rules.filter((r) => r.rule.right === 'restrict') })).filter((s) => s.rules.length);
  if (unread) return { answer: 'unsure', why: `The ${unread.rule.right === 'unknown' ? 'type' : 'web roles'} of the rule “${unread.rule.name}” on ${unread.page.name} could not be read.`, chain };
  if (!restricting.length) return { answer: 'yes', why: 'No rule restricts reading this page or the pages above it.', chain };
  const [near, ...above] = restricting;
  const pass = near.rules.find((r) => r.holds.length);
  if (!pass) return { answer: 'no', why: `“${near.rules[0].rule.name}” on ${near.page.name} restricts reading to web roles the visitor does not have.`, chain };
  const blocked = above.find((s) => !s.rules.some((r) => r.holds.length));
  if (blocked) return { answer: 'unsure', why: `“${pass.rule.name}” on ${near.page.name} lets the visitor in, but “${blocked.rules[0].rule.name}” on ${blocked.page.name} above it does not. Test this page on the site.`, chain };
  return { answer: 'yes', why: `“${pass.rule.name}” on ${near.page.name} allows ${pass.holds.map((r) => r.name).join(', ')}.`, chain };
}

const rightOf = (value: unknown, label: unknown): PageRule['right'] => {
  const s = String(label ?? '');
  if (/restrict/i.test(s) || Number(value) === 2) return 'restrict';
  if (/grant/i.test(s) || Number(value) === 1) return 'grant';
  return 'unknown';
};

export const PortalAccessService = {
  async signIn(client: DataverseClient, contactId: string): Promise<SignInFacts & { accountId?: string }> {
    const path = `contacts(${normalizeGuid(contactId)})?$select=statecode,_parentcustomerid_value`;
    // The portal columns exist only where a portal solution is installed.
    const c = await client.get<any>(`${path},adx_identity_logonenabled,adx_identity_lockoutenddate`, ME).catch(() => client.get<any>(path, ME));
    const isAccount = (c['_parentcustomerid_value@Microsoft.Dynamics.CRM.lookuplogicalname'] ?? 'account') === 'account';
    const lock = c.adx_identity_lockoutenddate;
    return { active: c.statecode === 0, localLogin: c.adx_identity_logonenabled ?? undefined, lockedUntil: lock && Date.parse(lock) > Date.now() ? lock : undefined, accountId: isAccount && c._parentcustomerid_value ? clean(c._parentcustomerid_value) : undefined };
  },

  async checkTable(client: DataverseClient, sec: PagesSecurity, who: Visitor, tableName: string, recordId?: string): Promise<TableCheck> {
    const table = tableName.trim().toLowerCase();
    const meta = await MetadataService.getEntity(client, table);
    const id = recordId?.trim() ? normalizeGuid(recordId) : undefined;
    if (id) {
      try {
        await client.get(`${meta.EntitySetName}(${id})?$select=${meta.PrimaryIdAttribute}`, ME);
      } catch (e) {
        if (e instanceof DataverseError && e.status === 404) throw new Error(`There is no ${table} record with this id, or you cannot read it.`);
        throw e;
      }
    }
    const byId = new Map(sec.permissions.map((p) => [p.id, p]));
    const roleById = new Map(sec.roles.map((r) => [r.id, r]));
    const mine = new Set(who.roleIds);
    const checks: PermissionCheck[] = [];
    for (const p of sec.permissions.filter((x) => x.table === table && x.active)) {
      const { roleIds, inherited } = effectiveRoles(p, byId);
      const via = roleIds.filter((r) => mine.has(r)).map((r) => roleById.get(r)).filter((r): r is WebRole => !!r);
      if (!via.length) continue;
      let r: { reach: PermissionCheck['reach']; why: string };
      if (id) {
        // A relationship that cannot be read must not hide the other permissions.
        r = await reachRecord(client, p, byId, id, who).catch((e): { reach: Answer; why: string } => ({ reach: 'unsure', why: `Could not be checked: ${(e as Error).message}` }));
      } else if (p.scope === 'Global') r = { reach: 'yes', why: 'Global: reaches every record.' };
      else if (!who.contactId && ['Self', 'Contact', 'Account'].includes(p.scope)) r = { reach: 'no', why: 'Needs a signed-in visitor.' };
      else if (p.scope === 'Account' && !who.accountId) r = { reach: 'no', why: 'The contact has no account.' };
      else if (p.scope === 'Unknown') r = { reach: 'unsure', why: 'The scope is not recognised.' };
      else r = { reach: 'some', why: 'Only the records its scope reaches. Enter a record id to check one.' };
      checks.push({ permission: p, via, inherited, ...r });
    }
    return { table, recordId: id, checks, verbs: combineVerbs(checks) };
  },

  async loadPages(client: DataverseClient, sec: PagesSecurity): Promise<{ pages: PortalPage[]; rules: PageRule[] }> {
    const x = sec.model === 'adx' ? 'adx' : 'mspp';
    const site = normalizeGuid(sec.siteId);
    const filter = `$filter=${encodeURIComponent(`_${x}_websiteid_value eq ${site} and statecode eq 0`)}`;
    const [pageSet, ruleSet] = await Promise.all([MetadataService.entitySetName(client, `${x}_webpage`), MetadataService.entitySetName(client, `${x}_webpageaccesscontrolrule`)]);
    const [pageRows, ruleRows] = await Promise.all([getAllAsMe<any>(client, `${pageSet}?${filter}`, 20_000), getAllAsMe<any>(client, `${ruleSet}?${filter}`, 5000)]);
    // Language copies of a page follow their root page.
    const rootOf = new Map<string, string>();
    for (const r of pageRows) if (r[`${x}_isroot`] === false && r[`_${x}_rootwebpageid_value`]) rootOf.set(clean(r[`${x}_webpageid`]), clean(r[`_${x}_rootwebpageid_value`]));
    const root = (v: unknown) => rootOf.get(clean(v)) ?? clean(v);
    const pages: PortalPage[] = pageRows.filter((r) => !rootOf.has(clean(r[`${x}_webpageid`]))).map((r) => ({ id: clean(r[`${x}_webpageid`]), name: r[`${x}_name`] ?? '(no name)', url: r[`${x}_partialurl`] ?? '', parentId: r[`_${x}_parentpageid_value`] ? root(r[`_${x}_parentpageid_value`]) : undefined }));
    const rules: PageRule[] = ruleRows.map((r) => ({ id: clean(r[`${x}_webpageaccesscontrolruleid`]), name: r[`${x}_name`] ?? '(no name)', pageId: root(r[`_${x}_webpageid_value`]), right: rightOf(r[`${x}_right`], r[`${x}_right@OData.Community.Display.V1.FormattedValue`]), roleIds: [], rolesKnown: false }));
    await readRuleRoles(client, x, site, rules);
    return { pages: pages.sort((a, b) => a.name.localeCompare(b.name)), rules };
  },

  /** Web roles of a visitor who is not signed in. */
  anonymous: (sec: PagesSecurity): Visitor => ({ roleIds: implicitRoleIds(sec, false) }),
};

/** Fills the web roles of each rule: from the component content first (Power Pages), then from the relationship. */
async function readRuleRoles(client: DataverseClient, x: 'adx' | 'mspp', site: string, rules: PageRule[]): Promise<void> {
  if (!rules.length) return;
  const set = (rule: PageRule, ids: string[]) => { rule.roleIds = Array.from(new Set([...rule.roleIds, ...ids.map(clean)])); rule.rolesKnown = true; };
  if (x === 'mspp') {
    try {
      const type = await enhancedComponentType(client, 'Web Page Access Control Rule', 10);
      const byId = new Map(rules.map((r) => [r.id, r]));
      for (const row of await getAllAsMe<any>(client, `powerpagecomponents?$select=powerpagecomponentid,content&$filter=${encodeURIComponent(`_powerpagesiteid_value eq ${site} and powerpagecomponenttype eq ${type}`)}`, 5000)) {
        const v = pick(parseContent(row.content), 'webpageaccesscontrolrule_webrole');
        const rule = byId.get(clean(row.powerpagecomponentid));
        if (rule && Array.isArray(v)) set(rule, v.map((i) => (typeof i === 'object' && i ? (i as any).id ?? (i as any).powerpagecomponentid : i)));
      }
    } catch { /* fall through to the relationship */ }
  }
  const ruleSet = await MetadataService.entitySetName(client, `${x}_webpageaccesscontrolrule`);
  for (const rule of rules.filter((r) => !r.rolesKnown)) {
    const rows = await getAllAsMe<any>(client, `${ruleSet}(${rule.id})/${x}_webpageaccesscontrolrule_webrole?$select=${x}_webroleid`, 1000).catch(() => null);
    // An empty answer from the virtual mspp_ table is not proof that the rule has no roles.
    if (rows && (rows.length || x === 'adx')) set(rule, rows.map((r) => r[`${x}_webroleid`]));
  }
}
