import { ANY_DATE, DATE_OPS, dateProblem, dateRange, localDay, needsOf, type DateCondition, type DateOp } from '../../shared/utils/dateCondition';
import { cn } from '../lib/cn';
import { DatePicker, formatDisplay } from './DatePicker';
import { Input, Select } from './ui/primitives';

const clock = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** The range in words, so that "last week" and "greater than" leave no doubt. */
export function describeRange(c: DateCondition, now = new Date()): string {
  const { from, before } = dateRange(c, now);
  const last = before && new Date(before.getTime() - 60000);
  const whole = (!from || clock(from) === '00:00') && (!before || clock(before) === '00:00');
  const text = (d: Date) => formatDisplay(`${localDay(d)}T${clock(d)}`, !whole);
  if (from && last) return whole && localDay(from) === localDay(last) ? text(from) : `${text(from)} – ${text(last)}`;
  return from ? `From ${text(from)}` : last ? `Up to ${text(last)}` : '';
}

/**
 * Date filter used by every tool: choose a condition, and only the boxes that it needs are shown.
 * Check `dateProblem(value)` before running a query with it.
 */
export function DateConditionFilter({ value, onChange, label = 'Date', withTime = false, anyTime = true, compact = false }: {
  value: DateCondition;
  onChange: (v: DateCondition) => void;
  /** Name for assistive technology. */
  label?: string;
  /** Allow a time next to a date; without one the whole day counts. */
  withTime?: boolean;
  /** Offer "Any time". */
  anyTime?: boolean;
  /** Small boxes below each other, for a table header. */
  compact?: boolean;
}) {
  const needs = needsOf(value.op);
  const time = withTime && value.op !== 'on';
  const problem = dateProblem(value);
  const range = describeRange(value);
  const width = compact ? 'w-full min-w-28' : time ? 'w-48' : 'w-40';
  // Dates stay when the condition changes, but a time only where it counts.
  const pick = (op: DateOp) => onChange(op === 'any' ? ANY_DATE : { ...value, op, ...(op === 'on' && value.date ? { date: value.date.slice(0, 10) } : {}), ...(op === 'last-x-days' && !value.days ? { days: 7 } : {}) });
  const date = (key: 'date' | 'end', name: string) => (
    <DatePicker value={value[key] ?? ''} onChange={(v) => onChange({ ...value, [key]: v || undefined })} withTime={time} optionalTime shortcuts={false} compact={compact} ariaLabel={`${label}: ${name.toLowerCase()}`} placeholder={name} className={width} />
  );
  return (
    <div className={cn('flex gap-1.5', compact ? 'flex-col' : 'flex-wrap items-center')} title={compact ? range || undefined : undefined}>
      <Select value={value.op} onChange={(e) => pick(e.target.value as DateOp)} className={compact ? 'h-6 w-full min-w-28 text-xs' : 'w-48'} aria-label={`${label}: condition`}>
        {DATE_OPS.filter((o) => anyTime || o.op !== 'any').map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
      </Select>
      {needs === 'days' && <Input type="number" min={1} max={3650} value={value.days ?? ''} onChange={(e) => onChange({ ...value, days: e.target.value ? Number(e.target.value) : undefined })} className={compact ? 'h-6 text-xs' : 'w-20'} aria-label={`${label}: number of days`} />}
      {needs === 'date' && date('date', 'Date')}
      {needs === 'range' && <>{date('date', 'Start')}{!compact && <span className="text-xs text-muted-foreground">to</span>}{date('end', 'End')}</>}
      {problem ? <span role="status" className="text-xs font-normal text-warning">{problem}</span> : !compact && range && <span className="text-xs text-muted-foreground">{range}</span>}
    </div>
  );
}
