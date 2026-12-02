import { describe, expect, it } from 'vitest';
import { DataGenerator, type FormFieldDescriptor } from '../src/shared/services/DataGeneratorService';
import { checkFileSize, generatePdf, generateTxt, sanitizeFileName } from '../src/shared/services/FileGeneratorService';

describe('DataGenerator', () => {
  const g = new DataGenerator(42);
  const f = (p: Partial<FormFieldDescriptor>): FormFieldDescriptor => ({ name: 'x', label: 'X', type: 'string', ...p });

  it('is deterministic with a seed', () => {
    expect(new DataGenerator(7).fullName()).toBe(new DataGenerator(7).fullName());
  });

  it('generates values matching each field type and constraint', () => {
    expect(g.valueFor(f({ type: 'string', format: 'email' })).value).toMatch(/^[^@]+@example\.com$/);
    expect(g.valueFor(f({ type: 'string', format: 'phone' })).value).toMatch(/^\+1-555-/);
    expect(g.valueFor(f({ type: 'string', format: 'url' })).value).toMatch(/^https:\/\//);
    expect((g.valueFor(f({ type: 'string', maxLength: 5 })).value as string).length).toBeLessThanOrEqual(5);
    expect(g.valueFor(f({ name: 'emailaddress1', type: 'string' })).value).toMatch(/@/);
    const memo = g.valueFor(f({ type: 'memo', maxLength: 30 })).value as string;
    expect(memo.length).toBeLessThanOrEqual(30);
    const int = g.valueFor(f({ type: 'integer', min: 10, max: 20 })).value as number;
    expect(Number.isInteger(int) && int >= 10 && int <= 20).toBe(true);
    const dec = g.valueFor(f({ type: 'decimal', min: 0, max: 1, precision: 2 })).value as number;
    expect(dec).toBeGreaterThanOrEqual(0);
    expect(String(dec).split('.')[1]?.length ?? 0).toBeLessThanOrEqual(2);
    expect(typeof g.valueFor(f({ type: 'money' })).value).toBe('number');
    expect(g.valueFor(f({ type: 'datetime' })).value).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(typeof g.valueFor(f({ type: 'boolean' })).value).toBe('boolean');
    expect([1, 2]).toContain(g.valueFor(f({ type: 'optionset', options: [{ value: 1, text: 'a' }, { value: 2, text: 'b' }] })).value);
    expect(Array.isArray(g.valueFor(f({ type: 'multiselectoptionset', options: [{ value: 1, text: 'a' }] })).value)).toBe(true);
  });

  it('uses supplied lookup candidates and skips when none exist', () => {
    const v = g.valueFor(f({ type: 'lookup', targets: ['account'] }), { account: [{ id: '1', name: 'Contoso', entityType: 'account' }] });
    expect(v.value).toEqual([{ id: '1', name: 'Contoso', entityType: 'account' }]);
    expect(g.valueFor(f({ type: 'lookup', targets: ['account'] }), {}).skipped).toMatch(/No accessible records/);
    expect(g.valueFor(f({ type: 'optionset', options: [] })).skipped).toBeDefined();
    expect(g.valueFor(f({ type: 'weird' })).skipped).toMatch(/Unsupported/);
  });
});

describe('File generation', () => {
  it('produces a structurally valid PDF with exact xref offsets', () => {
    const file = generatePdf('Test (title)', 'Body with \\ backslash and long text '.repeat(200), 'my report');
    const text = String.fromCharCode(...file.bytes);
    expect(file.fileName).toBe('my report.pdf');
    expect(file.mimeType).toBe('application/pdf');
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    const startxref = Number(text.match(/startxref\n(\d+)\n/)![1]);
    expect(text.slice(startxref, startxref + 4)).toBe('xref');
    const count = Number(text.match(/xref\n0 (\d+)\n/)![1]);
    const entries = text.slice(startxref).split('\n').slice(2, 2 + count);
    entries.slice(1).forEach((e, i) => {
      const off = Number(e.slice(0, 10));
      expect(text.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`);
    });
    expect(entries.every((e) => e.length === 19)).toBe(true); // 20 bytes incl. newline
    expect(text).toContain('/Count 2'); // multi-page for long content
    expect(text).toContain('Test \\(title\\)');
    expect(atob(file.base64).length).toBe(file.size);
    // stream /Length values match actual stream lengths
    for (const m of text.matchAll(/<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/g)) expect(m[2].length).toBe(Number(m[1]));
  });

  it('generates TXT files and sanitises names', () => {
    const t = generateTxt('héllo', 'notes');
    expect(t.fileName).toBe('notes.txt');
    expect(t.size).toBe(6);
    expect(sanitizeFileName('a/b:c?.pdf', 'pdf')).toBe('a_b_c_.pdf');
    expect(sanitizeFileName('', 'txt')).toBe('ppsc-sample.txt');
  });

  it('respects column size limits', () => {
    const big = generateTxt('x'.repeat(3000));
    expect(checkFileSize(big, 2)).toMatch(/at most 2 KB/);
    expect(checkFileSize(big, 10)).toBeNull();
    expect(checkFileSize(big, undefined)).toBeNull();
  });
});
