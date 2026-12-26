import * as React from 'react';
import { Download, Loader2, Mail, Play, X } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { EmailTemplateService, placeholdersToRecords, placeholdersToText, type PlaceholderRow } from '../../../shared/services/emailTemplate/EmailTemplateService';
import { ExportService } from '../../../shared/services/ExportService';
import { timestampForFile } from '../../../shared/utils/browser';
import { Badge, Button, Select } from '../../components/ui/primitives';
import { CopyButton, EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { EntityPicker } from '../../components/EnvironmentWidgets';

const SHOW_LIMIT = 1000;

export default function EmailTemplateProperties({ params, compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const [entity, setEntity] = React.useState(params?.entity ?? '');
  const [picked, setPicked] = React.useState<string[]>(params?.entity ? [params.entity] : []);
  const [rows, setRows] = React.useState<PlaceholderRow[] | null>(null);
  const [failed, setFailed] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState('');
  const [error, setError] = React.useState<unknown>(null);
  const [q, setQ] = React.useState('');
  const [type, setType] = React.useState('');
  const abort = React.useRef<AbortController | null>(null);

  const run = React.useCallback(async (tables: string[] | 'all' | 'custom') => {
    if (!client) return;
    abort.current?.abort();
    const ctl = (abort.current = new AbortController());
    setError(null); setRows(null); setFailed([]); setBusy('Reading table metadata…');
    try {
      const all = await EmailTemplateService.tables(client);
      const list = tables === 'all' ? all : tables === 'custom' ? all.filter((t) => t.IsCustomEntity) : all.filter((t) => tables.includes(t.LogicalName));
      const unknown = Array.isArray(tables) ? tables.filter((t) => !all.some((a) => a.LogicalName === t)) : [];
      if (unknown.length) throw new Error(`Table “${unknown[0]}” was not found in this environment.`);
      const r = await EmailTemplateService.forTables(client, list, (d, n) => setBusy(`Reading columns… ${d} of ${n} table(s)`), ctl.signal);
      if (!ctl.signal.aborted) { setRows(r.rows); setFailed(r.failed); }
    } catch (e) {
      setError(e);
    } finally {
      setBusy('');
    }
  }, [client]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  React.useEffect(() => { if (params?.entity && client) void run([params.entity]); }, [client, params?.entity]);
  React.useEffect(() => () => abort.current?.abort(), []);

  if (!client || !env) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;

  const add = () => { if (entity && !picked.includes(entity)) setPicked([...picked, entity]); setEntity(''); };
  const t = q.trim().toLowerCase();
  const types = Array.from(new Set((rows ?? []).map((r) => r.type))).sort();
  const shown = (rows ?? []).filter((r) => (!type || r.type === type) && (!t || r.column.includes(t) || r.displayName.toLowerCase().includes(t) || r.table.includes(t)));
  const tableCount = new Set(shown.map((r) => r.table)).size;
  const file = (ext: string) => `email-template-placeholders-${picked.length === 1 ? picked[0] : `${tableCount}-tables`}-${timestampForFile()}.${ext}`;

  const body = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 border-b border-border px-4 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-64"><EntityPicker value={entity} onChange={setEntity} placeholder="Table logical name…" /></div>
          <Button variant="outline" onClick={add} disabled={!entity}>Add table</Button>
          <Button onClick={() => void run(entity && !picked.length ? [entity] : picked)} disabled={!!busy || (!picked.length && !entity)}>{busy ? <Loader2 className="animate-spin" /> : <Play />} Generate</Button>
          <span className="text-xs text-muted-foreground">or</span>
          <Button variant="outline" onClick={() => void run('custom')} disabled={!!busy}>All custom tables</Button>
          <Button variant="outline" title="One request per table: can take a minute or two" onClick={() => void run('all')} disabled={!!busy}>All tables</Button>
          {busy && <><span className="text-xs text-muted-foreground">{busy}</span><Button size="sm" variant="ghost" onClick={() => { abort.current?.abort(); setBusy(''); }}>Cancel</Button></>}
        </div>
        {!!picked.length && (
          <div className="flex flex-wrap gap-1">
            {picked.map((p) => <Badge key={p} variant="outline" className="gap-1 py-0.5 font-mono text-[12px]">{p}<button aria-label={`Remove ${p}`} onClick={() => setPicked(picked.filter((x) => x !== p))}><X className="size-3" /></button></Badge>)}
          </div>
        )}
      </div>
      {rows && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
          <SearchInput value={q} onChange={setQ} placeholder="Filter by table, column or name" className="w-64" />
          <Select value={type} onChange={(e) => setType(e.target.value)} className="w-44" aria-label="Column type"><option value="">Any column type</option>{types.map((x) => <option key={x} value={x}>{x}</option>)}</Select>
          <span className="ml-auto flex items-center gap-1">
            <span className="text-xs text-muted-foreground">{shown.length} placeholder(s) · {tableCount} table(s)</span>
            <CopyButton value={shown.length ? placeholdersToText(shown) : ''} label="all shown" showText />
            <Button size="sm" variant="outline" disabled={!shown.length} onClick={() => ExportService.text(file('txt'), placeholdersToText(shown))}><Download /> TXT</Button>
            <Button size="sm" variant="outline" disabled={!shown.length} onClick={() => ExportService.csv('email-template-placeholders', placeholdersToRecords(shown))}><Download /> CSV</Button>
            <Button size="sm" variant="outline" disabled={!shown.length} onClick={() => ExportService.json('email-template-placeholders', placeholdersToRecords(shown))}><Download /> JSON</Button>
          </span>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {busy && !rows ? <LoadingState label={busy} /> : error ? <div className="p-3"><ErrorState error={error} /></div> : !rows ? (
          <EmptyState title="Choose one or more tables" message="Get the dynamic-text placeholder of every column, ready to paste into an email template." icon={<Mail className="size-8" />} />
        ) : (
          <>
            {!!failed.length && <div className="p-3"><Notice tone="warning" title={`${failed.length} table(s) could not be read`}>{failed.slice(0, 20).join(', ')}{failed.length > 20 ? '…' : ''}</Notice></div>}
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 z-10 bg-panel text-left text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="px-3 py-1.5 font-medium">Table</th><th scope="col" className="px-2 py-1.5 font-medium">Column</th><th scope="col" className="px-2 py-1.5 font-medium">Column type</th><th scope="col" className="px-2 py-1.5 font-medium">Placeholder</th><th scope="col" className="px-2 py-1.5 font-medium">Placeholder type</th><th scope="col" className="px-2 py-1.5 font-medium">Sample result</th></tr></thead>
              <tbody>
                {shown.slice(0, SHOW_LIMIT).map((r) => (
                  <tr key={`${r.table}.${r.column}`} className="border-b border-border/50 align-top hover:bg-muted/30">
                    <td className="px-3 py-1 font-mono text-[12px] text-muted-foreground">{r.table}</td>
                    <td className="px-2 py-1"><div className="font-medium">{r.displayName}</div><div className="font-mono text-[12px] text-muted-foreground">{r.column}</div></td>
                    <td className="px-2 py-1 text-muted-foreground">{r.type}</td>
                    <td className="px-2 py-1">
                      {r.variants.map((v) => (
                        <div key={v.text} className="flex items-center gap-1">
                          <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[12px]">{v.text}</code>
                          <CopyButton value={v.text} label="placeholder" />
                        </div>
                      ))}
                    </td>
                    <td className="px-2 py-1 text-muted-foreground">{r.variants.map((v) => <div key={v.text} className="py-0.5">{v.label}</div>)}</td>
                    <td className="px-2 py-1">{r.variants.map((v) => <div key={v.text} className="py-0.5 font-medium">{v.sample}</div>)}</td>
                  </tr>
                ))}
                {!shown.length && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">{rows.length ? 'No column matches the filter.' : 'These tables have no columns usable in an email template.'}</td></tr>}
              </tbody>
            </table>
            {shown.length > SHOW_LIMIT && <div className="p-3 text-center text-xs text-muted-foreground">Showing the first {SHOW_LIMIT} of {shown.length}. Narrow the filter, or export to get all of them.</div>}
          </>
        )}
      </div>
      {rows && <div className="border-t border-border px-4 py-1.5 text-[12px] text-muted-foreground">Paste a placeholder into the subject or body of an email template. Sample results are illustrative; the real value comes from the record the email is about. Lookups, choices and owners use <code>/@name</code> for their label; dates offer <code>/@date</code> and <code>/@time</code>. Placeholders inside hyperlinks are not supported by Dataverse.</div>}
    </div>
  );
  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Mail className="size-5" />} title="Email Template Properties" subtitle="The dynamic-text placeholder of every column, by table logical name — one table, several, or all tables." />
      {body}
    </div>
  );
}
