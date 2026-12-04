import { z } from 'zod';

export type EditorKind =
  | 'text'
  | 'memo'
  | 'integer'
  | 'bigint'
  | 'decimal'
  | 'double'
  | 'money'
  | 'date'
  | 'datetime'
  | 'boolean'
  | 'choice'
  | 'multichoice'
  | 'lookup'
  | 'customer'
  | 'owner'
  | 'state'
  | 'status'
  | 'image'
  | 'file'
  | 'readonly';

export type RequiredLevel = 'None' | 'SystemRequired' | 'ApplicationRequired' | 'Recommended';
export type DateTimeBehavior = 'UserLocal' | 'DateOnly' | 'TimeZoneIndependent';

export interface EditorOption {
  value: number;
  label: string;
  /** For status options: the state value this status belongs to. */
  state?: number;
}

/** Fully resolved, editor-ready attribute definition (metadata driven). */
export interface EditorAttribute {
  logicalName: string;
  schemaName: string;
  displayName: string;
  attributeType: string;
  typeName: string;
  kind: EditorKind;
  /** What the editor would be if the column were editable (used for display). */
  valueKind: EditorKind;
  editable: boolean;
  readOnlyReason?: string;
  /** Whether the column can be set when creating a record (IsValidForCreate etc.). */
  createEditable?: boolean;
  createReadOnlyReason?: string;
  requiredLevel: RequiredLevel;
  isSecured: boolean;
  isPrimaryId: boolean;
  isPrimaryName: boolean;
  isCustom: boolean;
  /** Parent column for derived/virtual columns (e.g. createdbyname → createdby). */
  attributeOf?: string;
  sourceType?: number;
  maxLength?: number;
  format?: string;
  minValue?: number;
  maxValue?: number;
  precision?: number;
  precisionSource?: number;
  dateTimeBehavior?: DateTimeBehavior;
  dateFormat?: 'DateOnly' | 'DateAndTime';
  options?: EditorOption[];
  isGlobalChoice?: boolean;
  globalChoiceName?: string;
  trueLabel?: string;
  falseLabel?: string;
  targets?: string[];
  /** target table → single-valued navigation property for @odata.bind */
  navigationProperties?: Record<string, string>;
  maxSizeInKB?: number;
}

export interface LookupValue {
  entity: string;
  id: string;
  name?: string;
}

export interface FileValue {
  fileName: string;
  base64: string;
  size: number;
  mimeType?: string;
}

/** Editor value types per kind (Web API friendly, except multichoice[] and lookup objects). */
export type EditorValue = string | number | boolean | number[] | LookupValue | FileValue | null;

export interface ValidationResult {
  error?: string;
  warning?: string;
}

export interface ChangeEntry {
  logicalName: string;
  kind: EditorKind;
  original: EditorValue;
  proposed: EditorValue;
  validation: ValidationResult;
  modified: boolean;
}

export type ChangeSet = Record<string, ChangeEntry>;

const LookupValueSchema = z.object({ entity: z.string().min(1), id: z.string().uuid(), name: z.string().optional() });
const FileValueSchema = z.object({ fileName: z.string().min(1), base64: z.string(), size: z.number().nonnegative(), mimeType: z.string().optional() });

export const EditorValueSchema = z.union([z.string(), z.number(), z.boolean(), z.array(z.number().int()), LookupValueSchema, FileValueSchema, z.null()]);

export const ChangeEntrySchema = z.object({
  logicalName: z.string().min(1),
  kind: z.string(),
  original: EditorValueSchema,
  proposed: EditorValueSchema,
  validation: z.object({ error: z.string().optional(), warning: z.string().optional() }),
  modified: z.boolean(),
});

export interface UpdateHistoryEntry {
  id: string;
  at: string;
  environmentId: string;
  environmentName: string;
  entity: string;
  recordId: string;
  attributes: string[];
  status: number;
  ok: boolean;
  durationMs: number;
  customSync: boolean;
  customAsync: boolean;
  suppressFlows: boolean;
  impersonatedAs?: string;
  error?: string;
  requestId?: string;
  correlationId?: string;
}
