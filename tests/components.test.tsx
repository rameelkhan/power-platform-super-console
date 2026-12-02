import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useAppStore } from '../src/ui/state/appStore';
import { ImpersonationBanner } from '../src/ui/components/EnvironmentWidgets';
import { AdvancedUpdateOptions, UpdatePreviewDialog } from '../src/ui/features/recordInspector/UpdateComponents';
import { defaultExecutionOptions } from '../src/shared/dataverse/executionHeaders';
import { ImpersonationService } from '../src/shared/services/ImpersonationService';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { matchesShortcut } from '../src/ui/hooks/useShortcuts';
import { makeContext, makeEnv } from './helpers';
import type { DataverseUpdateExecutionOptions } from '../src/shared/types/dataverse';
import { buildEditorAttribute } from '../src/shared/services/recordEditor/AttributeMetadataResolver';
import { setProposed } from '../src/shared/services/recordEditor/RecordEditorService';

const env = makeEnv();
const prod = makeEnv({ url: 'https://contoso.crm.dynamics.com', name: 'Contoso PROD', type: 'PROD', color: '#ef4444' });

function seed(e = env, impersonating = true) {
  useAppStore.setState({ environments: [e], activeEnvId: e.id, impersonation: impersonating ? { [e.id]: makeContext(e) } : {}, ready: true });
}

describe('ImpersonationBanner (React Testing Library)', () => {
  it('shows both identities and stops impersonation with one click', async () => {
    seed();
    await StorageService.set(StorageKeys.impersonationActive, { [env.id]: makeContext(env) }, 'session');
    const spy = vi.spyOn(ImpersonationService, 'deactivate');
    render(<ImpersonationBanner />);
    expect(screen.getByText('IMPERSONATION ACTIVE')).toBeInTheDocument();
    expect(screen.getByText('John Administrator')).toBeInTheDocument();
    expect(screen.getByText('Sarah Developer')).toBeInTheDocument();
    expect(screen.getByText(/native CRM UI still run as John Administrator/)).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Stop Impersonation/ })));
    expect(spy).toHaveBeenCalledWith(env.id);
    expect(await ImpersonationService.getActive(env.id)).toBeNull();
  });

  it('renders nothing when not impersonating, and an extra warning in PROD', () => {
    seed(env, false);
    const { container, unmount } = render(<ImpersonationBanner />);
    expect(container).toBeEmptyDOMElement();
    unmount();
    seed(prod, true);
    render(<ImpersonationBanner />);
    expect(screen.getByText(/PRODUCTION: every PPSC operation/)).toBeInTheDocument();
  });
});

function OptionsHarness({ onChange }: { onChange: (o: DataverseUpdateExecutionOptions) => void }) {
  const [o, setO] = React.useState(defaultExecutionOptions());
  return <AdvancedUpdateOptions value={o} onChange={(v) => { setO(v); onChange(v); }} defaultOpen />;
}

describe('AdvancedUpdateOptions', () => {
  it('defaults to OFF and exposes independent toggles with the effective headers and a warning', () => {
    const onChange = vi.fn();
    render(<OptionsHarness onChange={onChange} />);
    expect(screen.getByText('Normal execution')).toBeInTheDocument();
    const preview = () => within(screen.getByTestId('effective-headers'));
    expect(preview().getByText('No suppression headers will be sent.')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Suppress synchronous custom plugins/));
    expect(preview().getByText('MSCRM.BypassBusinessLogicExecution: CustomSync')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Suppress asynchronous custom plugins/));
    expect(preview().getByText('MSCRM.BypassBusinessLogicExecution: CustomSync,CustomAsync')).toBeInTheDocument();
    expect(preview().queryByText(/SuppressCallbackRegistrationExpanderJob/)).toBeNull();
    fireEvent.click(screen.getByLabelText(/Suppress Power Automate callback triggers/));
    expect(preview().getByText('MSCRM.SuppressCallbackRegistrationExpanderJob: true')).toBeInTheDocument();
    expect(screen.getAllByText(/BUSINESS LOGIC SUPPRESSION ENABLED/).length).toBeGreaterThan(0);
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ bypassBusinessLogicExecution: { customSync: true, customAsync: true }, suppressCallbackRegistrationExpanderJob: true }));
  });
});

describe('UpdatePreviewDialog confirmation rules', () => {
  const attr = buildEditorAttribute({ MetadataId: 'n', LogicalName: 'name', SchemaName: 'Name', AttributeType: 'String', IsValidForUpdate: true, RequiredLevel: { Value: 'None' } }, undefined, undefined, []);
  const changes = Object.values(setProposed({}, attr, 'Old', 'New'));
  const base = { onBack: () => {}, onCancel: () => {}, entity: 'account', recordId: '11111111-1111-1111-1111-111111111111', primaryName: 'Contoso', changes, attributes: [attr], onOptionsChange: () => {}, authenticatedName: 'John', impersonation: null, blockingErrors: {} };

  it('normal execution in DEV can be confirmed directly and shows original vs proposed', () => {
    seed(env, false);
    const onConfirm = vi.fn();
    render(<UpdatePreviewDialog open env={env} options={defaultExecutionOptions()} onConfirm={onConfirm} {...base} />);
    expect(screen.getByText('Old')).toBeInTheDocument();
    expect(screen.getByText('New')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and Execute Update' }));
    expect(onConfirm).toHaveBeenCalled();
  });

  it('requires explicit acknowledgement when suppression is enabled', () => {
    seed(env, false);
    const onConfirm = vi.fn();
    render(<UpdatePreviewDialog open env={env} options={{ ...defaultExecutionOptions(), bypassBusinessLogicExecution: { customSync: true, customAsync: false } }} onConfirm={onConfirm} {...base} />);
    const btn = screen.getByRole('button', { name: 'Confirm and Execute Update' });
    expect(btn).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/I understand the impact/));
    expect(btn).toBeEnabled();
  });

  it('production requires typing the environment name (stronger confirmation)', () => {
    seed(prod, false);
    render(<UpdatePreviewDialog open env={prod} options={defaultExecutionOptions()} onConfirm={() => {}} {...base} />);
    const btn = screen.getByRole('button', { name: 'Confirm and Execute Update' });
    expect(screen.getByText(/PRODUCTION ENVIRONMENT/)).toBeInTheDocument();
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Type environment name to confirm'), { target: { value: 'Contoso PROD' } });
    expect(btn).toBeEnabled();
  });

  it('blocks submission when validation errors exist', () => {
    seed(env, false);
    render(<UpdatePreviewDialog open env={env} options={defaultExecutionOptions()} onConfirm={() => {}} {...base} blockingErrors={{ name: 'Required' }} />);
    expect(screen.getByRole('button', { name: 'Confirm and Execute Update' })).toBeDisabled();
  });
});

describe('Keyboard shortcuts', () => {
  it('matches mod/alt/shift bindings', () => {
    const ev = (o: Partial<KeyboardEvent>) => new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ...o });
    expect(matchesShortcut(ev({ ctrlKey: true }), 'mod+k')).toBe(true);
    expect(matchesShortcut(ev({ ctrlKey: true, altKey: true }), 'mod+k')).toBe(false);
    expect(matchesShortcut(ev({ ctrlKey: true, altKey: true, key: 'a', code: 'KeyA' }), 'mod+alt+a')).toBe(true);
    expect(matchesShortcut(ev({ altKey: true, key: 'w', code: 'KeyW' }), 'alt+w')).toBe(true);
  });
});
