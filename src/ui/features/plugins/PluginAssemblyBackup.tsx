import * as React from 'react';
import { ArchiveRestore, Download, RefreshCw } from 'lucide-react';
import type { FeatureProps } from '../types';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import type { DataverseEnvironment } from '../../../shared/types/environment';
import { PluginRegistrationService, type PluginAssembly } from '../../../shared/services/plugins/PluginRegistrationService';
import { AssemblyBackupService, safeName, type BackupItem } from '../../../shared/services/plugins/AssemblyBackupService';
import { createZip } from '../../../shared/services/codegen/zip';
import { downloadBlob, timestampForFile } from '../../../shared/utils/browser';
import { RequestAbortedError } from '../../../shared/dataverse/errors';
import { Button, Checkbox } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { DataTable, type Column } from '../../components/DataTable';
import { useAction, useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';

export default function PluginAssemblyBackup(_: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  if (!env || !client) return <EmptyState title="No environment" message="Select a Dataverse environment first." />;
  return <Backup key={env.id} env={env} client={client} />;
}

function Backup({ env, client }: { env: DataverseEnvironment; client: DataverseClient }) {
  const [search, setSearch] = React.useState('');
  const [microsoft, setMicrosoft] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [steps, setSteps] = React.useState(true);
  const [config, setConfig] = React.useState(false);
  const [progress, setProgress] = React.useState('');
  const [result, setResult] = React.useState<BackupItem[] | null>(null);
  const abort = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => abort.current?.abort(), []);
  const assemblies = useAsync(() => PluginRegistrationService.assemblies(client), [client]);
  const text = search.trim().toLowerCase();
  const rows = (assemblies.data ?? []).filter((a) => (microsoft || !a.microsoft) && (!text || a.name.toLowerCase().includes(text)));
  // “Select all” works on the rows shown; what a filter hides stays selected.
  const chosen = (assemblies.data ?? []).filter((a) => selected.has(a.id));
  const select = (next: Set<string>) => { const visible = new Set(rows.map((a) => a.id)); setSelected(new Set([...[...selected].filter((id) => !visible.has(id)), ...next])); };

  const one = useAction(async (a: PluginAssembly) => { const f = await AssemblyBackupService.file(client, a); downloadBlob(f.name, new Blob([f.bytes as BlobPart])); }, 'The file could not be downloaded');
  const zip = useAction(async () => {
    const mine = new AbortController();
    abort.current = mine;
    setResult(null);
    try {
      const items = await AssemblyBackupService.collect(client, chosen, steps, (n, name) => setProgress(`${n + 1} of ${chosen.length}: ${name}`), mine.signal);
      if (items.some((i) => i.file || i.types)) downloadBlob(`plugin-backup-${safeName(env.name)}-${timestampForFile()}.zip`, new Blob([createZip(AssemblyBackupService.entries(items, env.name, config)) as BlobPart], { type: 'application/zip' }));
      setResult(items);
    } catch (e) { if (!(e instanceof RequestAbortedError)) throw e; } finally { setProgress(''); }
  }, 'The backup was not created');

  const columns: Column<PluginAssembly>[] = [
    { key: 'name', header: 'Assembly', value: (a) => a.name, render: (a) => <span className="font-medium">{a.name}</span> },
    { key: 'version', header: 'Version', value: (a) => a.version },
    { key: 'managed', header: 'State', value: (a) => (a.managed ? 'Managed' : 'Unmanaged') },
    { key: 'source', header: 'Stored as', value: (a) => (a.packageId ? 'Plug-in package' : a.sourceType === 0 ? 'DLL' : 'Not in the database') },
    { key: 'modifiedOn', header: 'Modified', value: (a) => Date.parse(a.modifiedOn ?? '') || 0, render: (a) => (a.modifiedOn ? new Date(a.modifiedOn).toLocaleString() : '—') },
    { key: 'download', header: '', sortable: false, render: (a) => <Button size="xs" variant="outline" disabled={one.busy || zip.busy} aria-label={`Download ${a.name}`} onClick={(e) => { e.stopPropagation(); void one.run(a); }}><Download /> Download</Button> },
  ];
  const failed = result?.filter((i) => i.error || i.registrationError) ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Plugin Assembly Backup" icon={<ArchiveRestore className="size-4" />} subtitle={`${env.name} · download registered DLLs and their steps (read-only)`}
        actions={<><Button size="sm" variant="outline" disabled={assemblies.loading || zip.busy} onClick={assemblies.reload}><RefreshCw /> Refresh</Button>{zip.busy ? <Button size="sm" variant="outline" onClick={() => abort.current?.abort()}>Cancel</Button> : <Button size="sm" disabled={!chosen.length} onClick={() => void zip.run()}><Download /> Download ZIP ({chosen.length})</Button>}</>} />
      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-panel/50 px-4 py-2 text-xs">
        <SearchInput value={search} onChange={setSearch} placeholder="Search assemblies…" className="w-64" />
        <Checkbox checked={microsoft} onChange={setMicrosoft} label="Show Microsoft assemblies" />
        <Checkbox checked={steps} onChange={setSteps} label="Include steps and images" />
        <Checkbox checked={config} onChange={setConfig} disabled={!steps} label="Include unsecure configuration (may hold secrets)" />
        <span className="ml-auto text-muted-foreground" role="status">{progress}</span>
      </div>
      {result && !failed.length && <Notice tone="success" className="mx-4 mt-2">{result.length} assembly file(s) saved.</Notice>}
      {!!failed.length && <Notice tone="warning" className="mx-4 mt-2" title={`${failed.length} of ${result!.length} assemblies are not complete in the backup`}>{failed.map((i) => <div key={i.assembly.id}>{i.assembly.name}: {[i.error, i.registrationError && `steps not read: ${i.registrationError}`].filter(Boolean).join(' ')}</div>)}</Notice>}
      <div className="min-h-0 flex-1 overflow-auto">
        {assemblies.error ? <ErrorState error={assemblies.error} onRetry={assemblies.reload} /> : !assemblies.data ? <LoadingState label="Reading assemblies…" /> : <DataTable rows={rows} columns={columns} rowKey={(a) => a.id} selectable selected={selected} onSelectedChange={select} className="h-full" empty={<EmptyState title="No assemblies" message={assemblies.data.length ? 'Nothing matches the search and filters.' : 'This environment has no plug-in assemblies you can read.'} />} />}
      </div>
    </div>
  );
}
