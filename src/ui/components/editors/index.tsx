import * as React from 'react';
import { LoadingState } from '../common';
import type { CodeEditorHandle } from './MonacoEditors';

/* Monaco is large: load it lazily so the popup and non-editor tools stay fast. */
const LazyCode = React.lazy(() => import('./MonacoEditors').then((m) => ({ default: m.CodeEditor })));
const LazyJson = React.lazy(() => import('./MonacoEditors').then((m) => ({ default: m.JsonEditor })));
const LazyDiff = React.lazy(() => import('./MonacoEditors').then((m) => ({ default: m.DiffViewer })));

export type { CodeEditorHandle };

export const CodeEditor = React.forwardRef<CodeEditorHandle, React.ComponentProps<typeof LazyCode>>((props, ref) => (
  <React.Suspense fallback={<LoadingState label="Loading editor…" />}>
    <LazyCode {...props} ref={ref} />
  </React.Suspense>
));
CodeEditor.displayName = 'CodeEditorLazy';

export function JsonEditor(props: React.ComponentProps<typeof LazyJson>) {
  return (
    <React.Suspense fallback={<LoadingState label="Loading editor…" />}>
      <LazyJson {...props} />
    </React.Suspense>
  );
}

export function DiffViewer(props: React.ComponentProps<typeof LazyDiff>) {
  return (
    <React.Suspense fallback={<LoadingState label="Loading diff…" />}>
      <LazyDiff {...props} />
    </React.Suspense>
  );
}
