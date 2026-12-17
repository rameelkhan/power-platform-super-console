import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import type { AttributeMetadata } from '../types/dataverse';
import { normalizeGuid } from '../utils/guid';
import { resolveNavigation } from './CloneService';
import { ChoiceService } from './ChoiceService';
import { createRng } from './DataGeneratorService';
import { MetadataService } from './MetadataService';

/**
 * Sample Web API request bodies for a table.
 *
 * Values are random, but everything that must be valid in the environment is taken from it:
 *   - choice and multi-select values are real option values of the column (multi-select as "1,2,3")
 *   - lookups bind to real records that exist in the environment (`<nav>@odata.bind`)
 * Columns the API would reject on create (read-only, calculated, system, file / image) are left out.
 */

export interface SampleOptions {
  /** Only columns that must be filled (required / business-required). */
  requiredOnly?: boolean;
  /** Leave lookups out. */
  noLookups?: boolean;
  /** Number of records (more than one produces an array). */
  count?: number;
  seed?: number;
}

export interface SampleResult {
  body: unknown;
  /** What was left out or could not be filled, in words. */
  notes: string[];
}

const SKIP_NAMES = /^(statecode|statuscode|createdon|modifiedon|createdby|modifiedby|createdonbehalfby|modifiedonbehalfby|versionnumber|importsequencenumber|overriddencreatedon|timezoneruleversionnumber|utcconversiontimezonecode|ownerid|owninguser|owningteam|owningbusinessunit|organizationid|processid|stageid|traversedpath|exchangerate|transactioncurrencyid)$/;
const SKIP_TYPES = /^(Virtual|Uniqueidentifier|EntityName|ManagedProperty|File|Image|State|Status|PartyList|CalendarRules)$/;

const WORDS = ['Alpha', 'Bravo', 'Cedar', 'Delta', 'Ember', 'Falcon', 'Garnet', 'Harbor', 'Iris', 'Juniper', 'Kestrel', 'Lumen', 'Maple', 'Nimbus', 'Orchid', 'Pioneer', 'Quartz', 'River', 'Summit', 'Tundra'];
const FIRST = ['Amira', 'Liam', 'Noor', 'Omar', 'Sara', 'Yusuf', 'Hana', 'Daniel', 'Lina', 'Karim'];
const LAST = ['Haddad', 'Nasser', 'Smith', 'Khan', 'Alvarez', 'Chen', 'Mahmoud', 'Okafor', 'Rossi', 'Tanaka'];

export function writableColumns(attrs: AttributeMetadata[], o: SampleOptions = {}): AttributeMetadata[] {
  return attrs.filter((a) => {
    if (!a.IsValidForCreate || a.IsPrimaryId || a.AttributeOf || a.IsLogical) return false;
    if (a.SourceType === 1 || a.SourceType === 2) return false; // calculated / rollup
    if (SKIP_NAMES.test(a.LogicalName) || SKIP_TYPES.test(a.AttributeType)) return false;
    if (o.requiredOnly && !/^(ApplicationRequired|SystemRequired)$/.test(a.RequiredLevel?.Value ?? '')) return false;
    return true;
  });
}

type Rng = () => number;
const pick = <T,>(r: Rng, list: T[]): T => list[Math.floor(r() * list.length)];
const int = (r: Rng, min: number, max: number) => Math.floor(r() * (max - min + 1)) + min;

function textFor(a: AttributeMetadata, r: Rng): string {
  const n = a.LogicalName.toLowerCase();
  let v: string;
  if (a.Format === 'Email' || n.includes('email')) v = `${pick(r, FIRST).toLowerCase()}.${pick(r, LAST).toLowerCase()}${int(r, 1, 99)}@example.com`;
  else if (a.Format === 'Url' || /(url|website)$/.test(n)) v = `https://www.${pick(r, WORDS).toLowerCase()}${int(r, 1, 99)}.example.com`;
  else if (a.Format === 'Phone' || /phone|mobile|fax/.test(n)) v = `+1 555 ${int(r, 100, 999)} ${int(r, 1000, 9999)}`;
  else if (/firstname/.test(n)) v = pick(r, FIRST);
  else if (/lastname/.test(n)) v = pick(r, LAST);
  else if (/fullname|contactname/.test(n)) v = `${pick(r, FIRST)} ${pick(r, LAST)}`;
  else if (/city/.test(n)) v = pick(r, ['Dubai', 'London', 'Toronto', 'Berlin', 'Singapore']);
  else if (/postal|zip/.test(n)) v = String(int(r, 10000, 99999));
  else if (/name$|^name|title|subject/.test(n)) v = `${pick(r, WORDS)} ${pick(r, WORDS)} ${int(r, 1, 999)}`;
  else if (a.AttributeType === 'Memo' || /description|notes|comments/.test(n)) v = `${pick(r, WORDS)} ${pick(r, WORDS)} sample text ${int(r, 1, 9999)}.`;
  else v = `${pick(r, WORDS)} ${int(r, 1, 9999)}`;
  return a.MaxLength && v.length > a.MaxLength ? v.slice(0, a.MaxLength) : v;
}

/** Pure value generator for one non-lookup column. Returns undefined when the column cannot be filled. */
export function sampleValue(a: AttributeMetadata, r: Rng, options?: { value: number }[]): unknown {
  switch (a.AttributeType) {
    case 'String':
    case 'Memo':
      return textFor(a, r);
    case 'Integer':
    case 'BigInt':
      return int(r, 1, 1000);
    case 'Decimal':
    case 'Double':
      return Math.round(r() * 100000) / 100;
    case 'Money':
      return Math.round(r() * 1000000) / 100;
    case 'Boolean':
      return r() < 0.5;
    case 'DateTime': {
      const d = new Date(Date.now() - int(r, 0, 365) * 86400000);
      return a.Format === 'DateOnly' ? d.toISOString().slice(0, 10) : d.toISOString().replace(/\.\d+Z$/, 'Z');
    }
    case 'Picklist':
      return options?.length ? pick(r, options).value : undefined;
    case 'MultiSelectPicklist': {
      if (!options?.length) return undefined;
      const chosen = options.filter(() => r() < 0.5).map((o) => o.value);
      return (chosen.length ? chosen : [pick(r, options).value]).sort((x, y) => x - y).join(',');
    }
    default:
      return undefined;
  }
}

export const SampleJsonService = {
  async generate(client: DataverseClient, entity: string, o: SampleOptions = {}): Promise<SampleResult> {
    const r = createRng(o.seed);
    const notes: string[] = [];
    const attrs = writableColumns(await MetadataService.getAttributes(client, entity), o);
    const choices = new Map((await ChoiceService.listForEntity(client, entity)).map((c) => [c.attribute, c.options]));
    const m1 = await MetadataService.getManyToOne(client, entity);

    // Real records to point lookups at, one query per referenced table.
    const lookupPool = new Map<string, { set: string; ids: string[] }>();
    const poolFor = async (target: string) => {
      if (!lookupPool.has(target)) {
        try {
          const meta = await MetadataService.getEntity(client, target);
          const res = await client.get<{ value: Record<string, any>[] }>(`${meta.EntitySetName}?$select=${meta.PrimaryIdAttribute}&$top=15`);
          lookupPool.set(target, { set: meta.EntitySetName, ids: res.value.map((x) => String(x[meta.PrimaryIdAttribute])) });
        } catch {
          lookupPool.set(target, { set: '', ids: [] });
        }
      }
      return lookupPool.get(target)!;
    };

    const one = async (): Promise<Record<string, unknown>> => {
      const body: Record<string, unknown> = {};
      for (const a of attrs) {
        if (a.AttributeType === 'Lookup' || a.AttributeType === 'Customer') {
          if (o.noLookups) continue;
          const targets = (a.Targets ?? []).filter(Boolean);
          const order = [...targets].sort(() => r() - 0.5);
          let done = false;
          for (const t of order) {
            const p = await poolFor(t);
            const nav = resolveNavigation(a.LogicalName, t, m1);
            if (p.ids.length && nav) {
              body[`${nav}@odata.bind`] = `/${p.set}(${normalizeGuid(pick(r, p.ids))})`;
              done = true;
              break;
            }
          }
          if (!done) notes.push(`${a.LogicalName}: no record found to point to, left out`);
          continue;
        }
        const options = choices.get(a.LogicalName)?.map((x) => ({ value: x.value }));
        const v = sampleValue(a, r, options);
        if (v === undefined) {
          if (a.AttributeType === 'Picklist' || a.AttributeType === 'MultiSelectPicklist') notes.push(`${a.LogicalName}: no options found, left out`);
          continue;
        }
        body[a.LogicalName] = v;
      }
      return body;
    };

    const n = Math.max(1, Math.min(25, o.count ?? 1));
    const records: Record<string, unknown>[] = [];
    for (let i = 0; i < n; i++) records.push(await one());
    return { body: n === 1 ? records[0] : records, notes: Array.from(new Set(notes)) };
  },

  /** Make sure the table exists before generating (clear error for a typo). */
  async check(client: DataverseClient, entity: string): Promise<void> {
    await client.get(`EntityDefinitions(LogicalName=${odataString(entity)})?$select=LogicalName`);
  },
};
