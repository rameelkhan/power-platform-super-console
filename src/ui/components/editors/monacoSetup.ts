/* Local Monaco setup — MV3 forbids remote code, so Monaco and its workers are
 * bundled with the extension (no CDN loader). */
import * as monaco from 'monaco-editor';
import { loader } from '@monaco-editor/react';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
import TsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';
import CssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker';
import HtmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker';

(self as any).MonacoEnvironment = {
  getWorker(_: unknown, label: string) {
    if (label === 'json') return new JsonWorker();
    if (label === 'typescript' || label === 'javascript') return new TsWorker();
    if (label === 'css' || label === 'scss' || label === 'less') return new CssWorker();
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new HtmlWorker();
    return new EditorWorker();
  },
};

monaco.editor.defineTheme('ppsc-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#0b1020',
    'editor.lineHighlightBackground': '#141b33',
    'editorGutter.background': '#0b1020',
    'editor.selectionBackground': '#3b3a7a',
  },
});

// Dataverse client-side code: provide minimal ambient Xrm typings for IntelliSense.
monaco.languages.typescript.javascriptDefaults.setCompilerOptions({ allowNonTsExtensions: true, target: monaco.languages.typescript.ScriptTarget.ES2020, checkJs: false });
monaco.languages.typescript.javascriptDefaults.addExtraLib(
  `declare namespace Xrm {
    const Page: any; const Utility: any; const Navigation: any; const WebApi: any; const App: any; const Device: any; const Encoding: any; const Panel: any;
    namespace Events { interface EventContext { getFormContext(): any; getEventSource(): any; getEventArgs(): any; } }
  }
  declare const GetGlobalContext: () => any;`,
  'ppsc-xrm.d.ts',
);

loader.config({ monaco });

export { monaco };
