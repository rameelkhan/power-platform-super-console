import * as React from 'react';
import { Loader2 } from 'lucide-react';
import type { DataverseEnvironment } from '../../shared/types/environment';
import { TargetConnectionService, type ConnectionInfo } from '../../shared/services/migration/TargetConnectionService';
import { Badge, Button, Card, Select } from './ui/primitives';
import { EnvTypeBadge } from './EnvironmentWidgets';
import { TempConnectionPanel, type TempConnectionHandle } from './TempConnectionPanel';

/** One side of a move: a saved environment, or a temporary connection-string connection. */
export interface Side { info: ConnectionInfo; temp?: TempConnectionHandle }

export function ConnectionSide({ role, side, onSide, environments, allowActive, activeEnv, onChange }: {
  role: 'Source' | 'Target';
  side: Side | null;
  onSide: (s: Side | null) => void;
  environments: DataverseEnvironment[];
  allowActive?: boolean;
  activeEnv?: DataverseEnvironment;
  onChange?: () => void;
}) {
  const [mode, setMode] = React.useState<'saved' | 'string'>('saved');
  const [busy, setBusy] = React.useState(false);
  const validate = async (env: DataverseEnvironment, temp?: TempConnectionHandle) => {
    setBusy(true);
    try {
      const info = await TargetConnectionService.validate(env, !!temp || !environments.some((e) => e.id === env.id));
      onSide({ info, temp });
      onChange?.();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="space-y-2 p-3">
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">{role}</span>
        {side && <EnvTypeBadge type={side.info.env.type} color={side.info.env.color} />}
        {side?.info.status === 'connected' && <Badge variant="success">Connected</Badge>}
        {side?.info.status === 'error' && <Badge variant="destructive">Error</Badge>}
        {side?.temp && <Badge variant="outline">Temporary</Badge>}
        {busy && <Loader2 className="size-3.5 animate-spin" />}
        {side && !side.temp && <Button size="xs" variant="ghost" className="ml-auto" onClick={() => onSide(null)}>Change</Button>}
      </div>
      {side && (
        <div className="text-[13px]">
          <div className="font-medium">{side.info.organizationName ?? side.info.env.name}</div>
          <code className="text-xs text-muted-foreground">{side.info.env.url}</code>
          {side.info.userName && <div className="text-xs text-muted-foreground">Signed in as {side.info.userName}</div>}
          {side.info.error && <div className="mt-1 text-xs text-destructive">{side.info.error}</div>}
        </div>
      )}
      {!side && (
        <div className="space-y-2">
          <div className="flex rounded-md bg-secondary p-0.5 text-xs">
            <Button size="xs" variant={mode === 'saved' ? 'default' : 'ghost'} onClick={() => setMode('saved')}>Saved environment</Button>
            <Button size="xs" variant={mode === 'string' ? 'default' : 'ghost'} onClick={() => setMode('string')}>Connection string</Button>
          </div>
          {mode === 'saved' ? (
            <Select value="" aria-label={`${role} environment`} onChange={(e) => { const env = e.target.value === '__active' ? activeEnv : environments.find((x) => x.id === e.target.value); if (env) void validate(env); }}>
              <option value="">— choose an environment —</option>
              {allowActive && activeEnv && <option value="__active">Current: {activeEnv.name}</option>}
              {environments.filter((e) => !(allowActive && e.id === activeEnv?.id)).map((e) => <option key={e.id} value={e.id}>[{e.type}] {e.name} — {e.url.replace('https://', '')}</option>)}
            </Select>
          ) : null}
        </div>
      )}
      {(side?.temp || (!side && mode === 'string')) && (
        <TempConnectionPanel label={role} connected={side?.temp ?? null} onConnected={(h) => void validate(h.env, h)} onDisconnected={() => { onSide(null); onChange?.(); }} />
      )}
    </Card>
  );
}
