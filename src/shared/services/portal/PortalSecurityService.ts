import type { DataverseClient } from '../../dataverse/DataverseClient';
import { normalizeGuid } from '../../utils/guid';
import { getAllAsMe } from '../security/SecurityRoleService';
import { PortalService, enhancedComponentType, type EditorModel } from './PortalService';

/**
 * Power Pages security: web roles and table permissions.
 *
 * Reads the three data models the same way:
 *   classic / standard   adx_ / mspp_  tables `webrole` and `entitypermission`
 *   enhanced             `powerpagecomponent` rows of type Web Role (11) and Table Permission (18), settings in the JSON `content`
 *
 * Web roles reach people through contacts (and through the contact's parent account). Everything is read as the signed-in user.
 */

const clean = (g: unknown) => String(g ?? '').replace(/[{}]/g, '').toLowerCase();
const ENHANCED_WEBROLE = 11;
const ENHANCED_PERMISSION = 18;

export type PermissionScope = 'Global' | 'Contact' | 'Account' | 'Parent' | 'Self';
const SCOPE_BY_VALUE: Record<number, PermissionScope> = { 756150000: 'Global', 756150001: 'Contact', 756150002: 'Account', 756150003: 'Parent', 756150004: 'Self' };
export const SCOPE_HELP: Record<PermissionScope, string> = {
  Global: 'All records of the table',
  Contact: 'Records related to the signed-in contact',
  Account: 'Records related to the contact’s account',
  Parent: 'Child records of a record the parent permission grants',
  Self: 'The signed-in contact’s own record',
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
  const m = /global|contact|account|parent|self/i.exec(s);
  return m ? ((m[0][0].toUpperCase() + m[0].slice(1).toLowerCase()) as PermissionScope) : 'Unknown';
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
    active, roleIds: [],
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

const NAMES = (model: 'adx' | 'mspp'): ModelNames => ({
  roleSet: `${model}_webroles`, permSet: `${model}_entitypermissions`,
  roleContactNav: `${model}_webrole_contact`, roleAccountNav: `${model}_webrole_account`,
});
const ENHANCED_CONTACT_NAV = 'powerpagecomponent_mspp_webrole_contact';
const ENHANCED_ACCOUNT_NAV = 'powerpagecomponent_mspp_webrole_account';

const contactOf = (x: any): PagesContact => ({ id: clean(x.contactid), name: x.fullname ?? x.emailaddress1 ?? '(no name)', email: x.emailaddress1 ?? undefined });

export const PortalSecurityService = {
  async load(client: DataverseClient, model: EditorModel, siteId: string, onProgress?: (msg: string) => void): Promise<PagesSecurity> {
    const site = normalizeGuid(siteId);
    onProgress?.('Reading web roles and table permissions…');
    let roles: WebRole[];
    let permissions: PagesPermission[];
    if (model === 'enhanced') {
      const [roleType, permType] = await Promise.all([enhancedComponentType(client, 'Web Role', ENHANCED_WEBROLE), enhancedComponentType(client, 'Table Permission', ENHANCED_PERMISSION)]);
      const rows = await getAllAsMe<any>(client, `powerpagecomponents?$select=powerpagecomponentid,name,content,statecode,powerpagecomponenttype&$filter=${encodeURIComponent(`_powerpagesiteid_value eq ${site} and (powerpagecomponenttype eq ${roleType} or powerpagecomponenttype eq ${permType})`)}`, 20_000);
      roles = rows.filter((r) => r.powerpagecomponenttype === roleType).map((r) => { const c = parseContent(r.content); return { id: clean(r.powerpagecomponentid), name: r.name ?? '(unnamed)', authenticated: truthy(pick(c, 'authenticatedusersrole')), anonymous: truthy(pick(c, 'anonymoususersrole')), description: pick(c, 'description') as string | undefined }; });
      permissions = rows.filter((r) => r.powerpagecomponenttype === permType).map((r) => mapPermission(r.powerpagecomponentid, r.name ?? '(unnamed)', parseContent(r.content), r.statecode === 0));
      onProgress?.('Reading which roles each permission is assigned to…');
      const byId = new Map(permissions.map((p) => [p.id, p]));
      await eachLimit(roles, 5, async (r) => {
        for (const x of await getAllAsMe<any>(client, `powerpagecomponents(${r.id})/powerpagecomponent_powerpagecomponent?$select=powerpagecomponentid`, 20_000).catch(() => [])) {
          const p = byId.get(clean(x.powerpagecomponentid));
          if (p && !p.roleIds.includes(r.id)) p.roleIds.push(r.id);
        }
      });
    } else {
      const n = NAMES(model);
      const siteFilter = `$filter=${encodeURIComponent(`_${model}_websiteid_value eq ${site}`)}`;
      const [roleRows, permRows] = await Promise.all([getAllAsMe<any>(client, `${n.roleSet}?${siteFilter}`, 20_000), getAllAsMe<any>(client, `${n.permSet}?${siteFilter}`, 50_000)]);
      roles = roleRows.map((r) => ({ id: clean(r[`${model}_webroleid`]), name: r[`${model}_name`] ?? '(unnamed)', authenticated: truthy(r[`${model}_authenticatedusersrole`]), anonymous: truthy(r[`${model}_anonymoususersrole`]), description: r[`${model}_description`] ?? undefined }));
      permissions = permRows.map((r) => mapPermission(r[`${model}_entitypermissionid`], r[`${model}_entityname`] ?? '(unnamed)', r, r.statecode !== 1));
      onProgress?.('Reading which roles each permission is assigned to…');
      const byId = new Map(permissions.map((p) => [p.id, p]));
      const link = `${model}_entitypermission_webrole`;
      await eachLimit(roles, 5, async (r) => {
        for (const x of await getAllAsMe<any>(client, `${n.roleSet}(${r.id})/${link}?$select=${model}_entitypermissionid`, 20_000).catch(() => [])) {
          const p = byId.get(clean(x[`${model}_entitypermissionid`]));
          if (p && !p.roleIds.includes(r.id)) p.roleIds.push(r.id);
        }
      });
    }
    roles.sort((a, b) => a.name.localeCompare(b.name));
    permissions.sort((a, b) => a.table.localeCompare(b.table) || a.name.localeCompare(b.name));
    return { model, siteId: clean(siteId), roles, permissions };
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
    const idCol = sec.model === 'enhanced' ? 'powerpagecomponentid' : `${sec.model}_webroleid`;
    const cNav = sec.model === 'enhanced' ? ENHANCED_CONTACT_NAV : NAMES(sec.model).roleContactNav;
    const aNav = sec.model === 'enhanced' ? ENHANCED_ACCOUNT_NAV : NAMES(sec.model).roleAccountNav;
    const id = normalizeGuid(contactId);
    const contact = await client.get<any>(`contacts(${id})?$select=_parentcustomerid_value`, { identity: 'authenticated' });
    const direct = (await getAllAsMe<any>(client, `contacts(${id})/${cNav}?$select=${idCol}`, 5000).catch(() => [])).map((x) => known.get(clean(x[idCol]))).filter((r): r is WebRole => !!r);
    const viaAccount: { account: string; role: WebRole }[] = [];
    const accId = contact._parentcustomerid_value;
    if (accId) {
      const accName = contact['_parentcustomerid_value@OData.Community.Display.V1.FormattedValue'] ?? 'account';
      for (const x of await getAllAsMe<any>(client, `accounts(${clean(accId)})/${aNav}?$select=${idCol}`, 5000).catch(() => [])) {
        const role = known.get(clean(x[idCol]));
        if (role) viaAccount.push({ account: accName, role });
      }
    }
    return { direct, viaAccount };
  },

  /** Contacts that hold a web role (directly). */
  async roleContacts(client: DataverseClient, sec: PagesSecurity, roleId: string, max = 2000): Promise<PagesContact[]> {
    const nav = sec.model === 'enhanced' ? `powerpagecomponents(${normalizeGuid(roleId)})/${ENHANCED_CONTACT_NAV}` : `${NAMES(sec.model).roleSet}(${normalizeGuid(roleId)})/${NAMES(sec.model).roleContactNav}`;
    const rows = await getAllAsMe<any>(client, `${nav}?$select=contactid,fullname,emailaddress1`, max);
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
    for (const s of sources) for (const w of await PortalService.websites(client, s.model)) out.push({ model: s.model, id: w.id, name: w.name, label: s.label });
    return out;
  },
};
