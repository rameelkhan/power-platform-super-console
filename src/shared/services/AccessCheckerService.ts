import type { DataverseClient } from '../dataverse/DataverseClient';
import { normalizeGuid } from '../utils/guid';
import { MetadataService } from './MetadataService';

/** Record-level rights returned by RetrievePrincipalAccess (OOB "Check Access"). */
export const ACCESS_RIGHTS = [
  { key: 'ReadAccess', label: 'Read', description: 'View the record' },
  { key: 'WriteAccess', label: 'Write', description: 'Edit the record' },
  { key: 'DeleteAccess', label: 'Delete', description: 'Delete the record' },
  { key: 'AppendAccess', label: 'Append', description: 'Attach other records to this record' },
  { key: 'AppendToAccess', label: 'Append To', description: 'Attach this record to other records' },
  { key: 'AssignAccess', label: 'Assign', description: 'Change the owner' },
  { key: 'ShareAccess', label: 'Share', description: 'Share with other users/teams' },
] as const;

export type AccessRightKey = (typeof ACCESS_RIGHTS)[number]['key'];

export function parseAccessRights(value: string | null | undefined): Set<AccessRightKey> {
  const out = new Set<AccessRightKey>();
  for (const part of String(value ?? '').split(',').map((s) => s.trim())) {
    if (ACCESS_RIGHTS.some((r) => r.key === part)) out.add(part as AccessRightKey);
  }
  return out;
}

export interface RoleRef {
  roleid: string;
  name: string;
  rootId: string;
  via: 'direct' | 'team';
  teamName?: string;
}

export interface AppAccessResult {
  appId: string;
  appName: string;
  uniqueName?: string;
  hasAccess: boolean;
  reason: string;
  matchedRoles: RoleRef[];
  appRoles: { roleid: string; name: string }[];
}

export interface AccessCheckResult {
  rights: Set<AccessRightKey>;
  rawRights: string;
  origin?: string;
  originError?: string;
  roles: RoleRef[];
  teams: { teamid: string; name: string; teamType?: string }[];
  app?: AppAccessResult;
  appError?: string;
  checkedAt: string;
}

const ADMIN_ROLE_NAMES = ['System Administrator'];

function rootOf(r: { roleid: string; _parentrootroleid_value?: string | null }): string {
  return String(r._parentrootroleid_value ?? r.roleid).toLowerCase();
}

/**
 * Model-driven app access is granted through security roles associated with
 * the app (appmoduleroles). Roles are business-unit copies of a root role, so
 * matching is done on the root role id. System Administrators see every app.
 */
export function evaluateAppAccess(app: { appmoduleid: string; name: string; uniquename?: string; appmoduleroles_association?: { roleid: string; name: string }[] }, roles: RoleRef[]): AppAccessResult {
  const appRoles = app.appmoduleroles_association ?? [];
  const appRoots = new Set(appRoles.map((r) => r.roleid.toLowerCase()));
  const admin = roles.filter((r) => ADMIN_ROLE_NAMES.includes(r.name));
  const matched = roles.filter((r) => appRoots.has(r.rootId) || appRoots.has(r.roleid.toLowerCase()));
  const base = { appId: app.appmoduleid.toLowerCase(), appName: app.name, uniqueName: app.uniquename, appRoles };
  if (admin.length) return { ...base, hasAccess: true, matchedRoles: admin, reason: 'System Administrator role grants access to every model-driven app.' };
  if (matched.length) {
    const how = matched.map((r) => (r.via === 'team' ? `${r.name} (via team ${r.teamName})` : r.name)).join(', ');
    return { ...base, hasAccess: true, matchedRoles: matched, reason: `Granted through: ${how}.` };
  }
  return {
    ...base,
    hasAccess: false,
    matchedRoles: [],
    reason: appRoles.length ? `None of the user's roles (direct or team) are assigned to this app. App roles: ${appRoles.map((r) => r.name).join(', ')}.` : 'No security roles are assigned to this app (only System Administrators can open it).',
  };
}

export const AccessCheckerService = {
  /** Direct roles + roles inherited from team membership (authenticated identity). */
  async userRoles(client: DataverseClient, userId: string): Promise<{ roles: RoleRef[]; teams: AccessCheckResult['teams'] }> {
    const id = normalizeGuid(userId);
    const [direct, teams] = await Promise.all([
      client.get<{ value: { roleid: string; name: string; _parentrootroleid_value?: string }[] }>(`systemusers(${id})/systemuserroles_association?$select=roleid,name,_parentrootroleid_value`, { identity: 'authenticated' }),
      client.get<{ value: { teamid: string; name: string; teamtype?: number; 'teamtype@OData.Community.Display.V1.FormattedValue'?: string; teamroles_association?: { roleid: string; name: string; _parentrootroleid_value?: string }[] }[] }>(
        `systemusers(${id})/teammembership_association?$select=teamid,name,teamtype&$expand=teamroles_association($select=roleid,name,_parentrootroleid_value)`,
        { identity: 'authenticated' },
      ),
    ]);
    const roles: RoleRef[] = direct.value.map((r) => ({ roleid: r.roleid.toLowerCase(), name: r.name, rootId: rootOf(r), via: 'direct' }));
    for (const t of teams.value) for (const r of t.teamroles_association ?? []) roles.push({ roleid: r.roleid.toLowerCase(), name: r.name, rootId: rootOf(r), via: 'team', teamName: t.name });
    return { roles, teams: teams.value.map((t) => ({ teamid: t.teamid, name: t.name, teamType: t['teamtype@OData.Community.Display.V1.FormattedValue'] })) };
  },

  async listApps(client: DataverseClient): Promise<{ appmoduleid: string; name: string; uniquename?: string }[]> {
    const r = await client.get<{ value: { appmoduleid: string; name: string; uniquename?: string }[] }>('appmodules?$select=appmoduleid,name,uniquename&$orderby=name', { identity: 'authenticated' });
    return r.value;
  },

  async appAccess(client: DataverseClient, appId: string, roles: RoleRef[]): Promise<AppAccessResult> {
    const app = await client.get<{ appmoduleid: string; name: string; uniquename?: string; appmoduleroles_association?: { roleid: string; name: string }[] }>(
      `appmodules(${normalizeGuid(appId)})?$select=appmoduleid,name,uniquename&$expand=appmoduleroles_association($select=roleid,name)`,
      { identity: 'authenticated' },
    );
    return evaluateAppAccess(app, roles);
  },

  /**
   * Full check for one user on one record (and optionally one app):
   *  - RetrievePrincipalAccess → effective record rights (same as OOB Check Access)
   *  - RetrieveAccessOrigin    → human-readable explanation of where access comes from
   *  - roles/teams + app roles → model-driven app access
   * Always executed as the authenticated user (not the impersonated one).
   */
  async check(client: DataverseClient, opts: { userId: string; entity: string; recordId: string; appId?: string }): Promise<AccessCheckResult> {
    const set = await MetadataService.entitySetName(client, opts.entity);
    const uid = normalizeGuid(opts.userId);
    const rid = normalizeGuid(opts.recordId);
    const target = encodeURIComponent(JSON.stringify({ '@odata.id': `${set}(${rid})` }));
    const [access, roleInfo, origin] = await Promise.all([
      client.get<{ AccessRights: string }>(`systemusers(${uid})/Microsoft.Dynamics.CRM.RetrievePrincipalAccess(Target=@tid)?@tid=${target}`, { identity: 'authenticated', operation: 'RetrievePrincipalAccess' }),
      AccessCheckerService.userRoles(client, uid),
      client
        .get<{ Response: string }>(`RetrieveAccessOrigin(ObjectId=@o,LogicalName=@l,PrincipalId=@p)?@o=${rid}&@l='${opts.entity}'&@p=${uid}`, { identity: 'authenticated', operation: 'RetrieveAccessOrigin', noRetry: true })
        .then((r) => ({ text: r.Response }))
        .catch((e: Error) => ({ error: e.message })),
    ]);
    let app: AppAccessResult | undefined;
    let appError: string | undefined;
    if (opts.appId) {
      try {
        app = await AccessCheckerService.appAccess(client, opts.appId, roleInfo.roles);
      } catch (e) {
        appError = (e as Error).message;
      }
    }
    return {
      rights: parseAccessRights(access.AccessRights),
      rawRights: access.AccessRights,
      origin: 'text' in origin ? origin.text : undefined,
      originError: 'error' in origin ? origin.error : undefined,
      roles: roleInfo.roles,
      teams: roleInfo.teams,
      app,
      appError,
      checkedAt: new Date().toISOString(),
    };
  },
};
