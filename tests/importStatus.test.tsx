import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ImportStatusService, latestPerSolution, parseImportResults, statusOf, type ImportJob } from '../src/shared/services/ImportStatusService';
import { setTransport } from '../src/shared/services/clientFactory';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { useAppStore } from '../src/ui/state/appStore';
import SolutionImportStatus from '../src/ui/features/importStatus/SolutionImportStatus';
import { MockTransport, dvError, json, makeClient, makeEnv } from './helpers';

const id = (n: number) => `00000000-0000-0000-0000-00000000000${n}`;
const recent = () => new Date(Date.now() - 60_000).toISOString();
const manifest = (result: string, text = '') => `<importexportxml><solutionManifests><solutionManifest><result result="${result}" errorcode="0" errortext="${text}"/></solutionManifest></solutionManifests></importexportxml>`;
const job = (n: number, extra: Partial<ImportJob> = {}): ImportJob => ({ importjobid: id(n), solutionname: `Solution${n}`, progress: 100, startedon: '2026-01-01T10:00:00Z', completedon: '2026-01-01T10:05:00Z', ...extra });

describe('import status', () => {
  it('never calls a finished import successful without its result', () => {
    expect(statusOf(job(1), undefined)).toBe('finished');
    expect(statusOf(job(1), parseImportResults(manifest('success')))).toBe('completed');
    expect(statusOf(job(1), parseImportResults(manifest('warning')))).toBe('completed');
    expect(statusOf(job(1), parseImportResults(manifest('failure', 'boom')))).toBe('failed');
    expect(statusOf(job(1), parseImportResults('<broken'))).toBe('finished');
    expect(statusOf(job(1, { completedon: null, startedon: recent() }), undefined)).toBe('in-progress');
    expect(statusOf(job(1, { completedon: null, startedon: null, createdon: recent() }), undefined)).toBe('pending');
    expect(statusOf(job(1, { completedon: null }), undefined)).toBe('stalled');
  });

  it('keeps the newest job of each solution', () => {
    const jobs = [job(1, { solutionname: 'A' }), job(2, { solutionname: 'a' }), job(3, { solutionname: 'B' })];
    expect(latestPerSolution(jobs).map((j) => j.importjobid)).toEqual([id(1), id(3)]);
  });

  it('lists every import job, not only the latest one', async () => {
    const transport = new MockTransport(() => json({ value: [job(1), job(2, { startedon: null, completedon: null, createdon: '2027-01-01T00:00:00Z' })] }));
    const list = await ImportStatusService.list(makeClient(makeEnv(), transport));
    expect(list.map((j) => j.importjobid)).toEqual([id(2), id(1)]);
    const url = decodeURIComponent(transport.last.url);
    expect(url).toContain('$orderby=startedon desc');
    expect(url).not.toContain('$top');
  });
});

describe('Solution Import Status screen', () => {
  afterEach(() => useAppStore.setState({ environments: [], activeEnvId: null }));

  async function open(handler: (path: string) => ReturnType<typeof json>) {
    const env = makeEnv();
    const transport = new MockTransport((r) => handler(decodeURIComponent(r.url.split('/api/data/v9.2/')[1])));
    setTransport(transport);
    await StorageService.set(StorageKeys.environments, [env]);
    useAppStore.setState({ environments: [env], activeEnvId: env.id });
    render(<SolutionImportStatus />);
    return transport;
  }

  it('shows each solution with its status, and refreshes one or all open imports', async () => {
    let finished = false;
    const running = (n: number, progress: number) => job(n, { progress, completedon: null, startedon: recent() });
    const transport = await open((path) => {
      if (path.startsWith('importjobs?')) return json({ value: [running(1, 20), running(2, 40), job(3), job(4)] });
      if (path.includes('$select=data')) return json({ data: path.includes(id(4)) ? manifest('failure', 'Missing dependency') : manifest('success') });
      if (path.startsWith(`importjobs(${id(1)})`)) return json(finished ? job(1) : running(1, 65));
      return json(running(2, 80));
    });
    await waitFor(() => expect(screen.getByText('Failed', { selector: 'span' })).toBeInTheDocument());
    expect(screen.getByText('Completed', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getAllByText('In progress', { selector: 'span' })).toHaveLength(2);

    const before = transport.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh Solution1' }));
    await waitFor(() => expect(screen.getByRole('progressbar', { name: 'Solution1 progress' })).toHaveAttribute('aria-valuenow', '65'));
    expect(transport.calls.slice(before).every((c) => c.url.includes(id(1)))).toBe(true);

    finished = true;
    await waitFor(() => expect(screen.getByRole('button', { name: /Refresh pending \/ in progress \(2\)/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /Refresh pending/ }));
    await waitFor(() => expect(screen.getAllByText('Completed', { selector: 'span' })).toHaveLength(2));
    expect(screen.getByRole('progressbar', { name: 'Solution2 progress' })).toHaveAttribute('aria-valuenow', '80');
    expect(transport.calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('keeps what it has when a refresh fails', async () => {
    await open((path) => (path.startsWith('importjobs?') ? json({ value: [job(1, { progress: 30, completedon: null, startedon: recent() })] }) : dvError(500, 'server busy')));
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh Solution1' }));
    expect(await screen.findByText(/Could not refresh an import: server busy/)).toBeInTheDocument();
    expect(screen.getByText('In progress', { selector: 'span' })).toBeInTheDocument();
  });
});
