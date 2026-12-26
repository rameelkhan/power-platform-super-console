import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ImportStatusService, latestPerSolution, parseImportResults, mergeOperations, rowStatus, statusOf, type HistoryEntry, type ImportJob } from '../src/shared/services/ImportStatusService';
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

  const hist = (n: number, o: Record<string, unknown> = {}) => ({ msdyn_solutionhistoryid: `10000000-0000-0000-0000-00000000000${n}`, msdyn_name: `Solution${n}`, msdyn_operation: 0, msdyn_suboperation: 3, msdyn_status: 1, msdyn_result: true, msdyn_solutionversion: '1.0.0.1', msdyn_ismanaged: true, msdyn_starttime: '2026-01-01T10:00:20Z', msdyn_endtime: '2026-01-01T10:05:00Z', ...o });

  it('takes the result from Solution History without reading import logs, and shows queued imports', async () => {
    const transport = await open((path) => {
      if (path.startsWith('importjobs?')) return json({ value: [job(1), job(2)] });
      if (path.startsWith('msdyn_solutionhistories')) return json({ value: [hist(1), hist(2, { msdyn_result: false, msdyn_exceptionmessage: 'Missing dependency' }), hist(3, { msdyn_status: 2, msdyn_starttime: recent(), msdyn_endtime: null })] });
      return json({ data: manifest('failure', 'Missing dependency') });
    });
    expect(await screen.findByText('Completed', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('Failed', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('Pending', { selector: 'span' })).toBeInTheDocument();
    expect(transport.calls.some((c) => decodeURIComponent(c.url).includes('$select=data'))).toBe(false);
    fireEvent.click(screen.getAllByRole('button', { name: /^Expand/ })[2]);
    expect(await screen.findByText('Missing dependency')).toBeInTheDocument();
    await waitFor(() => expect(transport.calls.filter((c) => decodeURIComponent(c.url).includes('$select=data'))).toHaveLength(1));
    expect(transport.calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('works with import jobs alone, reads their logs, and says what is missing', async () => {
    let progress = 20;
    await open((path) => {
      if (path.startsWith('msdyn_')) return dvError(403, 'no privilege');
      if (path.startsWith('importjobs?')) return json({ value: [job(1, { progress, completedon: null, startedon: recent() }), job(4)] });
      return json({ data: manifest('failure', 'boom') });
    });
    expect(await screen.findByText('Solution History could not be read')).toBeInTheDocument();
    expect(await screen.findByText('Failed', { selector: 'span' })).toBeInTheDocument();
    progress = 65;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.getByRole('progressbar', { name: 'Solution1 progress' })).toHaveAttribute('aria-valuenow', '65'));
  });

  it('keeps what it has when a refresh fails', async () => {
    let down = false;
    await open((path) => (down ? dvError(500, 'server busy') : json({ value: path.startsWith('importjobs?') ? [job(1, { progress: 30, completedon: null, startedon: recent() })] : [] })));
    await screen.findByText('In progress', { selector: 'span' });
    down = true;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText(/Could not refresh: server busy/)).toBeInTheDocument();
    expect(screen.getByText('In progress', { selector: 'span' })).toBeInTheDocument();
  });
});

describe('joining import jobs and Solution History', () => {
  const h = (idn: string, o: Partial<HistoryEntry> = {}): HistoryEntry => ({ id: idn, name: 'Solution1', operation: 0, status: 1, success: true, start: '2026-01-01T10:00:30Z', ...o });
  it('joins one to one by closest start, and keeps what does not match', () => {
    const rows = mergeOperations([job(1), job(2, { solutionname: 'solution1', startedon: '2026-01-01T10:04:00Z' })], [h('a'), h('b', { start: '2026-01-01T10:04:10Z' }), h('c', { start: '2026-03-01T10:00:00Z' }), h('d', { operation: 1 })]);
    expect(rows.map((r) => [r.key, r.history?.id])).toEqual([['c', 'c'], [id(2), 'b'], ['d', 'd'], [id(1), 'a']]);
  });
  it('prefers a shared id over the start time', () => {
    expect(mergeOperations([job(1)], [h('near'), h('far', { start: '2026-02-01T00:00:00Z', correlationId: id(1) })]).find((r) => r.job)!.history!.id).toBe('far');
  });
  it('trusts the history result over an unfinished job', () => {
    const j = job(1, { completedon: null, progress: 40 });
    expect(rowStatus({ key: 'k', operation: 0, job: j, start: j.startedon, history: h('a', { success: false }) }, undefined)).toBe('failed');
    expect(rowStatus({ key: 'k', operation: 0, start: recent(), history: h('a', { status: 0, success: false }) }, undefined)).toBe('in-progress');
    expect(rowStatus({ key: 'k', operation: 0, start: recent(), history: h('a', { status: 2, success: false }) }, undefined)).toBe('pending');
  });
});
