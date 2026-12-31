import * as React from 'react';
import { FileText, Loader2, Upload } from 'lucide-react';
import { useAppStore } from '../state/appStore';
import { cn } from '../lib/cn';
import { Dialog } from './Dialog';
import { Button } from './ui/primitives';

/** Green (the "Activated" status) to add something, blue (the Edit button) to replace it. */
const TONES = {
  success: { box: 'border-success/40 bg-success/10 hover:border-success hover:bg-success/15', over: 'border-success bg-success/20', text: 'text-success' },
  primary: { box: 'border-primary/40 bg-primary/10 hover:border-primary hover:bg-primary/15', over: 'border-primary bg-primary/20', text: 'text-primary' },
};
type Tone = keyof typeof TONES;

const hasFiles = (t: DataTransfer | null) => !!t && Array.from(t.types).includes('Files');

/** A file dropped next to the area would otherwise open in the browser, in place of PPSC and its unsaved changes. */
function useNoStrayDrop() {
  React.useEffect(() => {
    const stay = (e: DragEvent) => { if (hasFiles(e.dataTransfer)) e.preventDefault(); };
    window.addEventListener('dragover', stay);
    window.addEventListener('drop', stay);
    return () => { window.removeEventListener('dragover', stay); window.removeEventListener('drop', stay); };
  }, []);
}

/** Passes on a file of the right type. Needed besides the `accept` of the input, because a dropped file can be of any type. */
function useTake(accept: string[] | undefined, onFile: (f: File) => void) {
  const notify = useAppStore((s) => s.notify);
  return (f?: File) => {
    if (!f) return;
    if (!accept || accept.some((x) => f.name.toLowerCase().endsWith(x))) onFile(f);
    else notify({ tone: 'error', title: 'The file cannot be used', message: `${f.name}: choose a ${accept.join(' or ')} file.` });
  };
}

interface FileDropProps {
  tone: Tone;
  /** Name for assistive technology. */
  label: string;
  /** File extensions, for example ['.docx', '.xlsx']. Any file when left out. */
  accept?: string[];
  title: string;
  hint?: string;
  /** The chosen file, shown instead of the title. */
  fileName?: string;
  fileHint?: string;
  busy?: boolean;
  disabled?: boolean;
  /** One line, for places with little room. */
  compact?: boolean;
  onFile: (f: File) => void;
  /** Accept several files at once; gets them all when more than one is chosen. */
  onFiles?: (files: File[]) => void;
}

/** Area to drop a file on, or to click and choose one. */
export function FileDrop({ tone, label, accept, title, hint, fileName, fileHint, busy = false, disabled = false, compact = false, onFile, onFiles }: FileDropProps) {
  const [over, setOver] = React.useState(false);
  const take = useTake(accept, onFile);
  useNoStrayDrop();
  const takeAll = (files: File[]) => { if (onFiles && files.length > 1) onFiles(files); else take(files[0]); };
  const color = TONES[tone];
  const off = busy || disabled;
  const Icon = busy ? Loader2 : fileName ? FileText : Upload;
  const second = fileName && !busy ? fileHint : hint;
  return (
    <label
      onDragOver={(e) => { e.preventDefault(); if (!off) setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (!off) takeAll(Array.from(e.dataTransfer.files)); }}
      className={cn('flex items-center rounded-lg border-2 border-dashed text-[13px] transition-colors focus-within:ring-1 focus-within:ring-ring', compact ? 'flex-wrap gap-x-2 px-3 py-2' : 'flex-col gap-1 px-4 py-5 text-center', color.box, over && color.over, off ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}
    >
      <Icon className={cn(compact ? 'size-4' : 'size-6', color.text, busy && 'animate-spin')} />
      <span className={cn('min-w-0 max-w-full break-words font-medium', color.text)}>{busy ? 'Reading the file…' : fileName ?? title}</span>
      {second && <span className="text-xs text-muted-foreground">{second}</span>}
      <input type="file" accept={accept?.join(',')} className="sr-only" aria-label={label} disabled={off} multiple={!!onFiles} onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; takeAll(files); }} />
    </label>
  );
}

/** Lets a file be dropped anywhere on its content, such as an editor. The colour shows only while a file is dragged over it. */
export function FileDropZone({ tone, accept, title, disabled = false, className, onFile, children }: {
  tone: Tone; accept?: string[]; title: string; disabled?: boolean; className?: string; onFile: (f: File) => void; children: React.ReactNode;
}) {
  const [over, setOver] = React.useState(false);
  const take = useTake(accept, onFile);
  useNoStrayDrop();
  const color = TONES[tone];
  // Caught before the content sees it: the code editor would insert the dropped file itself.
  const catchFile = (e: React.DragEvent) => { if (!hasFiles(e.dataTransfer)) return false; e.preventDefault(); e.stopPropagation(); return true; };
  return (
    <div
      className={cn('relative', className)}
      onDragOverCapture={(e) => { if (catchFile(e) && !disabled) setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDropCapture={(e) => { if (!catchFile(e)) return; setOver(false); if (!disabled) take(e.dataTransfer.files[0]); }}
    >
      {children}
      {over && !disabled && (
        <div className="absolute inset-0 z-20 rounded-lg bg-background/80">
          <div className={cn('flex h-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed p-4 text-center text-[13px] font-medium', color.over, color.text)}><Upload className="size-6" />{title}</div>
        </div>
      )}
    </div>
  );
}

/** Small window with a drop area, for an import that starts from a button. */
export function FileDropDialog({ open, onClose, heading, description, onFile, ...area }: FileDropProps & { open: boolean; onClose: () => void; heading: string; description?: string }) {
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }} title={heading} description={description} footer={<Button variant="outline" onClick={onClose}>Cancel</Button>}>
      <FileDrop {...area} onFile={(f) => { onClose(); onFile(f); }} />
    </Dialog>
  );
}
