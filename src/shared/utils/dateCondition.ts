/** Date conditions ("yesterday", "greater than", "between", …) shared by the date filters. Pure (unit tested). */

export const DATE_OPS = [
  { op: 'any', label: 'Any time', needs: 'none' },
  { op: 'today', label: 'Today', needs: 'none' },
  { op: 'yesterday', label: 'Yesterday', needs: 'none' },
  { op: 'this-week', label: 'This week', needs: 'none' },
  { op: 'last-week', label: 'Last week', needs: 'none' },
  { op: 'this-month', label: 'This month', needs: 'none' },
  { op: 'last-month', label: 'Last month', needs: 'none' },
  { op: 'last-x-days', label: 'Last X days', needs: 'days' },
  { op: 'on', label: 'On', needs: 'date' },
  { op: 'gt', label: 'Greater than (after)', needs: 'date' },
  { op: 'ge', label: 'Greater than or equal', needs: 'date' },
  { op: 'lt', label: 'Less than (before)', needs: 'date' },
  { op: 'le', label: 'Less than or equal', needs: 'date' },
  { op: 'between', label: 'Between', needs: 'range' },
] as const;

export type DateOp = (typeof DATE_OPS)[number]['op'];
/** `date` and `end` are local: "yyyy-mm-dd" for the whole day, or "yyyy-mm-ddThh:mm". */
export interface DateCondition { op: DateOp; date?: string; end?: string; days?: number }
/** From the first moment that counts up to, and not including, `before`. */
export interface DateRange { from?: Date; before?: Date }

export const ANY_DATE: DateCondition = { op: 'any' };
const MAX_DAYS = 3650;
const pad = (n: number) => String(n).padStart(2, '0');

/** Local calendar day of a moment, yyyy-mm-dd. */
export const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const midnight = (d: Date, addDays = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + addDays);

/** The day or minute that a value stands for. */
function span(value: string): { start: Date; end: Date } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(value);
  if (!m) return null;
  if (m[4] === undefined) return { start: new Date(+m[1], +m[2] - 1, +m[3]), end: new Date(+m[1], +m[2] - 1, +m[3] + 1) };
  const start = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return { start, end: new Date(start.getTime() + 60000) };
}

export const needsOf = (op: DateOp) => DATE_OPS.find((o) => o.op === op)!.needs;

/** What still has to be filled in or corrected, if anything. */
export function dateProblem(c: DateCondition): string | undefined {
  const needs = needsOf(c.op);
  if (needs === 'days' && !(Number.isInteger(c.days) && c.days! >= 1 && c.days! <= MAX_DAYS)) return `Enter 1 to ${MAX_DAYS} days`;
  if (needs === 'date' && !span(c.date ?? '')) return 'Choose a date';
  if (needs === 'range') {
    const a = span(c.date ?? ''), b = span(c.end ?? '');
    if (!a || !b) return !a && !b ? 'Choose start and end' : !a ? 'Choose the start' : 'Choose the end';
    if (b.end <= a.start) return 'The end is before the start';
  }
  return undefined;
}

/** The time range of a condition in the time zone of this computer; empty for "any time" and while something is missing. */
export function dateRange(c: DateCondition, now = new Date()): DateRange {
  if (dateProblem(c)) return {};
  // Weeks start on Monday, as in the calendar.
  const monday = -((now.getDay() + 6) % 7);
  const month = (n: number) => new Date(now.getFullYear(), now.getMonth() + n, 1);
  const a = span(c.op === 'on' ? (c.date ?? '').slice(0, 10) : c.date ?? '');
  switch (c.op) {
    case 'any': return {};
    case 'today': return { from: midnight(now), before: midnight(now, 1) };
    case 'yesterday': return { from: midnight(now, -1), before: midnight(now) };
    case 'this-week': return { from: midnight(now, monday), before: midnight(now, monday + 7) };
    case 'last-week': return { from: midnight(now, monday - 7), before: midnight(now, monday) };
    case 'this-month': return { from: month(0), before: month(1) };
    case 'last-month': return { from: month(-1), before: month(0) };
    case 'last-x-days': return { from: midnight(now, 1 - c.days!), before: midnight(now, 1) };
    case 'on': return { from: a!.start, before: a!.end };
    case 'gt': return { from: a!.end };
    case 'ge': return { from: a!.start };
    case 'lt': return { before: a!.start };
    case 'le': return { before: a!.end };
    case 'between': return { from: a!.start, before: span(c.end!)!.end };
  }
}

/** The same range as whole days, both included, for queries that take plain dates. */
export function dayRange(c: DateCondition, now = new Date()): { from?: string; to?: string } {
  const r = dateRange(c, now);
  return { ...(r.from ? { from: localDay(r.from) } : {}), ...(r.before ? { to: localDay(new Date(r.before.getTime() - 1)) } : {}) };
}

/** Whether a moment (ISO text) is in the range. Without a range everything is; without a value only then. */
export function inRange(value: string | undefined, r: DateRange): boolean {
  if (!r.from && !r.before) return true;
  const t = Date.parse(value ?? '');
  return !Number.isNaN(t) && (!r.from || t >= r.from.getTime()) && (!r.before || t < r.before.getTime());
}
