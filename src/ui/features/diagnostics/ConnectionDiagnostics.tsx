import * as React from 'react';
import { BROWSER } from '../../../shared/utils/browserInfo';
import { CheckCircle2, Loader2, Play, Stethoscope, XCircle } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { sendBackground } from '../../../shared/dataverse/transport';
import { describeError } from '../../../shared/dataverse/errors';
import { Badge, Button, Card } from '../../components/ui/primitives';
import { CopyButton, EmptyState, Notice, PanelHeader } from '../../components/common';
import { cn } from '../../lib/cn';

interface Step {
  step: string;
  ok: boolean;
  ms: number;
  detail: string;
}

/**
 * Runs WhoAmI through every transport path separately (content script, injected
 * proxy, direct) plus an end-to-end call through the normal DataverseClient,
 * and reports timing and outcome for each — so slow/failed calls can be pinned
 * to a specific cause (no tab, frozen tab, stale content script, cookie policy…).
 */
export default function ConnectionDiagnostics({ compact }: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  const ctx = useAppStore((s) => s.pageContext);
  const preferTabId = useAppStore((s) => s.preferTabId);
  const settings = useAppStore((s) => s.settings);
  const [steps, setSteps] = React.useState<Step[] | null>(null);
  const [e2e, setE2e] = React.useState<{ ok: boolean; ms: number; detail: string; trail?: string[] } | null>(null);
  const [running, setRunning] = React.useState(false);

  if (!env || !client) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;

  const run = async () => {
    setRunning(true);
    setSteps(null);
    setE2e(null);
    const t0 = performance.now();
    try {
      await sendBackground<string>({ type: 'ping' });
      const pingMs = Math.round(performance.now() - t0);
      const s = await sendBackground<Step[]>({ type: 'dv.diagnose', envUrl: env.url, apiVersion: env.apiVersion, preferTabId });
      setSteps([{ step: 'Service worker reachable', ok: true, ms: pingMs, detail: 'Background messaging works.' }, ...s]);
    } catch (e) {
      setSteps([{ step: 'Service worker reachable', ok: false, ms: Math.round(performance.now() - t0), detail: describeError(e).message }]);
    }
    const t1 = performance.now();
    try {
      const r = await client.request<{ UserId: string }>({ method: 'GET', path: 'WhoAmI', identity: 'authenticated', timeoutMs: 20_000, noRetry: true, operation: 'Diagnostics WhoAmI' });
      setE2e({ ok: true, ms: Math.round(performance.now() - t1), detail: `HTTP ${r.status} via ${r.via} · UserId ${r.data.UserId}` });
    } catch (e) {
      const d = describeError(e);
      setE2e({ ok: false, ms: Math.round(performance.now() - t1), detail: `${d.title}: ${d.message}${d.hint ? ` — ${d.hint}` : ''}` });
    }
    setRunning(false);
  };

  const report = JSON.stringify({ env: env.url, apiVersion: env.apiVersion, timeoutMs: settings.requestTimeoutMs, pageContext: ctx ? { isCrmPage: ctx.isCrmPage, hasXrm: ctx.hasXrm, origin: ctx.origin, tabId: ctx.tabId, error: ctx.error } : null, steps, endToEnd: e2e }, null, 2);

  const body = (
    <div className={cn('space-y-3', compact ? 'p-2' : 'p-4')}>
      <Card className="space-y-1 p-3 text-[13px]">
        <div><b>Environment:</b> <span className="font-mono">{env.url}</span> <Badge variant="outline">{env.apiVersion}</Badge></div>
        <div><b>Active tab:</b> {ctx?.isCrmPage ? <>CRM page of <span className="font-mono">{ctx.origin}</span>{ctx.origin !== env.id && <Badge variant="warning" className="ml-1">different environment</Badge>}</> : 'not a Dataverse page'}</div>
        <div><b>Request timeout:</b> {settings.requestTimeoutMs / 1000} s (Settings)</div>
      </Card>
      <div className="flex gap-2">
        <Button onClick={() => void run()} disabled={running}>{running ? <Loader2 className="animate-spin" /> : <Play />} Run diagnostics</Button>
        {steps && <CopyButton value={report} label="diagnostics report" showText />}
      </div>
      {steps && (
        <Card className="divide-y divide-border">
          {steps.map((s, i) => (
            <div key={i} className="flex items-start gap-2 px-3 py-2 text-[13px]">
              {s.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />}
              <div className="min-w-0 flex-1">
                <div className="font-medium">{s.step} <span className="text-xs font-normal text-muted-foreground">· {s.ms} ms</span></div>
                <div className="break-words text-xs text-muted-foreground">{s.detail}</div>
              </div>
            </div>
          ))}
        </Card>
      )}
      {e2e && (
        <Notice tone={e2e.ok ? 'success' : 'danger'} title={`End-to-end WhoAmI through PPSC: ${e2e.ok ? 'OK' : 'FAILED'} (${e2e.ms} ms)`}>
          <span className="break-words text-xs">{e2e.detail}</span>
        </Notice>
      )}
      <Notice tone="info" title="Common causes">
        <ul className="ml-4 list-disc space-y-0.5 text-xs">
          <li><b>Content script not loaded</b>: reload the CRM tab once after installing or updating PPSC.</li>
          <li><b>Tab unresponsive</b>: {BROWSER.name} ({BROWSER.memorySaver}) froze a background tab. Click the CRM tab once, or exclude <code>*.dynamics.com</code> from tab sleeping in the browser’s performance settings.</li>
          <li><b>401 / sign-in redirect</b>: the CRM session expired. Refresh the tab and sign in.</li>
          <li><b>Direct fetch fails</b>: expected when the browser blocks cookies for extension requests. Keep a CRM tab open.</li>
          <li>Per-request logs: {BROWSER.extensionsUrl} → PPSC → <i>Inspect views: service worker</i> → Console (<code>[PPSC]</code> lines).</li>
        </ul>
      </Notice>
    </div>
  );

  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Stethoscope className="size-5" />} title="Connection Diagnostics" subtitle="Tests each request path to Dataverse and reports timing and errors." />
      <div className="min-h-0 flex-1 overflow-auto">{body}</div>
    </div>
  );
}
