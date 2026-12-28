import * as React from 'react';
import { Copy, ExternalLink, KeyRound, Loader2, Plug, ShieldCheck, Unplug } from 'lucide-react';
import { buildConnectionString, describeConnection, parseConnectionString, type ConnectionKind } from '../../shared/services/connection/ConnectionString';
import { TempConnectionClient, tempEnvironment, type TempConnectionState } from '../../shared/services/connection/TempConnectionClient';
import type { DataverseEnvironment } from '../../shared/types/environment';
import { Button, Field, Input, Select, Textarea } from './ui/primitives';
import { Notice } from './common';

/**
 * Shared "connect with a connection string" panel (Power Pages Site Transfer, Data Migrator).
 *
 * The connection is held in the service worker's memory only. It is independent of the browser's signed-in session:
 * it never reads or changes cookies, so the user's own Dataverse / Microsoft session is untouched. It ends when the tool
 * tab closes, on Disconnect (and optionally when a deployment finishes) and whenever the extension reloads.
 */
export interface TempConnectionHandle {
  env: DataverseEnvironment;
  state: TempConnectionState;
  /** Safe summary, never contains the password or secret. */
  summary: string;
}

type Mode = 'string' | 'fields';

export function TempConnectionPanel({ label, onConnected, onDisconnected, connected }: { label: string; onConnected: (h: TempConnectionHandle) => void; onDisconnected?: () => void; connected: TempConnectionHandle | null }) {
  const [mode, setMode] = React.useState<Mode>('string');
  const [text, setText] = React.useState('');
  const [kind, setKind] = React.useState<ConnectionKind>('interactive');
  const [f, setF] = React.useState({ url: '', username: '', password: '', clientId: '', clientSecret: '', tenantId: '' });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [pending, setPending] = React.useState<TempConnectionState | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = React.useRef(true);
  const summaryRef = React.useRef('');

  React.useEffect(() => {
    live.current = true;
    return () => { live.current = false; if (timer.current) clearTimeout(timer.current); };
  }, []);

  const finish = (s: TempConnectionState) => {
    setPending(null);
    setText('');
    setF((x) => ({ ...x, password: '', clientSecret: '' })); // never keep secrets in the form once connected
    onConnected({ env: tempEnvironment(s), state: s, summary: summaryRef.current });
  };

  const pollLoop = (s: TempConnectionState) => {
    const wait = Math.max(3, s.deviceCode?.intervalSec ?? 5) * 1000;
    timer.current = setTimeout(async () => {
      if (!live.current) return;
      try {
        const next = await TempConnectionClient.poll(s.id);
        if (!live.current) return;
        if (next.status === 'connected') { setBusy(false); finish(next); } else { setPending(next); pollLoop(next); }
      } catch (e) {
        if (!live.current) return;
        setBusy(false); setPending(null); setError((e as Error).message);
      }
    }, wait);
  };

  const connect = async (interactive = false) => {
    setError('');
    let cs = text;
    try {
      if (mode === 'fields') {
        cs = buildConnectionString({ kind, url: f.url, username: f.username, password: f.password, clientId: f.clientId, clientSecret: f.clientSecret, tenantId: f.tenantId });
      }
      summaryRef.current = describeConnection(parseConnectionString(cs));
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setBusy(true);
    try {
      const s = await TempConnectionClient.start(cs, { interactive });
      if (s.status === 'connected') { setBusy(false); finish(s); } else { setPending(s); pollLoop(s); }
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  };

  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    if (pending) void TempConnectionClient.clear(pending.id);
    setPending(null); setBusy(false);
  };

  const disconnect = async () => {
    if (connected) await TempConnectionClient.clear(connected.state.id);
    onDisconnected?.();
  };

  if (connected) {
    return (
      <div className="space-y-2 rounded-md border border-border bg-secondary/40 p-2.5 text-[13px]">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-success" />
          <span className="font-medium">{label}: connected with a temporary connection</span>
          <Button size="xs" variant="ghost" className="ml-auto" onClick={() => void disconnect()}><Unplug /> Disconnect</Button>
        </div>
        <div className="text-xs text-muted-foreground">{connected.summary} · <code>{connected.env.url.replace('https://', '')}</code></div>
        <div className="text-[12px] text-muted-foreground">Held in memory only. It ends when you disconnect, close this tab or reload the extension. Your browser’s own sign-in is not used or changed.</div>
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-md border border-border p-2.5">
      <div className="flex items-center gap-2 text-xs">
        <KeyRound className="size-3.5 text-muted-foreground" />
        <span className="font-medium">{label}: temporary connection</span>
        <span className="ml-auto flex rounded-md bg-secondary p-0.5">
          <Button size="xs" variant={mode === 'string' ? 'default' : 'ghost'} onClick={() => setMode('string')}>Connection string</Button>
          <Button size="xs" variant={mode === 'fields' ? 'default' : 'ghost'} onClick={() => setMode('fields')}>Fields</Button>
        </span>
      </div>

      {pending?.deviceCode ? (
        <Notice tone="info" title="Finish signing in (supports MFA)">
          {pending.fellBackBecause && <div className="mb-1 text-xs">{pending.fellBackBecause}</div>}
          <ol className="list-decimal space-y-1 pl-4 text-xs">
            <li>Open <a className="text-primary underline" href={pending.deviceCode.verificationUri} target="_blank" rel="noreferrer noopener">{pending.deviceCode.verificationUri}</a> <ExternalLink className="inline size-3" /> in a <b>private / incognito window</b> so your normal browser sign-in is not involved.</li>
            <li>Enter this code: <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-sm font-semibold">{pending.deviceCode.userCode}</code> <Button size="xs" variant="ghost" onClick={() => void navigator.clipboard.writeText(pending.deviceCode!.userCode)}><Copy /> Copy</Button></li>
            <li>Sign in as the deployment user and approve the MFA prompt. This page continues by itself.</li>
          </ol>
          <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> Waiting for sign-in… <Button size="xs" variant="outline" onClick={cancel}>Cancel</Button></div>
        </Notice>
      ) : mode === 'string' ? (
        <Field label="Connection string" hint="Recommended: user name only, as in the example. You then sign in with a code, which supports MFA. A Password=… or AuthType=ClientSecret;ClientId=…;ClientSecret=… is also read, but Microsoft may refuse those from an extension.">
          <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} autoComplete="off" className="font-mono text-xs" placeholder="AuthType=OAuth;Url=https://contoso.crm.dynamics.com;Username=user@contoso.com" />
        </Field>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Sign in with">
            <Select value={kind} onChange={(e) => setKind(e.target.value as ConnectionKind)}>
              <option value="interactive">User name only, with a code (recommended, supports MFA)</option>
              <option value="user-password">User name + password</option>
              <option value="client-secret">Client ID + secret</option>
            </Select>
          </Field>
          <Field label="Environment URL"><Input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://contoso.crm.dynamics.com" className="font-mono" /></Field>
          {kind === 'client-secret' ? (
            <>
              <Field label="Client (application) ID"><Input value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })} className="font-mono" autoComplete="off" /></Field>
              <Field label="Client secret"><Input type="password" value={f.clientSecret} onChange={(e) => setF({ ...f, clientSecret: e.target.value })} autoComplete="new-password" /></Field>
              <Field label="Tenant ID (optional)"><Input value={f.tenantId} onChange={(e) => setF({ ...f, tenantId: e.target.value })} className="font-mono" placeholder="found automatically" /></Field>
            </>
          ) : (
            <>
              <Field label="User name"><Input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} placeholder="user@contoso.com" autoComplete="off" /></Field>
              {kind === 'user-password' && <Field label="Password"><Input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" /></Field>}
            </>
          )}
        </div>
      )}

      {error && <Notice tone="danger" title="Could not connect">{error}</Notice>}
      {!pending && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={busy} onClick={() => void connect(false)}>{busy ? <Loader2 className="animate-spin" /> : <Plug />} Connect</Button>
          <Button size="sm" variant="outline" disabled={busy} title="Skip the password and sign in with a code: works with MFA, conditional access and federated accounts" onClick={() => void connect(true)}>Connect with MFA / code sign-in</Button>
          <span className="text-[12px] text-muted-foreground">Secrets stay in memory and are discarded when the connection ends.</span>
        </div>
      )}
    </div>
  );
}
