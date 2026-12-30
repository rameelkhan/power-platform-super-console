import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import type { Label, ManagedBoolean, ODataCollection, OptionMetadata, OptionSetMetadata } from '../types/dataverse';
import { labelText } from '../utils/format';

export interface ChoiceOption {
  value: number;
  label: string;
  labels: Record<number, string>;
  description?: string;
  descriptions?: Record<number, string>;
  color?: string | null;
  state?: number;
  externalValue?: string;
  hidden?: boolean;
}

export interface ChoiceSet {
  key: string;
  name: string;
  displayName: string;
  isGlobal: boolean;
  kind: 'Picklist' | 'MultiSelectPicklist' | 'State' | 'Status' | 'Boolean' | 'Global';
  entity?: string;
  attribute?: string;
  globalName?: string;
  options: ChoiceOption[];
  metadataId?: string;
  /** Yes/No choice: exactly two options, also when it is global. */
  twoOptions?: boolean;
  /** Why the choice cannot be changed. */
  locked?: string;
}

const lockedReason = (m: { IsCustomizable?: ManagedBoolean } | null | undefined, what: string) => (m?.IsCustomizable?.Value === false ? `The publisher of this ${what} does not allow changes.` : undefined);

function mapGlobal(o: OptionSetMetadata): ChoiceSet {
  return {
    key: `global:${o.Name}`,
    name: o.Name,
    displayName: labelText(o.DisplayName) || o.Name,
    isGlobal: true,
    kind: 'Global',
    globalName: o.Name,
    options: optionsOf(o),
    metadataId: o.MetadataId,
    twoOptions: !!o.TrueOption,
    locked: lockedReason(o, 'choice'),
  };
}

function mapOption(o: OptionMetadata): ChoiceOption {
  const labels: Record<number, string> = {};
  for (const l of o.Label?.LocalizedLabels ?? []) labels[l.LanguageCode] = l.Label;
  const descriptions: Record<number, string> = {};
  for (const l of o.Description?.LocalizedLabels ?? []) descriptions[l.LanguageCode] = l.Label;
  return { value: o.Value, label: labelText(o.Label), labels, description: labelText(o.Description), descriptions, color: o.Color, state: o.State, externalValue: o.ExternalValue || undefined, hidden: o.IsHidden || undefined };
}

export function optionsOf(os: OptionSetMetadata | undefined): ChoiceOption[] {
  if (!os) return [];
  if (os.Options) return os.Options.map(mapOption);
  return [os.FalseOption, os.TrueOption].filter(Boolean).map((o) => mapOption(o as OptionMetadata));
}

interface ChoiceAttr {
  LogicalName: string;
  DisplayName?: Label;
  OptionSet?: OptionSetMetadata;
  GlobalOptionSet?: OptionSetMetadata | null;
  IsCustomizable?: ManagedBoolean;
}

const CASTS: [ChoiceSet['kind'], string][] = [
  ['Picklist', 'PicklistAttributeMetadata'],
  ['MultiSelectPicklist', 'MultiSelectPicklistAttributeMetadata'],
  ['State', 'StateAttributeMetadata'],
  ['Status', 'StatusAttributeMetadata'],
  ['Boolean', 'BooleanAttributeMetadata'],
];
const columnQuery = (kind: ChoiceSet['kind']) => `$select=LogicalName,DisplayName,IsCustomizable&$expand=OptionSet${kind === 'Picklist' || kind === 'MultiSelectPicklist' ? ',GlobalOptionSet' : ''}`;

function mapColumn(a: ChoiceAttr, kind: ChoiceSet['kind'], entity: string): ChoiceSet {
  // Dataverse can also fill GlobalOptionSet for a local choice; only its IsGlobal flag tells them apart.
  const isGlobal = a.GlobalOptionSet ? a.GlobalOptionSet.IsGlobal !== false : !!a.OptionSet?.IsGlobal;
  const os = isGlobal ? a.GlobalOptionSet ?? a.OptionSet : a.OptionSet ?? a.GlobalOptionSet ?? undefined;
  return {
    key: `${entity}.${a.LogicalName}`,
    name: a.LogicalName,
    displayName: labelText(a.DisplayName) || a.LogicalName,
    isGlobal,
    kind,
    entity,
    attribute: a.LogicalName,
    globalName: isGlobal ? os?.Name : undefined,
    options: optionsOf(os),
    metadataId: os?.MetadataId,
    twoOptions: kind === 'Boolean',
    locked: isGlobal ? lockedReason(os, 'choice') : lockedReason(a, 'column'),
  };
}

export const ChoiceService = {
  async listGlobal(client: DataverseClient): Promise<ChoiceSet[]> {
    const r = await client.get<ODataCollection<OptionSetMetadata>>('GlobalOptionSetDefinitions');
    return r.value
      .filter((o) => o.Options || o.TrueOption)
      .map(mapGlobal)
      .sort((a, b) => a.name.localeCompare(b.name));
  },

  /** All choice-type columns on a table (local and global-bound). */
  async listForEntity(client: DataverseClient, entity: string): Promise<ChoiceSet[]> {
    const base = `EntityDefinitions(LogicalName=${odataString(entity)})/Attributes`;
    const results = await Promise.all(
      CASTS.map(async ([kind, cast]) => {
        const r = await client.get<ODataCollection<ChoiceAttr>>(`${base}/Microsoft.Dynamics.CRM.${cast}?${columnQuery(kind)}`).catch(() => ({ value: [] as ChoiceAttr[] }));
        return r.value.map((a) => mapColumn(a, kind, entity));
      }),
    );
    return results.flat().sort((a, b) => a.name.localeCompare(b.name));
  },

  /** Read one choice again, past the metadata cache of Dataverse. */
  async read(client: DataverseClient, c: ChoiceSet): Promise<ChoiceSet> {
    const headers = { Consistency: 'Strong' };
    if (c.entity && c.attribute) {
      const cast = CASTS.find(([kind]) => kind === c.kind)![1];
      const a = await client.get<ChoiceAttr>(`EntityDefinitions(LogicalName=${odataString(c.entity)})/Attributes(LogicalName=${odataString(c.attribute)})/Microsoft.Dynamics.CRM.${cast}?${columnQuery(c.kind)}`, { headers });
      return mapColumn(a, c.kind, c.entity);
    }
    return mapGlobal(await client.get<OptionSetMetadata>(`GlobalOptionSetDefinitions(Name=${odataString(c.name)})`, { headers }));
  },

  /**
   * Update one option label (local or global) with label merging. Returns the global choice that was changed, if any.
   * When Dataverse says that the choice is not global, the column's own choice is updated instead.
   */
  async updateOptionLabel(
    client: DataverseClient,
    target: { entity?: string; attribute?: string; globalName?: string },
    value: number,
    labels: { label: string; languageCode: number }[],
  ): Promise<string | undefined> {
    const body: Record<string, unknown> = {
      Value: value,
      Label: { LocalizedLabels: labels.map((l) => ({ Label: l.label, LanguageCode: l.languageCode })) },
      MergeLabels: true,
    };
    const local = { EntityLogicalName: target.entity, AttributeLogicalName: target.attribute };
    try {
      await client.action('UpdateOptionValue', { ...body, ...(target.globalName ? { OptionSetName: target.globalName } : local) }, { operation: 'UpdateOptionValue' });
      return target.globalName;
    } catch (e) {
      if (!target.globalName || !target.entity || !target.attribute || !/option set is not global/i.test((e as Error).message)) throw e;
      await client.action('UpdateOptionValue', { ...body, ...local }, { operation: 'UpdateOptionValue' });
      return undefined;
    }
  },
};
