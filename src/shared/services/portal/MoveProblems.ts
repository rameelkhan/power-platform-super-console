import { toCsv } from '../../utils/csv';
import type { MigrationReport, RecordLog } from '../migration/types';

/** Turns the raw log of a site transfer into a short list of causes, each with what happened and what to do. */

export interface MoveProblem { key: string; title: string; fix: string; logs: RecordLog[]; /** Consequence of another problem in the list. */ followUp?: boolean }

interface Rule { key: string; title: string; fix: string; followUp?: boolean; test: (l: RecordLog) => boolean }

const text = (l: RecordLog) => `${l.errorCode ?? ''} ${l.errorMessage ?? ''}`;
const RULES: Rule[] = [
  { key: 'parent', title: 'Not moved because the record they belong to is not in the target', fix: 'Solve the problem of the parent (or tick its table), then run the move again. These need no fix of their own.', followUp: true, test: (l) => l.errorCode === 'ParentMissing' },
  { key: 'empty', title: 'The target holds an empty record with the same id', fix: 'Turn on “Fill empty records left by an earlier import” in Options and run the move again.', test: (l) => l.errorCode === 'EmptyRecord' },
  { key: 'repair', title: 'An empty record in the target could not be filled', fix: 'See the message of each record. The signed-in user needs write access to the Power Pages Component table, and the website must exist in the target with the same id.', test: (l) => l.errorCode === 'RepairFailed' },
  { key: 'inuse', title: 'The id is already used by something else in the target', fix: 'Check the record in the target. PPSC does not overwrite it.', test: (l) => l.errorCode === 'IdInUse' || l.errorCode === 'Conflict' },
  { key: 'length', title: 'Text is longer than the target allows', fix: 'Shorten the value in the source, then run the move again.', test: (l) => l.errorCode === 'TooLong' || /exceeded the maximum allowed length/i.test(text(l)) },
  { key: 'privilege', title: 'The signed-in user is not allowed to write these records', fix: 'Give the user a security role that can create and write them in the target.', test: (l) => /privilege|HTTP 403|0x80040220|0x80042f09/i.test(text(l)) },
  { key: 'link', title: 'Links between records could not be created', fix: 'Check that both records are in the target, then run the move again. Until then a web role may lack a table permission or page access rule.', test: (l) => l.operation === 'link' },
  { key: 'file', title: 'The content of web files could not be copied', fix: 'The web file record may exist without its content. Check the size limit and blocked file types of the target, then run the move again or upload the file in Code Studio.', test: (l) => l.operation === 'file' },
  { key: 'table', title: 'A whole table or step stopped', fix: 'Records after the error were not processed. Solve the cause shown for each one, then run the move again.', test: (l) => l.operation === 'table' },
  { key: 'lookup', title: 'A record they refer to was not found in the target', fix: 'Move or create the record they refer to first, then run the move again.', test: (l) => l.errorCode === 'LookupUnresolved' },
];

export const isProblem = (l: RecordLog): boolean => l.status === 'failed' || l.errorCode === 'ParentMissing';

const GUIDS = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi;

/** Every problem of a report, with failed links / files marked as a consequence when one of their records was not moved. */
export function problemLogs(report: MigrationReport): RecordLog[] {
  const notMoved = new Set(report.logs.filter((l) => isProblem(l) && !['link', 'file', 'state', 'relink', 'table'].includes(l.operation)).map((l) => l.sourceId.toLowerCase()));
  const stopped: RecordLog[] = report.tables.filter((t) => t.status === 'failed').map((t) => ({ at: t.finishedAt ?? '', table: t.table, sourceId: '', name: 'Whole table', operation: 'table', status: 'failed', errorMessage: t.error || 'No reason given.' }));
  const logs = report.logs.filter(isProblem).map((l): RecordLog => {
    const orphan = (l.operation === 'link' || l.operation === 'file') && [l.sourceId, l.targetId].some((id) => id && notMoved.has(id.toLowerCase()));
    return orphan ? { ...l, errorCode: 'ParentMissing' } : l;
  });
  return [...stopped, ...logs];
}

const ruleOf = (l: RecordLog) => RULES.find((r) => r.test(l));

/** Causes first (largest first), consequences last. Unknown errors are grouped by their message. */
export function moveProblems(report: MigrationReport): MoveProblem[] {
  const groups = new Map<string, MoveProblem>();
  for (const l of problemLogs(report)) {
    const r = ruleOf(l);
    // The same error about different records is one cause.
    const message = l.errorMessage?.replace(GUIDS, '…');
    const key = r?.key ?? `other|${l.errorCode ?? ''}|${message ?? ''}`;
    const g = groups.get(key) ?? { key, title: r?.title ?? `Dataverse refused: ${message || l.errorCode || 'no reason given'}`, fix: r?.fix ?? 'Dataverse gave no further explanation. Open one of these records in the source and check it is complete.', followUp: r?.followUp, logs: [] };
    g.logs.push(l);
    groups.set(key, g);
  }
  return Array.from(groups.values()).sort((a, b) => Number(!!a.followUp) - Number(!!b.followUp) || b.logs.length - a.logs.length);
}

/** Log for people: problems first, with the cause and the fix next to the original Dataverse message. */
export function moveCsv(report: MigrationReport): string {
  const problems = moveProblems(report);
  const row = (l: RecordLog, p?: MoveProblem) => ({
    result: p ? (p.followUp ? 'not moved (parent missing)' : 'failed') : l.status,
    table: l.table,
    name: l.name ?? '',
    problem: p?.title ?? '',
    whatToDo: p?.fix ?? '',
    details: l.errorMessage ?? '',
    operation: l.operation,
    errorCode: l.errorCode ?? '',
    lookups: (l.lookupIssues ?? []).map((i) => `${i.attribute} (${i.name ?? i.sourceId}): ${i.detail ?? i.reason}`).join('; '),
    recordId: l.sourceId,
    timestamp: l.at,
  });
  return toCsv([...problems.flatMap((p) => p.logs.map((l) => row(l, p))), ...report.logs.filter((l) => !isProblem(l)).map((l) => row(l))]);
}
