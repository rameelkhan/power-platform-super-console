import type { AuditChange, AuditEntry } from './AuditService';
import { FORMATTED, LOOKUP_LOGICAL } from './RecordService';
import { displayValue, setProposed, toEditorValue, type InspectedRecord } from './recordEditor/RecordEditorService';
import type { ChangeSet, EditorAttribute, EditorValue } from './recordEditor/types';

export interface RestoreRow {
  attribute: string;
  label: string;
  attr?: EditorAttribute;
  /** Value before the audited change: what a restore writes. */
  before: EditorValue;
  after: EditorValue;
  now: EditorValue;
  text: { before: string; after: string; now: string };
  /** ready = can be ticked, same = the record already has the old value, blocked = see reason. */
  status: 'ready' | 'same' | 'blocked';
  reason?: string;
  /** The current value is no longer the one this change wrote. */
  changedSince: boolean;
}

const LOOKUPS = new Set(['lookup', 'customer', 'owner']);

/** Dataverse keeps about 5,000 characters of a long text in the audit log and ends it with dots. */
export const isCut = (v: unknown): boolean => typeof v === 'string' && v.length >= 4000 && /(…|\.\.\.)$/.test(v);

function auditValue(attr: EditorAttribute, raw: unknown, formatted: string | undefined, table: string | undefined): EditorValue {
  const key = LOOKUPS.has(attr.valueKind) ? `_${attr.logicalName}_value` : attr.logicalName;
  return toEditorValue(attr, { [key]: raw, [`${key}${FORMATTED}`]: formatted, [`${key}${LOOKUP_LOGICAL}`]: table });
}

/** Comparable form: the audit log and the record can write the same moment or GUID differently. */
function norm(attr: EditorAttribute, v: EditorValue): string {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return '';
  if (LOOKUPS.has(attr.valueKind)) { const l = v as { entity: string; id: string }; return `${l.entity}|${l.id.toLowerCase()}`; }
  if (attr.valueKind === 'datetime') { const t = Date.parse(String(v)); return Number.isNaN(t) ? String(v) : String(t); }
  if (Array.isArray(v)) return [...(v as number[])].sort((a, b) => a - b).join(',');
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/** What restoring one audit entry would do to the record as it is now. Pure. */
export function planRestore(changes: AuditChange[], now: InspectedRecord): RestoreRow[] {
  const byName = new Map(now.attributes.map((a) => [a.logicalName, a]));
  return changes.map((c): RestoreRow => {
    const attr = byName.get(c.attribute);
    if (!attr) {
      const s = (v: unknown) => (v === null || v === undefined ? '—' : String(v));
      return { attribute: c.attribute, label: c.attribute, before: null, after: null, now: null, text: { before: c.oldFormatted ?? s(c.oldValue), after: c.newFormatted ?? s(c.newValue), now: '—' }, status: 'blocked', reason: 'The column no longer exists or cannot be read.', changedSince: false };
    }
    const before = auditValue(attr, c.oldValue, c.oldFormatted, c.oldLookupEntity);
    const after = auditValue(attr, c.newValue, c.newFormatted, c.newLookupEntity);
    const current = toEditorValue(attr, now.record);
    const binary = attr.valueKind === 'file' || attr.valueKind === 'image';
    const lostTable = LOOKUPS.has(attr.valueKind) && c.oldValue && !c.oldLookupEntity && (attr.targets?.length ?? 0) !== 1;
    const reason = binary ? 'Files and images are not kept in the audit log.'
      : !attr.editable ? `Cannot be changed: ${attr.readOnlyReason ?? 'read-only column'}.`
        : isCut(c.oldValue) ? 'The audit log kept only the beginning of this text.'
          : lostTable ? 'The audit log does not say which table the old record belongs to.' : undefined;
    return {
      attribute: c.attribute, label: attr.displayName || c.attribute, attr, before, after, now: current,
      text: { before: displayValue(attr, before), after: displayValue(attr, after), now: displayValue(attr, current) },
      status: reason ? 'blocked' : norm(attr, before) === norm(attr, current) ? 'same' : 'ready',
      reason, changedSince: !binary && norm(attr, after) !== norm(attr, current),
    };
  });
}

/** Ticking Status or Status Reason takes the other with it: Dataverse accepts them only as a pair. Pure. */
export function toggleRestore(rows: RestoreRow[], picked: ReadonlySet<string>, attribute: string, on: boolean): Set<string> {
  const next = new Set(picked);
  const pair = ['statecode', 'statuscode'];
  for (const n of pair.includes(attribute) ? pair : [attribute]) {
    if (!on) next.delete(n);
    else if (rows.some((r) => r.attribute === n && r.status === 'ready')) next.add(n);
  }
  return next;
}

export function restoreChanges(rows: RestoreRow[], picked: ReadonlySet<string>): ChangeSet {
  let cs: ChangeSet = {};
  for (const r of rows) if (r.attr && r.status === 'ready' && picked.has(r.attribute)) cs = setProposed(cs, r.attr, r.now, r.before);
  // A new Status always goes with its reason, even when the reason already has the wanted value.
  const status = rows.find((r) => r.attribute === 'statuscode');
  if (cs.statecode && !cs.statuscode && status?.attr && status.status === 'same') cs = { ...cs, statuscode: { logicalName: 'statuscode', kind: status.attr.kind, original: status.now, proposed: status.before, validation: {}, modified: true } };
  return cs;
}

/** Only an update has earlier values to go back to. */
export const canRestore = (e: AuditEntry): boolean => (e.operation === 2 || e.operation === 5) && e.changes.length > 0 && !!e.objectId;
