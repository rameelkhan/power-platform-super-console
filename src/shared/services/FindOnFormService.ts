import type { DataverseClient } from '../dataverse/DataverseClient';
import { AttributeMetadataResolver } from './recordEditor/AttributeMetadataResolver';
import type { EditorAttribute } from './recordEditor/types';
import { parseFormLayout, type FormLayout, type LayoutCell } from './recordEditor/FormLayoutService';
import { normalizeGuid } from '../utils/guid';

/** What getFormMap answers. */
export interface LiveForm {
  error?: string;
  /** The form was too slow to read completely. */
  partial?: boolean;
  entity: { name: string; id: string };
  form: { id: string | null; name: string | null; formType: number | null; formTypeLabel?: string };
  attributes: { name: string; requiredLevel?: string | null; isDirty?: boolean }[];
  controls: { name: string; label?: string | null; visible: boolean; disabled: boolean | null; attribute: string | null; section: string | null; tab: string | null; privilege?: { canUpdate?: boolean; canCreate?: boolean } | null }[];
  tabs: { name: string; label?: string | null; visible: boolean; sections: { name: string; label?: string | null; visible: boolean }[] }[];
}

export interface Reason { text: string; /** design = form definition, runtime = a script or business rule, rule = platform or security, unknown = design or runtime */ from: 'design' | 'runtime' | 'rule' | 'unknown' }
export interface FoundField {
  key: string; label: string; column?: string; control?: string; where: string;
  onForm: boolean; visible: boolean; locked: boolean; required: boolean; dirty: boolean;
  hiddenBecause: Reason[]; lockedBecause: Reason[];
}

const cellsOf = (l: FormLayout | null): LayoutCell[] => (l ? [...(l.header?.cells ?? []), ...l.tabs.flatMap((t) => t.sections.flatMap((s) => s.cells)), ...(l.footer?.cells ?? [])] : []);
const low = (v: string | null | undefined) => (v ?? '').toLowerCase();

/**
 * Every field of the open form, with the reason a hidden one is hidden and a locked one is locked, plus the table's
 * columns that are not on the form. The live form says what is; the published definition says what was designed; a
 * difference between the two means a script or business rule changed it. Pure.
 */
export function explainForm(live: LiveForm, layout: FormLayout | null, columns: EditorAttribute[]): FoundField[] {
  const meta = new Map(columns.map((c) => [c.logicalName, c]));
  const attrs = new Map(live.attributes.map((a) => [a.name, a]));
  const cells = new Map(cellsOf(layout).map((c) => [low(c.controlId), c]));
  const creating = live.form.formType === 1;
  const wholeFormLocked = live.form.formType === 3 || live.form.formType === 4;
  const why = (designed: boolean | undefined, inDesign: string, byScript: string): Reason =>
    designed === undefined ? { text: `${inDesign.replace(/ in the form design\.$/, '')} by the form design, a script or a business rule.`, from: 'unknown' }
      : designed ? { text: inDesign, from: 'design' } : { text: byScript, from: 'runtime' };

  const out: FoundField[] = live.controls.map((c) => {
    const tab = live.tabs.find((t) => t.name === c.tab);
    const section = tab?.sections.find((s) => s.name === c.section);
    const cell = cells.get(low(c.name));
    const dTab = layout?.tabs.find((t) => t.name === c.tab);
    const dSection = dTab?.sections.find((s) => s.name === c.section);
    const column = c.attribute ? meta.get(c.attribute) : undefined;
    const attr = c.attribute ? attrs.get(c.attribute) : undefined;
    const priv = c.privilege;

    const hiddenBecause: Reason[] = [];
    if (tab && !tab.visible) hiddenBecause.push(why(dTab ? !dTab.visible : undefined, `Its tab “${tab.label || tab.name}” is hidden in the form design.`, `Its tab “${tab.label || tab.name}” was hidden by a script or business rule.`));
    if (section && !section.visible) hiddenBecause.push(why(dSection && (dTab?.visible || dSection.visible) ? !dSection.visible : undefined, `Its section “${section.label || section.name}” is hidden in the form design.`, `Its section “${section.label || section.name}” was hidden by a script or business rule.`));
    if (!c.visible) hiddenBecause.push(why(cell ? cell.hiddenBy === 'cell' : undefined, 'The field is hidden in the form design.', 'The field was hidden by a script or business rule.'));

    const lockedBecause: Reason[] = [];
    if (c.disabled) {
      if (wholeFormLocked) lockedBecause.push({ text: `The whole form is ${low(live.form.formTypeLabel) || 'read-only'}: the record is inactive or you have no write permission on it.`, from: 'rule' });
      if (column && !(creating ? column.createEditable ?? column.editable : column.editable)) lockedBecause.push({ text: `The column cannot be changed: ${low((creating ? column.createReadOnlyReason : column.readOnlyReason) ?? column.readOnlyReason) || 'read-only column'}.`, from: 'rule' });
      if (priv && (creating ? priv.canCreate === false : priv.canUpdate === false)) lockedBecause.push({ text: 'Column security: your profile may not change it.', from: 'rule' });
      if (cell?.disabled) lockedBecause.push({ text: 'The field is read-only in the form design.', from: 'design' });
      if (!lockedBecause.length) lockedBecause.push(cell ? { text: 'A script or business rule locked it.', from: 'runtime' } : { text: 'Locked by the form design, a script or a business rule.', from: 'unknown' });
    }
    const inHeader = !c.tab && low(c.name).startsWith('header_');
    return {
      key: c.name, label: c.label || column?.displayName || c.attribute || c.name, column: c.attribute ?? undefined, control: c.name,
      where: inHeader ? 'Header' : tab ? [tab.label || tab.name, section?.label || section?.name].filter(Boolean).join(' › ') : low(c.name).startsWith('footer_') ? 'Footer' : 'Form',
      onForm: true, visible: !hiddenBecause.length, locked: !!c.disabled, required: attr?.requiredLevel === 'required', dirty: !!attr?.isDirty, hiddenBecause, lockedBecause,
    };
  });

  const present = new Set(live.controls.map((c) => c.attribute).filter(Boolean));
  for (const c of columns) {
    if (present.has(c.logicalName) || c.attributeOf) continue;
    out.push({
      key: `column:${c.logicalName}`, label: c.displayName || c.logicalName, column: c.logicalName, where: 'Not on this form',
      onForm: false, visible: false, locked: false, required: false, dirty: !!attrs.get(c.logicalName)?.isDirty, lockedBecause: [],
      hiddenBecause: [{ text: attrs.has(c.logicalName) ? 'Loaded with the form, but it has no field on it.' : 'The column has no field on this form. Try another form, or add it to this one.', from: 'design' }],
    });
  }
  return out;
}

export const FindOnFormService = {
  /** Reads the published form and the columns. Either may fail (permissions): what is known is still explained. */
  async definitions(client: DataverseClient, live: LiveForm): Promise<{ layout: FormLayout | null; columns: EditorAttribute[]; notes: string[] }> {
    const notes: string[] = [];
    const [layout, columns] = await Promise.all([
      live.form.id
        ? client.get<{ formxml?: string }>(`systemforms(${normalizeGuid(live.form.id)})?$select=formxml`).then((f) => (f.formxml ? parseFormLayout(f.formxml) : null)).catch(() => null)
        : Promise.resolve(null),
      AttributeMetadataResolver.resolve(client, live.entity.name).catch((): EditorAttribute[] => []),
    ]);
    if (!layout) notes.push('The form definition could not be read, so PPSC cannot tell design from scripts.');
    if (!columns.length) notes.push('The column definitions could not be read, so columns missing from the form are not listed.');
    return { layout, columns, notes };
  },
};
