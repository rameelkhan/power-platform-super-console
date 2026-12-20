/**
 * Replaces `@monaco-editor/loader` (aliased in vite.config.ts). The original can
 * inject a <script> from a CDN, which the Chrome Web Store rejects as remotely
 * hosted code even though PPSC never takes that path. This one only hands out the
 * bundled Monaco instance.
 */
import type * as Monaco from 'monaco-editor';

let instance: typeof Monaco | null = null;

export default {
  config({ monaco }: { monaco?: typeof Monaco }) {
    if (monaco) instance = monaco;
  },
  init() {
    const ready = instance ? Promise.resolve(instance) : Promise.reject(new Error('Monaco is not configured'));
    // @monaco-editor/react cancels on unmount.
    return Object.assign(ready, { cancel() {} });
  },
  __getMonacoInstance: () => instance,
};
