/**
 * Pure parser for systemform XML used by the Record Workbench "Form view".
 * Visibility/disabled flags come from the form definition; they describe the
 * form, never restrict editing (Dataverse security still decides that).
 */
export interface LayoutCell {
  id: string; labels: Record<number, string>; attribute?: string; controlId: string; controlType: string;
  /** false when the cell, its section or its tab is hidden on the form */
  visible: boolean; hiddenBy?: 'cell' | 'section' | 'tab'; disabled: boolean; showLabel: boolean;
}
export interface LayoutSection { id: string; name: string; labels: Record<number, string>; visible: boolean; cells: LayoutCell[] }
export interface LayoutTab { id: string; name: string; labels: Record<number, string>; visible: boolean; sections: LayoutSection[] }
export interface FormLayout { header?: LayoutSection; tabs: LayoutTab[]; footer?: LayoutSection; attributes: string[] }

const CONTROL_TYPES: Record<string, string> = {
  'e7a81278-8635-4d9e-8d4d-59480b391c5b': 'Subgrid', '5c5600e0-1d6e-4205-a272-be80da87fd42': 'Quick view form', '9fdf5f91-88b1-47f4-ad53-c11efc01a01d': 'Web resource',
  'fd2a7985-3187-444e-908d-6624b21f69c0': 'IFrame', '06375649-c143-495e-a496-c962e5b4488e': 'Notes / timeline', 'f9a8a302-114e-466a-b582-6771b2ae0d92': 'Timeline',
  '62b0df79-0464-470f-8af7-4483cb0dc4d9': 'Knowledge base search', '3246f3d1-b80a-461e-94c4-5c3fe8d2c7f0': 'Reference panel', '270bd3db-d9af-4782-9025-509e298dec0a': 'Lookup',
  '4273edbd-ac1d-40d3-9fb2-095c621b552d': 'Text', 'c6d124ca-7eda-4a60-aea9-7fb7d9d5c3b3': 'Two options', '3ef39988-22bb-4f0b-bbbe-64b5a3748aee': 'Choice', 'b0c6723a-8503-4fd7-bb28-c8a06ac933c2': 'Whole number',
  'c3efe0c3-0ec6-42be-8349-cbd9079afd7d': 'Currency', 'e0decdc9-d8a2-4a5c-8c2d-0f0d2b9d5f0e': 'Date/time',
};

const labelsOf = (el: Element): Record<number, string> => {
  const out: Record<number, string> = {};
  const l = Array.from(el.children).find((c) => c.tagName === 'labels');
  for (const x of Array.from(l?.getElementsByTagName('label') ?? [])) out[Number(x.getAttribute('languagecode'))] = x.getAttribute('description') ?? '';
  return out;
};
const isHidden = (el: Element) => el.getAttribute('visible') === 'false';

function parseSection(sec: Element, tabHidden: boolean): LayoutSection {
  const secHidden = isHidden(sec);
  const cells: LayoutCell[] = [];
  for (const cell of Array.from(sec.getElementsByTagName('cell'))) {
    const control = Array.from(cell.children).find((c) => c.tagName === 'control');
    if (!control) continue;
    const cellHidden = isHidden(cell);
    const classid = (control.getAttribute('classid') ?? '').replace(/[{}]/g, '').toLowerCase();
    const attribute = control.getAttribute('datafieldname') || undefined;
    cells.push({
      id: cell.getAttribute('id') ?? control.getAttribute('id') ?? '', labels: labelsOf(cell), attribute, controlId: control.getAttribute('id') ?? '',
      controlType: attribute ? CONTROL_TYPES[classid] ?? 'Field' : CONTROL_TYPES[classid] ?? 'Control',
      visible: !(cellHidden || secHidden || tabHidden), hiddenBy: cellHidden ? 'cell' : secHidden ? 'section' : tabHidden ? 'tab' : undefined,
      disabled: control.getAttribute('disabled') === 'true', showLabel: cell.getAttribute('showlabel') !== 'false',
    });
  }
  return { id: sec.getAttribute('id') ?? '', name: sec.getAttribute('name') ?? '', labels: labelsOf(sec), visible: !(secHidden || tabHidden), cells };
}

export function parseFormLayout(formxml: string): FormLayout {
  const doc = new DOMParser().parseFromString(formxml, 'text/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('The form definition is not valid XML.');
  const tabs: LayoutTab[] = Array.from(doc.getElementsByTagName('tab')).map((tab) => {
    const hidden = isHidden(tab);
    return { id: tab.getAttribute('id') ?? '', name: tab.getAttribute('name') ?? '', labels: labelsOf(tab), visible: !hidden, sections: Array.from(tab.getElementsByTagName('section')).map((s) => parseSection(s, hidden)) };
  });
  const flat = (tag: 'header' | 'footer'): LayoutSection | undefined => {
    const el = doc.getElementsByTagName(tag)[0];
    return el ? parseSection(el, false) : undefined;
  };
  const header = flat('header');
  const footer = flat('footer');
  const attributes = Array.from(new Set([...(header?.cells ?? []), ...tabs.flatMap((t) => t.sections.flatMap((s) => s.cells)), ...(footer?.cells ?? [])].map((c) => c.attribute).filter((a): a is string => !!a)));
  return { header, tabs, footer, attributes };
}

/** Pick a label: preferred language, else base, else first available, else fallback. */
export function pickLabel(labels: Record<number, string>, prefer: number[], fallback: string): string {
  for (const l of prefer) if (labels[l]) return labels[l];
  return Object.values(labels).find(Boolean) ?? fallback;
}
