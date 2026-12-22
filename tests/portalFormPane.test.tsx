import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MetadataService } from '../src/shared/services/MetadataService';
import { PortalFormPane } from '../src/ui/features/portal/PortalFormPane';
import { FORM_COMPONENTS } from '../src/shared/services/portal/PortalService';

const PERM = 'fb3d2b5e-1ed9-f111-a05b-70a8a52ed4ab';
const ROLE = '621a556f-3fc2-49a3-8256-22618619cf70';
const writes: { method: string; path: string; body?: any }[] = [];
const client: any = {
  env: { id: 'https://pane.crm.dynamics.com' }, apiRoot: 'https://pane.crm.dynamics.com/api/data/v9.2/',
  get: async (path: string) => path.startsWith(`powerpagecomponents(${PERM})`) ? { powerpagecomponentid: PERM, name: 'Contact - Self', content: JSON.stringify({ scope: 756150004, entitylogicalname: 'contact', read: true, adx_entitypermission_webrole: [ROLE] }) } : {},
  getAll: async (path: string) => {
    const q = decodeURIComponent(path);
    if (q.includes('powerpagecomponenttype eq 11')) return [{ powerpagecomponentid: ROLE, name: 'Authenticated Users', content: '{}' }];
    if (q.includes('powerpagecomponenttype eq 18')) return [{ powerpagecomponentid: PERM, name: 'Contact - Self', content: '{}' }];
    return [];
  },
  request: async (r: any) => { writes.push({ method: r.method, path: r.path, body: r.body }); return { status: 204, headers: {}, data: {} }; },
  create: async () => 'new-id', post: async () => ({}), delete: async () => ({}),
};
const comp = FORM_COMPONENTS.find((c) => c.key === 'entitypermission')!;

afterEach(() => { vi.restoreAllMocks(); writes.length = 0; });

describe('Table permission form', () => {
  it('opens a permission, edits it and saves it as a component', async () => {
    vi.spyOn(MetadataService, 'listEntities').mockResolvedValue([{ LogicalName: 'contact' }, { LogicalName: 'account' }] as any);
    const onSaved = vi.fn(); const onDirty = vi.fn();
    render(<PortalFormPane client={client} model="enhanced" comp={comp} websiteId="s" rec={{ id: PERM, name: 'Contact - Self', values: {}, extra: [] }} creating={false} onSaved={onSaved} onCancel={() => undefined} onDirty={onDirty} />);
    const save = await screen.findByRole('button', { name: /Save/ });
    expect(save).toBeDisabled();
    expect((screen.getAllByRole('textbox')[0] as HTMLInputElement).value).toBe('Contact - Self');
    expect(screen.getByText('Authenticated Users').closest('label')!.querySelector('input')!.checked).toBe(true); // the role it is assigned to is ticked
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Contact - Read Self' } });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(PERM, false));
    const patch = writes.find((w) => w.method === 'PATCH')!;
    expect(patch.body.name).toBe('Contact - Read Self');
    expect(JSON.parse(patch.body.content)).toMatchObject({ scope: 756150004, adx_entitypermission_webrole: [ROLE] });
    expect(onDirty).toHaveBeenCalledWith(true);
  });

  it('offers no way to delete', async () => {
    vi.spyOn(MetadataService, 'listEntities').mockResolvedValue([] as any);
    render(<PortalFormPane client={client} model="enhanced" comp={comp} websiteId="s" rec={{ id: PERM, name: 'Contact - Self', values: {}, extra: [] }} creating={false} onSaved={() => undefined} onCancel={() => undefined} onDirty={() => undefined} />);
    await screen.findByRole('button', { name: /Save/ });
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
    expect(writes.some((w) => w.method === 'DELETE')).toBe(false);
  });
});
