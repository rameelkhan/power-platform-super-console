import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EntityPicker, clearRecentTables, rankTables } from '../src/ui/components/TablePicker';
import { Dialog } from '../src/ui/components/Dialog';
import { MetadataService } from '../src/shared/services/MetadataService';
import { setTransport } from '../src/shared/services/clientFactory';
import { useAppStore } from '../src/ui/state/appStore';
import { MockTransport, dvError, json, makeEnv } from './helpers';

const label = (l: string) => ({ UserLocalizedLabel: { Label: l, LanguageCode: 1033 }, LocalizedLabels: [] });
const TABLES = [['account', 'Account'], ['accountleads', 'Account Leads'], ['contact', 'Contact'], ['new_project', 'Project'], ['new_subaccount', 'Bank Account']];
const onChange = vi.fn();
function Host({ start = '', tables }: { start?: string; tables?: { logicalName: string; displayName?: string }[] }) {
  const [v, setV] = React.useState(start);
  return <EntityPicker value={v} onChange={(x) => { onChange(x); setV(x); }} tables={tables} />;
}
const setup = (opts: { fail?: boolean; open?: string } = {}) => {
  const env = makeEnv();
  setTransport(new MockTransport(() => (opts.fail ? dvError(403, 'no access') : json({ value: TABLES.map(([LogicalName, d]) => ({ LogicalName, DisplayName: label(d), IsCustomEntity: LogicalName.startsWith('new_') })) }))));
  useAppStore.setState({ environments: [env], activeEnvId: env.id, pageContext: opts.open ? ({ isCrmPage: true, origin: env.id, entityName: opts.open } as any) : null });
};
const box = () => screen.getByRole('combobox', { name: 'Table' });
const names = () => screen.getAllByRole('option').map((o) => o.querySelector('.font-mono')!.textContent);

beforeEach(() => { onChange.mockClear(); clearRecentTables(); MetadataService.clearCache(); });
afterEach(() => useAppStore.setState({ environments: [], activeEnvId: null, pageContext: null }));

describe('table picker', () => {
  it('puts the closest names first', () => {
    const list = TABLES.map(([logicalName, displayName]) => ({ logicalName, displayName }));
    expect(rankTables(list, 'account').map((t) => t.logicalName)).toEqual(['account', 'accountleads', 'new_subaccount']);
    expect(rankTables(list, 'project')[0].logicalName).toBe('new_project');
    expect(rankTables(list, 'zzz')).toEqual([]);
  });
  it('finds a table by its display name and reports only the chosen one', async () => {
    setup(); render(<Host />);
    fireEvent.click(box());
    await screen.findByRole('option', { name: /Contact/ });
    fireEvent.change(box(), { target: { value: 'bank' } });
    expect(names()).toEqual(['new_subaccount']);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('option'));
    expect(onChange.mock.calls).toEqual([['new_subaccount']]);
    expect(box()).toHaveValue('Bank Account (new_subaccount)');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
  it('works with the keyboard; Escape and leaving keep the earlier table', async () => {
    setup(); render(<Host />);
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    await screen.findByRole('option', { name: /Contact/ });
    fireEvent.change(box(), { target: { value: 'acc' } });
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    expect(document.getElementById(box().getAttribute('aria-activedescendant')!)).toHaveTextContent('accountleads');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('accountleads');
    fireEvent.change(box(), { target: { value: 'con' } });
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(box()).toHaveValue('Account Leads (accountleads)');
    fireEvent.change(box(), { target: { value: 'con' } });
    fireEvent.blur(box());
    expect(box()).toHaveValue('Account Leads (accountleads)');
    expect(onChange).toHaveBeenCalledTimes(1);
  });
  it('offers the table of the CRM tab and recent tables first, and filters custom tables', async () => {
    setup({ open: 'contact' }); render(<Host />);
    fireEvent.click(box());
    expect(within(await screen.findByRole('group', { name: 'Open in the CRM tab' })).getByRole('option')).toHaveTextContent('contact');
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    expect(names()).toEqual(['new_subaccount', 'new_project']);
    fireEvent.click(screen.getAllByRole('option')[1]);
    fireEvent.click(box());
    expect(within(screen.getByRole('group', { name: 'Recent' })).getByRole('option')).toHaveTextContent('new_project');
  });
  it('clears, and says when nothing matches', async () => {
    setup(); render(<Host start="account" />);
    await waitFor(() => expect(box()).toHaveValue('Account (account)'));
    fireEvent.click(screen.getByRole('button', { name: 'Clear table' }));
    expect(onChange).toHaveBeenLastCalledWith('');
    fireEvent.change(box(), { target: { value: 'zzz' } });
    expect(screen.getByRole('status')).toHaveTextContent('No table matches “zzz”.');
  });
  it('accepts a typed logical name when the tables cannot be read', async () => {
    setup({ fail: true }); render(<Host />);
    fireEvent.click(box());
    expect(await screen.findByText(/could not be read/)).toBeInTheDocument();
    fireEvent.change(box(), { target: { value: 'New_Thing' } });
    expect(onChange).toHaveBeenLastCalledWith('new_thing');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(box()).toHaveValue('new_thing');
  });
  it('offers only the tables a tool gives, with their names from the metadata', async () => {
    setup(); render(<Host tables={[{ logicalName: 'contact' }]} />);
    fireEvent.click(box());
    expect(new Set(names())).toEqual(new Set(['contact']));
    expect(await screen.findByText('Contact')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Custom' })).toBeNull();
  });
  it('works inside a dialog: the list belongs to it, and Escape closes the list first', async () => {
    setup(); const close = vi.fn();
    render(<Dialog open onOpenChange={close} title="Step"><Host /></Dialog>);
    fireEvent.click(box());
    await screen.findByRole('option', { name: /Contact/ });
    expect(screen.getByRole('dialog')).toContainElement(screen.getByRole('listbox'));
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(close).toHaveBeenCalledWith(false);
  });
  it('shows the suggestions of a tool on top, and passes Enter on when the list is closed', async () => {
    setup(); const enter = vi.fn();
    render(<EntityPicker value="account" onChange={onChange} onEnter={enter} suggested={{ title: 'With table permissions', names: ['contact', 'gone'] }} />);
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(enter).toHaveBeenCalledTimes(1);
    fireEvent.click(box());
    expect(within(await screen.findByRole('group', { name: 'With table permissions' })).getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(enter).toHaveBeenCalledTimes(1);
  });
  it('can be disabled, and can require a table', async () => {
    setup(); const { rerender } = render(<EntityPicker value="account" onChange={onChange} disabled />);
    expect(box()).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Clear table' })).toBeNull();
    rerender(<EntityPicker value="account" onChange={onChange} clearable={false} />);
    await waitFor(() => expect(box()).toHaveValue('Account (account)'));
    expect(screen.queryByRole('button', { name: 'Clear table' })).toBeNull();
    fireEvent.change(box(), { target: { value: '' } });
    fireEvent.blur(box());
    expect(onChange).not.toHaveBeenCalled();
    expect(box()).toHaveValue('Account (account)');
  });
});
