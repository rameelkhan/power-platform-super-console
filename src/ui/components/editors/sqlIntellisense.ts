/* Table / column / keyword suggestions for the SQL language (highlighting is built into Monaco). */
import { completeSql, sqlCompletionProvider } from '../../../shared/services/sql/completion';
import { monaco } from './monacoSetup';

monaco.languages.registerCompletionItemProvider('sql', {
  triggerCharacters: ['.', ' '],
  async provideCompletionItems(model, position) {
    const provider = sqlCompletionProvider();
    if (!provider) return { suggestions: [] };
    const word = model.getWordUntilPosition(position);
    const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
    const items = await completeSql(model.getValue(), model.getOffsetAt(position), provider).catch(() => []);
    const kind = { table: monaco.languages.CompletionItemKind.Class, column: monaco.languages.CompletionItemKind.Field, keyword: monaco.languages.CompletionItemKind.Keyword };
    return { suggestions: items.map((s) => ({ label: s.label, insertText: s.label, kind: kind[s.kind], detail: s.detail, range, sortText: `${s.kind === 'keyword' ? 1 : 0}${s.label}` })) };
  },
});
