import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import type { Label, ODataCollection, OptionMetadata, OptionSetMetadata } from '../types/dataverse';
import { labelText } from '../utils/format';

export interface ChoiceOption {
  value: number;
  label: string;
  labels: Record<number, string>;
  description?: string;
  color?: string | null;
  state?: number;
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
}

function mapOption(o: OptionMetadata): ChoiceOption {
  const labels: Record<number, string> = {};
  for (const l of o.Label?.LocalizedLabels ?? []) labels[l.LanguageCode] = l.Label;
  return { value: o.Value, label: labelText(o.Label), labels, description: labelText(o.Description), color: o.Color, state: o.State };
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
}

export const ChoiceService = {
  async listGlobal(client: DataverseClient): Promise<ChoiceSet[]> {
    const r = await client.get<ODataCollection<OptionSetMetadata>>('GlobalOptionSetDefinitions');
    return r.value
      .filter((o) => o.Options || o.TrueOption)
      .map((o) => ({
        key: `global:${o.Name}`,
        name: o.Name,
        displayName: labelText(o.DisplayName) || o.Name,
        isGlobal: true,
        kind: 'Global' as const,
        globalName: o.Name,
        options: optionsOf(o),
        metadataId: o.MetadataId,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },

  /** All choice-type columns on a table (local and global-bound). */
  async listForEntity(client: DataverseClient, entity: string): Promise<ChoiceSet[]> {
    const base = `EntityDefinitions(LogicalName=${odataString(entity)})/Attributes`;
    const kinds: [ChoiceSet['kind'], string][] = [
      ['Picklist', 'PicklistAttributeMetadata'],
      ['MultiSelectPicklist', 'MultiSelectPicklistAttributeMetadata'],
      ['State', 'StateAttributeMetadata'],
      ['Status', 'StatusAttributeMetadata'],
      ['Boolean', 'BooleanAttributeMetadata'],
    ];
    const results = await Promise.all(
      kinds.map(async ([kind, cast]) => {
        const expand = kind === 'Picklist' || kind === 'MultiSelectPicklist' ? '$expand=OptionSet,GlobalOptionSet' : '$expand=OptionSet';
        const r = await client.get<ODataCollection<ChoiceAttr>>(`${base}/Microsoft.Dynamics.CRM.${cast}?$select=LogicalName,DisplayName&${expand}`).catch(() => ({ value: [] as ChoiceAttr[] }));
        return r.value.map((a): ChoiceSet => {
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
          };
        });
      }),
    );
    return results.flat().sort((a, b) => a.name.localeCompare(b.name));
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
