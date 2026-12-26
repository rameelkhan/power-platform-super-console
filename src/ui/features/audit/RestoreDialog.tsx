import * as React from 'react';
import { Loader2, Undo2 } from 'lucide-react';
import type { AuditEntry } from '../../../shared/services/AuditService';
import { planRestore, restoreChanges, toggleRestore } from '../../../shared/services/AuditRestoreService';
import { RecordEditorService, buildUpdatePayload, validateChangeSet } from '../../../shared/services/recordEditor/RecordEditorService';
import { DataverseUpdateExecutionService } from '../../../shared/services/recordEditor/DataverseUpdateExecutionService';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { Badge, Button, Checkbox, Input } from '../../components/ui/primitives';
import { ErrorState, LoadingState, Notice } from '../../components/common';
import { Dialog } from '../../components/Dialog';

/** Preview the values before one audited change and write back the ticked ones. */
export function RestoreDialog({ entry, entity, id, onClose, onRestored }: { entry: AuditEntry; entity: string; id: string; onClose: () => void; onRestored: () => void }) {
  const client = useClient();
  const env = useActiveEnv();
  const readOnly = useAppStore((s) => s.settings.readOnlyMode) || !!env?.readOnly;
  const notify = useAppStore((s) => s.notify);
  // Read once for this dialog. The write is refused if the record changes after this moment.
  const rec = useAsync(client ? () => RecordEditorService.load(client, entity, id) : null, [client, entity, id]);
  const rows = React.useMemo(() => (rec.data ? planRestore(entry.changes, rec.data) : []), [rec.data, entry]);
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [typed, setTyped] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<{ message: string; changed: boolean } | null>(null);
  React.useEffect(() => { setPicked(new Set()); setFailure(null); }, [rows]);

  const changes = React.useMemo(() => restoreChanges(rows, picked), [rows, picked]);
  const errors = rec.data ? validateChangeSet(changes, rec.data.attributes, rec.data.record) : {};
  const count = Object.keys(changes).length;
  const prod = env?.type === 'PROD';
  const blocked = readOnly || !count || !!Object.keys(errors).length || (prod && typed.trim() !== env!.name) || busy;

  const restore = async () => {
    if (!client || !rec.data || blocked) return;
    setBusy(true);
    setFailure(null);
    try {
      const o = await DataverseUpdateExecutionService.execute(client, rec.data, buildUpdatePayload(changes, rec.data.attributes, rec.data.entitySets), { concurrencyBehavior: 'if-match' });
      if (o.ok) {
        notify({ tone: 'success', title: `${count} column${count === 1 ? '' : 's'} restored`, message: rec.data.primaryName });
        onRestored();
      } else setFailure({ message: o.status === 412 ? 'Someone changed the record after you opened this window. Nothing was restored. Read it again and check the values.' : o.error?.message ?? 'The update failed.', changed: o.status === 412 });
    } catch (e) {
      setFailure({ message: (e as Error).message, changed: false });
    } finally {
      setBusy(false);
    }
  };

  const ready = rows.filter((r) => r.status === 'ready');
  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()} wide title="Restore earlier values" description={`Before the change of ${new Date(entry.createdOn).toLocaleString()}${entry.userName ? ` by ${entry.userName}` : ''}${rec.data?.primaryName ? `, ${rec.data.primaryName}` : ''}`}
      footer={<><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={blocked} onClick={() => void restore()}>{busy ? <Loader2 className="animate-spin" /> : <Undo2 />} Restore {count || ''} column{count === 1 ? '' : 's'}</Button></>}>
      {rec.error ? <ErrorState error={rec.error} onRetry={rec.reload} /> : !rec.data ? <LoadingState label="Reading the record as it is now…" /> : (
        <div className="space-y-3">
          {readOnly && <Notice tone="warning">Read-only mode is on: nothing can be restored.</Notice>}
          {failure && <Notice tone="danger" title="Not restored">{failure.message}{failure.changed && <div className="mt-2"><Button size="xs" variant="outline" onClick={rec.reload}>Read it again</Button></div>}</Notice>}
          {!ready.length && <Notice tone="info">Nothing to restore: the record already has these values, or the columns cannot be changed.</Notice>}
          <table className="w-full text-[13px]">
            <thead className="text-left text-xs text-muted-foreground"><tr>
              <th scope="col" className="w-8 py-1"><Checkbox ariaLabel="Tick every column that can be restored" disabled={!ready.length || busy} checked={!!ready.length && ready.every((r) => picked.has(r.attribute))} indeterminate={picked.size > 0 && !ready.every((r) => picked.has(r.attribute))} onChange={(v) => setPicked(new Set(v ? ready.map((r) => r.attribute) : []))} /></th>
              <th scope="col" className="py-1 pr-3 font-medium">Column</th><th scope="col" className="py-1 pr-3 font-medium">Now</th><th scope="col" className="py-1 font-medium">Restore to</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.attribute} className="border-t border-border/60 align-top">
                  <td className="py-1.5"><Checkbox ariaLabel={`Restore ${r.label}`} disabled={r.status !== 'ready' || busy} checked={picked.has(r.attribute)} onChange={(v) => setPicked((cur) => toggleRestore(rows, cur, r.attribute, v))} /></td>
                  <td className="py-1.5 pr-3">{r.label}<div><code className="font-mono text-[12px] text-violet">{r.attribute}</code></div></td>
                  <td className="max-w-[260px] break-words py-1.5 pr-3">{r.text.now}{r.changedSince && r.status !== 'blocked' && <div className="mt-0.5"><Badge variant="warning">changed again since</Badge> <span className="text-xs text-muted-foreground">this change wrote {r.text.after}</span></div>}</td>
                  <td className="max-w-[260px] break-words py-1.5">{r.text.before}
                    {r.status === 'same' && <div className="text-xs text-muted-foreground">Already has this value.</div>}
                    {r.reason && <div className="text-xs text-muted-foreground">{r.reason}</div>}
                    {errors[r.attribute] && <div role="alert" className="text-xs text-destructive">{errors[r.attribute]}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-muted-foreground">A restore is a normal update: plug-ins and flows run, and it is audited as a new change under your name.</p>
          {prod && !!count && <div className="space-y-1"><label className="text-xs" htmlFor="restore-confirm">Production environment. Type <code className="rounded bg-muted px-1 font-mono">{env!.name}</code> to confirm.</label><Input id="restore-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} /></div>}
        </div>
      )}
    </Dialog>
  );
}
