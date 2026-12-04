export interface DataverseUser {
  systemuserid: string;
  fullname: string;
  internalemailaddress?: string | null;
  domainname?: string | null;
  azureactivedirectoryobjectid?: string | null;
  isdisabled: boolean;
  businessUnitName?: string | null;
  businessUnitId?: string | null;
  accessmode?: number;
  accessModeLabel?: string;
  roles?: string[];
}

export type ImpersonationHeaderMode = 'CallerObjectId' | 'MSCRMCallerID';

/**
 * How the caller header reaches Dataverse:
 *  - fetch-header: added to fetches PPSC runs inside the CRM tab
 *  - extension-worker: added to fetches sent from the PPSC service worker
 *    (bypasses the Dynamics page, which can drop custom headers)
 *  - network-rule: set by a declarativeNetRequest session rule on every /api/
 *    request to the org, including the CRM page's own requests
 */
export type ImpersonationDelivery = 'fetch-header' | 'extension-worker' | 'network-rule';

/** The authoritative, verified impersonation context for one environment. */
export interface ImpersonationContext {
  environmentId: string;
  target: DataverseUser;
  header: ImpersonationHeaderMode;
  /** Real signed-in identity, captured at activation. */
  authenticatedUserId: string;
  authenticatedUserName: string;
  activatedAt: string;
  /** WhoAmI under impersonation returned this user id. */
  verifiedUserId: string;
  verifiedAt: string;
  sessionOnly: boolean;
  /** Verified delivery path (absent on contexts stored by older versions = fetch-header). */
  delivery?: ImpersonationDelivery;
  /** Environment URL, kept so a network rule can be removed on deactivation. */
  envUrl?: string;
}

export interface ImpersonationHistoryEntry {
  environmentId: string;
  targetId: string;
  targetName: string;
  action: 'activated' | 'deactivated' | 'failed' | 'switched';
  at: string;
  detail?: string;
}

export interface ImpersonationFailure {
  targetName: string;
  targetId: string;
  authenticatedUserName: string;
  status: number;
  message: string;
  code?: string;
  troubleshooting: string[];
}
