import type { DataverseClient } from '../dataverse/DataverseClient';
import type { ODataCollection } from '../types/dataverse';
import { normalizeGuid } from '../utils/guid';

export const ENV_VAR_TYPES: Record<number, string> = {
  100000000: 'String',
  100000001: 'Number',
  100000002: 'Boolean',
  100000003: 'JSON',
  100000004: 'Data source',
  100000005: 'Secret',
};

export interface EnvironmentVariable {
  definitionId: string;
  schemaName: string;
  displayName: string;
  description: string;
  type: number;
  typeLabel: string;
  defaultValue: string | null;
  /** Current environment value (environmentvariablevalue), null when none. */
  currentValue: string | null;
  valueId: string | null;
  /** Effective value: current value if present, otherwise default. */
  effectiveValue: string | null;
  isManaged: boolean;
  isRequired: boolean;
  modifiedOn?: string;
}

export interface RelatedSolution {
  solutionId: string;
  uniqueName: string;
  friendlyName: string;
  isManaged: boolean;
  version?: string;
}

const ENV_VAR_COMPONENT_TYPE = 380;

export function mapDefinition(row: Record<string, any>): EnvironmentVariable {
  const values: any[] = row.environmentvariabledefinition_environmentvariablevalue ?? [];
  const v = values[0];
  const type = Number(row.type);
  const currentValue = v ? (v.value ?? null) : null;
  return {
    definitionId: row.environmentvariabledefinitionid,
    schemaName: row.schemaname,
    displayName: row.displayname ?? row.schemaname,
    description: row.description ?? '',
    type,
    typeLabel: ENV_VAR_TYPES[type] ?? row['type@OData.Community.Display.V1.FormattedValue'] ?? String(type),
    defaultValue: row.defaultvalue ?? null,
    currentValue,
    valueId: v?.environmentvariablevalueid ?? null,
    effectiveValue: currentValue ?? row.defaultvalue ?? null,
    isManaged: !!row.ismanaged,
    isRequired: !!row.isrequired,
    modifiedOn: row.modifiedon,
  };
}

/** Validate a proposed value against the variable type before sending it. */
export function validateEnvVarValue(type: number, value: string): string | null {
  switch (type) {
    case 100000001:
      return value.trim() !== '' && Number.isFinite(Number(value)) ? null : 'Value must be a number.';
    case 100000002:
      return ['yes', 'no', 'true', 'false'].includes(value.trim().toLowerCase()) ? null : 'Boolean values must be "yes"/"no" (or true/false).';
    case 100000003:
      try {
        JSON.parse(value);
        return null;
      } catch (e) {
        return `Invalid JSON: ${(e as Error).message}`;
      }
    case 100000005:
      return 'Secret variables reference Azure Key Vault and are not editable from PPSC.';
    default:
      return null;
  }
}

export const EnvironmentVariableService = {
  async list(client: DataverseClient): Promise<EnvironmentVariable[]> {
    const rows = await client.getAll<Record<string, any>>(
      'environmentvariabledefinitions?$select=environmentvariabledefinitionid,schemaname,displayname,description,type,defaultvalue,ismanaged,isrequired,modifiedon' +
        '&$expand=environmentvariabledefinition_environmentvariablevalue($select=environmentvariablevalueid,value,modifiedon)&$orderby=schemaname',
    );
    return rows.map(mapDefinition);
  },

  /** Update the current value, creating the environmentvariablevalue row if missing. */
  async setValue(client: DataverseClient, variable: EnvironmentVariable, value: string): Promise<void> {
    const err = validateEnvVarValue(variable.type, value);
    if (err) throw new Error(err);
    if (variable.valueId) {
      await client.patch(`environmentvariablevalues(${normalizeGuid(variable.valueId)})`, { value }, {
        operation: `Update env var value ${variable.schemaName}`,
        headers: { 'If-Match': '*' },
      });
    } else {
      await client.create('environmentvariablevalues', {
        schemaname: `${variable.schemaName}_value`.slice(0, 100),
        value,
        'EnvironmentVariableDefinitionId@odata.bind': `/environmentvariabledefinitions(${normalizeGuid(variable.definitionId)})`,
      }, { operation: `Create env var value ${variable.schemaName}` });
    }
  },

  async deleteValue(client: DataverseClient, variable: EnvironmentVariable): Promise<void> {
    if (!variable.valueId) throw new Error('This variable has no current environment value to delete.');
    await client.delete(`environmentvariablevalues(${normalizeGuid(variable.valueId)})`, { operation: `Delete env var value ${variable.schemaName}` });
  },

  async updateDefault(client: DataverseClient, variable: EnvironmentVariable, value: string): Promise<void> {
    const err = validateEnvVarValue(variable.type, value);
    if (err) throw new Error(err);
    await client.patch(`environmentvariabledefinitions(${normalizeGuid(variable.definitionId)})`, { defaultvalue: value }, {
      operation: `Update env var default ${variable.schemaName}`,
      headers: { 'If-Match': '*' },
    });
  },

  async relatedSolutions(client: DataverseClient, definitionId: string): Promise<RelatedSolution[]> {
    const r = await client.get<ODataCollection<any>>(
      `solutioncomponents?$select=solutioncomponentid&$filter=objectid eq ${normalizeGuid(definitionId)} and componenttype eq ${ENV_VAR_COMPONENT_TYPE}` +
        '&$expand=solutionid($select=solutionid,uniquename,friendlyname,ismanaged,version)',
    );
    return r.value
      .map((c) => c.solutionid)
      .filter(Boolean)
      .map((s: any) => ({ solutionId: s.solutionid, uniqueName: s.uniquename, friendlyName: s.friendlyname, isManaged: !!s.ismanaged, version: s.version }));
  },
};
