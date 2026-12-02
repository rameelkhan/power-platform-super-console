import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import type { Label } from '../types/dataverse';
import { normalizeGuid } from '../utils/guid';
import { parseCsvObjects, toCsv } from '../utils/csv';
import { ChoiceService } from './ChoiceService';
import { MetadataService } from './MetadataService';

export type TranslationKind =
  | 'entity-display'
  | 'entity-plural'
  | 'entity-description'
  | 'attribute-display'
  | 'attribute-description'
  | 'option'
  | 'form-tab'
  | 'form-section'
  | 'form-field'
  | 'form-header'
  | 'grid-column';

export interface TranslationItem {
  /** Stable id: kind|entity|key[|formId] */
  id: string;
  kind: TranslationKind;
  entity: string;
  /** attribute logical name, option "attr:value", or form element id */
  key: string;
  context: string;
  labels: Record<number, string>;
  editable: boolean;
  reason?: string;
  formId?: string;
  optionTarget?: { attribute?: string; globalName?: string; value: number; kind: string };
}

export interface TranslationChange {
  item: TranslationItem;
  languageCode: number;
  before: string;
  after: string;
}

export const KIND_LABELS: Record<TranslationKind, string> = {
  'entity-display': 'Table display name',
  'entity-plural': 'Table plural name',
  'entity-description': 'Table description',
  'attribute-display': 'Column display name',
  'attribute-description': 'Column description',
  option: 'Choice option',
  'form-tab': 'Form tab',
  'form-section': 'Form section',
  'form-field': 'Form field label',
  'form-header': 'Form header label',
  'grid-column': 'Grid column label',
};

function labelsOf(label?: Label | null): Record<number, string> {
  const out: Record<number, string> = {};
  for (const l of label?.LocalizedLabels ?? []) out[l.LanguageCode] = l.Label;
  return out;
}

export function itemId(kind: TranslationKind, entity: string, key: string, formId?: string): string {
  return [kind, entity, key, formId].filter(Boolean).join('|');
}

// ---------------- Form XML ----------------

/** Extract tab / section / cell labels from a systemform formxml. */
export function parseFormXmlLabels(formXml: string, entity: string, formId: string, formName: string): TranslationItem[] {
  const doc = new DOMParser().parseFromString(formXml, 'text/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error(`Form "${formName}" has invalid XML.`);
  const items: TranslationItem[] = [];
  const readLabels = (el: Element): Record<number, string> => {
    const out: Record<number, string> = {};
    const labelsEl = Array.from(el.children).find((c) => c.tagName === 'labels');
    for (const l of Array.from(labelsEl?.getElementsByTagName('label') ?? [])) {
      const code = Number(l.getAttribute('languagecode'));
      if (code) out[code] = l.getAttribute('description') ?? '';
    }
    return out;
  };
  const inHeader = (el: Element) => {
    for (let p = el.parentElement; p; p = p.parentElement) if (p.tagName === 'header') return true;
    return false;
  };
  for (const tab of Array.from(doc.getElementsByTagName('tab'))) {
    const id = tab.getAttribute('id') ?? '';
    if (!id) continue;
    items.push({ id: itemId('form-tab', entity, id, formId), kind: 'form-tab', entity, key: id, formId, context: `${formName} › tab ${tab.getAttribute('name') ?? id}`, labels: readLabels(tab), editable: true });
  }
  for (const sec of Array.from(doc.getElementsByTagName('section'))) {
    const id = sec.getAttribute('id') ?? '';
    if (!id) continue;
    items.push({ id: itemId('form-section', entity, id, formId), kind: 'form-section', entity, key: id, formId, context: `${formName} › section ${sec.getAttribute('name') ?? id}`, labels: readLabels(sec), editable: true });
  }
  for (const cell of Array.from(doc.getElementsByTagName('cell'))) {
    const id = cell.getAttribute('id') ?? '';
    const control = cell.getElementsByTagName('control')[0];
    if (!id || !control) continue;
    const labels = readLabels(cell);
    if (!Object.keys(labels).length) continue;
    const header = inHeader(cell);
    const kind: TranslationKind = header ? 'form-header' : 'form-field';
    const field = control.getAttribute('datafieldname') || control.getAttribute('id') || id;
    items.push({ id: itemId(kind, entity, id, formId), kind, entity, key: id, formId, context: `${formName} › ${header ? 'header ' : ''}${field}`, labels, editable: true });
  }
  return items;
}

/** Apply label changes to formxml for elements identified by id. */
export function applyFormXmlLabels(formXml: string, changes: { elementId: string; languageCode: number; label: string }[]): string {
  const doc = new DOMParser().parseFromString(formXml, 'text/xml');
  const all = Array.from(doc.getElementsByTagName('*'));
  for (const ch of changes) {
    const el = all.find((e) => (e.tagName === 'tab' || e.tagName === 'section' || e.tagName === 'cell') && e.getAttribute('id') === ch.elementId);
    if (!el) throw new Error(`Form element ${ch.elementId} not found in form XML.`);
    let labelsEl = Array.from(el.children).find((c) => c.tagName === 'labels');
    if (!labelsEl) {
      labelsEl = doc.createElement('labels');
      el.insertBefore(labelsEl, el.firstChild);
    }
    let label = Array.from(labelsEl.getElementsByTagName('label')).find((l) => Number(l.getAttribute('languagecode')) === ch.languageCode);
    if (!label) {
      label = doc.createElement('label');
      label.setAttribute('languagecode', String(ch.languageCode));
      labelsEl.appendChild(label);
    }
    label.setAttribute('description', ch.label);
  }
  return new XMLSerializer().serializeToString(doc);
}

// ---------------- CSV import/export ----------------

export function exportTranslationsCsv(items: TranslationItem[], languages: number[]): string {
  return toCsv(
    items.map((i) => ({
      Id: i.id,
      Kind: i.kind,
      Entity: i.entity,
      Key: i.key,
      Context: i.context,
      Editable: i.editable ? 'yes' : 'no',
      ...Object.fromEntries(languages.map((l) => [String(l), i.labels[l] ?? ''])),
    })),
    ['Id', 'Kind', 'Entity', 'Key', 'Context', 'Editable', ...languages.map(String)],
  );
}

export interface ImportValidation {
  changes: TranslationChange[];
  errors: string[];
  warnings: string[];
}

/** Validate an imported CSV against the loaded items and compute the change set. */
export function validateTranslationImport(csv: string, items: TranslationItem[], languages: number[], baseLanguage: number): ImportValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const changes: TranslationChange[] = [];
  let parsed;
  try {
    parsed = parseCsvObjects(csv);
  } catch (e) {
    return { changes, errors: [(e as Error).message], warnings };
  }
  if (!parsed.headers.includes('Id')) errors.push('Missing required "Id" column. Export from PPSC first and edit that file.');
  const langCols = parsed.headers.filter((h) => /^\d{4,5}$/.test(h)).map(Number);
  for (const l of langCols) if (!languages.includes(l)) warnings.push(`Language ${l} is not provisioned in this environment — its column is ignored.`);
  const byId = new Map(items.map((i) => [i.id, i]));
  parsed.rows.forEach((row, idx) => {
    const line = idx + 2;
    const item = byId.get(row.Id);
    if (!item) {
      warnings.push(`Row ${line}: "${row.Id}" is not loaded in the current view — skipped.`);
      return;
    }
    for (const l of langCols) {
      if (!languages.includes(l)) continue;
      const after = row[String(l)] ?? '';
      const before = item.labels[l] ?? '';
      if (after === before) continue;
      if (!item.editable) {
        errors.push(`Row ${line}: ${KIND_LABELS[item.kind]} "${item.context}" is not editable (${item.reason ?? 'unsupported'}).`);
        continue;
      }
      if (l === baseLanguage && !after.trim()) {
        errors.push(`Row ${line}: base-language (${baseLanguage}) label cannot be empty for "${item.context}".`);
        continue;
      }
      if (after.length > 4000) {
        errors.push(`Row ${line}: label exceeds 4000 characters.`);
        continue;
      }
      changes.push({ item, languageCode: l, before, after });
    }
  });
  return { changes, errors, warnings };
}

// ---------------- Service ----------------

export const TranslationService = {
  async loadEntity(client: DataverseClient, entity: string, opts: { includeChoices?: boolean; formIds?: string[] } = {}): Promise<TranslationItem[]> {
    const items: TranslationItem[] = [];
    const ent = await client.get<any>(`EntityDefinitions(LogicalName=${odataString(entity)})?$select=LogicalName,DisplayName,DisplayCollectionName,Description`);
    items.push(
      { id: itemId('entity-display', entity, entity), kind: 'entity-display', entity, key: entity, context: 'Table display name', labels: labelsOf(ent.DisplayName), editable: true },
      { id: itemId('entity-plural', entity, entity), kind: 'entity-plural', entity, key: entity, context: 'Table plural name', labels: labelsOf(ent.DisplayCollectionName), editable: true },
      { id: itemId('entity-description', entity, entity), kind: 'entity-description', entity, key: entity, context: 'Table description', labels: labelsOf(ent.Description), editable: true },
    );

    const attrs = await MetadataService.getAttributes(client, entity);
    for (const a of attrs) {
      if (a.AttributeOf || a.IsLogical) continue;
      items.push({ id: itemId('attribute-display', entity, a.LogicalName), kind: 'attribute-display', entity, key: a.LogicalName, context: a.LogicalName, labels: labelsOf(a.DisplayName), editable: true });
      if (a.Description?.LocalizedLabels?.length) {
        items.push({ id: itemId('attribute-description', entity, a.LogicalName), kind: 'attribute-description', entity, key: a.LogicalName, context: `${a.LogicalName} (description)`, labels: labelsOf(a.Description), editable: true });
      }
    }
    // Grid column headers in views use the column display name — make that explicit.
    items.push({
      id: itemId('grid-column', entity, '*'),
      kind: 'grid-column',
      entity,
      key: '*',
      context: 'View/grid column headers',
      labels: {},
      editable: false,
      reason: 'Grid column headers are not stored per view; they are rendered from the column display name. Edit the "Column display name" rows instead.',
    });

    if (opts.includeChoices !== false) {
      const choices = await ChoiceService.listForEntity(client, entity);
      for (const c of choices) {
        for (const o of c.options) {
          const key = `${c.attribute}:${o.value}`;
          items.push({
            id: itemId('option', entity, key),
            kind: 'option',
            entity,
            key,
            context: `${c.attribute} = ${o.value}${c.isGlobal ? ` (global: ${c.globalName})` : ''}`,
            labels: o.labels,
            editable: true,
            optionTarget: { attribute: c.attribute, globalName: c.isGlobal ? c.globalName : undefined, value: o.value, kind: c.kind },
          });
        }
      }
    }

    for (const formId of opts.formIds ?? []) {
      const f = await client.get<any>(`systemforms(${normalizeGuid(formId)})?$select=formxml,name`);
      items.push(...parseFormXmlLabels(f.formxml, entity, normalizeGuid(formId), f.name));
    }
    return items;
  },

  /**
   * Persist a set of changes using the API appropriate to each label type,
   * then publish the affected table. Returns a per-item result list.
   */
  async applyChanges(client: DataverseClient, changes: TranslationChange[], onProgress?: (msg: string) => void): Promise<{ ok: string[]; failed: { context: string; error: string }[] }> {
    const ok: string[] = [];
    const failed: { context: string; error: string }[] = [];
    const entities = new Set<string>();
    const optionSets = new Set<string>();
    const groups = new Map<string, TranslationChange[]>();
    for (const c of changes) {
      if (!c.item.editable) {
        failed.push({ context: c.item.context, error: c.item.reason ?? 'Not editable through the API.' });
        continue;
      }
      const gk = c.item.kind.startsWith('form-') ? `form|${c.item.formId}` : c.item.kind.startsWith('entity-') ? `entity|${c.item.entity}` : c.item.id;
      groups.set(gk, [...(groups.get(gk) ?? []), c]);
    }

    for (const [gk, group] of groups) {
      const first = group[0].item;
      const ctx = first.kind.startsWith('form-') ? `Form ${first.formId}` : first.context;
      try {
        onProgress?.(`Saving ${ctx}…`);
        if (gk.startsWith('form|')) {
          const f = await client.get<any>(`systemforms(${first.formId})?$select=formxml`);
          const xml = applyFormXmlLabels(f.formxml, group.map((c) => ({ elementId: c.item.key, languageCode: c.languageCode, label: c.after })));
          await client.patch(`systemforms(${first.formId})`, { formxml: xml }, { operation: 'Update form labels' });
        } else if (gk.startsWith('entity|')) {
          const url = `EntityDefinitions(LogicalName=${odataString(first.entity)})`;
          const def = await client.get<any>(url);
          for (const c of group) {
            const prop = c.item.kind === 'entity-display' ? 'DisplayName' : c.item.kind === 'entity-plural' ? 'DisplayCollectionName' : 'Description';
            def[prop] = mergeLabel(def[prop], c.languageCode, c.after);
          }
          await client.put(url, stripAnnotations(def), { headers: { 'MSCRM.MergeLabels': 'true' }, operation: 'Update table labels' });
        } else if (first.kind === 'attribute-display' || first.kind === 'attribute-description') {
          const url = `EntityDefinitions(LogicalName=${odataString(first.entity)})/Attributes(LogicalName=${odataString(first.key)})`;
          const def = await client.get<any>(url);
          const prop = first.kind === 'attribute-display' ? 'DisplayName' : 'Description';
          for (const c of group) def[prop] = mergeLabel(def[prop], c.languageCode, c.after);
          await client.put(url, stripAnnotations(def), { headers: { 'MSCRM.MergeLabels': 'true' }, operation: 'Update column labels' });
        } else if (first.kind === 'option' && first.optionTarget) {
          const t = first.optionTarget;
          const labels = group.map((c) => ({ Label: c.after, LanguageCode: c.languageCode }));
          if (t.kind === 'State') {
            await client.action('UpdateStateValue', { EntityLogicalName: first.entity, AttributeLogicalName: t.attribute, Value: t.value, Label: { LocalizedLabels: labels }, MergeLabels: true });
          } else {
            await ChoiceService.updateOptionLabel(client, t.globalName ? { globalName: t.globalName } : { entity: first.entity, attribute: t.attribute }, t.value, group.map((c) => ({ label: c.after, languageCode: c.languageCode })));
          }
          if (t.globalName) optionSets.add(t.globalName);
        }
        entities.add(first.entity);
        group.forEach((c) => ok.push(`${c.item.context} [${c.languageCode}]`));
      } catch (e) {
        failed.push({ context: ctx, error: (e as Error).message });
      }
    }

    if (entities.size || optionSets.size) {
      onProgress?.('Publishing customizations…');
      await MetadataService.publish(client, { entities: Array.from(entities), optionSets: Array.from(optionSets) });
      MetadataService.clearCache(client.env.id);
    }
    return { ok, failed };
  },
};

export function mergeLabel(label: Label | undefined | null, languageCode: number, text: string): Label {
  const localized = [...(label?.LocalizedLabels ?? [])].map((l) => ({ Label: l.Label, LanguageCode: l.LanguageCode }));
  const existing = localized.find((l) => l.LanguageCode === languageCode);
  if (existing) existing.Label = text;
  else localized.push({ Label: text, LanguageCode: languageCode });
  return { LocalizedLabels: localized } as Label;
}

/** Remove OData annotations that the metadata PUT rejects (keeps @odata.type). */
export function stripAnnotations<T extends Record<string, any>>(def: T): T {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(def)) {
    if (k.startsWith('@') && k !== '@odata.type') continue;
    if (k.includes('@') && k !== '@odata.type') continue;
    out[k] = v;
  }
  return out as T;
}
