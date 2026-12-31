/** Download helpers and clipboard access for extension pages. */
export function downloadText(filename: string, text: string, mime = 'text/plain;charset=utf-8', bom = false): void {
  downloadBlob(filename, new Blob([bom ? '﻿' + text : text], { type: mime }));
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Late enough for a large file, or a browser that first asks where to save it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ''));
    r.onerror = () => reject(r.error);
    r.readAsText(file);
  });
}

/** Local date and time down to the microsecond: yyyy-MM-dd-HH-mm-ss-ffffff. */
export function preciseTimestamp(d = new Date(), micros = Math.floor((performance.now() % 1) * 1000)): string {
  const p = (n: number, size = 2) => String(n).padStart(size, '0');
  return [p(d.getFullYear(), 4), p(d.getMonth() + 1), p(d.getDate()), p(d.getHours()), p(d.getMinutes()), p(d.getSeconds()), p(d.getMilliseconds(), 3) + p(micros, 3)].join('-');
}

export function timestampForFile(d = new Date()): string {
  return d.toISOString().replace(/[:.]/g, '-').slice(0, 19);
}
