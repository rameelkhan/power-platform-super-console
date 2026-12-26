import * as React from 'react';
import { AlignLeft, DatabaseZap, Download, Eraser, FileCode2, Loader2, Play, Square } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import type { DataverseUpdateExecutionOptions } from '../../../shared/types/dataverse';
import { useActiveEnv, useActiveImpersonation, useClient } from '../../hooks/useEnv';
import { describeError, ReadOnlyModeError } from '../../../shared/dataverse/errors';
import { parseSql } from '../../../shared/services/sql/parser';
import { positionText, SqlError } from '../../../shared/services/sql/lexer';
import { formatSql } from '../../../shared/services/sql/format';
import { setSqlCompletionProvider } from '../../../shared/services/sql/completion';
import { SQL_COMPATIBILITY } from '../../../shared/services/sql/compatibility';
import { dataverseSchema } from '../../../shared/services/sql/schema';
import { translate, type SqlPlan } from '../../../shared/services/sql/translator';
import {
  DEFAULT_MAX_ROWS, assertFitsTransaction, columnNames, describeWebApi, previewDml, runDml, runMetadata, runSelect, tableNames,
  type DmlOutcome, type DmlPreview, type SqlResultSet,
} from '../../../shared/services/sql/engine';
import type { FxCell } from '../../../shared/services/fetchxml/FetchXmlQueryService';
import { csvRecord, presentCell } from '../../../shared/services/sql/cells';
import { ExportService } from '../../../shared/services/ExportService';
import { Badge, Button, Checkbox, Select, Tabs, tabPanel } from '../../components/ui/primitives';
import { CopyButton, EmptyState, ErrorState, Notice, PanelHeader } from '../../components/common';
import { DataTable, type Column } from '../../components/DataTable';
import { useConfirm } from '../../components/Dialog';
import { CodeEditor } from '../../components/editors';

const STARTER = 'SELECT TOP 50 name, accountnumber, createdon\nFROM account\nWHERE statecode = 0\nORDER BY createdon DESC';

type View = 'results' | 'fetchxml' | 'webapi' | 'messages' | 'compatibility';
type Status = 'idle' | 'running' | 'succeeded' | 'failed' | 'cancelled';
interface Message { at: string; level: 'info' | 'warning' | 'error'; text: string }

const STATUS_VARIANT: Record<Status, 'secondary' | 'default' | 'success' | 'destructive' | 'warning'> = { idle: 'secondary', running: 'default', succeeded: 'success', failed: 'destructive', cancelled: 'warning' };

function planFetchXml(plan: SqlPlan | null): string {
  if (!plan) return '';
  if (plan.kind === 'select') return plan.fetchXml;
  if (plan.kind === 'update' || plan.kind === 'delete') return plan.matchFetchXml;
  return '';
}

function ResultGrid({ columns, rows, kinds = {} }: { columns: string[]; rows: Record<string, FxCell>[]; kinds?: SqlResultSet['kinds'] }) {
  const data = React.useMemo(() => rows.map((cells, i) => ({ i, cells })), [rows]);
  const cols: Column<{ i: number; cells: Record<string, FxCell> }>[] = columns.map((c) => ({
    key: c,
    header: <span className="font-mono">{c}</span>,
    // Numbers sort by value, lookups by record name.
    value: (r) => (typeof r.cells[c]?.raw === 'number' ? (r.cells[c].raw as number) : r.cells[c]?.lookup?.name ?? (r.cells[c]?.text || null)),
    render: (r) => {
      const view = presentCell(r.cells[c], kinds[c]);
      if (!view) return <span className="text-muted-foreground">NULL</span>;
      return (
        <div className="break-words">
          <div>{view.text}</div>
          {view.detail && <div className="whitespace-nowrap font-mono text-[12px] text-muted-foreground">{view.detail}</div>}
        </div>
      );
    },
  }));
  return <DataTable rows={data} columns={cols} rowKey={(r) => String(r.i)} dense className="h-full" empty={<EmptyState title="No rows" message="The query ran and returned nothing." />} />;
}

export default function SqlQuery({ params }: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  const imp = useActiveImpersonation();
  const readOnly = useAppStore((s) => s.settings.readOnlyMode) || !!env?.readOnly;
  const { confirm, dialog } = useConfirm();

  const [sql, setSql] = React.useState(params?.sql ?? STARTER);
  const [view, setView] = React.useState<View>('results');
  const [status, setStatus] = React.useState<Status>('idle');
  const [plan, setPlan] = React.useState<SqlPlan | null>(null);
  const [webApi, setWebApi] = React.useState('');
  const [result, setResult] = React.useState<SqlResultSet | null>(null);
  const [outcome, setOutcome] = React.useState<DmlOutcome | null>(null);
  const [error, setError] = React.useState<unknown>(null);
  const [messages, setMessages] = React.useState<Message[]>([]);
  const [duration, setDuration] = React.useState<number | null>(null);
  const [progress, setProgress] = React.useState('');
  const [maxRows, setMaxRows] = React.useState(DEFAULT_MAX_ROWS);
  const [allowNoWhere, setAllowNoWhere] = React.useState(false);
  const [stopOnError, setStopOnError] = React.useState(true);
  const [transactional, setTransactional] = React.useState(false);
  // Never remembered: every visit and every environment starts with normal execution.
  const [bypassLogic, setBypassLogic] = React.useState(false);
  const [suppressFlows, setSuppressFlows] = React.useState(false);
  const execution: DataverseUpdateExecutionOptions = {
    bypassBusinessLogicExecution: { customSync: bypassLogic, customAsync: bypassLogic },
    suppressCallbackRegistrationExpanderJob: suppressFlows,
  };
  const skipped = [bypassLogic && 'custom plug-ins and workflows', suppressFlows && 'Power Automate flows'].filter(Boolean).join(' and ');
  const abort = React.useRef<AbortController | null>(null);
  const running = React.useRef(false);

  /** Environment + identity the current results and any pending confirmation belong to. */
  const context = `${client?.env.id ?? ''}|${imp?.target.systemuserid ?? ''}`;
  const contextRef = React.useRef(context);
  contextRef.current = context;

  const reset = () => { setPlan(null); setWebApi(''); setResult(null); setOutcome(null); setError(null); setDuration(null); setProgress(''); setStatus('idle'); };
  React.useEffect(() => { abort.current?.abort(); reset(); setBypassLogic(false); setSuppressFlows(false); }, [context]);
  // Closing the tool stops a running statement (a data change stops between records).
  React.useEffect(() => () => abort.current?.abort(), []);

  React.useEffect(() => {
    if (!client) return;
    setSqlCompletionProvider({ tables: () => tableNames(client), columns: (t) => columnNames(client, t) });
    return () => setSqlCompletionProvider(null);
  }, [client]);

  const log = (level: Message['level'], text: string) => setMessages((m) => [{ at: new Date().toLocaleTimeString(), level, text }, ...m].slice(0, 200));

  const fail = (e: unknown) => {
    const d = describeError(e);
    const where = e instanceof SqlError && e.pos !== undefined ? ` (${positionText(sql, e.pos)})` : '';
    setError(e);
    setStatus(d.title === 'AbortError' ? 'cancelled' : 'failed');
    log('error', `${d.message}${where}${d.hint ? ` — ${d.hint}` : ''}`);
    setView('results');
  };

  /** Parse + translate, filling the FetchXML and Web API views. */
  const build = async (): Promise<SqlPlan> => {
    const p = await translate(parseSql(sql), dataverseSchema(client!));
    setPlan(p);
    setWebApi(await describeWebApi(client!, p, execution));
    for (const w of p.warnings) log('warning', w);
    return p;
  };

  const guard = async (fn: (started: number) => Promise<void>) => {
    if (!client || running.current) return;
    running.current = true;
    abort.current = new AbortController();
    reset();
    setStatus('running');
    const started = performance.now();
    try {
      await fn(started);
    } catch (e) {
      fail(e);
    } finally {
      running.current = false;
      setProgress('');
    }
  };

  const convert = () => guard(async () => {
    const p = await build();
    setStatus('succeeded');
    setView(planFetchXml(p) ? 'fetchxml' : 'webapi');
    log('info', 'Converted. Nothing was executed.');
  });

  const confirmChange = async (p: Extract<SqlPlan, { kind: 'insert' | 'update' | 'delete' }>, preview: DmlPreview) => {
    const verb = p.kind.toUpperCase();
    const broad = (p.kind !== 'insert' && !p.hasWhere) || preview.count > 50;
    const names = preview.targets.slice(0, 5).map((t) => t.name || t.id);
    const ok = await confirm({
      title: `${verb} ${preview.count} record(s) in ${p.table}?`,
      destructive: p.kind !== 'insert' || !!skipped,
      confirmLabel: p.kind === 'insert' ? 'CREATE' : verb,
      typeToConfirm: (broad || skipped) && env?.type !== 'PROD' ? (p.kind === 'insert' ? 'CREATE' : verb) : undefined,
      message: (
        <>
          Environment <b>{env?.name}</b>. {preview.count} record(s) will be {p.kind === 'insert' ? 'created' : p.kind === 'update' ? 'updated' : 'permanently deleted'}.
          {transactional
            ? <> They run as <b>one transaction</b>: if any record fails, none is changed.</>
            : <> This is <b>not transactional</b>: if something fails, records already processed stay changed.</>}
          {skipped && <Notice tone="danger" className="mt-2" title="Business logic will be skipped">Dataverse will not run {skipped} for these records.</Notice>}
          {p.kind !== 'insert' && !p.hasWhere && <Notice tone="danger" className="mt-2" title="No WHERE clause">Every record of {p.table} that you can see is affected.</Notice>}
        </>
      ),
      details: (
        <div className="space-y-2">
          {names.length > 0 && <div className="text-xs text-muted-foreground">For example: {names.join(', ')}{preview.count > names.length ? ', …' : ''}</div>}
          <pre className="max-h-48 overflow-auto rounded border border-border bg-background p-2 font-mono text-[12px]">{await describeWebApi(client!, p, execution)}</pre>
        </div>
      ),
    });
    return ok;
  };

  const execute = () => guard(async (started) => {
    const p = await build();
    const signal = abort.current!.signal;
    if (p.kind === 'select' || p.kind === 'metadata') {
      const r = p.kind === 'select'
        ? await runSelect(client!, p, { maxRows, signal, onProgress: (n) => setProgress(`${n} rows…`) })
        : await runMetadata(client!, p);
      setResult(r);
      setDuration(Math.round(performance.now() - started));
      setStatus('succeeded');
      log('info', `SELECT returned ${r.rows.length} row(s) in ${r.pages} page(s).${r.truncated ? ' More rows match: raise "Max rows".' : ''}`);
      setView('results');
      return;
    }
    if (readOnly) throw new ReadOnlyModeError(`SQL ${p.kind.toUpperCase()}`);
    const startedIn = contextRef.current;
    const preview = await previewDml(client!, p, { allowWithoutWhere: allowNoWhere, signal, onProgress: (n) => setProgress(`Finding records… ${n}`) });
    setProgress('Waiting for confirmation…');
    if (preview.count === 0) {
      setStatus('succeeded');
      log('info', 'No records match the WHERE clause; 0 records affected.');
      setView('messages');
      return;
    }
    if (transactional) assertFitsTransaction(preview.count);
    if (!(await confirmChange(p, preview))) {
      setStatus('cancelled');
      log('info', `${p.kind.toUpperCase()} cancelled. Nothing was changed.`);
      setView('messages');
      return;
    }
    if (contextRef.current !== startedIn) throw new SqlError('The environment or impersonation changed while waiting for confirmation. Nothing was changed; run the statement again.');
    const runStarted = performance.now();
    const o = await runDml(client!, preview, { transactional, stopOnError, execution, signal, onProgress: (done, total) => setProgress(`${done} of ${total}`) });
    setOutcome(o);
    setDuration(Math.round(performance.now() - runStarted));
    setStatus(o.failed.length ? 'failed' : o.notAttempted ? 'cancelled' : 'succeeded');
    log(o.failed.length ? 'error' : 'info', `${p.kind.toUpperCase()} ${p.table}${o.transactional ? ' (transaction)' : ''}${skipped ? ` (skipped: ${skipped})` : ''}: ${o.unknown ? o.stoppedReason : `${o.succeeded} of ${o.total} succeeded, ${o.failed.length} failed, ${o.notAttempted} not attempted.`}`);
    setView('results');
  });

  const format = () => {
    try {
      setSql(formatSql(sql));
    } catch (e) {
      fail(e);
    }
  };

  const fetchXml = planFetchXml(plan);
  const statementWord = sql.replace(/^(\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)*/, '').split(/\s/)[0]?.toUpperCase();
  const isDml = ['INSERT', 'UPDATE', 'DELETE'].includes(statementWord);
  const busy = status === 'running';
  const affected = outcome ? (outcome.unknown ? 'unknown' : `${outcome.succeeded} affected`) : result ? `${result.rows.length} returned` : null;

  if (!env) return <EmptyState title="No environment" message="Select a Dataverse environment first." />;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title="SQL Query"
        icon={<DatabaseZap className="size-4" />}
        subtitle="SQL is translated to FetchXML and Web API calls — it never runs against the Dataverse database"
        actions={
          <>
            {isDml && <Badge variant="warning">{statementWord} changes data</Badge>}
            {statementWord === 'SELECT' && <Badge variant="secondary">SELECT · read only</Badge>}
            {busy
              ? <Button size="sm" variant="outline" onClick={() => abort.current?.abort()}><Square /> Stop</Button>
              : <Button size="sm" variant={isDml ? 'destructive' : 'default'} onClick={() => void execute()} disabled={!sql.trim()} title="Ctrl/⌘+Enter"><Play /> Execute</Button>}
            <Button size="sm" variant="outline" onClick={() => void convert()} disabled={busy || !sql.trim()}><FileCode2 /> Convert to FetchXML</Button>
            <Button size="sm" variant="outline" onClick={format} disabled={busy}><AlignLeft /> Format SQL</Button>
            <Button size="sm" variant="ghost" onClick={() => { setSql(''); reset(); }} disabled={busy}><Eraser /> Clear</Button>
            <CopyButton value={sql} label="SQL" showText />
          </>
        }
      />
      <div className="h-[34%] min-h-[140px] shrink-0 border-b border-border">
        <CodeEditor language="sql" value={sql} onChange={setSql} onRun={() => void execute()} />
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-panel/50 px-4 py-1.5 text-xs" role="status">
        <Badge variant={STATUS_VARIANT[status]}>{busy && <Loader2 className="mr-1 size-3 animate-spin" />}{status}</Badge>
        {progress && <span className="text-muted-foreground">{progress}</span>}
        {duration !== null && <span>Duration: <b>{duration} ms</b></span>}
        {affected && <span>Records: <b>{affected}</b></span>}
        <label className="ml-auto flex items-center gap-1.5">Max rows
          <Select value={maxRows} onChange={(e) => setMaxRows(Number(e.target.value))} className="h-7 w-24" aria-label="Max rows">
            {[500, 5000, 20000, 50000].map((n) => <option key={n} value={n}>{n}</option>)}
          </Select>
        </label>
        <Checkbox checked={transactional} onChange={setTransactional} label="One transaction (all or nothing, up to 1000)" />
        <Checkbox checked={stopOnError} onChange={setStopOnError} disabled={transactional} label="Stop on first error" />
        <Checkbox checked={allowNoWhere} onChange={setAllowNoWhere} label="Allow UPDATE / DELETE without WHERE" />
        <Checkbox checked={bypassLogic} onChange={setBypassLogic} disabled={busy} label="Bypass custom business logic" />
        <Checkbox checked={suppressFlows} onChange={setSuppressFlows} disabled={busy} label="Suppress Power Automate flows" />
      </div>
      <Tabs panelId="sql-results"
        value={view}
        onChange={setView}
        className="px-4"
        items={[
          { value: 'results', label: 'Execution Results' },
          { value: 'fetchxml', label: 'Generated FetchXML' },
          { value: 'webapi', label: 'Web API Operation' },
          { value: 'messages', label: 'Messages', count: messages.length || undefined },
          { value: 'compatibility', label: 'Compatibility' },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-auto" {...tabPanel('sql-results', view)}>
        {view === 'results' && (
          <div className="flex h-full min-h-0 flex-col">
            {error ? <ErrorState error={error} title={error instanceof SqlError && error.pos !== undefined ? `${describeError(error).title} at ${positionText(sql, error.pos)}` : undefined} /> : null}
            {readOnly && isDml && <Notice tone="warning" className="m-3">Read-only mode is on: data changes are blocked.</Notice>}
            {result?.truncated && <Notice tone="warning" className="mx-3 mt-2">Showing the first {result.rows.length} rows; more match. Raise “Max rows” or narrow the query.</Notice>}
            {outcome && (
              <div className="space-y-2 p-3">
                <Notice tone={outcome.failed.length ? 'danger' : outcome.notAttempted ? 'warning' : 'success'} title={`${outcome.operation.toUpperCase()}${outcome.transactional ? ' (transaction)' : ''}: ${outcome.unknown ? 'outcome unknown' : `${outcome.succeeded} of ${outcome.total} record(s) affected`}`}>
                  {!outcome.unknown && `${outcome.failed.length} failed, ${outcome.notAttempted} not attempted. `}{outcome.stoppedReason}
                  {(outcome.failed.length > 0 || outcome.notAttempted > 0) && outcome.succeeded > 0 && ' The successful changes were not rolled back.'}
                </Notice>
                {outcome.createdIds.length > 0 && <div className="text-xs">Created ids: <span className="font-mono">{outcome.createdIds.slice(0, 20).join(', ')}{outcome.createdIds.length > 20 ? ', …' : ''}</span> <CopyButton value={outcome.createdIds.join('\n')} label="ids" /></div>}
                {outcome.failed.length > 0 && (
                  <ul className="space-y-1 text-xs">
                    {outcome.failed.slice(0, 50).map((f) => <li key={f.record}><span className="font-mono">{f.record}</span> — <span className="text-destructive">{f.error}</span></li>)}
                  </ul>
                )}
              </div>
            )}
            {result && (
              <>
                <div className="flex justify-end px-3 py-1">
                  <Button size="xs" variant="outline" disabled={!result.rows.length} onClick={() => ExportService.csv('sql-results', result.rows.map((r) => csvRecord(result.columns, r, result.kinds ?? {})))}><Download /> Export CSV</Button>
                </div>
                <div className="min-h-0 flex-1"><ResultGrid columns={result.columns} rows={result.rows} kinds={result.kinds} /></div>
              </>
            )}
            {!result && !outcome && !error && <EmptyState title="Nothing run yet" message="Write a statement and press Execute (Ctrl/⌘+Enter)." />}
          </div>
        )}
        {view === 'fetchxml' && (fetchXml
          ? (
            <div className="flex h-full flex-col">
              <div className="flex items-center gap-2 px-3 py-1 text-xs text-muted-foreground">
                {plan?.kind !== 'select' && 'Query that finds the records the statement applies to.'}
                <CopyButton value={fetchXml} label="FetchXML" showText className="ml-auto" />
              </div>
              <pre className="min-h-0 flex-1 overflow-auto px-4 pb-3 font-mono text-[12px]" data-testid="fetchxml">{fetchXml}</pre>
            </div>
          )
          : <EmptyState title="No FetchXML" message="Press Convert to FetchXML. INSERT and metadata queries use the Web API only." />)}
        {view === 'webapi' && (webApi
          ? (
            <div className="p-3">
              <CopyButton value={webApi} label="request" showText />
              <pre className="whitespace-pre-wrap break-all font-mono text-[12px]" data-testid="webapi">{webApi}</pre>
            </div>
          )
          : <EmptyState title="No request yet" message="Press Convert to FetchXML or Execute." />)}
        {view === 'messages' && (messages.length
          ? <ul className="space-y-1 p-3 text-[12px]">{messages.map((m, i) => <li key={i} className={m.level === 'error' ? 'text-destructive' : m.level === 'warning' ? 'text-warning' : undefined}><span className="font-mono text-muted-foreground">{m.at}</span> {m.text}</li>)}</ul>
          : <EmptyState title="No messages" />)}
        {view === 'compatibility' && (
          <DataTable
            rows={SQL_COMPATIBILITY}
            rowKey={(r) => r.feature}
            columns={[
              { key: 'feature', header: 'SQL feature' },
              { key: 'level', header: 'Status', width: '150px', render: (r) => <Badge variant={r.level === 'Supported' ? 'success' : r.level === 'Not supported' ? 'destructive' : 'warning'}>{r.level}</Badge> },
              { key: 'via', header: 'Translated to', width: '130px' },
              { key: 'notes', header: 'Notes' },
            ]}
          />
        )}
      </div>
      {dialog}
    </div>
  );
}
