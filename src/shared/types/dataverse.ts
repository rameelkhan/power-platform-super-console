export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

/** Which identity a request should run as when impersonation is active. */
export type RequestIdentity = 'default' | 'authenticated';

export interface DataverseRequest {
  method: HttpMethod;
  /**
   * Either a path relative to the Web API root (e.g. `accounts?$top=1`),
   * a server-relative path (`/api/data/v9.2/...`) or an absolute URL on the
   * environment's origin.
   */
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  /** Raw binary payload as base64 (file uploads). Mutually exclusive with body. */
  bodyBase64?: string;
  /** Raw text body — sent as-is (Playground). */
  rawBody?: string;
  timeoutMs?: number;
  /** Force the authenticated identity even while impersonation is active. */
  identity?: RequestIdentity;
  /** Skip retries (non-idempotent operations or playground requests). */
  noRetry?: boolean;
  /** Return the body as base64 instead of text (file downloads). */
  binaryResponse?: boolean;
  signal?: AbortSignal;
  /** Short human description for the local operation log. */
  operation?: string;
  /**
   * Body of a $batch request, built once the client has decided on impersonation:
   * headers of the outer request do not apply to the requests inside it.
   */
  batchBody?: (itemHeaders: Record<string, string>) => string;
  /** Keep successful calls (repetitive background reads) out of the local operation log. */
  noLog?: boolean;
  /** Marks writes so read-only mode can block them. Defaults from method. */
  isWrite?: boolean;
  /**
   * Operation-scoped business-logic suppression. Only valid on PATCH record
   * updates. Converted to headers by the client for THIS request only.
   */
  execution?: Readonly<DataverseUpdateExecutionOptions>;
}

/** Per-update execution configuration (never persisted, never inherited). */
export interface DataverseUpdateExecutionOptions {
  bypassBusinessLogicExecution?: {
    customSync: boolean;
    customAsync: boolean;
  };
  suppressCallbackRegistrationExpanderJob?: boolean;
  /** 'if-match' sends If-Match: <etag> for optimistic concurrency (412 on conflict). */
  concurrencyBehavior?: 'default' | 'if-match';
  etag?: string;
}

export interface DataverseUpdateResult {
  ok: boolean;
  status: number;
  durationMs: number;
  url: string;
  /** Execution headers actually sent (names + values; no record data). */
  executionHeaders: Record<string, string>;
  requestId?: string;
  correlationId?: string;
  impersonation: ImpersonationApplied;
}

export interface TransportRequest {
  requestId: string;
  url: string;
  method: HttpMethod;
  headers: Record<string, string>;
  bodyText?: string;
  bodyBase64?: string;
  timeoutMs: number;
  binaryResponse?: boolean;
  /** Send from the service worker, never through a CRM tab (impersonation 'extension-worker'). */
  forceDirect?: boolean;
  /** Never send cookies (temporary connections must not touch or use the browser's sessions). */
  omitCredentials?: boolean;
}

export interface TransportResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  bodyText?: string;
  bodyBase64?: string;
  durationMs: number;
  /** How the request travelled: via a CRM tab (session cookies), direct, or bearer token. */
  via: 'tab-proxy' | 'content-script' | 'direct' | 'entra-token' | 'temp-token';
  /** Human-readable trail of transport attempts (path, tab, ms, outcome). */
  diagnostics?: string[];
  networkError?: string;
  aborted?: boolean;
  timedOut?: boolean;
}

export interface ImpersonationApplied {
  applied: boolean;
  header?: 'CallerObjectId' | 'MSCRMCallerID';
  targetName?: string;
  targetId?: string;
  reason?: string;
}

export interface DataverseResponse<T = unknown> {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  data: T;
  rawText?: string;
  bodyBase64?: string;
  durationMs: number;
  url: string;
  via: TransportResponse['via'];
  impersonation: ImpersonationApplied;
  attempts: number;
}

export interface ODataCollection<T> {
  value: T[];
  '@odata.nextLink'?: string;
  '@odata.count'?: number;
  '@odata.context'?: string;
}

export interface LocalizedLabel {
  Label: string;
  LanguageCode: number;
  MetadataId?: string;
  IsManaged?: boolean;
}

export interface Label {
  LocalizedLabels: LocalizedLabel[];
  UserLocalizedLabel?: LocalizedLabel | null;
}

export interface EntityMetadataSummary {
  MetadataId: string;
  LogicalName: string;
  SchemaName?: string;
  EntitySetName: string;
  LogicalCollectionName?: string;
  PrimaryIdAttribute: string;
  PrimaryNameAttribute: string;
  ObjectTypeCode: number;
  IsCustomEntity?: boolean;
  IsActivity?: boolean;
  IsAuditEnabled?: ManagedBoolean;
  DisplayName?: Label;
  DisplayCollectionName?: Label;
  OwnershipType?: string;
  IsManaged?: boolean;
  IsCustomizable?: ManagedBoolean;
}

/** BooleanManagedProperty as returned by metadata queries. */
export interface ManagedBoolean {
  Value: boolean;
  CanBeChanged?: boolean;
  ManagedPropertyLogicalName?: string;
}

export interface AttributeMetadata {
  MetadataId: string;
  LogicalName: string;
  SchemaName: string;
  AttributeType: string;
  AttributeTypeName?: { Value: string };
  DisplayName?: Label;
  Description?: Label;
  IsPrimaryId?: boolean;
  IsPrimaryName?: boolean;
  IsValidForCreate?: boolean;
  IsValidForUpdate?: boolean;
  IsValidForRead?: boolean;
  IsCustomAttribute?: boolean;
  IsAuditEnabled?: ManagedBoolean;
  IsSecured?: boolean;
  /** 0 = simple, 1 = calculated, 2 = rollup (null for system columns). */
  SourceType?: number | null;
  IsManaged?: boolean;
  IsCustomizable?: ManagedBoolean;
  AttributeOf?: string | null;
  IsLogical?: boolean;
  RequiredLevel?: { Value: string };
  Targets?: string[];
  MaxLength?: number;
  MaxSizeInKB?: number;
  Format?: string;
  '@odata.type'?: string;
}

export interface OptionMetadata {
  Value: number;
  Label: Label;
  Description?: Label;
  Color?: string | null;
  State?: number;
  ExternalValue?: string | null;
  IsHidden?: boolean;
}

export interface OptionSetMetadata {
  MetadataId: string;
  Name: string;
  DisplayName?: Label;
  Description?: Label;
  IsGlobal?: boolean;
  IsCustomizable?: ManagedBoolean;
  OptionSetType?: string;
  Options?: OptionMetadata[];
  TrueOption?: OptionMetadata;
  FalseOption?: OptionMetadata;
}

export interface RelationshipMetadata {
  MetadataId: string;
  SchemaName: string;
  RelationshipType?: string;
  ReferencedEntity?: string;
  ReferencedAttribute?: string;
  ReferencingEntity?: string;
  ReferencingAttribute?: string;
  ReferencingEntityNavigationPropertyName?: string;
  ReferencedEntityNavigationPropertyName?: string;
  Entity1LogicalName?: string;
  Entity2LogicalName?: string;
  IntersectEntityName?: string;
  Entity1NavigationPropertyName?: string;
  Entity2NavigationPropertyName?: string;
}

export interface WhoAmIResponse {
  UserId: string;
  BusinessUnitId: string;
  OrganizationId: string;
}
