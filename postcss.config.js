/**
 * Text size setting: every fixed font size (and line height in rem) becomes calc(size * var(--text-scale)),
 * so the whole interface follows one variable without a second set of class names.
 */
const textScale = () => ({
  postcssPlugin: 'ppsc-text-scale',
  Declaration(decl) {
    if (/monaco-editor/.test(decl.source?.input?.file ?? '')) return; // the code editor measures its own fonts
    if (decl.prop !== 'font-size' && decl.prop !== 'line-height') return;
    if (!/^[\d.]+(px|rem)$/.test(decl.value)) return;
    decl.value = `calc(${decl.value} * var(--text-scale, 1))`;
  },
});
textScale.postcss = true;

export default {
  plugins: [(await import('tailwindcss')).default, (await import('autoprefixer')).default, textScale()],
};
