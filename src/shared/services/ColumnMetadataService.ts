import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import type { Label } from '../types/dataverse';
import { formatDateTime, labelText, languageName } from '../utils/format';
import { ChoiceService, type ChoiceSet } from './ChoiceService';

/** One column as the Web API returns it: common properties plus those of its own type. */
export type RawColumn = Record<string, unknown> & { LogicalName: string; SchemaName?: string; AttributeType?: string };
export interface Fact { label: string; value: string; hint?: string }
export interface FactGroup { title: string; facts: Fact[] }
export interface ColumnDetail { raw: RawColumn; choices: ChoiceSet | null; /** The column has choices, but they could not be read. */ choicesMissing: boolean; groups: FactGroup[] }

const REQUIRED: Record<string, string> = { None: 'Optional', Recommended: 'Business recommended', ApplicationRequired: 'Business required', SystemRequired: 'System required' };
const SOURCE: Record<number, string> = { 0: 'Simple', 1: 'Calculated', 2: 'Rollup', 3: 'Formula (Power Fx)' };
const yes = (v: unknown) => (v ? 'Yes' : 'No');
const managed = (v: unknown) => (v && typeof v === 'object' ? (v as { Value?: unknown }).Value : v);

/** The readable facts of a column, grouped. A property that the column type does not have is left out. Pure. */
export function describeColumn(c: RawColumn): FactGroup[] {
  const group = (title: string, rows: [string, unknown, string?][]): FactGroup => ({
    title, facts: rows.filter(([, v]) => v !== undefined && v !== null && v !== '').map(([label, v, hint]) => ({ label, value: String(v), ...(hint ? { hint } : {}) })),
  });
  const has = (k: string) => c[k] !== undefined && c[k] !== null;
  const names = ((c.DisplayName as Label | undefined)?.LocalizedLabels ?? []).map((l) => `${l.Label} (${languageName(l.LanguageCode)})`);
  const type = (managed(c.AttributeTypeName) as string | undefined)?.replace(/Type$/, '') ?? c.AttributeType;
  const bool = (k: string) => (has(k) ? yes(managed(c[k])) : undefined);
  const size = has('MaxSizeInKB') ? `${Number(c.MaxSizeInKB).toLocaleString()} KB` : undefined;
  return [
    group('General', [
      ['Display name', labelText(c.DisplayName as Label)],
      ['Logical name', c.LogicalName],
      ['Schema name', c.SchemaName],
      ['Data type', type],
      ['Description', labelText(c.Description as Label)],
      ['Required', REQUIRED[String(managed(c.RequiredLevel))] ?? managed(c.RequiredLevel)],
      ['Translations', names.length > 1 ? names.join(', ') : undefined],
    ]),
    group('Type details', [
      ['Source', has('SourceType') ? SOURCE[Number(c.SourceType)] ?? c.SourceType : undefined],
      ['Maximum length', c.MaxLength],
      ['Database length', has('DatabaseLength') && c.DatabaseLength !== c.MaxLength ? c.DatabaseLength : undefined],
      ['Format', managed(c.FormatName) ?? c.Format],
      ['Autonumber', c.AutoNumberFormat],
      ['Smallest value', c.MinValue], ['Largest value', c.MaxValue],
      ['Decimal places', c.Precision],
      ['Precision comes from', c.PrecisionSource === 0 ? 'This column' : c.PrecisionSource === 1 ? 'Organization setting' : c.PrecisionSource === 2 ? 'Currency' : undefined],
      ['Base currency column', c.CalculationOf],
      ['Date behaviour', managed(c.DateTimeBehavior), 'UserLocal is stored in UTC and shown in each user’s time zone.'],
      ['Default value', c.DefaultValue ?? (Number(c.DefaultFormValue) >= 0 ? c.DefaultFormValue : undefined)],
      ['Looks up', Array.isArray(c.Targets) && c.Targets.length ? c.Targets.join(', ') : undefined],
      ['Maximum size', size],
      ['Part of', c.AttributeOf, 'Filled by the platform from this column.'],
    ]),
    group('What it allows', [
      ['Set when creating', bool('IsValidForCreate')], ['Change later', bool('IsValidForUpdate')], ['Read', bool('IsValidForRead')],
      ['Primary key', c.IsPrimaryId ? 'Yes' : undefined], ['Primary name', c.IsPrimaryName ? 'Yes' : undefined],
      ['Can be on a form', bool('IsValidForForm')], ['Can be in a view', bool('IsValidForGrid')],
      ['In Advanced Find', bool('IsValidForAdvancedFind')], ['Searchable', bool('IsSearchable')], ['Sortable', bool('IsSortableEnabled')], ['Filterable', bool('IsFilterable')],
      ['In Dataverse search', bool('IsGlobalFilterEnabled')],
    ]),
    group('Security and auditing', [
      ['Column security', c.IsSecured === undefined ? undefined : c.IsSecured ? 'On' : 'Off', c.IsSecured ? 'Only users with a column security profile see or change it.' : undefined],
      ['Can be secured', c.CanBeSecuredForRead === undefined ? undefined : `Read ${yes(c.CanBeSecuredForRead)}, create ${yes(c.CanBeSecuredForCreate)}, update ${yes(c.CanBeSecuredForUpdate)}`],
      ['Auditing', managed(c.IsAuditEnabled) === undefined ? undefined : managed(c.IsAuditEnabled) ? 'On' : 'Off', 'Works only when auditing is also on for the table and the environment.'],
    ]),
    group('Origin', [
      ['Custom column', bool('IsCustomAttribute')], ['Managed', bool('IsManaged')], ['Customizable', bool('IsCustomizable')], ['Can be renamed', bool('IsRenameable')],
      ['Introduced in version', c.IntroducedVersion], ['Created', c.CreatedOn && !String(c.CreatedOn).startsWith('1900') ? formatDateTime(String(c.CreatedOn)) : undefined], ['Changed', c.ModifiedOn && !String(c.ModifiedOn).startsWith('1900') ? formatDateTime(String(c.ModifiedOn)) : undefined],
      ['Column number', c.ColumnNumber], ['Metadata ID', c.MetadataId],
    ]),
  ].filter((g) => g.facts.length);
}

const HAS_CHOICES = new Set(['Picklist', 'State', 'Status', 'Boolean']);

export const ColumnMetadataService = {
  async get(client: DataverseClient, table: string, column: string): Promise<ColumnDetail> {
    const raw = await client.get<RawColumn>(`EntityDefinitions(LogicalName=${odataString(table)})/Attributes(LogicalName=${odataString(column)})`);
    const withChoices = HAS_CHOICES.has(String(raw.AttributeType)) || managed(raw.AttributeTypeName) === 'MultiSelectPicklistType';
    const choices = withChoices ? (await ChoiceService.listForEntity(client, table).catch(() => [])).find((x) => x.attribute === column) ?? null : null;
    return { raw, choices, choicesMissing: withChoices && !choices?.options.length, groups: describeColumn(raw) };
  },
};
