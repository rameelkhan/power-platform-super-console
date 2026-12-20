import * as React from 'react';
import Editor, { DiffEditor, type OnMount } from '@monaco-editor/react';
import './monacoSetup';
import './sqlIntellisense';
import { attachPortalModel } from './portalIntellisense';
import { useAppStore } from '../../state/appStore';

function useMonacoTheme() {
  const theme = useAppStore((s) => s.settings.theme);
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  return dark ? 'ppsc-dark' : 'vs';
}

const baseOptions = {
  minimap: { enabled: false },
  fontSize: 13,
  fontFamily: '"Cascadia Code", "JetBrains Mono", Consolas, monospace',
  scrollBeyondLastLine: false,
  automaticLayout: true,
  tabSize: 2,
  wordWrap: 'on' as const,
};

export interface CodeEditorHandle {
  format: () => Promise<void>;
}

export const CodeEditor = React.forwardRef<CodeEditorHandle, { value: string; onChange?: (v: string) => void; language?: string; readOnly?: boolean; height?: string | number; onSave?: () => void; /** Ctrl/⌘+Enter. */ onRun?: () => void; /** Power Pages IntelliSense (Liquid, FetchXML, /_api/ URLs, client API typings). */ portal?: boolean }>(
  ({ value, onChange, language = 'javascript', readOnly, height = '100%', onSave, onRun, portal }, ref) => {
    const theme = useMonacoTheme();
    const editorRef = React.useRef<Parameters<OnMount>[0] | null>(null);
    const saveRef = React.useRef(onSave);
    const detach = React.useRef<(() => void) | null>(null);
    React.useEffect(() => () => { detach.current?.(); detach.current = null; }, []);
    saveRef.current = onSave;
    const runRef = React.useRef(onRun);
    runRef.current = onRun;
    React.useImperativeHandle(ref, () => ({
      async format() {
        await editorRef.current?.getAction('editor.action.formatDocument')?.run();
      },
    }));
    return (
      <Editor
        height={height}
        language={language}
        value={value}
        theme={theme}
        onChange={(v) => onChange?.(v ?? '')}
        onMount={(ed, monaco) => {
          editorRef.current = ed;
          ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current?.());
          // addAction (unlike addCommand) binds the key to this editor only.
          if (runRef.current) ed.addAction({ id: 'ppsc.run', label: 'Run', keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter], run: () => runRef.current?.() });
          if (portal) detach.current = attachPortalModel(ed.getModel(), language);
        }}
        options={{ ...baseOptions, readOnly }}
      />
    );
  },
);
CodeEditor.displayName = 'CodeEditor';

export function JsonEditor(props: { value: string; onChange?: (v: string) => void; readOnly?: boolean; height?: string | number }) {
  return <CodeEditor {...props} language="json" />;
}

export function DiffViewer({ original, modified, language = 'javascript', height = '100%' }: { original: string; modified: string; language?: string; height?: string | number }) {
  const theme = useMonacoTheme();
  return <DiffEditor height={height} language={language} original={original} modified={modified} theme={theme} options={{ ...baseOptions, readOnly: true, renderSideBySide: true }} />;
}

export default CodeEditor;
