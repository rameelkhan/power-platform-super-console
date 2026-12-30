import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { dateProblem, dateRange, dayRange, inRange, type DateCondition } from '../src/shared/utils/dateCondition';
import { DateConditionFilter } from '../src/ui/components/DateConditionFilter';
import { DatePicker } from '../src/ui/components/DatePicker';
import { Dialog } from '../src/ui/components/Dialog';
import { buildAuditFilter } from '../src/shared/services/AuditService';
import { buildTraceFilter } from '../src/shared/services/PluginTraceService';
import { CloneService } from '../src/shared/services/CloneService';
import { MockTransport, json, makeClient, makeEnv } from './helpers';

const now = new Date(2026, 11, 30, 15, 20); // a Wednesday
const days = (c: DateCondition) => dayRange(c, now);

describe('date conditions', () => {
  it('turns relative conditions into days', () => {
    expect(days({ op: 'any' })).toEqual({});
    expect(days({ op: 'today' })).toEqual({ from: '2026-12-30', to: '2026-12-30' });
    expect(days({ op: 'yesterday' })).toEqual({ from: '2026-12-29', to: '2026-12-29' });
    expect(days({ op: 'this-week' })).toEqual({ from: '2026-12-28', to: '2027-01-03' });
    expect(days({ op: 'last-week' })).toEqual({ from: '2026-12-21', to: '2026-12-27' });
    expect(days({ op: 'this-month' })).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(days({ op: 'last-month' })).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(days({ op: 'last-x-days', days: 7 })).toEqual({ from: '2026-12-24', to: '2026-12-30' });
    // Sunday belongs to the week that started on Monday, and January follows December.
    expect(dayRange({ op: 'this-week' }, new Date(2027, 0, 3))).toEqual({ from: '2026-12-28', to: '2027-01-03' });
    expect(dayRange({ op: 'last-month' }, new Date(2027, 0, 31))).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
  it('counts whole days when there is no time', () => {
    const date = '2026-12-30';
    expect(days({ op: 'on', date })).toEqual({ from: date, to: date });
    expect(days({ op: 'gt', date })).toEqual({ from: '2026-12-31' });
    expect(days({ op: 'ge', date })).toEqual({ from: date });
    expect(days({ op: 'lt', date })).toEqual({ to: '2026-12-29' });
    expect(days({ op: 'le', date })).toEqual({ to: date });
    expect(days({ op: 'between', date, end: date })).toEqual({ from: date, to: date });
  });
  it('counts minutes when there is a time', () => {
    const date = '2026-12-30T10:00', at = (s: number) => new Date(2026, 11, 30, 10, 0, s).toISOString();
    const hits = (op: 'gt' | 'ge' | 'lt' | 'le') => [-1, 0, 30, 60].filter((s) => inRange(at(s), dateRange({ op, date }, now)));
    expect(hits('gt')).toEqual([60]);
    expect(hits('ge')).toEqual([0, 30, 60]);
    expect(hits('lt')).toEqual([-1]);
    expect(hits('le')).toEqual([-1, 0, 30]);
    expect(inRange(undefined, dateRange({ op: 'ge', date }, now))).toBe(false);
  });
  it('says what is missing', () => {
    expect(dateProblem({ op: 'on' })).toBe('Choose a date');
    expect(dateProblem({ op: 'between', date: '2026-12-30' })).toBe('Choose the end');
    expect(dateProblem({ op: 'between', date: '2026-12-30', end: '2026-12-29' })).toBe('The end is before the start');
    expect(dateProblem({ op: 'last-x-days', days: 0 })).toMatch(/1 to/);
    expect(dateProblem({ op: 'today' })).toBeUndefined();
  });
  it('sends the end as not included', () => {
    const r = { from: '2026-12-29T00:00:00.000Z', before: '2026-12-30T00:00:00.000Z' };
    expect(buildAuditFilter(r)).toBe(`createdon ge ${r.from} and createdon lt ${r.before}`);
    expect(buildTraceFilter(r)).toBe(`createdon ge ${r.from} and createdon lt ${r.before}`);
  });
});

function Host({ onChange, ...rest }: { onChange?: (c: DateCondition) => void } & Partial<React.ComponentProps<typeof DateConditionFilter>>) {
  const [v, setV] = React.useState<DateCondition>({ op: 'any' });
  return <DateConditionFilter {...rest} value={v} onChange={(c) => { setV(c); onChange?.(c); }} />;
}
const choose = (op: string) => fireEvent.change(screen.getByLabelText('Date: condition'), { target: { value: op } });

describe('date condition filter', () => {
  it('shows only the boxes that a condition needs', () => {
    render(<Host />);
    const boxes = () => ['date', 'start', 'end', 'number of days'].filter((n) => screen.queryByLabelText(`Date: ${n}`));
    expect(boxes()).toEqual([]);
    choose('today'); expect(boxes()).toEqual([]);
    choose('on'); expect(boxes()).toEqual(['date']);
    expect(screen.getByText('Choose a date')).toBeInTheDocument();
    choose('between'); expect(boxes()).toEqual(['start', 'end']);
    choose('last-x-days'); expect(boxes()).toEqual(['number of days']);
  });
  it('takes a day, then optionally a time, and drops the time for "on"', () => {
    const onChange = vi.fn();
    render(<Host withTime onChange={onChange} />);
    choose('ge');
    fireEvent.click(screen.getByLabelText('Date: date'));
    const cal = within(screen.getByRole('dialog', { name: 'Choose date' }));
    fireEvent.change(cal.getByLabelText('Year'), { target: { value: '2026' } });
    fireEvent.change(cal.getByLabelText('Month'), { target: { value: '11' } });
    fireEvent.click(cal.getByRole('button', { name: '30' }));
    expect(onChange).toHaveBeenLastCalledWith({ op: 'ge', date: '2026-12-30' });
    fireEvent.change(cal.getByLabelText('Hour'), { target: { value: '9' } });
    expect(onChange).toHaveBeenLastCalledWith({ op: 'ge', date: '2026-12-30T09:00' });
    fireEvent.change(cal.getByLabelText('Hour'), { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith({ op: 'ge', date: '2026-12-30' });
    fireEvent.change(cal.getByLabelText('Hour'), { target: { value: '9' } });
    choose('on');
    expect(onChange).toHaveBeenLastCalledWith({ op: 'on', date: '2026-12-30' });
  });
});

describe('calendar', () => {
  it('offers yesterday and tomorrow, keeping the time', () => {
    const onChange = vi.fn();
    const d = (n: number) => { const x = new Date(); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
    render(<DatePicker withTime value="2026-01-01T08:30" onChange={onChange} ariaLabel="Due" />);
    fireEvent.click(screen.getByLabelText('Due'));
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
    expect(onChange).toHaveBeenLastCalledWith(`${d(1)}T08:30`);
    fireEvent.click(screen.getByRole('button', { name: 'Yesterday' }));
    expect(onChange).toHaveBeenLastCalledWith(`${d(-1)}T08:30`);
  });
  it('closes on Escape without closing the dialog around it', () => {
    const onOpenChange = vi.fn();
    render(<Dialog open onOpenChange={onOpenChange} title="Edit"><DatePicker value="" onChange={() => {}} ariaLabel="Due" /></Dialog>);
    fireEvent.click(screen.getByLabelText('Due'));
    const cal = screen.getByRole('dialog', { name: 'Choose date' });
    expect(cal).toContainElement(document.activeElement as HTMLElement);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Choose date' })).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Due')).toHaveFocus();
  });
});

describe('record cloner dates', () => {
  it('knows how each date column is stored', async () => {
    const id = 'a0000000-0000-0000-0000-000000000001';
    const col = (n: string) => ({ LogicalName: n, SchemaName: n, MetadataId: n, AttributeType: 'DateTime' });
    const c = makeClient(makeEnv(), new MockTransport((r) => {
      const u = decodeURIComponent(r.url);
      if (u.includes('DateTimeAttributeMetadata')) return json({ value: [{ LogicalName: 'a', Format: 'DateOnly', DateTimeBehavior: { Value: 'UserLocal' } }, { LogicalName: 'b', Format: 'DateAndTime', DateTimeBehavior: { Value: 'UserLocal' } }, { LogicalName: 'c', Format: 'DateAndTime', DateTimeBehavior: { Value: 'TimeZoneIndependent' } }] });
      if (/AttributeMetadata/.test(u)) return json({ value: [] });
      if (u.includes('/Attributes')) return json({ value: [col('a'), col('b'), col('c'), { ...col('d'), AttributeType: 'String' }] });
      if (u.includes('Relationships') || u.includes('ManyToOne') || u.includes('OneToMany')) return json({ value: [] });
      if (u.includes('EntityDefinitions')) return json({ value: [{ LogicalName: 'account', EntitySetName: 'accounts', PrimaryIdAttribute: 'accountid', PrimaryNameAttribute: 'name' }] });
      return json({ accountid: id, name: 'A' });
    }));
    const p = await CloneService.prepare(c, 'account', id);
    expect(p.fields.map((f) => f.date)).toEqual(['day', 'local', 'wall-clock', undefined]);
  });
});
