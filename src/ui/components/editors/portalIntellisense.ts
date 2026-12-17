import { monaco } from './monacoSetup';
import {
  PORTAL_TYPINGS, fetchXmlSuggestions, hoverFor, liquidSuggestions, webApiSuggestions,
  type PortalIntel, type Suggestion,
} from '../../../shared/services/portal/PortalIntellisense';

/**
 * Wires the Power Pages IntelliSense (Liquid, FetchXML, /_api/ URLs, client API typings, user typings) into Monaco.
 * Providers are registered once and only answer for editors that opted in (the Code Studio), so the other tools'
 * editors are unchanged.
 */

let intel: PortalIntel | undefined;
let registered = false;
const portalModels = new Set<string>();
let portalLib: monaco.IDisposable | undefined;
let userLib: monaco.IDisposable | undefined;
let users = 0;

export function setPortalIntel(next: PortalIntel | undefined) {
  intel = next;
}

const KIND = monaco.languages.CompletionItemKind;
const kindOf: Record<Suggestion['kind'], monaco.languages.CompletionItemKind> = {
  keyword: KIND.Keyword, function: KIND.Function, variable: KIND.Variable, class: KIND.Class, field: KIND.Field, snippet: KIND.Snippet, value: KIND.Value, module: KIND.Module,
};

function toItems(list: Suggestion[], range: monaco.IRange): monaco.languages.CompletionItem[] {
  return list.map((s) => ({
    label: s.label,
    kind: kindOf[s.kind],
    detail: s.detail,
    documentation: s.documentation ? { value: s.documentation } : undefined,
    insertText: s.insertText ?? s.label,
    insertTextRules: s.snippet ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
    sortText: s.sortText,
    range,
  }));
}

/** The range of the word being typed, so the chosen item replaces it. */
function wordRange(model: monaco.editor.ITextModel, pos: monaco.Position): monaco.IRange {
  const w = model.getWordUntilPosition(pos);
  return { startLineNumber: pos.lineNumber, endLineNumber: pos.lineNumber, startColumn: w.startColumn, endColumn: w.endColumn };
}

const textBefore = (model: monaco.editor.ITextModel, pos: monaco.Position) => model.getValueInRange({ startLineNumber: 1, startColumn: 1, endLineNumber: pos.lineNumber, endColumn: pos.column });
const isPortal = (model: monaco.editor.ITextModel) => portalModels.has(model.uri.toString());

export function registerPortalIntellisense() {
  if (registered) return;
  registered = true;
  const quoteTriggers = ['%', '{', '|', '.', ' ', '"', "'", '[', '=', '<'];

  for (const lang of ['html', 'xml']) {
    monaco.languages.registerCompletionItemProvider(lang, {
      triggerCharacters: quoteTriggers,
      async provideCompletionItems(model, pos) {
        if (!isPortal(model)) return { suggestions: [] };
        const before = textBefore(model, pos);
        const list = lang === 'xml' ? await fetchXmlSuggestions(before, intel) : await liquidSuggestions(before, intel);
        return { suggestions: toItems(list, wordRange(model, pos)) };
      },
    });
    monaco.languages.registerHoverProvider(lang, {
      provideHover(model, pos) {
        if (!isPortal(model)) return null;
        const w = model.getWordAtPosition(pos);
        const doc = w && hoverFor(w.word);
        return doc && w ? { range: { startLineNumber: pos.lineNumber, endLineNumber: pos.lineNumber, startColumn: w.startColumn, endColumn: w.endColumn }, contents: [{ value: doc }] } : null;
      },
    });
  }

  monaco.languages.registerCompletionItemProvider('javascript', {
    triggerCharacters: ['/', '?', '=', ',', '&', '(', '$'],
    async provideCompletionItems(model, pos) {
      if (!isPortal(model)) return { suggestions: [] };
      const line = model.getLineContent(pos.lineNumber).slice(0, pos.column - 1);
      const w = model.getWordUntilPosition(pos);
      const list = await webApiSuggestions(line, intel);
      return { suggestions: toItems(list, { startLineNumber: pos.lineNumber, endLineNumber: pos.lineNumber, startColumn: w.startColumn, endColumn: w.endColumn }) };
    },
  });
}

/** Opt a model in (call on mount) and return a function that opts it out again. */
export function attachPortalModel(model: monaco.editor.ITextModel | null, language: string): () => void {
  if (!model) return () => undefined;
  registerPortalIntellisense();
  portalModels.add(model.uri.toString());
  if (language === 'javascript') {
    if (!users++) portalLib = monaco.languages.typescript.javascriptDefaults.addExtraLib(PORTAL_TYPINGS, 'ppsc-portal.d.ts');
  }
  return () => {
    portalModels.delete(model.uri.toString());
    if (language === 'javascript' && --users === 0) { portalLib?.dispose(); portalLib = undefined; }
  };
}

/** The user's own declarations (pasted .d.ts) and optional JavaScript type checking. */
export function applyUserTypings(text: string, typeCheck: boolean) {
  userLib?.dispose();
  userLib = text.trim() ? monaco.languages.typescript.javascriptDefaults.addExtraLib(text, 'ppsc-user.d.ts') : undefined;
  const cur = monaco.languages.typescript.javascriptDefaults.getCompilerOptions();
  monaco.languages.typescript.javascriptDefaults.setCompilerOptions({ ...cur, checkJs: typeCheck });
}
