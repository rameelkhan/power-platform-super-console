/** Dataverse metadata as SQL4CDS-Lite sees it. Built on the app's MetadataService and attribute resolver. */
import type { DataverseClient } from '../../dataverse/DataverseClient';
import type { EntityMetadataSummary } from '../../types/dataverse';
import { labelText } from '../../utils/format';
import { MetadataService } from '../MetadataService';
import { AttributeMetadataResolver } from '../recordEditor/AttributeMetadataResolver';
import type { EditorAttribute } from '../recordEditor/types';
import { SqlError } from './lexer';

export interface SqlTable {
  entity: EntityMetadataSummary;
  attributes: Map<string, EditorAttribute>;
}

/** Everything the translator needs to know about an environment (swappable in tests). */
export interface SqlSchema {
  tables(): Promise<EntityMetadataSummary[]>;
  table(name: string, pos?: number): Promise<SqlTable>;
}

/** Closest names, for "did you mean" messages. */
export function suggest(name: string, candidates: string[]): string | undefined {
  const distance = (a: string, b: string) => {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  };
  const scored = candidates.map((c) => ({ c, d: distance(name, c) })).filter((x) => x.d <= 3 || (name.length >= 4 && x.c.includes(name)));
  scored.sort((a, b) => a.d - b.d || a.c.length - b.c.length);
  const top = scored.slice(0, 3).map((x) => x.c);
  return top.length ? `Did you mean ${top.join(', ')}?` : undefined;
}

const TTL = 10 * 60 * 1000;
const cache = new Map<string, { at: number; value: Promise<SqlTable> }>();

export function clearSqlSchemaCache(envId?: string) {
  for (const k of Array.from(cache.keys())) if (!envId || k.startsWith(`${envId}|`)) cache.delete(k);
  MetadataService.clearCache(envId);
}

export function dataverseSchema(client: DataverseClient): SqlSchema {
  const tables = () => MetadataService.listEntities(client);
  return {
    tables,
    async table(name, pos) {
      const all = await tables();
      const entity = all.find((e) => e.LogicalName === name);
      if (!entity) {
        const bySet = all.find((e) => e.EntitySetName?.toLowerCase() === name);
        throw new SqlError(`Table "${name}" was not found in this environment.`, {
          pos,
          name: 'UnknownTable',
          hint: bySet ? `"${name}" is the Web API entity set name. Use the logical name: ${bySet.LogicalName}.` : suggest(name, all.map((e) => e.LogicalName)) ?? 'Query metadata.entity to list tables.',
        });
      }
      const key = `${client.env.id}|${name}`;
      let hit = cache.get(key);
      if (!hit || Date.now() - hit.at > TTL) {
        const value = AttributeMetadataResolver.resolve(client, name).then((attrs) => ({ entity, attributes: new Map(attrs.map((a) => [a.logicalName, a])) }));
        value.catch(() => cache.delete(key));
        hit = { at: Date.now(), value };
        cache.set(key, hit);
      }
      return hit.value;
    },
  };
}

export function column(table: SqlTable, name: string, pos?: number): EditorAttribute {
  const a = table.attributes.get(name);
  if (!a) {
    throw new SqlError(`Column "${name}" does not exist on table "${table.entity.LogicalName}" (or you cannot read it).`, {
      pos,
      name: 'UnknownColumn',
      hint: suggest(name, [...table.attributes.keys()]) ?? `Query metadata.attribute WHERE entitylogicalname = '${table.entity.LogicalName}'.`,
    });
  }
  if (a.attributeOf) {
    throw new SqlError(`"${name}" is a virtual companion of "${a.attributeOf}" and cannot be used directly.`, {
      pos,
      hint: `Use ${a.attributeOf}; its display name / label is returned automatically.`,
    });
  }
  return a;
}

/** Columns a SELECT * returns. */
export function readableColumns(table: SqlTable): EditorAttribute[] {
  return [...table.attributes.values()].filter((a) => !a.attributeOf && (a.attributeType !== 'Virtual' || a.valueKind === 'multichoice' || a.valueKind === 'image'));
}

export function tableLabel(e: EntityMetadataSummary): string {
  return labelText(e.DisplayName) || e.LogicalName;
}
