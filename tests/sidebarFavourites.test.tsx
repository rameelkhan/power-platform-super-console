import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsService, mergeSettings } from '../src/shared/services/SettingsService';
import { DEFAULT_SETTINGS } from '../src/shared/types/settings';
import { useAppStore } from '../src/ui/state/appStore';
import { FEATURES } from '../src/ui/features/registry';
import { ConsoleShell } from '../src/ui/layout/ConsoleShell';

const nav = () => screen.getByRole('navigation', { name: 'Tools' });
const headers = () => Array.from(nav().querySelectorAll('button[aria-expanded]'), (b) => b.querySelector('span')!.textContent);
const inSection = (id: string) => Array.from(nav().querySelectorAll(`#sec-${id} > div > button:first-child`), (b) => b.textContent);
const star = (name: string) => fireEvent.click(screen.getAllByRole('button', { name })[0]);

describe('Sidebar favourites', () => {
  beforeEach(async () => {
    localStorage.clear();
    await SettingsService.update({ consoleFavorites: [] });
    useAppStore.setState({ settings: { ...DEFAULT_SETTINGS } });
  });

  it('lists a starred tool under Favourites and in its own section, and saves it', async () => {
    render(<ConsoleShell />);
    expect(headers()).not.toContain('Favourites');
    star('Add Table Icon Manager to favourites');
    await waitFor(() => expect(headers()[0]).toBe('Favourites'));
    star('Add Audit History to favourites');
    await waitFor(() => expect(inSection('favourites')).toEqual(['Audit History', 'Table Icon Manager']));
    expect(inSection('metadata')).toContain('Table Icon Manager');
    expect(inSection('administration')).toContain('Audit History');
    const saved = await SettingsService.get();
    expect(saved.consoleFavorites).toEqual(['table-icons', 'audit-history']);
    expect(saved.popupFavorites).toEqual(DEFAULT_SETTINGS.popupFavorites);
    star('Remove Table Icon Manager from favourites');
    star('Remove Audit History from favourites');
    expect(headers()).not.toContain('Favourites');
    await waitFor(async () => expect((await SettingsService.get()).consoleFavorites).toEqual([]));
    expect(useAppStore.getState().settings.consoleFavorites).toEqual([]);
  });

  it('searches favourites and the regular sections, also when they are collapsed', () => {
    useAppStore.setState({ settings: { ...DEFAULT_SETTINGS, consoleFavorites: ['table-icons', 'audit-history', 'tool-that-is-gone'] } });
    render(<ConsoleShell />);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all sections' }));
    expect(screen.getByRole('button', { name: 'Expand all sections' })).toBeInTheDocument();
    const find = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: 'Find a tool' }), { target: { value } });
    find('table icon');
    expect(inSection('favourites')).toEqual(['Table Icon Manager']);
    expect(inSection('metadata')).toEqual(['Table Icon Manager']);
    expect(nav().querySelector('#sec-favourites')).not.toHaveAttribute('hidden');
    find('web role'); // no favourite matches: only the regular section is left
    expect(headers()).toEqual(['Power Pages']);
  });

  it('keeps all settings when every tool is a favourite', () => {
    const all = FEATURES.map((f) => f.id);
    expect(mergeSettings({ ...DEFAULT_SETTINGS, theme: 'light', consoleFavorites: all })).toMatchObject({ theme: 'light', consoleFavorites: all });
    expect(mergeSettings({}).consoleFavorites).toEqual([]);
  });
});
