import * as React from 'react';
import * as RD from '@radix-ui/react-dialog';
import { AlertTriangle, X } from 'lucide-react';
import { Button, Input } from './ui/primitives';
import { cn } from '../lib/cn';
import { useActiveEnv } from '../hooks/useEnv';

export function Dialog({ open, onOpenChange, title, description, children, footer, className, wide }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  wide?: boolean;
}) {
  return (
    <RD.Root open={open} onOpenChange={onOpenChange}>
      <RD.Portal>
        <RD.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[1px]" />
        <RD.Content
          // Escape closes an open list or calendar in the dialog first, not the dialog.
          onEscapeKeyDown={(e) => { if (e.target instanceof Element && (e.target.matches('[role=combobox][aria-expanded=true], [aria-haspopup=dialog][aria-expanded=true]') || e.target.closest('[data-calendar]'))) e.preventDefault(); }}
          className={cn(
            'fixed left-1/2 top-1/2 z-50 flex max-h-[90vh] w-[calc(100vw-24px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg border border-border bg-panel shadow-2xl',
            wide ? 'max-w-4xl' : 'max-w-lg',
            className,
          )}
        >
          <div className="flex items-start gap-2 border-b border-border px-4 py-3">
            <div className="min-w-0 flex-1">
              <RD.Title className="text-[15px] font-semibold">{title}</RD.Title>
              {description ? <RD.Description className="mt-0.5 text-xs text-muted-foreground">{description}</RD.Description> : <RD.Description className="sr-only">Dialog</RD.Description>}
            </div>
            <RD.Close asChild>
              <Button variant="ghost" size="iconSm" aria-label="Close">
                <X />
              </Button>
            </RD.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-auto px-4 py-3">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-border px-4 py-2.5">{footer}</div>}
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  );
}

export interface ConfirmOptions {
  title: string;
  message?: React.ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  /** Require typing this text to confirm (used for production / suppression). */
  typeToConfirm?: string;
  details?: React.ReactNode;
}

/**
 * Confirmation dialog. In Production environments a typed confirmation is
 * always required for destructive operations.
 */
export function ConfirmationDialog({ open, options, onResult }: { open: boolean; options: ConfirmOptions | null; onResult: (ok: boolean) => void }) {
  const env = useActiveEnv();
  const [typed, setTyped] = React.useState('');
  React.useEffect(() => setTyped(''), [open]);
  if (!options) return null;
  const isProd = env?.type === 'PROD';
  const required = options.typeToConfirm ?? (isProd && options.destructive ? env?.name ?? 'PROD' : undefined);
  const canConfirm = !required || typed.trim() === required;
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && onResult(false)}
      title={options.title}
      footer={
        <>
          <Button variant="outline" onClick={() => onResult(false)}>Cancel</Button>
          <Button variant={options.destructive ? 'destructive' : 'default'} disabled={!canConfirm} onClick={() => onResult(true)} autoFocus={!required}>
            {options.confirmLabel ?? 'Confirm'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-[13px]">
        {isProd && (
          <div className="flex items-start gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-2 text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <div>
              <b>PRODUCTION environment</b> — {env?.name} ({env?.url}). Changes affect live data.
            </div>
          </div>
        )}
        {options.message && <div>{options.message}</div>}
        {options.details}
        {required && (
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground">
              Type <code className="rounded bg-muted px-1 font-mono text-foreground">{required}</code> to confirm.
            </div>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus aria-label="Type to confirm" />
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** Imperative confirm() hook: const { confirm, dialog } = useConfirm(); */
export function useConfirm() {
  const [state, setState] = React.useState<{ options: ConfirmOptions; resolve: (v: boolean) => void } | null>(null);
  const confirm = React.useCallback((options: ConfirmOptions) => new Promise<boolean>((resolve) => setState({ options, resolve })), []);
  const dialog = (
    <ConfirmationDialog
      open={!!state}
      options={state?.options ?? null}
      onResult={(ok) => {
        state?.resolve(ok);
        setState(null);
      }}
    />
  );
  return { confirm, dialog };
}
