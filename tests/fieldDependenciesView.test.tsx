import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FieldDependenciesView } from '../src/ui/features/automation/AutomationViews';
import { Toaster } from '../src/ui/components/Toaster';
import { clearRecentTables } from '../src/ui/components/TablePicker';
import { FieldDependencyService, type FieldDependencyResult } from '../src/shared/services/automation/FieldDependencyService';
import { MetadataService } from '../src/shared/services/MetadataService';
import { useAppStore } from '../src/ui/state/appStore';
import { MockTransport, json, makeClient, makeEnv } from './helpers';

const label = (l: string) => ({ UserLocalizedLabel: { Label: l, LanguageCode: 1033 }, LocalizedLabels: [] });
const COLUMNS = [['adv_status', 'Status', 'Picklist'], ['adv_status2', 'Second Status', 'Picklist'], ['name', 'Name', 'String']];
const result = (o: Partial<FieldDependencyResult> = {}): FieldDependencyResult => ({ entity: 'adv_a', attribute: 'adv_status', displayName: 'Status', attributeId: '1', rows: [], sources: [], notes: [], scripts: { searched: [], skipped: [], missing: [], failed: [] }, commandBar: 'not read', ...o });

describe('field dependencies screen', () => {
  beforeEach(() => { MetadataService.clearCache(); clearRecentTables(); });
  afterEach(() => vi.restoreAllMocks());
  const open = () => {
    const client = makeClient(makeEnv(), new MockTransport(() => json({ value: COLUMNS.map(([LogicalName, d, t]) => ({ LogicalName, DisplayName: label(d), AttributeType: t, AttributeTypeName: { Value: `${t}Type` }, IsCustomAttribute: LogicalName !== 'name' })) })));
    render(<FieldDependenciesView client={client} d={{ entity: 'adv_a' } as never} />);
    return screen.getByRole('combobox', { name: 'Column' });
  };

  it('has one picker, which starts only for a chosen column', async () => {
    const analyze = vi.spyOn(FieldDependencyService, 'analyze').mockResolvedValue({ result: result(), readCommandBar: vi.fn() });
    const box = open();
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    fireEvent.click(box);
    expect((await screen.findAllByRole('option')).map((o) => o.querySelector('.font-mono')!.textContent)).toEqual(['name', 'adv_status2', 'adv_status']);
    // A complete name on the way to a longer one is not a choice yet.
    fireEvent.change(box, { target: { value: 'adv_status' } });
    expect(analyze).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));
    expect(analyze.mock.calls[0][2]).toBe('adv_status');
    expect(box).toHaveValue('Status (adv_status)');
  });
  it('says that the command bar is missing, and reads it on request', async () => {
    const readCommandBar = vi.fn(async () => result({ commandBar: 'read' }));
    vi.spyOn(FieldDependencyService, 'analyze').mockResolvedValue({ result: result(), readCommandBar });
    const box = open();
    fireEvent.click(box);
    fireEvent.click(await screen.findByRole('option', { name: /^Name/ }));
    expect(await screen.findByText('The command bar is not included')).toBeInTheDocument();
    expect(readCommandBar).not.toHaveBeenCalled();
    const button = screen.getByRole('button', { name: 'Read command bar' });
    expect(button.className).toContain('bg-primary');
    fireEvent.click(button);
    expect(await screen.findByText('The command bar is included.')).toBeInTheDocument();
  });
});

describe('notifications', () => {
  afterEach(() => { vi.useRealTimers(); useAppStore.setState({ notifications: [], history: [] }); });
  it('stay while the pointer is on them and go a moment after it has left', () => {
    vi.useFakeTimers();
    render(<Toaster />);
    act(() => useAppStore.getState().notify({ tone: 'error', title: 'Failed', message: 'long text' }));
    const toast = screen.getByRole('alert');
    fireEvent.mouseEnter(toast);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByText('long text')).toBeInTheDocument();
    fireEvent.mouseLeave(toast);
    act(() => { vi.advanceTimersByTime(2_900); });
    expect(screen.queryByText('long text')).not.toBeNull();
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.queryByText('long text')).toBeNull();
  });
});
