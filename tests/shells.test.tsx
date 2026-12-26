import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useAppStore } from '../src/ui/state/appStore';
import { PopupApp } from '../src/apps/popup/PopupApp';
import { ConsoleShell } from '../src/ui/layout/ConsoleShell';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { makeContext, makeEnv } from './helpers';

/** Smoke tests: render both full UI shells in jsdom against MOCKED background + Dataverse. */
const env = makeEnv();
const CTX = { tabId: 7, url: `${env.url}/main.aspx?pagetype=entityrecord&etn=account&id=11111111-2222-3333-4444-555555555555`, origin: env.url, isCrmPage: true, hasXrm: true, entityName: 'account', recordId: '11111111-2222-3333-4444-555555555555', userName: 'John Administrator' };

async function setup() {
  (chrome.runtime.sendMessage as any).mockImplementation(async (msg: any) => {
    if (msg.type === 'page.context') return { ok: true, data: CTX };
    if (msg.type === 'page.exec') return { ok: true, data: { enabled: false } };
    if (msg.type === 'dv.fetch') {
      const url: string = msg.request.url;
      const body = url.includes('WhoAmI')
        ? { UserId: 'aaaaaaaa-0000-0000-0000-000000000001', BusinessUnitId: 'b', OrganizationId: 'o' }
        : url.includes('systemusers(') ? { fullname: 'John Administrator' } : { value: [] };
      return { ok: true, data: { status: 200, statusText: 'OK', headers: { 'content-type': 'application/json' }, bodyText: JSON.stringify(body), durationMs: 1, via: 'tab-proxy' } };
    }
    return { ok: true, data: true };
  });
  await StorageService.set(StorageKeys.environments, [env]);
  await StorageService.set(StorageKeys.activeEnvironmentId, env.id);
  await act(async () => { await useAppStore.getState().init('popup', { tabId: 7 }); });
}

describe('UI shells (jsdom, mocked)', () => {
  it('popup shows environment, authenticated user, quick actions and Open Full Console', async () => {
    await setup();
    render(<PopupApp />);
    expect(screen.getByRole('button', { name: /Open full console/ })).toBeInTheDocument();
    for (const label of ['Copy Record ID', 'Copy Logical Name', 'Open Record by ID', 'Open List', 'All Attributes', 'GOD Mode', 'Environment Variables', 'Plugin Trace Logs', 'Web API Quick Request', 'Record Clone', 'Impersonation Manager']) {
      expect(screen.getAllByRole('button', { name: new RegExp(label) }).length).toBeGreaterThan(0); // favourites also appear under "All tools (including Favourites)"
    }
    await waitFor(() => expect(screen.getByText('John Administrator')).toBeInTheDocument());
    expect(screen.getByText('Context')).toBeInTheDocument();
  });

  it('popup reflects impersonation activated elsewhere (shared state)', async () => {
    await setup();
    render(<PopupApp />);
    expect(screen.queryByText('Impersonation active')).toBeNull();
    await act(async () => { await StorageService.set(StorageKeys.impersonationActive, { [env.id]: makeContext(env) }, 'session'); });
    await waitFor(() => expect(screen.getByText('Impersonation active')).toBeInTheDocument());
  });

  it('home starts with environment and identity, then the open record, and finds tools', async () => {
    await setup();
    await act(async () => { useAppStore.setState({ pageContext: { isCrmPage: true, origin: env.id, url: `${env.id}/main.aspx`, entityName: 'account', recordId: '11111111-1111-1111-1111-111111111111', tabId: 1 } as any }); });
    render(<ConsoleShell />);
    const names = () => screen.getAllByRole('region').map((r) => r.getAttribute('aria-label')).filter((n) => ['Environment & Identity', 'On this record', 'Data', 'Matching tools'].includes(n!));
    expect(names().slice(0, 2)).toEqual(['Environment & Identity', 'On this record']);
    expect(names().filter((n) => n === 'Environment & Identity')).toHaveLength(1);
    const box = screen.getByPlaceholderText('Search tools');
    fireEvent.change(box, { target: { value: 'ribbon' } });
    expect(names()).toEqual(['Matching tools']);
    expect(screen.getByRole('region', { name: 'Matching tools' })).toHaveTextContent('Command Bar Inspector');
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(screen.getByRole('button', { name: /^Close Command Bar Inspector/ })).toBeInTheDocument());
  });

  it('console renders sidebar, home dashboard and opens a tool tab', async () => {
    await setup();
    render(<ConsoleShell />);
    expect(screen.getAllByText('Web API Playground').length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Power Platform Super Console' })).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /Environments/ })[0]); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Close Environments' })).toBeInTheDocument());
  });
});
