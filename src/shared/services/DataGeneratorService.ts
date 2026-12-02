/**
 * Realistic dummy data generation for the Form Data Filler. Deterministic when
 * a seed is supplied (tests), random otherwise.
 */
export interface FormFieldDescriptor {
  name: string;
  label: string;
  type: string; // Xrm attribute type: string, memo, integer, decimal, double, money, datetime, boolean, optionset, multiselectoptionset, lookup
  format?: string | null; // email, phone, url, text, textarea, tickersymbol, date, datetime ...
  requiredLevel?: string;
  disabled?: boolean;
  visible?: boolean;
  maxLength?: number | null;
  min?: number | null;
  max?: number | null;
  precision?: number | null;
  options?: { value: number; text: string }[];
  targets?: string[];
  value?: unknown;
  text?: string | null;
  isFile?: boolean;
}

export interface GeneratedValue {
  name: string;
  type: string;
  value: unknown;
  display: string;
  skipped?: string;
}

export function createRng(seed?: number): () => number {
  if (seed === undefined) return Math.random;
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ['Olivia', 'Liam', 'Amelia', 'Noah', 'Sophia', 'Omar', 'Aisha', 'Lucas', 'Mia', 'Ethan', 'Fatima', 'Hiro', 'Zara', 'Mateo', 'Leila', 'Arjun'];
const LAST = ['Johnson', 'Al-Sayed', 'Martinez', 'Chen', 'Kumar', 'Okafor', 'Novak', 'Rossi', 'Haddad', 'Schmidt', 'Tanaka', 'Silva', 'Murphy', 'Dubois'];
const COMPANIES = ['Contoso', 'Fabrikam', 'Northwind Traders', 'Adventure Works', 'Tailspin Toys', 'Litware', 'Woodgrove Bank', 'Alpine Ski House', 'Proseware', 'Wide World Importers'];
const STREETS = ['Main St', 'Oak Avenue', 'Pine Road', 'Maple Drive', 'Cedar Lane', 'Elm Street', 'Corniche Road', 'Harbour View'];
const CITIES = ['Seattle', 'Doha', 'London', 'Berlin', 'Toronto', 'Sydney', 'Singapore', 'Dubai', 'Lisbon', 'Tokyo'];
const LOREM = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua ut enim ad minim veniam quis nostrud exercitation ullamco laboris'.split(' ');

export class DataGenerator {
  private rng: () => number;
  constructor(seed?: number) {
    this.rng = createRng(seed);
  }
  int(min: number, max: number) {
    return Math.floor(this.rng() * (max - min + 1)) + min;
  }
  pick<T>(list: T[]): T {
    return list[Math.floor(this.rng() * list.length)];
  }
  firstName() { return this.pick(FIRST); }
  lastName() { return this.pick(LAST); }
  fullName() { return `${this.firstName()} ${this.lastName()}`; }
  company() { return this.pick(COMPANIES); }
  email() {
    return `${this.firstName().toLowerCase()}.${this.lastName().toLowerCase().replace(/[^a-z]/g, '')}${this.int(1, 99)}@example.com`;
  }
  phone() { return `+1-555-${String(this.int(100, 999))}-${String(this.int(1000, 9999))}`; }
  url() { return `https://www.${this.company().toLowerCase().replace(/[^a-z]/g, '')}.example.com`; }
  words(n: number) { return Array.from({ length: n }, () => this.pick(LOREM)).join(' '); }
  sentence() { const s = this.words(this.int(6, 14)); return s.charAt(0).toUpperCase() + s.slice(1) + '.'; }
  paragraph() { return Array.from({ length: this.int(2, 4) }, () => this.sentence()).join(' '); }
  address() { return `${this.int(1, 9999)} ${this.pick(STREETS)}`; }
  city() { return this.pick(CITIES); }
  date(daysFromNow = 365) {
    const d = new Date();
    d.setDate(d.getDate() + this.int(-daysFromNow, daysFromNow));
    return d;
  }

  /** Context-aware text based on the column's logical name. */
  textFor(name: string, label: string, maxLength?: number | null): string {
    const n = `${name} ${label}`.toLowerCase();
    let v: string;
    if (/email/.test(n)) v = this.email();
    else if (/phone|mobile|fax|telephone/.test(n)) v = this.phone();
    else if (/url|website/.test(n)) v = this.url();
    else if (/firstname|first name/.test(n)) v = this.firstName();
    else if (/lastname|last name|surname/.test(n)) v = this.lastName();
    else if (/fullname|full name|contact/.test(n)) v = this.fullName();
    else if (/company|account|organisation|organization/.test(n)) v = `${this.company()} ${this.pick(['Ltd', 'LLC', 'Group', 'Inc'])}`;
    else if (/city/.test(n)) v = this.city();
    else if (/street|address|line1/.test(n)) v = this.address();
    else if (/postal|zip/.test(n)) v = String(this.int(10000, 99999));
    else if (/country/.test(n)) v = this.pick(['United States', 'Qatar', 'United Kingdom', 'Germany', 'Canada']);
    else if (/number|code|ref/.test(n)) v = `PPSC-${this.int(10000, 99999)}`;
    else if (/name|title|subject/.test(n)) v = `PPSC Test ${this.words(2)}`;
    else v = this.words(this.int(2, 5));
    return maxLength ? v.slice(0, maxLength) : v;
  }

  /** Generate a value for a form field. Lookups need candidates supplied by the caller. */
  valueFor(f: FormFieldDescriptor, lookupCandidates?: Record<string, { id: string; name: string; entityType: string }[]>): GeneratedValue {
    const base = { name: f.name, type: f.type };
    if (f.isFile) return { ...base, value: null, display: '', skipped: 'File column — use the file generator.' };
    switch (f.type) {
      case 'string': {
        const fmt = (f.format ?? '').toLowerCase();
        const v = fmt === 'email' ? this.email() : fmt === 'phone' ? this.phone() : fmt === 'url' ? this.url() : fmt === 'textarea' ? this.paragraph() : this.textFor(f.name, f.label, f.maxLength);
        const out = f.maxLength ? v.slice(0, f.maxLength) : v;
        return { ...base, value: out, display: out };
      }
      case 'memo': {
        const v = this.paragraph();
        const out = f.maxLength ? v.slice(0, f.maxLength) : v;
        return { ...base, value: out, display: out };
      }
      case 'integer': {
        const v = this.int(Math.max(f.min ?? 0, -1_000_000), Math.min(f.max ?? 1000, 1_000_000));
        return { ...base, value: v, display: String(v) };
      }
      case 'decimal':
      case 'double':
      case 'money': {
        const min = Math.max(f.min ?? 0, -1e9);
        const max = Math.min(f.max ?? (f.type === 'money' ? 100_000 : 1000), 1e9);
        const p = Math.min(f.precision ?? 2, 4);
        const v = Number((min + this.rng() * (max - min)).toFixed(p));
        return { ...base, value: v, display: String(v) };
      }
      case 'datetime': {
        const d = this.date();
        if ((f.format ?? '').toLowerCase() === 'date') d.setHours(0, 0, 0, 0);
        return { ...base, value: d.toISOString(), display: d.toLocaleString() };
      }
      case 'boolean': {
        const v = this.rng() > 0.5;
        return { ...base, value: v, display: String(v) };
      }
      case 'optionset': {
        if (!f.options?.length) return { ...base, value: null, display: '', skipped: 'No options available.' };
        const o = this.pick(f.options);
        return { ...base, value: o.value, display: `${o.text} (${o.value})` };
      }
      case 'multiselectoptionset': {
        if (!f.options?.length) return { ...base, value: null, display: '', skipped: 'No options available.' };
        const picks = f.options.filter(() => this.rng() > 0.5);
        const chosen = picks.length ? picks : [f.options[0]];
        return { ...base, value: chosen.map((o) => o.value), display: chosen.map((o) => o.text).join(', ') };
      }
      case 'lookup': {
        const candidates = (f.targets ?? []).flatMap((t) => lookupCandidates?.[t] ?? []);
        if (!candidates.length) return { ...base, value: null, display: '', skipped: 'No accessible records found for the lookup targets.' };
        const c = this.pick(candidates);
        return { ...base, value: [{ id: c.id, name: c.name, entityType: c.entityType }], display: `${c.name} (${c.entityType})` };
      }
      default:
        return { ...base, value: null, display: '', skipped: `Unsupported type "${f.type}".` };
    }
  }
}

export interface FillerTemplate {
  id: string;
  name: string;
  entity: string;
  values: { name: string; type: string; value: unknown }[];
  createdOn: string;
}
