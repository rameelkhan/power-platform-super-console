import type { DataverseClient } from '../../dataverse/DataverseClient';
import { odataString } from '../../dataverse/DataverseClient';
import type { AttributeMetadata, EntityMetadataSummary, Label, ODataCollection } from '../../types/dataverse';
import { MetadataService } from '../MetadataService';

/**
 * Email template dynamic text ("placeholders").
 *
 * Dataverse email templates accept `{!<table>:<column>;}` anywhere in the subject or body. For columns that hold a
 * label or a date the value format is chosen with a suffix (Microsoft Learn, "Personalize emails with dynamic text"):
 *   lookup / owner / customer / choice / choices   {!table:column/@name;}
 *   date and time                                  {!table:column/@date;}  and  {!table:column/@time;}
 *   everything else (text, number, currency…)      {!table:column;}
 */

/** `label` is the placeholder type (what the placeholder returns); `sample` is what a recipient would read. */
export interface PlaceholderVariant { label: string; text: string; sample: string }

export interface PlaceholderRow {
  table: string;
  tableDisplayName: string;
  column: string;
  displayName: string;
  /** Column type as shown to people (Text, Lookup, Choice, Date and time, …). */
  type: string;
  /** The main placeholder to paste into a template. */
  placeholder: string;
  /** Every usable form of the placeholder (for example date AND time). */
  variants: PlaceholderVariant[];
}

const labelOf = (l?: Label) => l?.UserLocalizedLabel?.Label ?? l?.LocalizedLabels?.[0]?.Label ?? '';

/** Column types that never hold a value an e-mail can show. */
const SKIP_TYPES = new Set(['Uniqueidentifier', 'Image', 'File', 'ManagedProperty', 'EntityName', 'CalendarRules', 'PartyList', 'Virtual']);


/** An illustrative value for a text column, guessed from its name (the real value comes from the record). */
export function sampleText(column: string, displayName = ''): string {
  const n = `${column} ${displayName}`.toLowerCase();
  if (/email/.test(n)) return 'jane.doe@contoso.com';
  if (/(phone|mobile|fax)/.test(n)) return '+1 (425) 555-0123';
  if (/(url|website|web site|link)/.test(n)) return 'https://www.contoso.com';
  if (/first ?name/.test(n)) return 'Jane';
  if (/last ?name/.test(n)) return 'Doe';
  if (/(full ?name|contact name)/.test(n)) return 'Jane Doe';
  if (/(job ?title|title)/.test(n)) return 'Account Manager';
  if (/(city)/.test(n)) return 'Seattle';
  if (/(state|province)/.test(n)) return 'WA';
  if (/(country)/.test(n)) return 'United States';
  if (/(postal|zip)/.test(n)) return '98052';
  if (/(street|address|line1)/.test(n)) return '1 Microsoft Way';
  if (/(number|code|ref|no$)/.test(n)) return 'ABC-1001';
  if (/(^|\W)name($|\W)/.test(n)) return 'Contoso Ltd';
  return 'Sample text';
}

const LOOKUP_SAMPLE = 'Contoso Ltd';

export const placeholder = (table: string, column: string, suffix = '') => `{!${table}:${column}${suffix};}`;

/** The placeholder row of one column, or null when the column cannot be used in an e-mail template. Pure. */
export function placeholderForAttribute(table: string, tableDisplayName: string, a: AttributeMetadata): PlaceholderRow | null {
  if (a.IsValidForRead === false) return null;
  if (a.AttributeOf) return null; // generated "…name" / "…yominame" companions of lookups and choices
  const typeName = (a.AttributeTypeName?.Value ?? '').replace(/Type$/, '');
  const multi = /MultiSelectPicklist/i.test(a.AttributeTypeName?.Value ?? '');
  const t = multi ? 'MultiSelectPicklist' : a.AttributeType;
  if (!multi && SKIP_TYPES.has(t)) return null;
  const col = a.LogicalName;
  let type: string;
  let variants: PlaceholderVariant[];
  const name = labelOf(a.DisplayName);
  const v = (label: string, suffix: string, sample: string): PlaceholderVariant => ({ label, text: placeholder(table, col, suffix), sample });
  switch (t) {
    case 'Lookup': case 'Owner': case 'Customer':
      type = 'Lookup'; variants = [v('Name of the related record', '/@name', col === 'ownerid' || /^(owner|createdby|modifiedby)/.test(col) ? 'Jane Doe' : LOOKUP_SAMPLE)]; break;
    case 'Picklist': case 'State': case 'Status':
      type = t === 'Picklist' ? 'Choice' : t; variants = [v('Label of the selected choice', '/@name', t === 'State' ? 'Active' : t === 'Status' ? 'Active' : 'Preferred')]; break;
    case 'MultiSelectPicklist':
      type = 'Choices'; variants = [v('Labels of the selected choices', '/@name', 'Email; Phone')]; break;
    case 'DateTime':
      type = 'Date and time'; variants = [v('Date', '/@date', '12/22/2026'), v('Time', '/@time', '2:30 PM')]; break;
    case 'Boolean': type = 'Yes/No'; variants = [v('Text value', '', 'Yes')]; break;
    case 'String': type = 'Text'; variants = [v('Text value', '', sampleText(col, name))]; break;
    case 'Memo': type = 'Multiple lines of text'; variants = [v('Text value', '', 'Sample multi-line text for this column.')]; break;
    case 'Integer': case 'BigInt': type = 'Whole number'; variants = [v('Number', '', '42')]; break;
    case 'Decimal': case 'Double': type = 'Number'; variants = [v('Number', '', '1,234.56')]; break;
    case 'Money': type = 'Currency'; variants = [v('Currency amount', '', '$1,250.00')]; break;
    default: type = typeName || t; variants = [v('Text value', '', 'Sample value')];
  }
  return { table, tableDisplayName, column: col, displayName: name || col, type, placeholder: variants[0].text, variants };
}

export function placeholdersForTable(table: string, tableDisplayName: string, attrs: AttributeMetadata[]): PlaceholderRow[] {
  const out: PlaceholderRow[] = [];
  for (const a of attrs) { const r = placeholderForAttribute(table, tableDisplayName, a); if (r) out.push(r); }
  return out.sort((a, b) => a.column.localeCompare(b.column));
}

/** One line per placeholder, grouped by table. */
export function placeholdersToText(rows: PlaceholderRow[]): string {
  const lines: string[] = [];
  let cur = '';
  for (const r of rows) {
    if (r.table !== cur) { if (cur) lines.push(''); lines.push(`# ${r.tableDisplayName} (${r.table})`); cur = r.table; }
    lines.push(r.variants.map((v) => `${v.text}  →  ${v.sample}`).join('   |   ') + `   ← ${r.displayName}`);
  }
  return lines.join('\n');
}

/** Flat rows for CSV / JSON. */
export function placeholdersToRecords(rows: PlaceholderRow[]): Record<string, string>[] {
  return rows.map((r) => ({
    'Table': r.table, 'Table display name': r.tableDisplayName, 'Column': r.column, 'Display name': r.displayName, 'Type': r.type,
    'Placeholder': r.placeholder, 'Placeholder type': r.variants[0].label, 'Sample result': r.variants[0].sample,
    'All placeholders': r.variants.map((v) => `${v.text} (${v.label}: ${v.sample})`).join(' | '),
  }));
}

export const EmailTemplateService = {
  /** Tables people can pick (private/system plumbing tables without a display name are still listed by logical name). */
  async tables(client: DataverseClient): Promise<EntityMetadataSummary[]> {
    return MetadataService.listEntities(client);
  },

  async forTable(client: DataverseClient, table: string): Promise<PlaceholderRow[]> {
    const ent = await MetadataService.getEntity(client, table);
    return placeholdersForTable(ent.LogicalName, labelOf(ent.DisplayName) || ent.LogicalName, await MetadataService.getAttributes(client, ent.LogicalName));
  },

  /**
   * Placeholders of many tables. One light metadata request per table, a few at a time.
   * A table that cannot be read is reported in `failed` and skipped; everything else is returned.
   */
  async forTables(client: DataverseClient, tables: EntityMetadataSummary[], onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<{ rows: PlaceholderRow[]; failed: string[] }> {
    const rows: PlaceholderRow[] = [];
    const failed: string[] = [];
    let done = 0;
    let next = 0;
    const worker = async () => {
      while (next < tables.length && !signal?.aborted) {
        const t = tables[next++];
        try {
          const r = await client.get<ODataCollection<AttributeMetadata>>(
            `EntityDefinitions(LogicalName=${odataString(t.LogicalName)})/Attributes?$select=LogicalName,AttributeType,AttributeTypeName,DisplayName,IsValidForRead,AttributeOf`);
          rows.push(...placeholdersForTable(t.LogicalName, labelOf(t.DisplayName) || t.LogicalName, r.value));
        } catch { failed.push(t.LogicalName); }
        onProgress?.(++done, tables.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, tables.length) }, worker));
    rows.sort((a, b) => a.table.localeCompare(b.table) || a.column.localeCompare(b.column));
    return { rows, failed: failed.sort() };
  },
};
