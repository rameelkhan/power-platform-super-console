import { COMPONENTS, FORM_COMPONENTS, type EditorModel, type PortalComponentDef } from './PortalService';

/**
 * One Power Pages site can exist in several data models at once (for example an enhanced-model site whose environment also
 * has the standard mspp_ tables). The code studio treats them as ONE site: each component is served by the data model that
 * actually offers it, so nothing has to be chosen by hand.
 */

export interface SiteMember { model: EditorModel; id: string }
export interface SiteGroup { key: string; name: string; members: SiteMember[] }

/** Enhanced first, then the standard (mspp_) tables, then classic (adx_). */
export const MODEL_PRIORITY: EditorModel[] = ['enhanced', 'mspp', 'adx'];
const rank = (m: EditorModel) => MODEL_PRIORITY.indexOf(m);

export function groupSites(list: { model: EditorModel; id: string; name: string }[]): SiteGroup[] {
  const map = new Map<string, SiteGroup>();
  for (const s of list) {
    const key = s.name.trim().toLowerCase();
    const g = map.get(key) ?? { key, name: s.name, members: [] };
    g.members.push({ model: s.model, id: s.id });
    map.set(key, g);
  }
  for (const g of map.values()) g.members.sort((a, b) => rank(a.model) - rank(b.model));
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export interface ComponentEntry {
  def: PortalComponentDef;
  model: EditorModel;
  websiteId: string;
  /** Web files can live in both the enhanced and the standard tables; both are listed. */
  also?: { model: EditorModel; websiteId: string; def: PortalComponentDef };
}

/** Merge what each data model offers into one component list (first model in priority order serves a component). */
export function mergeComponents(perMember: { member: SiteMember; comps: PortalComponentDef[] }[]): ComponentEntry[] {
  const out = new Map<string, ComponentEntry>();
  for (const { member, comps } of [...perMember].sort((a, b) => rank(a.member.model) - rank(b.member.model))) {
    for (const def of comps) {
      const cur = out.get(def.key);
      if (!cur) out.set(def.key, { def, model: member.model, websiteId: member.id });
      else if (def.key === 'webfile' && cur.model !== member.model && !cur.also) cur.also = { model: member.model, websiteId: member.id, def };
    }
  }
  const order = [...COMPONENTS, ...FORM_COMPONENTS].map((c) => c.key);
  return Array.from(out.values()).sort((a, b) => order.indexOf(a.def.key) - order.indexOf(b.def.key));
}

const MODEL_NAME: Record<EditorModel, string> = { enhanced: 'enhanced model', mspp: 'standard model (mspp_)', adx: 'classic (adx_)' };

/** "Enhanced model: Web files · Standard model (mspp_): everything else" for the header. */
export function describeSources(entries: ComponentEntry[]): string {
  const models = Array.from(new Set(entries.flatMap((e) => [e.model, ...(e.also ? [e.also.model] : [])])));
  if (!models.length) return '';
  if (models.length === 1) return MODEL_NAME[models[0]];
  return models.map((m) => {
    const keys = entries.filter((e) => e.model === m).map((e) => e.def.label.replace(/\s*\(.*\)$/, ''));
    return `${MODEL_NAME[m]}${keys.length && keys.length <= 2 ? ` for ${keys.join(' and ').toLowerCase()}` : ''}`;
  }).join(' + ');
}
