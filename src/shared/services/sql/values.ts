/** Type-aware conversion of SQL literals to Dataverse values. */
import { isGuid, normalizeGuid } from '../../utils/guid';
import type { EditorAttribute } from '../recordEditor/types';
import { SqlError } from './lexer';
import type { Literal } from './parser';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i;

export const isDateOnlyText = (v: string) => DATE_ONLY.test(v);

function bad(a: EditorAttribute, l: Literal, expected: string, hint?: string): SqlError {
  return new SqlError(`"${a.logicalName}" is a ${a.typeName} column and needs ${expected}; got ${l.kind === 'string' ? `'${l.value}'` : l.value || 'NULL'}.`, { pos: l.pos, hint });
}

function validDate(v: string): boolean {
  if (!DATE_ONLY.test(v) && !DATE_TIME.test(v)) return false;
  const [y, m, d] = v.slice(0, 10).split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d));
  return x.getUTCMonth() === m - 1 && x.getUTCDate() === d;
}

/** A choice value given as its number or as its label. */
function choiceValue(a: EditorAttribute, l: Literal): number {
  const options = a.options ?? [];
  if (/^-?\d+$/.test(l.value)) return Number(l.value);
  if (l.kind === 'string') {
    const matches = options.filter((o) => o.label.toLowerCase() === l.value.toLowerCase());
    if (matches.length === 1) return matches[0].value;
  }
  throw bad(a, l, 'an option value or an exact option label', options.length ? `Options: ${options.slice(0, 15).map((o) => `${o.value} = ${o.label}`).join(', ')}${options.length > 15 ? ', …' : ''}` : undefined);
}

/** Value text for a FetchXML condition. */
export function filterValue(a: EditorAttribute, l: Literal): string {
  if (l.kind === 'null') throw new SqlError(`Comparing "${a.logicalName}" with NULL never matches in SQL. Use IS NULL or IS NOT NULL.`, { pos: l.pos });
  switch (a.valueKind) {
    case 'integer':
    case 'bigint':
      if (!/^-?\d+$/.test(l.value)) throw bad(a, l, 'a whole number');
      return l.value;
    case 'decimal':
    case 'double':
    case 'money':
      if (l.value.trim() === '' || !Number.isFinite(Number(l.value))) throw bad(a, l, 'a number');
      return l.value;
    case 'boolean': {
      const v = l.value.toLowerCase();
      if (v === '1' || v === 'true' || v === (a.trueLabel ?? '').toLowerCase()) return '1';
      if (v === '0' || v === 'false' || v === (a.falseLabel ?? '').toLowerCase()) return '0';
      throw bad(a, l, '0 / 1 or TRUE / FALSE');
    }
    case 'choice':
    case 'state':
    case 'status':
    case 'multichoice':
      return String(choiceValue(a, l));
    case 'date':
    case 'datetime':
      if (l.kind !== 'string' || !validDate(l.value)) throw bad(a, l, "a date like '2026-01-31' or '2026-01-31T14:30:00Z'");
      return l.value.replace(' ', 'T');
    case 'lookup':
    case 'customer':
    case 'owner':
      if (!isGuid(l.value)) throw bad(a, l, 'a record GUID', 'To filter on the related record’s name, JOIN the related table and filter its name column.');
      return normalizeGuid(l.value);
    case 'text':
    case 'memo':
      if (l.value === '') throw new SqlError(`Dataverse stores an empty string as NULL. Use ${a.logicalName} IS NULL.`, { pos: l.pos });
      return l.value;
    default:
      if (a.attributeType === 'Uniqueidentifier') {
        if (!isGuid(l.value)) throw bad(a, l, 'a GUID');
        return normalizeGuid(l.value);
      }
      if (a.attributeType === 'EntityName') return l.value;
      throw new SqlError(`"${a.logicalName}" (${a.typeName}) cannot be used in a condition.`, { pos: l.pos });
  }
}

/**
 * Value for a Web API write, in the shape the record editor's payload builder expects.
 * Lookups return the GUID text (the caller pairs it with a target table).
 */
export function writeValue(a: EditorAttribute, l: Literal, warnings: string[]): unknown {
  if (l.kind === 'null') return null;
  switch (a.valueKind) {
    case 'integer':
    case 'bigint':
    case 'decimal':
    case 'double':
    case 'money': {
      const v = Number(filterValue(a, l));
      if ((a.minValue !== undefined && v < a.minValue) || (a.maxValue !== undefined && v > a.maxValue)) throw bad(a, l, `a number between ${a.minValue} and ${a.maxValue}`);
      return v;
    }
    case 'boolean':
      return filterValue(a, l) === '1';
    case 'choice':
    case 'state':
    case 'status': {
      const v = choiceValue(a, l);
      if (a.options?.length && !a.options.some((o) => o.value === v)) throw bad(a, l, 'one of the column’s option values');
      return v;
    }
    case 'multichoice':
      return l.value.split(',').map((s) => choiceValue(a, { ...l, value: s.trim() }));
    case 'date': {
      const v = filterValue(a, l);
      if (!isDateOnlyText(v)) throw bad(a, l, "a date like '2026-01-31'");
      return v;
    }
    case 'datetime': {
      const v = filterValue(a, l);
      const full = isDateOnlyText(v) ? `${v}T00:00:00` : v;
      if (/(Z|[+-]\d{2}:?\d{2})$/i.test(full)) return full;
      warnings.push(`${a.logicalName}: '${l.value}' has no time zone and is written as UTC.`);
      return `${full}Z`;
    }
    case 'lookup':
    case 'customer':
    case 'owner':
      return filterValue(a, l);
    case 'text':
    case 'memo':
      if (a.maxLength && l.value.length > a.maxLength) throw new SqlError(`"${a.logicalName}" allows ${a.maxLength} characters; the value has ${l.value.length}.`, { pos: l.pos });
      return l.value;
    case 'image':
    case 'file':
      throw new SqlError(`"${a.logicalName}" is a ${a.valueKind} column; it cannot be written from SQL.`, { pos: l.pos, hint: 'Use Create / Update Record to upload files.' });
    default:
      throw new SqlError(`"${a.logicalName}" (${a.typeName}) cannot be written.`, { pos: l.pos });
  }
}
