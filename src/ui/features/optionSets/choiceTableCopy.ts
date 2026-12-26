import type { ChoiceSet } from '../../../shared/services/ChoiceService';

/** Columns shown for one choice table (state only when the choice has it). */
export function choiceColumns(c: ChoiceSet, opts: { descriptions?: boolean } = {}): { key: 'label' | 'value' | 'state' | 'description'; title: string }[] {
  const cols: { key: 'label' | 'value' | 'state' | 'description'; title: string }[] = [
    { key: 'label', title: 'Label' },
    { key: 'value', title: 'Value' },
  ];
  if (c.options.some((o) => o.state !== undefined && o.state !== null)) cols.push({ key: 'state', title: 'State' });
  if (opts.descriptions !== false && c.options.some((o) => o.description)) cols.push({ key: 'description', title: 'Description' });
  return cols;
}

export function optionLabel(o: ChoiceSet['options'][number], lang: number | ''): string {
  return lang ? o.labels[lang] ?? '' : o.label;
}

function cell(o: ChoiceSet['options'][number], key: string, lang: number | ''): string {
  if (key === 'label') return optionLabel(o, lang);
  if (key === 'value') return String(o.value);
  if (key === 'state') return o.state === undefined || o.state === null ? '' : String(o.state);
  return o.description ?? '';
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Heading line used above each table, e.g. "Status Reason (statuscode) — Status". */
export function choiceHeading(c: ChoiceSet): string {
  const where = c.attribute ? `${c.entity ? `${c.entity}.` : ''}${c.attribute}` : c.name;
  return `${c.displayName || c.name} (${where})${c.isGlobal ? ` — global: ${c.globalName ?? c.name}` : ''}`;
}

/** One choice as an HTML table with inline borders, so it pastes as a real table in Excel, Word, Outlook and Teams. */
export function choiceToHtml(c: ChoiceSet, lang: number | ''): string {
  const cols = choiceColumns(c);
  const td = 'border:1px solid #999;padding:3px 8px;';
  const head = cols.map((k) => `<th style="${td}background:#eee;text-align:left">${esc(k.title)}</th>`).join('');
  const rows = c.options
    .map((o) => `<tr>${cols.map((k) => `<td style="${td}${k.key === 'value' || k.key === 'state' ? 'text-align:right;' : ''}">${esc(cell(o, k.key, lang))}</td>`).join('')}</tr>`)
    .join('');
  return `<p><b>${esc(choiceHeading(c))}</b></p><table style="border-collapse:collapse;font-family:Segoe UI,Arial,sans-serif;font-size:10pt"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}

/** Tab-separated text (pastes into cells in Excel / Sheets). */
export function choiceToText(c: ChoiceSet, lang: number | ''): string {
  const cols = choiceColumns(c);
  const lines = [choiceHeading(c), cols.map((k) => k.title).join('\t'), ...c.options.map((o) => cols.map((k) => cell(o, k.key, lang).replace(/[\t\r\n]+/g, ' ')).join('\t'))];
  return lines.join('\r\n');
}

/** Copy one or more choices as rich HTML + plain text. Falls back to text only. */
export async function copyChoices(sets: ChoiceSet[], lang: number | ''): Promise<void> {
  const html = sets.map((c) => choiceToHtml(c, lang)).join('<p></p>');
  const text = sets.map((c) => choiceToText(c, lang)).join('\r\n\r\n');
  await copyRich(html, text);
}

/** Named values as a two-column table, for example one section of a column's metadata. */
export function factsToHtml(title: string, facts: { label: string; value: string }[]): string {
  const td = 'border:1px solid #999;padding:3px 8px;vertical-align:top;';
  const rows = facts.map((f) => `<tr><th style="${td}background:#eee;text-align:left">${esc(f.label)}</th><td style="${td}white-space:pre-wrap">${esc(f.value)}</td></tr>`).join('');
  return `<p><b>${esc(title)}</b></p><table style="border-collapse:collapse;font-family:Segoe UI,Arial,sans-serif;font-size:10pt"><tbody>${rows}</tbody></table>`;
}

export function factsToText(title: string, facts: { label: string; value: string }[]): string {
  return [title, ...facts.map((f) => `${f.label}\t${f.value.replace(/[\t\r\n]+/g, ' ')}`)].join('\r\n');
}

/** Formatted for Excel, Word, Outlook and Teams, with plain text for everything else. */
export async function copyRich(html: string, text: string): Promise<void> {
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' }),
      }),
    ]);
  } catch {
    await navigator.clipboard.writeText(text);
  }
}
