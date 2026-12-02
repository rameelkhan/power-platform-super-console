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
