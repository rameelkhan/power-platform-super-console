import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useAppStore } from '../src/ui/state/appStore';
import { FileDrop, FileDropDialog, FileDropZone } from '../src/ui/components/FileDrop';
import DataMigrator from '../src/ui/features/migrator/DataMigrator';
import { makeEnv } from './helpers';

const file = (name: string, text = 'x') => new File([text], name);
const files = (...f: File[]) => ({ dataTransfer: { types: ['Files'], files: f } });

describe('drop area', () => {
  beforeEach(() => useAppStore.setState({ notifications: [] } as never));
  it('takes a dropped or chosen file of the right type only', () => {
    const onFile = vi.fn();
    render(<FileDrop tone="success" label="Pick" accept={['.dll']} title="Drop here" onFile={onFile} />);
    fireEvent.drop(screen.getByText('Drop here'), files(file('a.exe')));
    expect(onFile).not.toHaveBeenCalled();
    fireEvent.drop(screen.getByText('Drop here'), files(file('A.DLL')));
    fireEvent.change(screen.getByLabelText('Pick'), { target: { files: [file('b.dll')] } });
    expect(onFile.mock.calls.map(([f]) => f.name)).toEqual(['A.DLL', 'b.dll']);
  });
  it('takes any file without a type list, and none while disabled', () => {
    const onFile = vi.fn();
    const { rerender } = render(<FileDrop compact tone="success" label="Pick" title="Drop here" onFile={onFile} />);
    fireEvent.drop(screen.getByText('Drop here'), files(file('noextension')));
    rerender(<FileDrop compact disabled tone="success" label="Pick" title="Drop here" onFile={onFile} />);
    fireEvent.drop(screen.getByText('Drop here'), files(file('second')));
    expect(onFile).toHaveBeenCalledTimes(1);
  });
  it('takes a file dropped on an editor before the editor does, and leaves dragged text alone', () => {
    const onFile = vi.fn(); const inner = vi.fn();
    render(<FileDropZone tone="primary" accept={['.xml']} title="Drop to replace" onFile={onFile}><div onDrop={inner}>editor</div></FileDropZone>);
    const editor = screen.getByText('editor');
    fireEvent.dragOver(editor, { dataTransfer: { types: ['text/plain'], files: [] } });
    expect(screen.queryByText('Drop to replace')).toBeNull();
    fireEvent.drop(editor, { dataTransfer: { types: ['text/plain'], files: [] } });
    expect(inner).toHaveBeenCalledTimes(1);
    fireEvent.dragOver(editor, files());
    expect(screen.getByText('Drop to replace')).toBeInTheDocument();
    fireEvent.drop(editor, files(file('q.xml')));
    expect([inner.mock.calls.length, onFile.mock.calls[0][0].name]).toEqual([1, 'q.xml']);
    expect(screen.queryByText('Drop to replace')).toBeNull();
  });
  it('closes the import window when a file is taken', () => {
    const onFile = vi.fn(); const onClose = vi.fn();
    render(<FileDropDialog open onClose={onClose} heading="Import" tone="primary" label="CSV" accept={['.csv']} title="Drop the CSV" onFile={onFile} />);
    fireEvent.drop(screen.getByText('Drop the CSV'), files(file('a.txt')));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.drop(screen.getByText('Drop the CSV'), files(file('a.csv')));
    expect([onClose.mock.calls.length, onFile.mock.calls.length]).toEqual([1, 1]);
  });
  it('says so when a dropped migration file cannot be used', async () => {
    const env = makeEnv();
    useAppStore.setState({ environments: [env], activeEnvId: env.id });
    await act(async () => { render(<DataMigrator />); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Migration mode/ })); });
    fireEvent.drop(await screen.findByText('Drop a data file or plan template here, or click to choose it'), files(file('plan.json', '{}')));
    await waitFor(() => expect(screen.getByText('plan.json')).toBeInTheDocument());
    expect(screen.getByText(/Not a valid migration file, nothing was loaded/)).toBeInTheDocument();
  });
});
