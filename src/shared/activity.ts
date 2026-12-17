/**
 * Tiny in-memory tracker of work in progress (Dataverse requests), so every screen can show a progress indicator
 * without each tool wiring its own. Not persisted; safe to call from any context.
 */
export interface ActivitySnapshot { count: number; label: string }

const active = new Map<number, string>();
let seq = 0;
let snapshot: ActivitySnapshot = { count: 0, label: '' };
const listeners = new Set<() => void>();

function publish() {
  const labels = Array.from(active.values());
  snapshot = { count: active.size, label: labels[labels.length - 1] ?? '' };
  listeners.forEach((l) => l());
}

export const Activity = {
  /** Mark one unit of work as running; call the returned function when it ends. */
  begin(label = ''): () => void {
    const id = ++seq;
    active.set(id, label);
    publish();
    return () => {
      if (active.delete(id)) publish();
    };
  },
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => { listeners.delete(l); };
  },
  getSnapshot: (): ActivitySnapshot => snapshot,
};
