/** OData $batch with a single change set: every request commits together or none does. */
import { newId } from '../../utils/guid';

/** Dataverse limit for one batch. */
export const MAX_BATCH_REQUESTS = 1000;

export interface ChangeRequest {
  method: 'POST' | 'PATCH' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  body?: Record<string, unknown>;
}

export interface BatchPart { status: number; contentId?: number; entityId?: string; error?: string }

export function createBoundaries() {
  return { batch: `batch_${newId()}`, changeSet: `changeset_${newId()}` };
}

/** Inside a batch, bind targets are written relative to the service root. */
function relativeBinds(body: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).map(([k, v]) => [k, k.endsWith('@odata.bind') && typeof v === 'string' ? v.replace(/^\//, '') : v]));
}

/**
 * `itemHeaders` are added to every request: headers on the $batch request itself
 * do not apply to the requests inside it.
 */
export function buildBatchBody(b: ReturnType<typeof createBoundaries>, requests: ChangeRequest[], itemHeaders: Record<string, string>): string {
  const lines = [`--${b.batch}`, `Content-Type: multipart/mixed; boundary="${b.changeSet}"`, ''];
  requests.forEach((r, i) => {
    const headers = { ...(r.body ? { 'Content-Type': 'application/json; type=entry' } : {}), ...(r.headers ?? {}), ...itemHeaders };
    lines.push(
      `--${b.changeSet}`, 'Content-Type: application/http', 'Content-Transfer-Encoding: binary', `Content-ID: ${i + 1}`, '',
      `${r.method} ${r.url} HTTP/1.1`, ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), '',
      r.body ? JSON.stringify(relativeBinds(r.body)) : '',
    );
  });
  lines.push(`--${b.changeSet}--`, `--${b.batch}--`, '');
  return lines.join('\r\n');
}

export function parseBatchResponse(text: string): BatchPart[] {
  return text
    .split(/^--(?:batchresponse|changesetresponse)_.*$/m)
    .flatMap((segment): BatchPart[] => {
      const status = segment.match(/^HTTP\/1\.1 (\d{3})/m);
      if (!status) return [];
      const id = segment.match(/^Content-ID:\s*(\d+)/im);
      const entity = segment.match(/^OData-EntityId:.*\(([0-9a-f-]{36})\)\s*$/im);
      const part: BatchPart = { status: Number(status[1]), contentId: id ? Number(id[1]) : undefined, entityId: entity?.[1].toLowerCase() };
      if (part.status >= 300) {
        const json = segment.slice(segment.indexOf('{'), segment.lastIndexOf('}') + 1);
        try {
          part.error = JSON.parse(json).error.message;
        } catch {
          part.error = `HTTP ${part.status}`;
        }
      }
      return [part];
    });
}
