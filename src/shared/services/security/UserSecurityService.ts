import type { DataverseClient } from '../../dataverse/DataverseClient';
import { DataverseError } from '../../dataverse/errors';
import { normalizeGuid } from '../../utils/guid';
import { MetadataService } from '../MetadataService';
import {
  SecurityRoleService, getAllAsMe, mapRole, maxDepth, groupRolePrivileges, PRIV_VERBS,
  type Depth, type PrivVerb, type Principal, type RoleInfo, type RoleMatrix, type TablePermission, type TableRoleRow,
} from './SecurityRoleService';
import { mapLimit } from '../../utils/parallel';

/**
 * Who has which security roles, and what those roles let them do.
 *
 * A user holds a role directly or through a team that holds it. Table access is the union of every role the user holds:
 * for each privilege the highest access level wins.
 */

const clean = (g: string | undefined | null) => (g ?? '').replace(/[{}]/g, '').toLowerCase();
const BU = '_businessunitid_value@OData.Community.Display.V1.FormattedValue';

export interface UserRef { id: string; name: string; email?: string; businessUnit?: string; disabled: boolean }
export interface TeamRef { id: string; name: string }
export interface UserRoleGrant { role: RoleInfo; via: 'direct' | { team: TeamRef } }

export interface UserRoleIndex {
  users: Map<string, UserRef>;
  roles: Map<string, RoleInfo>;
  teams: Map<string, TeamRef>;
  /** user → role ids held directly */
  direct: Map<string, Set<string>>;
  /** user → team ids */
  memberOf: Map<string, Set<string>>;
  /** team → role ids */
  teamRoles: Map<string, Set<string>>;
}

const add = (m: Map<string, Set<string>>, k: string, v: string) => { const s = m.get(k) ?? new Set<string>(); s.add(v); m.set(k, s); };

/** Build the lookup maps from the raw association rows. Pure. */
export function buildUserRoleIndex(input: {
  users: UserRef[]; roles: RoleInfo[]; teams: TeamRef[];
  userRoles: { systemuserid: string; roleid: string }[];
  memberships: { systemuserid: string; teamid: string }[];
  teamRoles: { teamid: string; roleid: string }[];
}): UserRoleIndex {
  const idx: UserRoleIndex = {
    users: new Map(input.users.map((u) => [u.id, u])), roles: new Map(input.roles.map((r) => [r.roleid, r])), teams: new Map(input.teams.map((t) => [t.id, t])),
    direct: new Map(), memberOf: new Map(), teamRoles: new Map(),
  };
  for (const r of input.userRoles) add(idx.direct, clean(r.systemuserid), clean(r.roleid));
  for (const m of input.memberships) add(idx.memberOf, clean(m.systemuserid), clean(m.teamid));
  for (const r of input.teamRoles) add(idx.teamRoles, clean(r.teamid), clean(r.roleid));
  return idx;
}

/** Every role a user holds with where it comes from (direct, or the team that grants it). Pure. */
export function grantsOfUser(idx: UserRoleIndex, userId: string): UserRoleGrant[] {
  const out: UserRoleGrant[] = [];
  const u = clean(userId);
  for (const rid of idx.direct.get(u) ?? []) { const role = idx.roles.get(rid); if (role) out.push({ role, via: 'direct' }); }
  for (const tid of idx.memberOf.get(u) ?? []) {
    const team = idx.teams.get(tid);
    if (!team) continue;
    for (const rid of idx.teamRoles.get(tid) ?? []) { const role = idx.roles.get(rid); if (role) out.push({ role, via: { team } }); }
  }
  return out.sort((a, b) => a.role.name.localeCompare(b.role.name));
}

export interface MergedTableRow {
  table: string; displayName: string; custom: boolean;
  perms: TablePermission;
  /** For every privilege, the roles that grant it at the winning level. */
  grantedBy: Partial<Record<PrivVerb, string[]>>;
}

/** Merge several roles' matrices: per table and privilege the highest level wins, remembering which roles gave it. Pure. */
export function mergeMatrices(matrices: RoleMatrix[]): MergedTableRow[] {
  const byTable = new Map<string, MergedTableRow>();
  for (const m of matrices) {
    for (const row of m.tables) {
      const cur = byTable.get(row.table) ?? { table: row.table, displayName: row.displayName, custom: row.custom, perms: {}, grantedBy: {} };
      for (const v of PRIV_VERBS) {
        const d = row.perms[v];
        if (!d || d === 'None') continue;
        const have = cur.perms[v] ?? 'None';
        const best = maxDepth(have, d);
        if (best !== have) { cur.perms[v] = best; cur.grantedBy[v] = [m.role.name]; }
        else if (best === d && !(cur.grantedBy[v] ?? []).includes(m.role.name)) cur.grantedBy[v] = [...(cur.grantedBy[v] ?? []), m.role.name];
      }
      byTable.set(row.table, cur);
    }
  }
  return Array.from(byTable.values()).sort((a, b) => a.table.localeCompare(b.table));
}

export interface TableUserRow {
  user: UserRef;
  perms: TablePermission;
  /** "Role" or "Role (team Sales)" for every role that contributes. */
  sources: string[];
}

/** For the roles that grant privileges on one table: every user that holds any of them, with their combined privileges. Pure. */
export function usersForTable(rows: TableRoleRow[], idx: UserRoleIndex): TableUserRow[] {
  const byRole = new Map(rows.map((r) => [r.role.roleid, r]));
  const out: TableUserRow[] = [];
  for (const user of idx.users.values()) {
    const perms: TablePermission = {};
    const sources: string[] = [];
    for (const g of grantsOfUser(idx, user.id)) {
      const row = byRole.get(g.role.roleid);
      if (!row) continue;
      for (const v of PRIV_VERBS) { const d = row.perms[v]; if (d && d !== 'None') perms[v] = maxDepth(perms[v] ?? 'None', d); }
      const label = g.via === 'direct' ? g.role.name : `${g.role.name} (team ${g.via.team.name})`;
      if (!sources.includes(label)) sources.push(label);
    }
    if (sources.length) out.push({ user, perms, sources });
  }
  return out.sort((a, b) => a.user.name.localeCompare(b.user.name));
}

const mapUser = (x: any): UserRef => ({ id: clean(x.systemuserid), name: x.fullname ?? '(no name)', email: x.internalemailaddress ?? x.domainname ?? undefined, businessUnit: x[BU], disabled: !!x.isdisabled });


/**
 * Association (intersect) tables are exposed under different entity-set names in different environments
 * (`teammemberships` vs `teammembershipscollection`, …). Use the name the metadata reports, then the known spellings,
 * and move on to the next one only when the previous answers "resource not found".
 */
const INTERSECT_SETS: Record<string, string[]> = {
  systemuserroles: ['systemuserrolescollection', 'systemuserroles'],
  teamroles: ['teamrolescollection', 'teamroles'],
  teammembership: ['teammemberships', 'teammembershipscollection', 'teammembership'],
};
const setCache = new Map<string, string>();

export async function readIntersect<T>(client: DataverseClient, entity: keyof typeof INTERSECT_SETS, select: string, max: number): Promise<T[]> {
  const key = `${client.env.id}|${entity}`;
  const names: string[] = [];
  if (setCache.has(key)) names.push(setCache.get(key)!);
  else {
    try { const e = (await MetadataService.listEntities(client)).find((x) => x.LogicalName === entity); if (e?.EntitySetName) names.push(e.EntitySetName); } catch { /* use the known spellings */ }
  }
  for (const n of INTERSECT_SETS[entity]) if (!names.includes(n)) names.push(n);
  let last: unknown;
  for (const n of names) {
    try {
      const rows = await getAllAsMe<T>(client, `${n}?$select=${select}`, max);
      setCache.set(key, n);
      return rows;
    } catch (e) {
      last = e;
      if (!(e instanceof DataverseError && e.isNotFound)) throw e;
    }
  }
  throw last;
}

async function chunked<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

export const UserSecurityService = {
  /** Read every user, role, team and role/team association once (as the signed-in user, never an impersonated one). */
  async loadIndex(client: DataverseClient, opts: { includeDisabled?: boolean; includeNonInteractive?: boolean } = {}, onProgress?: (msg: string) => void): Promise<UserRoleIndex> {
    const filters: string[] = [];
    if (!opts.includeDisabled) filters.push('isdisabled eq false');
    if (!opts.includeNonInteractive) filters.push('accessmode ne 4');
    const f = filters.length ? `&$filter=${encodeURIComponent(filters.join(' and '))}` : '';
    onProgress?.('Reading users…');
    const users = await getAllAsMe<any>(client, `systemusers?$select=systemuserid,fullname,internalemailaddress,domainname,isdisabled,_businessunitid_value${f}&$orderby=fullname asc`, 50_000);
    onProgress?.('Reading security roles…');
    const roles = await getAllAsMe<any>(client, 'roles?$select=roleid,name,_businessunitid_value,_parentrootroleid_value,ismanaged', 20_000);
    onProgress?.('Reading teams…');
    const teams = await getAllAsMe<any>(client, 'teams?$select=teamid,name', 50_000);
    onProgress?.('Reading user ↔ role assignments…');
    const userRoles = await readIntersect<any>(client, 'systemuserroles', 'systemuserid,roleid', 200_000);
    onProgress?.('Reading team memberships…');
    const memberships = await readIntersect<any>(client, 'teammembership', 'systemuserid,teamid', 500_000);
    onProgress?.('Reading team ↔ role assignments…');
    const teamRoles = await readIntersect<any>(client, 'teamroles', 'teamid,roleid', 100_000);
    return buildUserRoleIndex({ users: users.map(mapUser), roles: roles.map(mapRole), teams: teams.map((t) => ({ id: clean(t.teamid), name: t.name ?? '(team)' })), userRoles, memberships, teamRoles });
  },

  /** Table privileges of a set of roles, merged. Roles are read a few at a time. */
  async mergedAccess(client: DataverseClient, roles: RoleInfo[], onProgress?: (msg: string) => void): Promise<MergedTableRow[]> {
    const distinct = Array.from(new Map(roles.map((r) => [r.roleid, r])).values());
    const catalog = await SecurityRoleService.tableCatalog(client);
    let done = 0;
    const matrices = await chunked(distinct, 4, async (r) => {
      const m = groupRolePrivileges(r, await SecurityRoleService.rolePrivileges(client, r.roleid), catalog);
      onProgress?.(`Read ${++done} of ${distinct.length} role(s)…`);
      return m;
    });
    return mergeMatrices(matrices);
  },

  /** One user: roles (direct and through teams) and the table access they add up to. */
  async userAccess(client: DataverseClient, user: Pick<Principal, 'id'>, onProgress?: (msg: string) => void): Promise<{ grants: UserRoleGrant[]; tables: MergedTableRow[] }> {
    const id = normalizeGuid(user.id);
    onProgress?.('Reading roles and teams…');
    const [direct, teamRows] = await Promise.all([
      SecurityRoleService.principalRoles(client, { kind: 'user', id }),
      getAllAsMe<{ teamid: string; name: string }>(client, `systemusers(${id})/teammembership_association?$select=teamid,name`, 5000),
    ]);
    const grants: UserRoleGrant[] = direct.map((role) => ({ role, via: 'direct' as const }));
    const viaTeams = await mapLimit(teamRows, async (t) => {
      const team = { id: clean(t.teamid), name: t.name };
      return (await SecurityRoleService.principalRoles(client, { kind: 'team', id: team.id })).map((role): UserRoleGrant => ({ role, via: { team } }));
    });
    grants.push(...viaTeams.flat());
    grants.sort((a, b) => a.role.name.localeCompare(b.role.name));
    return { grants, tables: await UserSecurityService.mergedAccess(client, grants.map((g) => g.role), onProgress) };
  },

  /** Every user that has privileges on `table`, directly or through a team. */
  async tableUsers(client: DataverseClient, table: string, opts: { includeDisabled?: boolean }, onProgress?: (msg: string) => void): Promise<{ users: TableUserRow[]; roles: TableRoleRow[] }> {
    const { rows } = await SecurityRoleService.tableRoles(client, table, onProgress);
    if (!rows.length) return { users: [], roles: [] };
    const idx = await UserSecurityService.loadIndex(client, { includeDisabled: opts.includeDisabled }, onProgress);
    return { users: usersForTable(rows, idx), roles: rows };
  },
};

export type { Depth };
