/** Requests that one list may have open at the same time. Dataverse refuses more than 52 per user, over all tools and tabs. */
export const PARALLEL_READS = 6;

export function groupsOf<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Like `Promise.all(items.map(fn))`, but with only a few running at the same time. The answers keep the order of the items; after an error nothing new is started. */
export async function mapLimit<T, R>(items: T[], fn: (item: T, index: number) => Promise<R>, limit = PARALLEL_READS): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i], i); } catch (e) { failed = true; throw e; }
    }
  }));
  return out;
}
