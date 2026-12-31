import { describe, expect, it } from 'vitest';
import { KNOWN_LANGUAGES, languageLook } from '../src/ui/components/LanguageBadge';

const look = (code?: string, name?: string) => { const l = languageLook(code, name); return `${l.hue}/${l.style}`; };

describe('language colours', () => {
  it('Arabic is always blue and English always green, by code or by name', () => {
    for (const [c, n] of [['ar-SA', ''], ['ar', ''], ['AR_eg', ''], [undefined, 'Arabic'], [undefined, 'العربية'], [undefined, 'ar-KW']]) expect(look(c, n)).toBe('212/soft');
    for (const [c, n] of [['en-US', ''], ['en-GB', 'Site'], [undefined, 'English'], [undefined, 'English - United States']]) expect(look(c, n)).toBe('142/soft');
  });
  it('every other language has its own look, and none is blue or green', () => {
    expect(KNOWN_LANGUAGES).toHaveLength(47);
    expect(new Set(KNOWN_LANGUAGES.map((c) => look(c))).size).toBe(47);
    for (const c of [...KNOWN_LANGUAGES.filter((k) => k !== 'ar' && k !== 'en'), 'cy-GB', 'sw']) {
      const { hue } = languageLook(c);
      expect(hue >= 265 || hue <= 55).toBe(true);
    }
  });
  it('separates variants that are their own language, and keeps the others together', () => {
    expect(look('fr-CA')).toBe(look('fr-FR'));
    expect(look('pt-BR')).not.toBe(look('pt-PT'));
    expect(look('zh-CN')).not.toBe(look('zh-TW'));
    expect(look('sr-Latn-RS')).not.toBe(look('sr-Cyrl-RS'));
    expect(look('nb-NO')).toBe(look(undefined, 'Norwegian (Bokmål) - Norway'));
    expect(languageLook('cy-GB').style).toBe('dashed');
  });
});
