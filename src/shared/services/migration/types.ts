/**
 * Data Migrator — shared types.
 *
 * Every table in a plan carries its OWN configuration (attributes, filter,
 * lookup rules, identity strategy, operation settings). Nothing is global
 * except plan-level execution options.
 */

export const MIGRATION_FORMAT = 'ppsc.datamigration';
export const MIGRATION_SCHEMA_VERSION = '1.0';

export type MigrationMode = 'direct' | 'export' | 'import';

/** How a record is identified in the target. */
export type IdentityStrategy = 'preserve' | 'new' | 'upsert';
/** What to do when a target record already exists. */
export type ExistingBehaviour = 'update' | 'skip' | 'conflict';

export type LookupStrategy = 'guid' | 'name' | 'attribute' | 'alternateKey';
/**
 * omit:        leave the column out of the payload (blank on create, unchanged on update; for ownerid the caller becomes owner)
 * null:        explicitly clear the lookup
 * skip-record: do not write the record (reported as skipped)
 * fail:        record fails (reported as failed)
 */
export type UnresolvedBehaviour = 'omit' | 'null' | 'skip-record' | 'fail';
export type MultipleBehaviour = 'fail' | 'null' | 'skip-record';

export interface LookupRule {
  /** Lookup column on the migrated table (e.g. ownerid, parentcustomerid). */
  attribute: string;
  /** Referenced table this rule applies to (polymorphic lookups have one rule per target). */
  targetEntity: string;
  strategy: LookupStrategy;
  /** Column used by 'attribute' strategy (e.g. accountnumber, domainname, internalemailaddress). */
  matchAttribute?: string;
  /** Alternate key logical name for 'alternateKey' (its key attributes are matched). */
  alternateKey?: string;
  /** Check the same GUID in the target before applying the strategy. */
  tryGuidFirst: boolean;
  onUnresolved: UnresolvedBehaviour;
  onMultiple: MultipleBehaviour;
  /** Resolve this lookup in a second pass (circular / forward references). */
  deferred?: boolean;
}

export type FilterOperator =
  | 'eq' | 'ne' | 'contains' | 'not-contains' | 'like' | 'not-like' | 'begins-with' | 'ends-with' | 'not-begin-with' | 'not-end-with'
  | 'gt' | 'ge' | 'lt' | 'le' | 'null' | 'not-null' | 'on' | 'on-or-after' | 'on-or-before'
  | 'last-x-days' | 'next-x-days' | 'today' | 'yesterday' | 'this-month' | 'last-month' | 'this-year' | 'in';

export interface FilterCondition {
  id: string;
  /** When set, the condition applies to a related table reached through this lookup (link-entity). */
  via?: { lookup: string; entity: string };
  attribute: string;
  operator: FilterOperator;
  value?: string;
}

export interface FilterGroup {
  type: 'and' | 'or';
  conditions: FilterCondition[];
}

export interface TableFilterConfig {
  /** 'builder' generates FetchXML from the groups; 'fetchxml' uses the raw text. */
  mode: 'builder' | 'fetchxml';
  builder: FilterGroup;
  fetchXml: string;
}

export interface TableOperationSettings {
  identity: IdentityStrategy;
  onExisting: ExistingBehaviour;
  /** 'new' strategy: optional duplicate detection columns (all must match). */
  matchAttributes: string[];
  /** 'upsert' strategy: 'guid' or the logical name of a target alternate key. */
  upsertKey: string;
  /** Write statecode/statuscode in a separate request after create/update. */
  applyState: boolean;
  /** Map createdon → overriddencreatedon on create. */
  preserveCreatedOn: boolean;
  /** Records per retrieved page (FetchXML count). */
  pageSize: number;
  /** Concurrent writes. */
  parallelism: number;
  /** 0 = unlimited. */
  maxRecords: number;
  /** Bypass custom sync/async plug-ins (requires prvBypassCustomBusinessLogic). */
  bypassCustomLogic: boolean;
  suppressFlows: boolean;
}

export type TableRunStatus = 'pending' | 'running' | 'paused' | 'completed' | 'completed-with-errors' | 'failed' | 'cancelled' | 'skipped';

export interface AttributeInfo {
  logicalName: string;
  displayName: string;
  type: string;
  attributeType: string;
  targets?: string[];
  isPrimaryId?: boolean;
  isPrimaryName?: boolean;
  required?: string;
  validForCreate?: boolean;
  validForUpdate?: boolean;
  validForRead?: boolean;
  sourceType?: number | null;
  /** Text columns: the longest value Dataverse accepts. */
  maxLength?: number;
  /** Classification computed by MigrationMetadata. */
  category: AttributeCategory;
  /** Why it is not writable / not selected by default. */
  note?: string;
}

export type AttributeCategory = 'writable' | 'read-only' | 'calculated' | 'rollup' | 'virtual' | 'system' | 'primary-key' | 'special' | 'unsupported';

export interface TableConfig {
  /** Stable key in the plan (logical name). */
  logicalName: string;
  displayName: string;
  entitySetName?: string;
  primaryIdAttribute: string;
  primaryNameAttribute: string;
  sequence: number;
  skip: boolean;
  attributes: string[];
  /** Snapshot of attribute metadata of the selected columns (makes JSON usable without the source). */
  attributeInfo?: AttributeInfo[];
  filter: TableFilterConfig;
  lookupRules: LookupRule[];
  operation: TableOperationSettings;
  status?: TableRunStatus;
}

export interface MigrationOptions {
  failFast: boolean;
  /** Run a second pass for deferred lookups after all tables. */
  stagedLookups: boolean;
  /** Automatically defer lookups that point to the same table or a later table in the plan. */
  autoDeferForwardReferences: boolean;
}

export interface EnvironmentRef {
  name: string;
  url: string;
  organizationId?: string;
}

export interface MigrationPlan {
  id: string;
  name: string;
  mode: MigrationMode;
  tables: TableConfig[];
  options: MigrationOptions;
  createdOn: string;
  modifiedOn: string;
}

// ---------------------------------------------------------------- records

/** Lookup reference captured from the source (independent of the source being connected later). */
export interface LookupReference {
  id: string;
  entity: string;
  name?: string;
  /** Values of match attributes / alternate-key attributes of the referenced record. */
  match?: Record<string, unknown>;
}

/** Environment-neutral record representation used by direct migration and JSON. */
export interface MigrationRecord {
  id: string;
  values: Record<string, unknown>;
  lookups: Record<string, LookupReference | null>;
  state?: { statecode?: number; statuscode?: number };
}

export interface MigrationFileTable extends TableConfig {
  sourceEntitySetName?: string;
  recordCount?: number;
  records?: MigrationRecord[];
}

/** Versioned JSON document. Never contains tokens or credentials. */
export interface MigrationFile {
  format: typeof MIGRATION_FORMAT;
  schemaVersion: string;
  migrationName: string;
  exportedOn: string;
  exportedBy?: string;
  tool: { name: string; version: string };
  sourceEnvironment?: EnvironmentRef;
  options: MigrationOptions;
  tables: MigrationFileTable[];
}

// ---------------------------------------------------------------- results

export type RecordOperation = 'create' | 'update' | 'upsert' | 'skip' | 'state' | 'relink' | 'repair' | 'file' | 'link' | 'table' | 'none';
export type RecordStatus = 'success' | 'skipped' | 'failed' | 'would-create' | 'would-update' | 'would-skip';

export interface LookupIssue {
  attribute: string;
  entity: string;
  sourceId: string;
  name?: string;
  reason: 'missing' | 'multiple' | 'error';
  detail?: string;
  action: UnresolvedBehaviour | MultipleBehaviour;
}

export interface RecordLog {
  at: string;
  table: string;
  sourceId: string;
  /** Primary name of the source record. */
  name?: string;
  targetId?: string;
  operation: RecordOperation;
  status: RecordStatus;
  errorCode?: string;
  errorMessage?: string;
  lookupIssues?: LookupIssue[];
  /** Kept only for failed records (enables retry / export of failures). */
  record?: MigrationRecord;
}

export interface TableRunSummary {
  table: string;
  status: TableRunStatus;
  retrieved: number;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  unresolvedLookups: number;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
}

export interface MigrationReport {
  planName: string;
  mode: MigrationMode;
  dryRun: boolean;
  source?: EnvironmentRef;
  target?: EnvironmentRef;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  tables: TableRunSummary[];
  logs: RecordLog[];
  /** True when the in-memory log was capped (counters stay exact). */
  logTruncated?: boolean;
  relinkPass?: { attempted: number; succeeded: number; failed: number };
}

export const DEFAULT_OPERATION: TableOperationSettings = {
  identity: 'preserve',
  onExisting: 'update',
  matchAttributes: [],
  upsertKey: 'guid',
  applyState: false,
  preserveCreatedOn: false,
  pageSize: 250,
  parallelism: 4,
  maxRecords: 0,
  bypassCustomLogic: false,
  suppressFlows: false,
};

export const DEFAULT_OPTIONS: MigrationOptions = {
  failFast: false,
  stagedLookups: true,
  autoDeferForwardReferences: true,
};
