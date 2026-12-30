import type { DataverseClient } from '../../dataverse/DataverseClient';
import { odataString } from '../../dataverse/DataverseClient';
import { normalizeGuid } from '../../utils/guid';
import { MetadataService } from '../MetadataService';
import { UserService } from '../UserService';
import { mapLimit } from '../../utils/parallel';

/**
 * Security-role services shared by the role tools:
 *  - assigning / cloning roles to users and teams
 *  - which privileges a role grants (per table)
 *  - which roles grant privileges on a table
 *
 * Every request is made as the authenticated user (never an impersonated one): security administration must
 * not be silently performed on behalf of somebody else.
 */

const AS_ME = { identity: 'authenticated' as const };
const clean = (g: string | undefined | null) => (g ?? '').replace(/[{}]/g, '').toLowerCase();
const chunk = <T,>(a: T[], n: number) => { const o: T[][] = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
const BU_ANNOTATION = '_businessunitid_value@OData.Community.Display.V1.FormattedValue';

/** Follow @odata.nextLink as the authenticated user (client.getAll cannot force the identity). */
export async function getAllAsMe<T>(client: DataverseClient, path: string, maxRecords = 50_000): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined = path;
  while (next && out.length < maxRecords) {
    const r: { data: { value?: T[]; '@odata.nextLink'?: string } } = await client.request<{ value?: T[]; '@odata.nextLink'?: string }>({ method: 'GET', path: next, identity: 'authenticated', headers: { Prefer: 'odata.include-annotations="*",odata.maxpagesize=5000' } });
    out.push(...(r.data.value ?? []));
    next = r.data['@odata.nextLink'];
  }
  return out;
}

// ---------------- types ----------------

export type PrincipalKind = 'user' | 'team';

export interface Principal {
  kind: PrincipalKind;
  id: string;
  name: string;
  detail?: string;
  businessUnitId?: string;
  businessUnitName?: string;
  disabled?: boolean;
  teamType?: number;
}

export interface RoleInfo {
  roleid: string;
  name: string;
  businessUnitId: string;
  businessUnitName?: string;
  /** Root role (the role this business-unit copy was made from). Equals roleid for a root role. */
  rootId: string;
  managed: boolean;
  /** Where the principal got the role from (only set by principalRoles). */
  via?: 'direct';
}

const ROLE_SELECT = 'roleid,name,_businessunitid_value,_parentrootroleid_value,ismanaged';

export function mapRole(r: Record<string, any>): RoleInfo {
  const id = clean(r.roleid);
  return {
    roleid: id,
    name: r.name ?? '(unnamed)',
    businessUnitId: clean(r._businessunitid_value),
    businessUnitName: r[BU_ANNOTATION],
    rootId: clean(r._parentrootroleid_value) || id,
    managed: !!r.ismanaged,
  };
}

export const TEAM_TYPES: Record<number, string> = { 0: 'Owner', 1: 'Access', 2: 'Entra security group', 3: 'Entra Microsoft 365 group' };
/** Only these team types can hold security roles. */
export const ROLE_CAPABLE_TEAM_TYPES = [0, 2, 3];

// ---------------- privileges (pure) ----------------

export const PRIV_VERBS = ['Create', 'Read', 'Write', 'Delete', 'Append', 'AppendTo', 'Assign', 'Share'] as const;
export type PrivVerb = (typeof PRIV_VERBS)[number];
export const VERB_LABEL: Record<PrivVerb, string> = { Create: 'Create', Read: 'Read', Write: 'Write', Delete: 'Delete', Append: 'Append', AppendTo: 'Append To', Assign: 'Assign', Share: 'Share' };

export type Depth = 'None' | 'Basic' | 'Local' | 'Deep' | 'Global';
export const DEPTH_LABEL: Record<Depth, string> = { None: 'None', Basic: 'User', Local: 'Business Unit', Deep: 'Parent: Child BU', Global: 'Organization' };
export const DEPTH_SHORT: Record<Depth, string> = { None: '—', Basic: 'User', Local: 'BU', Deep: 'P:C BU', Global: 'Org' };
const DEPTH_RANK: Record<Depth, number> = { None: 0, Basic: 1, Local: 2, Deep: 3, Global: 4 };

/** Accepts the Web API enum name, the numeric enum (0-3) or a privilege depth mask (1/2/4/8). */
export function normalizeDepth(v: unknown): Depth {
  if (typeof v === 'string') {
    if (/^(basic|user)$/i.test(v)) return 'Basic';
    if (/^(local|business ?unit)$/i.test(v)) return 'Local';
    if (/^(deep|parent.*)$/i.test(v)) return 'Deep';
    if (/^(global|organi[sz]ation)$/i.test(v)) return 'Global';
    if (/^\d+$/.test(v)) return normalizeDepth(Number(v));
    return 'None';
  }
  if (typeof v === 'number') {
    if (v >= 8) return 'Global';
    if (v >= 4) return 'Deep';
    if (v >= 2) return 'Local';
    if (v >= 1) return 'Basic';
  }
  return 'None';
}

export function maxDepth(a: Depth, b: Depth): Depth {
  return DEPTH_RANK[a] >= DEPTH_RANK[b] ? a : b;
}

const VERBS_LONGEST_FIRST = [...PRIV_VERBS].sort((a, b) => b.length - a.length);

/** `prvAppendToaccount` → { verb: 'AppendTo', table: 'account' }; null when the privilege is not a table privilege. */
export function parsePrivilegeName(name: string, tables: ReadonlySet<string>): { verb: PrivVerb; table: string } | null {
  const m = /^prv(.+)$/i.exec(name);
  if (!m) return null;
  const rest = m[1];
  for (const verb of VERBS_LONGEST_FIRST) {
    if (rest.toLowerCase().startsWith(verb.toLowerCase())) {
      const table = rest.slice(verb.length).toLowerCase();
      if (tables.has(table)) return { verb, table };
    }
  }
  return null;
}

export interface RolePrivilege { privilegeId: string; name: string; depth: Depth }

export type TablePermission = Partial<Record<PrivVerb, Depth>>;

export interface RoleTableRow { table: string; displayName: string; custom: boolean; perms: TablePermission }

export interface RoleMatrix {
  role: RoleInfo;
  tables: RoleTableRow[];
  /** Privileges that do not belong to a table (miscellaneous / system privileges). */
  others: RolePrivilege[];
  totalPrivileges: number;
}

/** Group a role's privileges by table. Pure. */
export function groupRolePrivileges(role: RoleInfo, privileges: RolePrivilege[], tables: { logicalName: string; displayName: string; custom: boolean }[]): RoleMatrix {
  const known = new Map(tables.map((t) => [t.logicalName.toLowerCase(), t]));
  const byTable = new Map<string, RoleTableRow>();
  const others: RolePrivilege[] = [];
  const names = new Set(known.keys());
  for (const p of privileges) {
    const parsed = parsePrivilegeName(p.name, names);
    if (!parsed) { others.push(p); continue; }
    const t = known.get(parsed.table)!;
    const row = byTable.get(parsed.table) ?? { table: t.logicalName, displayName: t.displayName, custom: t.custom, perms: {} };
    row.perms[parsed.verb] = maxDepth(row.perms[parsed.verb] ?? 'None', p.depth);
    byTable.set(parsed.table, row);
  }
  return {
    role,
    tables: Array.from(byTable.values()).sort((a, b) => a.table.localeCompare(b.table)),
    others: others.sort((a, b) => a.name.localeCompare(b.name)),
    totalPrivileges: privileges.length,
  };
}

export interface TableRoleRow { role: RoleInfo; perms: TablePermission }

/** Group role-privilege rows of one table into one row per role. Pure. */
export function groupTablePermissions(table: string, rows: { roleId: string; privilegeName: string; depth: Depth }[], roles: Map<string, RoleInfo>): TableRoleRow[] {
  const names = new Set([table.toLowerCase()]);
  const byRole = new Map<string, TableRoleRow>();
  for (const r of rows) {
    const parsed = parsePrivilegeName(r.privilegeName, names);
    const role = roles.get(clean(r.roleId));
    if (!parsed || !role) continue;
    const row = byRole.get(role.roleid) ?? { role, perms: {} };
    row.perms[parsed.verb] = maxDepth(row.perms[parsed.verb] ?? 'None', r.depth);
    byRole.set(role.roleid, row);
  }
  return Array.from(byRole.values()).sort((a, b) => a.role.name.localeCompare(b.role.name) || (a.role.businessUnitName ?? '').localeCompare(b.role.businessUnitName ?? ''));
}

// ---------------- assignment planning (pure) ----------------

export type PlanAction = 'add' | 'has' | 'remove' | 'unmapped';

export interface PlanItem {
  target: Principal;
  /** The role as it will be associated (a copy in the target's business unit). */
  role: RoleInfo;
  action: PlanAction;
  reason?: string;
}

export interface AssignmentPlan {
  items: PlanItem[];
  counts: Record<PlanAction, number>;
}

export function countPlan(items: PlanItem[]): AssignmentPlan['counts'] {
  const counts: AssignmentPlan['counts'] = { add: 0, has: 0, remove: 0, unmapped: 0 };
  for (const i of items) counts[i.action]++;
  return { ...counts };
}

/**
 * Decide what to do for one target. `resolve` maps a role to its copy in the target's business unit (or undefined).
 * Matching is done on the root role, because every business unit holds its own copy of each role.
 */
export function planForTarget(target: Principal, wanted: RoleInfo[], existing: RoleInfo[], resolve: (role: RoleInfo) => RoleInfo | undefined, replace: boolean): PlanItem[] {
  const out: PlanItem[] = [];
  const have = new Map(existing.map((r) => [r.rootId, r]));
  const keep = new Set<string>();
  for (const w of wanted) {
    const mapped = resolve(w);
    if (!mapped) {
      out.push({ target, role: w, action: 'unmapped', reason: `No “${w.name}” role exists in the target's business unit${target.businessUnitName ? ` (${target.businessUnitName})` : ''}.` });
      continue;
    }
    keep.add(mapped.rootId);
    if (have.has(mapped.rootId)) out.push({ target, role: have.get(mapped.rootId)!, action: 'has', reason: 'Already assigned.' });
    else out.push({ target, role: mapped, action: 'add' });
  }
  if (replace) {
    for (const r of existing) if (!keep.has(r.rootId)) out.push({ target, role: r, action: 'remove', reason: 'Not in the source set (replace mode).' });
  }
  return out;
}

export interface ApplyOutcome { item: PlanItem; ok: boolean; error?: string }

const DUPLICATE = /0x80040237|duplicate|already exists|cannot insert/i;

// ---------------- service ----------------

export const SecurityRoleService = {
  async searchUsers(client: DataverseClient, term: string): Promise<Principal[]> {
    const page = await UserService.search(client, term, 'active', 25);
    return page.users.map((u) => ({
      kind: 'user' as const, id: u.systemuserid, name: u.fullname, detail: u.internalemailaddress ?? u.domainname ?? undefined,
      businessUnitId: clean(u.businessUnitId), businessUnitName: u.businessUnitName ?? undefined, disabled: u.isdisabled,
    }));
  },

  async searchTeams(client: DataverseClient, term: string): Promise<Principal[]> {
    const t = term.trim();
    const parts = [`(${ROLE_CAPABLE_TEAM_TYPES.map((x) => `teamtype eq ${x}`).join(' or ')})`];
    if (t) parts.push(`contains(name,${odataString(t)})`);
    const r = await client.get<{ value: any[] }>(`teams?$select=teamid,name,teamtype,description,_businessunitid_value&$filter=${encodeURIComponent(parts.join(' and '))}&$orderby=name asc&$top=25`, AS_ME);
    return (r.value ?? []).map((x) => ({
      kind: 'team' as const, id: clean(x.teamid), name: x.name, detail: TEAM_TYPES[x.teamtype as number] ?? undefined,
      businessUnitId: clean(x._businessunitid_value), businessUnitName: x[BU_ANNOTATION], teamType: x.teamtype,
    }));
  },

  search(client: DataverseClient, kind: PrincipalKind, term: string): Promise<Principal[]> {
    return kind === 'user' ? SecurityRoleService.searchUsers(client, term) : SecurityRoleService.searchTeams(client, term);
  },

  /** Roles assigned directly to a user or team (roles a user inherits through teams are not included). */
  async principalRoles(client: DataverseClient, p: Pick<Principal, 'kind' | 'id'>): Promise<RoleInfo[]> {
    const nav = p.kind === 'user' ? `systemusers(${normalizeGuid(p.id)})/systemuserroles_association` : `teams(${normalizeGuid(p.id)})/teamroles_association`;
    const rows = await getAllAsMe<any>(client, `${nav}?$select=${ROLE_SELECT}&$orderby=name`, 2000);
    return rows.map(mapRole);
  },

  /** Find security roles by name. Managed roles are included. */
  async searchRoles(client: DataverseClient, term: string): Promise<RoleInfo[]> {
    const t = term.trim();
    const filter = t ? `&$filter=${encodeURIComponent(`contains(name,${odataString(t)})`)}` : '';
    const r = await client.get<{ value: any[] }>(`roles?$select=${ROLE_SELECT}${filter}&$orderby=name asc&$top=100`, AS_ME);
    return (r.value ?? []).map(mapRole);
  },

  async getRole(client: DataverseClient, roleId: string): Promise<RoleInfo> {
    return mapRole(await client.get<any>(`roles(${normalizeGuid(roleId)})?$select=${ROLE_SELECT}`, AS_ME));
  },

  /** The copy of `role` that lives in `businessUnitId`. */
  async roleInBusinessUnit(client: DataverseClient, role: RoleInfo, businessUnitId: string): Promise<RoleInfo | undefined> {
    const bu = clean(businessUnitId);
    if (!bu || role.businessUnitId === bu) return role;
    const f = `_businessunitid_value eq ${bu} and (_parentrootroleid_value eq ${role.rootId} or roleid eq ${role.rootId})`;
    const r = await client.get<{ value: any[] }>(`roles?$select=${ROLE_SELECT}&$filter=${encodeURIComponent(f)}&$top=1`, AS_ME);
    return r.value?.[0] ? mapRole(r.value[0]) : undefined;
  },

  /**
   * Build the plan for assigning `wanted` roles to each target. Nothing is written.
   * `replace` also removes roles the target has that are not in `wanted`.
   */
  async plan(client: DataverseClient, targets: Principal[], wanted: RoleInfo[], replace: boolean, onProgress?: (msg: string) => void): Promise<AssignmentPlan> {
    const cache = new Map<string, RoleInfo | undefined>();
    const items: PlanItem[] = [];
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      onProgress?.(`Reading roles of ${target.name} (${i + 1}/${targets.length})…`);
      const existing = await SecurityRoleService.principalRoles(client, target);
      const resolved = new Map<string, RoleInfo | undefined>();
      for (const w of wanted) {
        const key = `${w.rootId}|${target.businessUnitId ?? ''}`;
        if (!cache.has(key)) cache.set(key, await SecurityRoleService.roleInBusinessUnit(client, w, target.businessUnitId ?? w.businessUnitId));
        resolved.set(w.roleid, cache.get(key));
      }
      items.push(...planForTarget(target, wanted, existing, (r) => resolved.get(r.roleid), replace));
    }
    return { items, counts: countPlan(items) };
  },

  async associate(client: DataverseClient, target: Pick<Principal, 'kind' | 'id'>, roleId: string): Promise<void> {
    const nav = target.kind === 'user' ? `systemusers(${normalizeGuid(target.id)})/systemuserroles_association/$ref` : `teams(${normalizeGuid(target.id)})/teamroles_association/$ref`;
    await client.post(nav, { '@odata.id': `${client.apiRoot}roles(${normalizeGuid(roleId)})` }, { ...AS_ME, noRetry: true, operation: 'Assign security role' });
  },

  async disassociate(client: DataverseClient, target: Pick<Principal, 'kind' | 'id'>, roleId: string): Promise<void> {
    const nav = target.kind === 'user' ? `systemusers(${normalizeGuid(target.id)})/systemuserroles_association/$ref` : `teams(${normalizeGuid(target.id)})/teamroles_association/$ref`;
    await client.delete(`${nav}?$id=${encodeURIComponent(`${client.apiRoot}roles(${normalizeGuid(roleId)})`)}`, { ...AS_ME, noRetry: true, operation: 'Remove security role' });
  },

  /** Execute a plan: adds first, then removals (so a principal is never left without roles mid-way). */
  async apply(client: DataverseClient, plan: PlanItem[], onProgress?: (done: number, total: number) => void): Promise<ApplyOutcome[]> {
    const work = [...plan.filter((i) => i.action === 'add'), ...plan.filter((i) => i.action === 'remove')];
    const out: ApplyOutcome[] = [];
    for (let i = 0; i < work.length; i++) {
      const item = work[i];
      try {
        if (item.action === 'add') await SecurityRoleService.associate(client, item.target, item.role.roleid);
        else await SecurityRoleService.disassociate(client, item.target, item.role.roleid);
        out.push({ item, ok: true });
      } catch (e) {
        const msg = (e as Error).message ?? String(e);
        if (item.action === 'add' && DUPLICATE.test(msg)) out.push({ item, ok: true, error: 'Already assigned.' });
        else out.push({ item, ok: false, error: msg });
      }
      onProgress?.(i + 1, work.length);
    }
    return out;
  },

  // ---------------- privileges ----------------

  async rolePrivileges(client: DataverseClient, roleId: string): Promise<RolePrivilege[]> {
    const r = await client.get<{ RolePrivileges?: { PrivilegeId: string; PrivilegeName: string; Depth: unknown }[] }>(`RetrieveRolePrivilegesRole(RoleId=${normalizeGuid(roleId)})`, AS_ME);
    return (r.RolePrivileges ?? []).map((p) => ({ privilegeId: clean(p.PrivilegeId), name: p.PrivilegeName, depth: normalizeDepth(p.Depth) }));
  },

  async tableCatalog(client: DataverseClient): Promise<{ logicalName: string; displayName: string; custom: boolean }[]> {
    const list = await MetadataService.listEntities(client);
    return list.map((e) => ({ logicalName: e.LogicalName, displayName: e.DisplayName?.UserLocalizedLabel?.Label ?? e.DisplayName?.LocalizedLabels?.[0]?.Label ?? e.LogicalName, custom: !!e.IsCustomEntity }));
  },

  /** Every table privilege a role grants, with depth. */
  async roleMatrix(client: DataverseClient, role: RoleInfo): Promise<RoleMatrix> {
    const [privs, tables] = await Promise.all([SecurityRoleService.rolePrivileges(client, role.roleid), SecurityRoleService.tableCatalog(client)]);
    return groupRolePrivileges(role, privs, tables);
  },

  /** Every role that grants at least one privilege on `table`, with depth per verb. */
  async tableRoles(client: DataverseClient, table: string, onProgress?: (msg: string) => void): Promise<{ rows: TableRoleRow[]; method: 'privilege-query' | 'per-role-scan' }> {
    const t = table.toLowerCase();
    const wantedNames = PRIV_VERBS.map((v) => `prv${v}${t}`);
    onProgress?.('Finding the table’s privileges…');
    const priv = await client.get<{ value: { privilegeid: string; name: string }[] }>(
      `privileges?$select=privilegeid,name&$filter=${encodeURIComponent(wantedNames.map((n) => `name eq ${odataString(n)}`).join(' or '))}`, AS_ME);
    const privById = new Map((priv.value ?? []).map((p) => [clean(p.privilegeid), p.name]));
    if (!privById.size) return { rows: [], method: 'privilege-query' };

    let rows: { roleId: string; privilegeName: string; depth: Depth }[] = [];
    let method: 'privilege-query' | 'per-role-scan' = 'privilege-query';
    try {
      onProgress?.('Reading role privileges…');
      const f = Array.from(privById.keys()).map((id) => `privilegeid eq ${id}`).join(' or ');
      const rp = await getAllAsMe<{ roleid: string; privilegeid: string; privilegedepthmask: number }>(client, `roleprivilegescollection?$select=roleid,privilegeid,privilegedepthmask&$filter=${encodeURIComponent(f)}`, 100_000);
      rows = rp.map((x) => ({ roleId: clean(x.roleid), privilegeName: privById.get(clean(x.privilegeid)) ?? '', depth: normalizeDepth(x.privilegedepthmask) })).filter((x) => x.privilegeName);
    } catch {
      // Some environments do not expose the intersect table over the Web API: scan roles one by one instead.
      method = 'per-role-scan';
      const all = await getAllAsMe<any>(client, `roles?$select=${ROLE_SELECT}`, 5000);
      let done = 0;
      for (const part of chunk(all, 4)) {
        await Promise.all(part.map(async (r) => {
          try {
            for (const p of await SecurityRoleService.rolePrivileges(client, r.roleid)) if (wantedNames.some((n) => n.toLowerCase() === p.name.toLowerCase())) rows.push({ roleId: clean(r.roleid), privilegeName: p.name, depth: p.depth });
          } catch { /* skip unreadable role */ }
        }));
        done += part.length;
        onProgress?.(`Scanned ${done} of ${all.length} roles…`);
      }
    }

    const roleIds = Array.from(new Set(rows.map((r) => r.roleId)));
    const roles = new Map<string, RoleInfo>();
    let read = 0;
    onProgress?.(`Reading role details (0/${roleIds.length})…`);
    await mapLimit(chunk(roleIds, 15), async (part) => {
      const f = part.map((id) => `roleid eq ${id}`).join(' or ');
      const r = await client.get<{ value: any[] }>(`roles?$select=${ROLE_SELECT}&$filter=${encodeURIComponent(f)}`, AS_ME);
      for (const x of r.value ?? []) roles.set(clean(x.roleid), mapRole(x));
      onProgress?.(`Reading role details (${read += part.length}/${roleIds.length})…`);
    });
    return { rows: groupTablePermissions(table, rows, roles), method };
  },
};

/** Flat export rows (CSV / JSON). */
export function matrixToRecords(rows: { label: string; perms: TablePermission; extra?: Record<string, string> }[], labelHeader: string): Record<string, string>[] {
  return rows.map((r) => ({ [labelHeader]: r.label, ...(r.extra ?? {}), ...Object.fromEntries(PRIV_VERBS.map((v) => [VERB_LABEL[v], DEPTH_LABEL[r.perms[v] ?? 'None']])) }));
}
