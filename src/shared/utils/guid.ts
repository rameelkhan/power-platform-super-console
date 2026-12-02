const GUID_RE = /^\{?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\}?$/;

export function isGuid(value: string | null | undefined): boolean {
  return !!value && GUID_RE.test(value.trim());
}

/** Lower-case, no braces. Returns '' for invalid input. */
export function normalizeGuid(value: string | null | undefined): string {
  if (!value) return '';
  const v = value.trim().replace(/^\{|\}$/g, '').toLowerCase();
  return isGuid(v) ? v : '';
}

export function sameGuid(a?: string | null, b?: string | null): boolean {
  const na = normalizeGuid(a);
  return !!na && na === normalizeGuid(b);
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}
