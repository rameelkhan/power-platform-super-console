import type { DataverseClient } from '../../dataverse/DataverseClient';
import { normalizeGuid } from '../../utils/guid';
import { getAllAsMe } from '../security/SecurityRoleService';
import { PortalService, enhancedComponentType, type EditorModel } from './PortalService';

/**
 * Power Pages security: web roles and table permissions.
 *
 * Reads the data models the same way (enhanced and standard are one `mspp_` model):
 *   classic portal       adx_webrole / adx_entitypermission
 *   Power Pages          mspp_webrole / mspp_entitypermission (standard AND enhanced: the flags are `mspp_authenticatedusersrole` / `mspp_anonymoususersrole`)
 *   fallback             `powerpagecomponent` rows (types 11 and 18), only when the mspp_ tables of an enhanced site can't be read
 *
 * Web roles reach people through contacts (and through the contact's parent account). Everything is read as the signed-in user.
 */

const clean = (g: unknown) => String(g ?? '').replace(/[{}]/g, '').toLowerCase();
const ENHANCED_WEBROLE = 11;
const ENHANCED_PERMISSION = 18;

export type PermissionScope = 'Global' | 'Contact' | 'Account' | 'Parent' | 'Self' | 'Custom';
const SCOPE_BY_VALUE: Record<number, PermissionScope> = { 756150000: 'Global', 756150001: 'Contact', 756150002: 'Account', 756150003: 'Parent', 756150004: 'Self', 756150005: 'Custom' };
export const SCOPE_HELP: Record<PermissionScope, string> = {
  Global: 'All records of the table',
  Contact: 'Records related to the signed-in contact',
  Account: 'Records related to the contact’s account',
  Parent: 'Child records of a record the parent permission grants',
  Self: 'The signed-in contact’s own record',
  Custom: 'Records selected by the permission’s FetchXML filter',
};

export const PAGE_VERBS = ['create', 'read', 'write', 'delete', 'append', 'appendTo'] as const;
export type PageVerb = (typeof PAGE_VERBS)[number];
export const PAGE_VERB_LABEL: Record<PageVerb, string> = { create: 'Create', read: 'Read', write: 'Write', delete: 'Delete', append: 'Append', appendTo: 'Append To' };

export interface WebRole { id: string; name: string; authenticated: boolean; anonymous: boolean; description?: string }

export interface PagesPermission {
  id: string;
  name: string;
  table: string;
  scope: PermissionScope | 'Unknown';
  verbs: Record<PageVerb, boolean>;
  /** How records are related to the signed-in contact / account / parent permission (the "logic" of the permission). */
  contactRelationship?: string;
  accountRelationship?: string;
  parentRelationship?: string;
  parentPermissionId?: string;
  active: boolean;
  /** Web role ids the permission is assigned to. */
  roleIds: string[];
}

export interface PagesSecurity {
  model: EditorModel;
  /** `tables` = read from `<prefix>_webrole` etc.; `components` = fallback through `powerpagecomponent`. */
  source?: 'tables' | 'components';
  siteId: string;
  roles: WebRole[];
  permissions: PagesPermission[];
}

export interface PagesContact { id: string; name: string; email?: string }

// ---------------- pure mapping ----------------

/** First value found under `key`, `adx_key` or `mspp_key` (the enhanced JSON keeps either spelling). */
export function pick(o: Record<string, any> | undefined, key: string): unknown {
  if (!o) return undefined;
  for (const k of [key, `mspp_${key}`, `adx_${key}`]) if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
  const lower = Object.keys(o).find((k) => k.toLowerCase().replace(/^(adx_|mspp_)/, '') === key.toLowerCase());
  return lower ? o[lower] : undefined;
}

const truthy = (v: unknown) => v === true || v === 1 || v === '1' || /^true$/i.test(String(v));

export function parseScope(v: unknown): PermissionScope | 'Unknown' {
  if (typeof v === 'number') return SCOPE_BY_VALUE[v] ?? 'Unknown';
  const s = String(v ?? '').trim();
  if (/^\d+$/.test(s)) return SCOPE_BY_VALUE[Number(s)] ?? 'Unknown';
  const m = /global|contact|account|parent|self|custom/i.exec(s);
  return m ? ((m[0][0].toUpperCase() + m[0].slice(1).toLowerCase()) as PermissionScope) : 'Unknown';
}

/** Web role ids a permission's content lists (`adx_entitypermission_webrole` / `mspp_entitypermission_webrole`): where Power Pages sites keep the links. */
export function contentRoleIds(o: Record<string, any> | undefined): string[] {
  const v = pick(o, 'entitypermission_webrole');
  const list = Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',') : [];
  return Array.from(new Set(list.map((x) => clean(typeof x === 'object' && x ? (x as any).id ?? (x as any).powerpagecomponentid : x)).filter(Boolean)));
}

/** A permission from a flat record (classic tables, or the parsed enhanced JSON). Pure. */
export function mapPermission(id: string, name: string, o: Record<string, any>, active = true): PagesPermission {
  const parent = pick(o, 'parententitypermission') ?? o['_adx_parententitypermission_value'] ?? o['_mspp_parententitypermission_value'];
  const rel = (k: string) => { const v = pick(o, k); return v ? String(v) : undefined; };
  return {
    id: clean(id), name, table: String(pick(o, 'entitylogicalname') ?? '').toLowerCase(), scope: parseScope(pick(o, 'scope')),
    verbs: { create: truthy(pick(o, 'create')), read: truthy(pick(o, 'read')), write: truthy(pick(o, 'write')), delete: truthy(pick(o, 'delete')), append: truthy(pick(o, 'append')), appendTo: truthy(pick(o, 'appendto')) },
    contactRelationship: rel('contactrelationship'), accountRelationship: rel('accountrelationship'), parentRelationship: rel('parentrelationship'),
    parentPermissionId: parent ? clean(typeof parent === 'object' ? (parent as any).id ?? (parent as any).powerpagecomponentid : parent) : undefined,
    active, roleIds: contentRoleIds(o),
  };
}

export function parseContent(content: unknown): Record<string, any> {
  if (typeof content !== 'string' || !content.trim()) return {};
  try { const v = JSON.parse(content); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

/** One short line describing how a permission reaches its records ("Contact · via parentcustomerid"). Pure. */
export function describeLogic(p: PagesPermission, all?: Map<string, PagesPermission>): string {
  const parts: string[] = [p.scope];
  if (p.scope === 'Contact' && p.contactRelationship) parts.push(`relationship ${p.contactRelationship}`);
  if (p.scope === 'Account' && p.accountRelationship) parts.push(`relationship ${p.accountRelationship}`);
  if (p.scope === 'Parent') {
    const parent = p.parentPermissionId ? all?.get(p.parentPermissionId) : undefined;
    if (parent || p.parentPermissionId) parts.push(`child of “${parent?.name ?? p.parentPermissionId}”`);
    if (p.parentRelationship) parts.push(`relationship ${p.parentRelationship}`);
  }
  return parts.join(' · ');
}

export const verbList = (p: PagesPermission) => PAGE_VERBS.filter((v) => p.verbs[v]).map((v) => PAGE_VERB_LABEL[v]);

/** Permissions of one table with the roles that carry them. Pure. */
export function permissionsForTable(sec: PagesSecurity, table: string): { permission: PagesPermission; roles: WebRole[] }[] {
  const t = table.trim().toLowerCase();
  const roles = new Map(sec.roles.map((r) => [r.id, r]));
  return sec.permissions.filter((p) => p.table === t).map((p) => ({ permission: p, roles: p.roleIds.map((id) => roles.get(id)).filter((r): r is WebRole => !!r) }))
    .sort((a, b) => a.permission.name.localeCompare(b.permission.name));
}

/** Permissions assigned to the given web roles, each with the roles that give it. Pure. */
export function permissionsForRoles(sec: PagesSecurity, roleIds: string[]): { permission: PagesPermission; via: WebRole[] }[] {
  const want = new Set(roleIds);
  const roles = new Map(sec.roles.map((r) => [r.id, r]));
  return sec.permissions.filter((p) => p.roleIds.some((id) => want.has(id)))
    .map((p) => ({ permission: p, via: p.roleIds.filter((id) => want.has(id)).map((id) => roles.get(id)!).filter(Boolean) }))
    .sort((a, b) => a.permission.table.localeCompare(b.permission.table) || a.permission.name.localeCompare(b.permission.name));
}

/** Roles every signed-in visitor (or every anonymous one) gets without being assigned. */
export const implicitRoleIds = (sec: PagesSecurity, signedIn = true) => sec.roles.filter((r) => (signedIn ? r.authenticated : r.anonymous)).map((r) => r.id);

// ---------------- service ----------------

async function eachLimit<T>(items: T[], limit: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

interface ModelNames {
  roleSet: string; permSet: string;
  roleContactNav: string; roleAccountNav: string;
}

const NAMES = (model: TablePrefix): ModelNames => ({
  roleSet: `${model}_webroles`, permSet: `${model}_entitypermissions`,
  roleContactNav: `${model}_webrole_contact`, roleAccountNav: `${model}_webrole_account`,
});
const ENHANCED_CONTACT_NAV = 'powerpagecomponent_mspp_webrole_contact';
const ENHANCED_ACCOUNT_NAV = 'powerpagecomponent_mspp_webrole_account';

const contactOf = (x: any): PagesContact => ({ id: clean(x.contactid), name: x.fullname ?? x.emailaddress1 ?? '(no name)', email: x.emailaddress1 ?? undefined });

type TablePrefix = 'adx' | 'mspp';

/** Reads `<prefix>_webrole` and `<prefix>_entitypermission`: the flags come straight from `<prefix>_authenticatedusersrole` / `<prefix>_anonymoususersrole`. */
async function loadFromTables(client: DataverseClient, prefix: TablePrefix, site: string, onProgress?: (msg: string) => void): Promise<{ roles: WebRole[]; permissions: PagesPermission[] }> {
  const n = NAMES(prefix);
  const siteFilter = `$filter=${encodeURIComponent(`_${prefix}_websiteid_value eq ${site}`)}`;
  const roleFilter = `$filter=${encodeURIComponent(`_${prefix}_websiteid_value eq ${site} and statecode eq 0`)}`;
  const [roleRows, permRows] = await Promise.all([getAllAsMe<any>(client, `${n.roleSet}?${roleFilter}`, 20_000), getAllAsMe<any>(client, `${n.permSet}?${siteFilter}`, 50_000)]);
  const roles: WebRole[] = roleRows.map((r) => ({ id: clean(r[`${prefix}_webroleid`]), name: r[`${prefix}_name`] ?? '(unnamed)', authenticated: truthy(r[`${prefix}_authenticatedusersrole`]), anonymous: truthy(r[`${prefix}_anonymoususersrole`]), description: r[`${prefix}_description`] ?? undefined }));
  const permissions = permRows.map((r) => mapPermission(r[`${prefix}_entitypermissionid`], r[`${prefix}_entityname`] ?? '(unnamed)', r, r.statecode !== 1));
  onProgress?.('Reading which roles each permission is assigned to…');
  const byId = new Map(permissions.map((p) => [p.id, p]));
  // Power Pages sites keep the permission -> role links inside the permission's own content; read them from there.
  if (prefix === 'mspp') {
    try {
      const permType = await enhancedComponentType(client, 'Table Permission', ENHANCED_PERMISSION);
      for (const row of await getAllAsMe<any>(client, `powerpagecomponents?$select=powerpagecomponentid,content&$filter=${encodeURIComponent(`_powerpagesiteid_value eq ${site} and powerpagecomponenttype eq ${permType}`)}`, 50_000)) {
        const p = byId.get(clean(row.powerpagecomponentid));
        if (p) for (const id of contentRoleIds(parseContent(row.content))) if (!p.roleIds.includes(id)) p.roleIds.push(id);
      }
    } catch { /* the component table can't be read: use the relationship below */ }
  }
  // Also the many-to-many relationship (classic portals keep the links there).
  if (prefix === 'adx' || !permissions.some((p) => p.roleIds.length)) {
    const link = `${prefix}_entitypermission_webrole`;
    await eachLimit(roles, 5, async (r) => {
      for (const x of await getAllAsMe<any>(client, `${n.roleSet}(${r.id})/${link}?$select=${prefix}_entitypermissionid`, 20_000).catch(() => [])) {
        const p = byId.get(clean(x[`${prefix}_entitypermissionid`]));
        if (p && !p.roleIds.includes(r.id)) p.roleIds.push(r.id);
      }
    });
  }
  // mspp_ tables are virtual over powerpagecomponent: when their N:N can't be navigated either, read the same links from the component side (same ids).
  if (prefix === 'mspp' && permissions.length && !permissions.some((p) => p.roleIds.length)) {
    await eachLimit(roles, 5, async (r) => {
      for (const x of await getAllAsMe<any>(client, `powerpagecomponents(${r.id})/powerpagecomponent_powerpagecomponent?$select=powerpagecomponentid`, 20_000).catch(() => [])) {
        const p = byId.get(clean(x.powerpagecomponentid));
        if (p && !p.roleIds.includes(r.id)) p.roleIds.push(r.id);
      }
    });
  }
  const known = new Set(roles.map((r) => r.id));
  for (const p of permissions) p.roleIds = p.roleIds.filter((id) => known.has(id));
  return { roles, permissions };
}

/** Last resort for an enhanced-model site whose `mspp_` tables can't be read: the same records through `powerpagecomponent`. */
async function loadFromComponents(client: DataverseClient, site: string, onProgress?: (msg: string) => void): Promise<{ roles: WebRole[]; permissions: PagesPermission[] }> {
  const [roleType, permType] = await Promise.all([enhancedComponentType(client, 'Web Role', ENHANCED_WEBROLE), enhancedComponentType(client, 'Table Permission', ENHANCED_PERMISSION)]);
  const rows = await getAllAsMe<any>(client, `powerpagecomponents?$select=powerpagecomponentid,name,content,statecode,powerpagecomponenttype&$filter=${encodeURIComponent(`_powerpagesiteid_value eq ${site} and (powerpagecomponenttype eq ${roleType} or powerpagecomponenttype eq ${permType})`)}`, 20_000);
  const roles: WebRole[] = rows.filter((r) => r.powerpagecomponenttype === roleType && r.statecode === 0).map((r) => { const c = parseContent(r.content); return { id: clean(r.powerpagecomponentid), name: r.name ?? '(unnamed)', authenticated: truthy(pick(c, 'authenticatedusersrole')), anonymous: truthy(pick(c, 'anonymoususersrole')), description: pick(c, 'description') as string | undefined }; });
  const permissions = rows.filter((r) => r.powerpagecomponenttype === permType).map((r) => mapPermission(r.powerpagecomponentid, r.name ?? '(unnamed)', parseContent(r.content), r.statecode === 0));
  onProgress?.('Reading which roles each permission is assigned to…');
  const byId = new Map(permissions.map((p) => [p.id, p]));
  if (!permissions.some((p) => p.roleIds.length)) await eachLimit(roles, 5, async (r) => {
    for (const x of await getAllAsMe<any>(client, `powerpagecomponents(${r.id})/powerpagecomponent_powerpagecomponent?$select=powerpagecomponentid`, 20_000).catch(() => [])) {
      const p = byId.get(clean(x.powerpagecomponentid));
      if (p && !p.roleIds.includes(r.id)) p.roleIds.push(r.id);
    }
  });
  const known = new Set(roles.map((r) => r.id));
  for (const p of permissions) p.roleIds = p.roleIds.filter((id) => known.has(id));
  return { roles, permissions };
}

interface RoleLink { nav: string; idCol: string; roleSet: string }

/**
 * Ways to reach contacts / accounts from a web role, best first. The mspp_ tables are virtual and cannot own a relationship to
 * contact, so Power Pages sites use the powerpagecomponent relationship; classic portals use adx_webrole_contact.
 */
function roleLinks(sec: PagesSecurity, kind: 'contact' | 'account'): RoleLink[] {
  const comp: RoleLink = { nav: kind === 'contact' ? ENHANCED_CONTACT_NAV : ENHANCED_ACCOUNT_NAV, idCol: 'powerpagecomponentid', roleSet: 'powerpagecomponents' };
  if (sec.model === 'adx') { const n = NAMES('adx'); return [{ nav: kind === 'contact' ? n.roleContactNav : n.roleAccountNav, idCol: 'adx_webroleid', roleSet: n.roleSet }]; }
  const n = NAMES('mspp');
  const tbl: RoleLink = { nav: kind === 'contact' ? n.roleContactNav : n.roleAccountNav, idCol: 'mspp_webroleid', roleSet: n.roleSet };
  return [comp, tbl];
}

/** Runs the attempts in order; returns the first non-empty result, else the first empty one, else rethrows the last error. */
async function firstWorking<T>(attempts: (() => Promise<T[]>)[]): Promise<T[]> {
  let empty: T[] | undefined;
  let err: unknown;
  for (const a of attempts) {
    try { const r = await a(); if (r.length) return r; empty ??= r; } catch (e) { err = e; }
  }
  if (empty) return empty;
  throw err;
}

export const PortalSecurityService = {
  /**
   * The enhanced model and the standard model are one data model here: every Power Pages component is an `mspp_` record,
   * so both are read from `mspp_webrole` / `mspp_entitypermission` (classic portals from `adx_`).
   */
  async load(client: DataverseClient, model: EditorModel, siteId: string, onProgress?: (msg: string) => void): Promise<PagesSecurity> {
    const site = normalizeGuid(siteId);
    onProgress?.('Reading web roles and table permissions…');
    let roles: WebRole[];
    let permissions: PagesPermission[];
    let source: 'tables' | 'components' = 'tables';
    if (model === 'adx') {
      ({ roles, permissions } = await loadFromTables(client, 'adx', site, onProgress));
    } else {
      let got: { roles: WebRole[]; permissions: PagesPermission[] } | undefined;
      let tableError: unknown;
      try { got = await loadFromTables(client, 'mspp', site, onProgress); } catch (e) { tableError = e; }
      if (!got || (!got.roles.length && !got.permissions.length)) {
        try { got = await loadFromComponents(client, site, onProgress); } catch (e) { throw tableError ?? e; }
        source = 'components';
      }
      ({ roles, permissions } = got);
    }
    roles.sort((a, b) => a.name.localeCompare(b.name));
    permissions.sort((a, b) => a.table.localeCompare(b.table) || a.name.localeCompare(b.name));
    return { model, source, siteId: clean(siteId), roles, permissions };
  },

  /** Tables of this environment that have at least one table permission. */
  tablesWithPermissions: (sec: PagesSecurity) => Array.from(new Set(sec.permissions.map((p) => p.table).filter(Boolean))).sort(),

  async searchContacts(client: DataverseClient, term: string): Promise<PagesContact[]> {
    const t = term.trim().replace(/'/g, "''");
    const f = t ? `&$filter=${encodeURIComponent(`contains(fullname,'${t}') or contains(emailaddress1,'${t}')`)}` : '';
    const r = await client.get<{ value: any[] }>(`contacts?$select=contactid,fullname,emailaddress1&$orderby=fullname asc&$top=25${f}`, { identity: 'authenticated' });
    return (r.value ?? []).map(contactOf);
  },

  /** Web roles a contact holds: its own, and those of its parent account. Roles of other sites are dropped. */
  async contactRoles(client: DataverseClient, sec: PagesSecurity, contactId: string): Promise<{ direct: WebRole[]; viaAccount: { account: string; role: WebRole }[] }> {
    const known = new Map(sec.roles.map((r) => [r.id, r]));
    const id = normalizeGuid(contactId);
    const contact = await client.get<any>(`contacts(${id})?$select=_parentcustomerid_value`, { identity: 'authenticated' });
    const readRoles = (owner: string, kind: 'contact' | 'account') =>
      firstWorking(roleLinks(sec, kind).map((l) => async () => (await getAllAsMe<any>(client, `${owner}/${l.nav}?$select=${l.idCol}`, 5000)).map((x) => known.get(clean(x[l.idCol]))).filter((r): r is WebRole => !!r)));
    const direct = await readRoles(`contacts(${id})`, 'contact');
    const viaAccount: { account: string; role: WebRole }[] = [];
    const accId = contact._parentcustomerid_value;
    if (accId) {
      const accName = contact['_parentcustomerid_value@OData.Community.Display.V1.FormattedValue'] ?? 'account';
      for (const role of await readRoles(`accounts(${clean(accId)})`, 'account')) viaAccount.push({ account: accName, role });
    }
    return { direct, viaAccount };
  },

  /** Contacts that hold a web role (directly). */
  async roleContacts(client: DataverseClient, sec: PagesSecurity, roleId: string, max = 2000): Promise<PagesContact[]> {
    const rid = normalizeGuid(roleId);
    const rows = await firstWorking(roleLinks(sec, 'contact').map((l) => () => getAllAsMe<any>(client, `${l.roleSet}(${rid})/${l.nav}?$select=contactid,fullname,emailaddress1`, max)));
    return rows.map(contactOf).sort((a, b) => a.name.localeCompare(b.name));
  },

  /** Every contact with the web roles it holds directly (reads the contacts of each role). */
  async contactsByRole(client: DataverseClient, sec: PagesSecurity, onProgress?: (msg: string) => void): Promise<{ contact: PagesContact; roles: WebRole[] }[]> {
    const map = new Map<string, { contact: PagesContact; roles: WebRole[] }>();
    let done = 0;
    await eachLimit(sec.roles, 4, async (r) => {
      for (const c of await PortalSecurityService.roleContacts(client, sec, r.id, 20_000).catch(() => [])) {
        const e = map.get(c.id) ?? { contact: c, roles: [] };
        e.roles.push(r);
        map.set(c.id, e);
      }
      onProgress?.(`Read the contacts of ${++done} of ${sec.roles.length} web role(s)…`);
    });
    return Array.from(map.values()).map((e) => ({ ...e, roles: e.roles.sort((a, b) => a.name.localeCompare(b.name)) })).sort((a, b) => a.contact.name.localeCompare(b.contact.name));
  },

  /** The data models and sites available (for the site picker). */
  async sites(client: DataverseClient) {
    const sources = await PortalService.detectModels(client);
    const out: { model: EditorModel; id: string; name: string; label: string }[] = [];
    const seen = new Set<string>();
    // The enhanced and standard models are one mspp_ model: list a site once (the mspp_ entry wins, it carries the same site id).
    const ordered = [...sources].sort((a, b) => (a.model === 'enhanced' ? 1 : 0) - (b.model === 'enhanced' ? 1 : 0));
    const found = await Promise.all(ordered.map((s) => PortalService.websites(client, s.model).catch(() => [])));
    for (const [i, s] of ordered.entries()) {
      for (const w of found[i]) {
        if (seen.has(w.id)) continue;
        seen.add(w.id);
        out.push({ model: s.model, id: w.id, name: w.name, label: s.model === 'adx' ? s.label : 'Power Pages (mspp_)' });
      }
    }
    return out;
  },
};
