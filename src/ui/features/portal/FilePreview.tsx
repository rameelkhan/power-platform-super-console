import * as React from 'react';
import { Loader2 } from 'lucide-react';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import type { EditorModel } from '../../../shared/services/portal/PortalService';
import { WebFileService, bytesFromBase64, previewKind, type WebFileItem } from '../../../shared/services/portal/PortalAuthoring';

const MAX_BYTES = 25 * 1024 * 1024;

/** Shows a web file the way it looks (image, favicon, video, audio, font, PDF). Read-only: the file can be replaced or downloaded. */
export function FilePreview({ client, model, recId, item }: { client: DataverseClient; model: EditorModel; recId: string; item: WebFileItem }) {
  const kind = previewKind(item.filename, item.mimetype);
  const [url, setUrl] = React.useState('');
  const [bytes, setBytes] = React.useState(0);
  const [busy, setBusy] = React.useState(kind !== 'none');
  const [error, setError] = React.useState('');
  const [fontFamily, setFontFamily] = React.useState('');

  React.useEffect(() => {
    if (kind === 'none') { setBusy(false); return; }
    if (item.size > MAX_BYTES) { setBusy(false); setError('This file is too large to preview here. Download it instead.'); return; }
    let live = true;
    let made = '';
    setBusy(true); setError(''); setUrl(''); setFontFamily('');
    (async () => {
      try {
        const { base64 } = await WebFileService.readBase64(client, model, recId, item);
        if (!live) return;
        const data = bytesFromBase64(base64);
        setBytes(data.length);
        const type = item.mimetype && item.mimetype !== 'application/octet-stream' ? item.mimetype : kind === 'image' && /\.svg$/i.test(item.filename) ? 'image/svg+xml' : item.mimetype;
        made = URL.createObjectURL(new Blob([data], { type }));
        if (kind === 'font') {
          const fam = `ppsc-preview-${Math.random().toString(36).slice(2)}`;
          const face = new FontFace(fam, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
          await face.load();
          document.fonts.add(face);
          if (live) setFontFamily(fam);
        }
        if (live) setUrl(made);
      } catch (e) {
        if (live) setError(`Could not load a preview: ${(e as Error).message}`);
      } finally {
        if (live) setBusy(false);
      }
    })();
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [client, model, recId, item, kind]);

  return (
    <div className="flex h-full flex-col gap-2 overflow-auto p-4" data-testid="file-preview">
      <div className="text-sm"><b>{item.filename}</b> <span className="text-muted-foreground">· {item.mimetype || 'unknown type'} · {((bytes || item.size) / 1024).toFixed(1)} KB</span></div>
      {busy && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading preview…</div>}
      {error && <div className="text-sm text-warning">{error}</div>}
      {!busy && !error && kind === 'none' && <div className="text-sm text-muted-foreground">No preview is available for this file type. You can replace or download it.</div>}
      {url && kind === 'image' && (
        <div className="flex min-h-40 flex-1 items-center justify-center rounded-md border border-border p-4" style={{ backgroundImage: 'repeating-conic-gradient(hsl(var(--secondary)) 0% 25%, transparent 0% 50%)', backgroundSize: '16px 16px' }}>
          <img src={url} alt={item.filename} className="max-h-[60vh] max-w-full object-contain" />
        </div>
      )}
      {url && kind === 'video' && <video src={url} controls className="max-h-[60vh] max-w-full rounded-md border border-border" />}
      {url && kind === 'audio' && <audio src={url} controls className="w-full" />}
      {url && kind === 'pdf' && <iframe src={url} title={item.filename} className="min-h-[60vh] w-full flex-1 rounded-md border border-border bg-white" />}
      {fontFamily && (
        <div className="space-y-2 rounded-md border border-border p-4" style={{ fontFamily: `"${fontFamily}"` }}>
          <div className="text-4xl">Aa Bb Cc 0123456789</div>
          <div className="text-xl">The quick brown fox jumps over the lazy dog.</div>
        </div>
      )}
      <div className="text-xs text-muted-foreground">Preview only. Use Replace file to upload a new version, or Download.</div>
    </div>
  );
}
