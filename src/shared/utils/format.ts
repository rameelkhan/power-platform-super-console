import type { Label } from '../types/dataverse';

export function labelText(label?: Label | null, languageCode?: number): string {
  if (!label) return '';
  if (languageCode) {
    const l = label.LocalizedLabels?.find((x) => x.LanguageCode === languageCode);
    if (l) return l.Label;
  }
  return label.UserLocalizedLabel?.Label ?? label.LocalizedLabels?.[0]?.Label ?? '';
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export function formatDateTime(v?: string | null): string {
  if (!v) return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString();
}

export function safeJsonParse<T = unknown>(text: string): { ok: true; value: T } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(text) as T };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export function prettyJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export const LANGUAGE_NAMES: Record<number, string> = {
  1025: 'Arabic', 1026: 'Bulgarian', 1027: 'Catalan', 1028: 'Chinese (Traditional)', 1029: 'Czech', 1030: 'Danish',
  1031: 'German', 1032: 'Greek', 1033: 'English', 1035: 'Finnish', 1036: 'French', 1037: 'Hebrew', 1038: 'Hungarian',
  1040: 'Italian', 1041: 'Japanese', 1042: 'Korean', 1043: 'Dutch', 1044: 'Norwegian (Bokmål)', 1045: 'Polish',
  1046: 'Portuguese (Brazil)', 1048: 'Romanian', 1049: 'Russian', 1050: 'Croatian', 1051: 'Slovak', 1053: 'Swedish',
  1054: 'Thai', 1055: 'Turkish', 1057: 'Indonesian', 1058: 'Ukrainian', 1060: 'Slovenian', 1061: 'Estonian',
  1062: 'Latvian', 1063: 'Lithuanian', 1066: 'Vietnamese', 1069: 'Basque', 1081: 'Hindi', 1086: 'Malay',
  1087: 'Kazakh', 1110: 'Galician', 2052: 'Chinese (Simplified)', 2070: 'Portuguese (Portugal)', 2074: 'Serbian (Latin)',
  3076: 'Chinese (Hong Kong)', 3082: 'Spanish', 3098: 'Serbian (Cyrillic)',
};

export function languageName(code: number): string {
  return LANGUAGE_NAMES[code] ?? `Language ${code}`;
}
