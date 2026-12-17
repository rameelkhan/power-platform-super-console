export type EnvironmentType = 'DEV' | 'TEST' | 'UAT' | 'STG' | 'PROD' | 'OTHER';

export const ENVIRONMENT_TYPE_COLORS: Record<EnvironmentType, string> = {
  DEV: '#22c55e',
  TEST: '#3b82f6',
  UAT: '#f97316',
  STG: '#d946ef',
  PROD: '#ef4444',
  OTHER: '#8b5cf6',
};

/** A saved Dataverse environment. Never contains credentials. */
export interface DataverseEnvironment {
  /** Stable id — the normalised origin, e.g. https://contoso.crm.dynamics.com */
  id: string;
  url: string;
  name: string;
  type: EnvironmentType;
  color: string;
  apiVersion: string;
  organizationId?: string;
  uniqueName?: string;
  /** Last app id seen for this environment (used for navigation URLs). */
  lastAppId?: string;
  /** Auth strategy used for API calls. */
  authStrategy: 'browser-session' | 'entra-pkce' | 'temp-connection';
  /** temp-connection only: id of the in-memory connection held by the service worker (never persisted). */
  tempConnectionId?: string;
  /** Optional Entra app registration (public client) for entra-pkce. Not a secret. */
  entraClientId?: string;
  entraTenantId?: string;
  readOnly?: boolean;
  createdOn: string;
  lastUsedOn?: string;
  autoDetected?: boolean;
  /** false hides the in-page environment banner for this environment (default: shown). */
  /** Power Platform environment GUID (as in make.powerapps.com/environments/<id>/…). Lets the banner recognise this environment on maker / admin portals. */
  powerPlatformEnvironmentId?: string;
  showBanner?: boolean;
  /** Custom banner text; default is "<TYPE> · <name>". */
  bannerLabel?: string;
}

/** Live CRM page context, read from Xrm in the page (MAIN world) and the URL. */
export interface CrmPageContext {
  tabId: number;
  url: string;
  origin: string;
  isCrmPage: boolean;
  hasXrm: boolean;
  appId?: string;
  pageType?: string;
  entityName?: string;
  recordId?: string;
  entityId?: string;
  formId?: string;
  formName?: string;
  organizationId?: string;
  organizationName?: string;
  organizationUniqueName?: string;
  orgVersion?: string;
  userId?: string;
  userName?: string;
  businessUnitId?: string;
  languageId?: number;
  userRoles?: { id: string; name: string }[];
  isDirty?: boolean;
  selectedRecords?: { grid: string; entityName: string; id: string; name?: string }[];
  error?: string;
}

/** Result of WhoAmI + organization lookup through the Web API. */
export interface AuthenticatedIdentity {
  userId: string;
  businessUnitId: string;
  organizationId: string;
  fullName?: string;
  domainName?: string;
  email?: string;
  azureObjectId?: string;
  verifiedAt: string;
}
