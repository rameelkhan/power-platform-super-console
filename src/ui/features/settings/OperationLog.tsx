import { Activity, Trash2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAsync } from '../../hooks/useEnv';
import { OperationLogService } from '../../../shared/services/OperationLogService';
import { DataverseUpdateExecutionService } from '../../../shared/services/recordEditor/DataverseUpdateExecutionService';
import type { OperationLogEntry } from '../../../shared/types/settings';
import { Badge, Button, Tabs, tabPanel } from '../../components/ui/primitives';
import { EmptyState, LoadingState, PanelHeader } from '../../components/common';
import { DataTable } from '../../components/DataTable';
import { ExportService } from '../../../shared/services/ExportService';
import * as React from 'react';
import type { UpdateHistoryEntry } from '../../../shared/services/recordEditor/types';

export default function OperationLog(_: FeatureProps) {
  const [tab, setTab] = React.useState<'ops' | 'updates'>('ops');
  const ops = useAsync<OperationLogEntry[]>(async () => { await OperationLogService.flush(); return OperationLogService.list(); }, []);
  const updates = useAsync<UpdateHistoryEntry[]>(() => DataverseUpdateExecutionService.history(), []);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        icon={<Activity className="size-5" />}
        title="Operation Log"
        subtitle="Local log of PPSC-initiated Dataverse operations (no record contents are stored)."
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => ExportService.json('ppsc-operations', tab === 'ops' ? ops.data ?? [] : updates.data ?? [])}>Export</Button>
            <Button size="sm" variant="outline" onClick={() => { ops.reload(); updates.reload(); }}>Refresh</Button>
            <Button size="sm" variant="ghost" onClick={async () => { await OperationLogService.clear(); ops.reload(); }}><Trash2 /> Clear</Button>
          </>
        }
      />
      <div className="px-4 pt-2"><Tabs panelId="operation-log" value={tab} onChange={setTab} items={[{ value: 'ops', label: 'All requests', count: ops.data?.length }, { value: 'updates', label: 'Record Inspector updates', count: updates.data?.length }]} /></div>
      <div className="contents" {...tabPanel('operation-log', tab)}>
      {tab === 'ops' ? (
        ops.loading ? <LoadingState /> : (
          <DataTable
            className="flex-1"
            dense
            rows={ops.data ?? []}
            rowKey={(r) => r.id}
            empty={<EmptyState title="No operations logged yet" />}
            columns={[
              { key: 'at', header: 'Time', render: (r) => new Date(r.at).toLocaleString(), width: '170px' },
              { key: 'method', header: 'Method', render: (r) => <Badge variant={r.method === 'GET' ? 'secondary' : r.method === 'DELETE' ? 'destructive' : 'default'}>{r.method}</Badge>, width: '80px' },
              { key: 'path', header: 'Path', render: (r) => <code className="break-all font-mono text-xs">{r.path}</code> },
              { key: 'status', header: 'Status', render: (r) => <Badge variant={r.ok ? 'success' : 'destructive'}>{r.status || 'ERR'}</Badge>, width: '70px' },
              { key: 'durationMs', header: 'ms', width: '60px' },
              { key: 'identity', header: 'Identity', render: (r) => (r.impersonatedAs ? <Badge variant="impersonation">as {r.impersonatedAs}</Badge> : <Badge variant="secondary">authenticated</Badge>), width: '160px' },
              { key: 'operation', header: 'Operation', render: (r) => <span className="text-xs text-muted-foreground">{r.operation}</span> },
              { key: 'environmentId', header: 'Environment', render: (r) => <span className="text-xs text-muted-foreground">{r.environmentId.replace('https://', '')}</span> },
            ]}
          />
        )
      ) : (
        <DataTable
          className="flex-1"
          dense
          rows={updates.data ?? []}
          rowKey={(r) => r.id}
          empty={<EmptyState title="No record updates yet" />}
          columns={[
            { key: 'at', header: 'Time', render: (r) => new Date(r.at).toLocaleString(), width: '170px' },
            { key: 'ok', header: 'Result', render: (r) => <Badge variant={r.ok ? 'success' : 'destructive'}>{r.ok ? 'Success' : `Failed ${r.status}`}</Badge> },
            { key: 'entity', header: 'Table', render: (r) => <code className="font-mono text-xs">{r.entity}</code> },
            { key: 'recordId', header: 'Record', render: (r) => <code className="font-mono text-xs">{r.recordId}</code> },
            { key: 'attributes', header: 'Attributes', render: (r) => <span className="text-xs">{r.attributes.join(', ')}</span> },
            { key: 'flags', header: 'Execution', render: (r) => <span className="flex flex-wrap gap-1">{r.customSync && <Badge variant="warning">CustomSync</Badge>}{r.customAsync && <Badge variant="warning">CustomAsync</Badge>}{r.suppressFlows && <Badge variant="warning">No flows</Badge>}{!r.customSync && !r.customAsync && !r.suppressFlows && <Badge variant="secondary">Normal</Badge>}</span> },
            { key: 'impersonatedAs', header: 'As', render: (r) => r.impersonatedAs ?? '—' },
            { key: 'error', header: 'Error', render: (r) => <span className="text-xs text-destructive">{r.error}</span> },
          ]}
        />
      )}
      </div>
    </div>
  );
}
