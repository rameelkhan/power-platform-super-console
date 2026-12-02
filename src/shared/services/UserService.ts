import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import type { DataverseUser } from '../types/impersonation';
import { isGuid, normalizeGuid } from '../utils/guid';

const ACCESS_MODES: Record<number, string> = {
  0: 'Read-Write',
  1: 'Administrative',
  2: 'Read',
  3: 'Support User',
  4: 'Non-interactive',
  5: 'Delegated Admin',
};

const USER_SELECT = 'fullname,internalemailaddress,domainname,systemuserid,azureactivedirectoryobjectid,isdisabled,accessmode,_businessunitid_value';

export function mapUser(row: Record<string, any>): DataverseUser {
  return {
    systemuserid: String(row.systemuserid).toLowerCase(),
    fullname: row.fullname ?? '(no name)',
    internalemailaddress: row.internalemailaddress ?? null,
    domainname: row.domainname ?? null,
    azureactivedirectoryobjectid: row.azureactivedirectoryobjectid ? String(row.azureactivedirectoryobjectid).toLowerCase() : null,
    isdisabled: !!row.isdisabled,
    businessUnitId: row._businessunitid_value ?? null,
    businessUnitName: row['_businessunitid_value@OData.Community.Display.V1.FormattedValue'] ?? null,
    accessmode: row.accessmode,
    accessModeLabel: ACCESS_MODES[row.accessmode as number] ?? row['accessmode@OData.Community.Display.V1.FormattedValue'],
  };
}

/** Build the $filter for a user search term (name/email/domain/GUID/Entra object id). */
export function buildUserFilter(term: string, status: 'active' | 'disabled' | 'all'): string {
  const parts: string[] = [];
  const t = term.trim();
  if (t) {
    if (isGuid(t)) {
      const g = normalizeGuid(t);
      parts.push(`(systemuserid eq ${g} or azureactivedirectoryobjectid eq ${g})`);
    } else {
      const s = odataString(t);
      parts.push(`(contains(fullname,${s}) or contains(internalemailaddress,${s}) or contains(domainname,${s}))`);
    }
  }
  if (status === 'active') parts.push('isdisabled eq false');
  if (status === 'disabled') parts.push('isdisabled eq true');
  return parts.join(' and ');
}

export interface UserSearchPage {
  users: DataverseUser[];
  nextLink?: string;
  totalCount?: number;
}

export const UserService = {
  /**
   * Discovery always runs as the authenticated user so that the list is not
   * restricted by an active impersonation context.
   */
  async search(client: DataverseClient, term: string, status: 'active' | 'disabled' | 'all' = 'active', pageSize = 50, nextLink?: string): Promise<UserSearchPage> {
    const filter = buildUserFilter(term, status);
    const path = nextLink ?? `systemusers?$select=${USER_SELECT}${filter ? `&$filter=${encodeURIComponent(filter)}` : ''}&$orderby=fullname asc&$count=true`;
    const r = await client.request<{ value: any[]; '@odata.nextLink'?: string; '@odata.count'?: number }>({
      method: 'GET',
      path,
      identity: 'authenticated',
      headers: { Prefer: `odata.include-annotations="*",odata.maxpagesize=${pageSize}` },
      operation: 'Search users',
    });
    return { users: (r.data.value ?? []).map(mapUser), nextLink: r.data['@odata.nextLink'], totalCount: r.data['@odata.count'] };
  },

  async get(client: DataverseClient, systemUserId: string): Promise<DataverseUser> {
    const row = await client.get<any>(`systemusers(${normalizeGuid(systemUserId)})?$select=${USER_SELECT}`, { identity: 'authenticated' });
    return mapUser(row);
  },

  async roles(client: DataverseClient, systemUserId: string): Promise<string[]> {
    const r = await client.get<{ value: { name: string }[] }>(`systemusers(${normalizeGuid(systemUserId)})/systemuserroles_association?$select=name&$orderby=name`, { identity: 'authenticated' });
    return (r.value ?? []).map((x) => x.name);
  },

  async teams(client: DataverseClient, systemUserId: string): Promise<string[]> {
    const r = await client.get<{ value: { name: string }[] }>(`systemusers(${normalizeGuid(systemUserId)})/teammembership_association?$select=name&$orderby=name`, { identity: 'authenticated' });
    return (r.value ?? []).map((x) => x.name);
  },
};
