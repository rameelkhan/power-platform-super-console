import * as React from 'react';
import { cn } from '../lib/cn';

/**
 * One fixed look per language, the same on every site: Arabic is always blue, English always green, and nothing else is.
 * 45 hues cannot be told apart, so the others combine 12 hues with four styles. The most used come first (soft style).
 */
const OTHERS: [code: string, name: string][] = [
  ['fr', 'French'], ['de', 'German'], ['es', 'Spanish'], ['tr', 'Turkish'], ['ru', 'Russian'], ['it', 'Italian'], ['ur', 'Urdu'], ['hi', 'Hindi'],
  ['zh-cn', 'Chinese - China'], ['ja', 'Japanese'], ['pt-br', 'Portuguese - Brazil'], ['nl', 'Dutch'], ['fa', 'Persian'], ['id', 'Indonesian'], ['ko', 'Korean'],
  ['pl', 'Polish'], ['uk', 'Ukrainian'], ['he', 'Hebrew'], ['el', 'Greek'], ['sv', 'Swedish'], ['da', 'Danish'], ['fi', 'Finnish'], ['nb', 'Norwegian'],
  ['cs', 'Czech'], ['ro', 'Romanian'], ['hu', 'Hungarian'], ['vi', 'Vietnamese'], ['th', 'Thai'], ['ms', 'Malay'], ['pt-pt', 'Portuguese - Portugal'],
  ['zh-tw', 'Chinese - Traditional'], ['zh-hk', 'Chinese - Hong Kong'], ['bg', 'Bulgarian'], ['ca', 'Catalan'], ['hr', 'Croatian'], ['sk', 'Slovak'], ['sl', 'Slovenian'],
  ['sr-latn', 'Serbian (Latin)'], ['sr-cyrl', 'Serbian (Cyrillic)'], ['et', 'Estonian'], ['lv', 'Latvian'], ['lt', 'Lithuanian'], ['eu', 'Basque'], ['kk', 'Kazakh'], ['gl', 'Galician'],
];
/** Purple over pink, red and orange to yellow. Violet, teal and lime are left out: they look like blue or green. Neighbours in the list above get hues that are far apart. */
const HUES = Array.from({ length: 12 }, (_, i) => (269 + i * 13) % 360);
const STYLES = ['soft', 'solid', 'outline', 'framed'] as const;
export interface LanguageLook { hue: number; style: (typeof STYLES)[number] | 'dashed' }

const LOOKS = new Map<string, LanguageLook>([['ar', { hue: 212, style: 'soft' }], ['en', { hue: 142, style: 'soft' }]]);
OTHERS.forEach(([code], i) => LOOKS.set(code, { hue: HUES[(i * 5) % 12], style: STYLES[Math.floor(i / 12)] }));
const ALIAS: Record<string, string> = { no: 'nb', nn: 'nb', iw: 'he', in: 'id', pt: 'pt-br', zh: 'zh-cn', 'zh-hans': 'zh-cn', 'zh-sg': 'zh-cn', 'zh-hant': 'zh-tw', 'zh-mo': 'zh-hk', sr: 'sr-latn' };
const NAMES: [code: string, name: string][] = [['ar', 'Arabic'], ['ar', 'العربية'], ['en', 'English'], ...OTHERS];
export const KNOWN_LANGUAGES = [...LOOKS.keys()];

/** The look for a language code such as "pt-BR"; the name is used when there is no code. */
export function languageLook(code: string | undefined, name = ''): LanguageLook {
  const label = name.trim().toLowerCase();
  let key = (code ?? '').trim().toLowerCase().replace(/_/g, '-') || (/^[a-z]{2}(-[a-z]{2,4})*$/.test(label) ? label : '');
  if (!key) key = (NAMES.find(([, n]) => label.startsWith(n.toLowerCase())) ?? NAMES.find(([, n]) => label && label.startsWith(n.toLowerCase().split(' ')[0])))?.[0] ?? label;
  // "sr-latn-rs" → "sr-latn" → "sr"
  for (let k = key; k; k = k.includes('-') ? k.slice(0, k.lastIndexOf('-')) : '') {
    const look = LOOKS.get(ALIAS[k] ?? k);
    if (look) return look;
  }
  // Any other language: a style of its own, so it never looks like one of the languages above.
  let hash = 0;
  for (const c of key.split('-')[0]) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return { hue: HUES[hash % 12], style: 'dashed' };
}

export function LanguageBadge({ code, name, className }: { code?: string; name: string; className?: string }) {
  const look = languageLook(code, name);
  return <span className={cn('lang-badge inline-flex items-center rounded border px-1.5 py-1 text-[12px] font-medium leading-none', className)} data-style={look.style} style={{ '--lang-hue': look.hue } as React.CSSProperties}>{name}</span>;
}
