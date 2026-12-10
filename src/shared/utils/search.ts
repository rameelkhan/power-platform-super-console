/**
 * Shared, forgiving search used by every PPSC tool. A query is split into
 * words; EVERY word must appear in at least one of the candidate texts
 * (display name, logical name, schema name, ids, …). Matching ignores case
 * and treats spaces, underscores and dashes as equivalent, so "first name"
 * finds `firstname`, `new_first_name` and "First Name".
 */
const squash = (s: string) => s.toLowerCase().replace(/[\s_\-.]+/g, '');

export function matchesQuery(query: string, ...fields: Array<string | number | null | undefined>): boolean {
  const q = query.trim();
  if (!q) return true;
  const hay = fields.filter((f) => f !== null && f !== undefined && f !== '').map((f) => String(f));
  if (!hay.length) return false;
  const lower = hay.map((h) => h.toLowerCase());
  const squashed = hay.map(squash);
  return q.split(/\s+/).every((word) => {
    const w = word.toLowerCase();
    const sq = squash(word);
    return lower.some((h) => h.includes(w)) || (!!sq && squashed.some((h) => h.includes(sq)));
  });
}
