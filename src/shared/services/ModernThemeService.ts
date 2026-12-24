/**
 * Modern themes of model-driven apps: an XML web resource (<CustomTheme>) that the "Custom theme definition" setting points to,
 * for the whole environment or for one app.
 * https://learn.microsoft.com/power-apps/maker/model-driven-apps/modern-theme-overrides
 */
import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import { describeError } from '../dataverse/errors';
import { utf8ToBase64 } from '../utils/encoding';
import { normalizeGuid } from '../utils/guid';
import { MetadataService } from './MetadataService';
import { WebResourceService, readOnlyReason, type WebResourceSummary } from './WebResourceService';
import { validResourceName } from './TableIconService';

/** Palette slots from dark to light. */
export const SLOTS = ['darker70', 'darker60', 'darker50', 'darker40', 'darker30', 'darker20', 'darker10', 'primary', 'lighter10', 'lighter20', 'lighter30', 'lighter40', 'lighter50', 'lighter60', 'lighter70', 'lighter80'] as const;
export type Slot = (typeof SLOTS)[number];
export const HEADER_KEYS = ['background', 'foreground', 'backgroundHover', 'foregroundHover', 'backgroundPressed', 'foregroundPressed', 'backgroundSelected', 'foregroundSelected'] as const;
export type HeaderKey = (typeof HEADER_KEYS)[number];

export interface ThemeModel {
  basePaletteColor: string; lockPrimary: boolean; vibrancy: number; hueTorsion: number; font: string; logoWebResource: string; logoTooltip: string;
  slots: Partial<Record<Slot, string>>;
  /** default: no header tag; theme: empty tag, so the header follows the theme; custom: own colours. */
  headerMode: 'default' | 'theme' | 'custom';
  header: Partial<Record<HeaderKey, string>>;
}
export const NEW_THEME: ThemeModel = { basePaletteColor: '#0F6CBD', lockPrimary: false, vibrancy: 0, hueTorsion: 0, font: '', logoWebResource: '', logoTooltip: '', slots: {}, headerMode: 'theme', header: {} };

export const isHex = (v: string) => /^#[0-9a-f]{6}$/i.test(v);
const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function validateTheme(t: ThemeModel): string[] {
  const out: string[] = [];
  if (!isHex(t.basePaletteColor)) out.push('Base colour must be a hex colour such as #0F6CBD.');
  for (const s of SLOTS) if (t.slots[s] && !isHex(t.slots[s]!)) out.push(`Palette ${s} is not a hex colour.`);
  if (t.headerMode === 'custom') for (const k of HEADER_KEYS) if (t.header[k] && !isHex(t.header[k]!)) out.push(`Header ${k} is not a hex colour.`);
  if (t.headerMode === 'custom' && !t.header.background) out.push('Choose a header background, or let the header follow the theme.');
  for (const [k, v] of [['Vibrancy', t.vibrancy], ['Hue torsion', t.hueTorsion]] as const) if (!Number.isFinite(v) || v < -100 || v > 100) out.push(`${k} must be between -100 and 100.`);
  return out;
}

export function themeXml(t: ThemeModel): string {
  const a: [string, string][] = [['basePaletteColor', t.basePaletteColor.toUpperCase()], ['lockPrimary', String(t.lockPrimary)]];
  if (t.vibrancy) a.push(['vibrancy', String(t.vibrancy)]);
  if (t.hueTorsion) a.push(['hueTorsion', String(t.hueTorsion)]);
  for (const k of ['font', 'logoWebResource', 'logoTooltip'] as const) if (t[k].trim()) a.push([k, t[k].trim()]);
  for (const s of SLOTS) if (t.slots[s]) a.push([s, t.slots[s]!.toUpperCase()]);
  const attrs = (list: [string, string][], pad: string) => list.map(([k, v]) => `\n${pad}${k}="${esc(v)}"`).join('');
  const open = `<CustomTheme${attrs(a, '  ')}\n`;
  if (t.headerMode === 'default') return `${open}/>\n`;
  const h = t.headerMode === 'custom' ? HEADER_KEYS.filter((k) => t.header[k]).map((k): [string, string] => [k, t.header[k]!.toUpperCase()]) : [];
  return `${open}>\n  <AppHeaderColors${attrs(h, '    ')}${h.length ? '\n  ' : ' '}/>\n</CustomTheme>\n`;
}

/** Attribute names are matched without regard to case. Throws when the XML is not a theme. */
export function parseTheme(xml: string): ThemeModel {
  const doc = new DOMParser().parseFromString(xml.replace(/^\uFEFF/, '').trim(), 'application/xml');
  const root = doc.documentElement;
  if (doc.getElementsByTagName('parsererror').length || root.localName.toLowerCase() !== 'customtheme') throw new Error('This web resource is not a modern theme (no CustomTheme element).');
  const read = (el: Element) => new Map(Array.from(el.attributes).map((x) => [x.name.toLowerCase(), x.value]));
  const a = read(root);
  const pick = <K extends string>(m: Map<string, string>, keys: readonly K[]) => Object.fromEntries(keys.filter((k) => m.get(k.toLowerCase())).map((k) => [k, m.get(k.toLowerCase())!])) as Partial<Record<K, string>>;
  const headerEl = Array.from(root.children).find((c) => c.localName.toLowerCase() === 'appheadercolors');
  const header = headerEl ? pick(read(headerEl), HEADER_KEYS) : {};
  return {
    basePaletteColor: a.get('basepalettecolor') ?? '', lockPrimary: a.get('lockprimary')?.toLowerCase() === 'true', vibrancy: Number(a.get('vibrancy') ?? 0), hueTorsion: Number(a.get('huetorsion') ?? 0),
    font: a.get('font') ?? '', logoWebResource: a.get('logowebresource') ?? '', logoTooltip: a.get('logotooltip') ?? '', slots: pick(a, SLOTS),
    headerMode: !headerEl ? 'default' : Object.keys(header).length ? 'custom' : 'theme', header,
  };
}

// ---- colours ----
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (hex: string, to: number, part: number) => `#${rgb(hex).map((c) => Math.round(c + (to - c) * part).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast ratio. 4.5 is the minimum for normal text. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
export const readableOn = (bg: string) => (contrast(bg, '#FFFFFF') >= contrast(bg, '#000000') ? '#FFFFFF' : '#000000');

/** An approximation for the preview only. The app computes the real palette with Microsoft's own algorithm. */
export function previewPalette(t: ThemeModel): Record<Slot, string> {
  const base = isHex(t.basePaletteColor) ? t.basePaletteColor : NEW_THEME.basePaletteColor;
  return Object.fromEntries(SLOTS.map((s, i) => {
    const own = t.slots[s];
    if (own && isHex(own)) return [s, own.toUpperCase()];
    return [s, i < 7 ? mix(base, 0, (7 - i) * 0.12) : i > 7 ? mix(base, 255, (i - 7) * 0.115) : base.toUpperCase()];
  })) as Record<Slot, string>;
}

// ---- Dataverse ----
export interface ThemeApp { id: string; name: string; uniqueName: string }
type Row = Record<string, any>;
const plain = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z]/g, '');

export const ModernThemeService = {
  /**
   * Unique name of the "Custom theme definition" setting. Microsoft documents only its display name, so it is looked up
   * in the environment instead of being assumed. undefined: this environment does not have the setting.
   */
  async settingName(client: DataverseClient): Promise<string | undefined> {
    const rows = await client.getAll<Row>('settingdefinitions');
    const key = 'customthemedefinition';
    const found = rows.find((r) => plain(r.uniquename) === key) ?? rows.find((r) => plain(r.displayname) === key);
    return found?.uniquename;
  },

  async apps(client: DataverseClient): Promise<ThemeApp[]> {
    const rows = await client.getAll<Row>('appmodules?$select=appmoduleid,name,uniquename&$orderby=name');
    return rows.map((a) => ({ id: normalizeGuid(a.appmoduleid), name: a.name, uniqueName: a.uniquename }));
  },

  /** The theme in effect: for an app this is its own value, else that of the environment. '' when there is none. */
  async current(client: DataverseClient, setting: string, app?: string): Promise<string> {
    const p = (v: string) => encodeURIComponent(odataString(v));
    const r = await client.get<{ SettingDetail?: { Value?: string | null } }>(app
      ? `RetrieveSetting(SettingName=@s,AppUniqueName=@a)?@s=${p(setting)}&@a=${p(app)}`
      : `RetrieveSetting(SettingName=@s)?@s=${p(setting)}`);
    return (r.SettingDetail?.Value ?? '').replace(/^"|"$/g, '');
  },

  /** XML web resources; whether one is a theme shows only when it is opened. */
  xmlResources: (client: DataverseClient): Promise<WebResourceSummary[]> => WebResourceService.list(client, { types: [4] }),
  /** Pictures that can be the logo. */
  images: (client: DataverseClient): Promise<WebResourceSummary[]> => WebResourceService.list(client, { types: [5, 6, 7, 11] }),

  async open(client: DataverseClient, id: string): Promise<{ theme: ThemeModel; resource: WebResourceSummary; locked?: string }> {
    const r = await WebResourceService.getContent(client, id);
    return { theme: parseTheme(r.content), resource: r.summary, locked: readOnlyReason(r.summary) };
  },

  /** Create or update the web resource, without publishing. A snapshot of the old version is kept, as in JavaScript Manager. */
  async save(client: DataverseClient, theme: ThemeModel, to: { id?: string; name: string; displayName: string; solution?: string }): Promise<string> {
    const problems = validateTheme(theme);
    if (problems.length) throw new Error(problems.join(' '));
    let id = to.id;
    if (id) await WebResourceService.save(client, id, themeXml(theme), { snapshotReason: 'Before theme change' });
    else {
      if (!validResourceName(to.name)) throw new Error('The web resource name must start with a publisher prefix (for example new_) and may contain letters, digits, _ . / and -.');
      const taken = await client.get<{ value: Row[] }>(`webresourceset?$select=webresourceid&$filter=name eq ${encodeURIComponent(odataString(to.name))}`);
      if (taken.value.length) throw new Error(`A web resource named "${to.name}" already exists. Open it to change it, or choose another name.`);
      id = await client.create('webresourceset', { name: to.name, displayname: to.displayName || to.name, webresourcetype: 4, content: utf8ToBase64(themeXml(theme)) }, { operation: `Create theme ${to.name}`, headers: to.solution ? { 'MSCRM.SolutionUniqueName': to.solution } : {} });
    }
    return id;
  },

  /**
   * Point the setting at the theme, publish, then read it back. An app value takes effect only after the app is published,
   * so the check comes last, and a different answer is a warning: the setting itself was accepted.
   */
  async apply(client: DataverseClient, setting: string, webResource: string, opts: { app?: ThemeApp; solution?: string; publishAll: boolean }): Promise<{ publishError?: string; notConfirmed?: string }> {
    await client.action('SaveSettingValue', { SettingName: setting, Value: webResource, ...(opts.app ? { AppUniqueName: opts.app.uniqueName } : {}), ...(opts.solution ? { SolutionUniqueName: opts.solution } : {}) }, { operation: `Apply theme ${webResource}${opts.app ? ` to ${opts.app.name}` : ''}` });
    try {
      if (opts.app) await MetadataService.publish(client, { appIds: [opts.app.id] });
      else if (opts.publishAll) await client.action('PublishAllXml', {}, { timeoutMs: 600_000 });
    } catch (e) { return { publishError: describeError(e).message }; }
    try {
      const now = await this.current(client, setting, opts.app?.uniqueName);
      return now === webResource ? {} : { notConfirmed: `Dataverse accepted the setting but still reports ${now ? `"${now}"` : 'no theme'}.` };
    } catch (e) { return { notConfirmed: `The setting was accepted, but could not be read back: ${describeError(e).message}` }; }
  },
};
