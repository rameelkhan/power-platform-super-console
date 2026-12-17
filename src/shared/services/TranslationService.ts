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
  | 'form-name'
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
  'form-name': 'Form display name',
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

/** Form element ids are GUIDs that appear with or without braces and in either case. */
const idKey = (v: string | null | undefined) => (v ?? '').replace(/[{}]/g, '').trim().toLowerCase();
/** A tab / section / cell is addressed by its id, or by its name when the XML has no id. */
const elementKey = (e: Element) => e.getAttribute('id') || e.getAttribute('name') || '';
const isFormElement = (e: Element) => e.tagName === 'tab' || e.tagName === 'section' || e.tagName === 'cell';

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
    const id = tab.getAttribute('id') || tab.getAttribute('name') || '';
    if (!id) continue;
    items.push({ id: itemId('form-tab', entity, id, formId), kind: 'form-tab', entity, key: id, formId, context: `${formName} › tab ${tab.getAttribute('name') ?? id}`, labels: readLabels(tab), editable: true });
  }
  for (const sec of Array.from(doc.getElementsByTagName('section'))) {
    const id = sec.getAttribute('id') || sec.getAttribute('name') || '';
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
    const el = all.find((e) => isFormElement(e) && idKey(elementKey(e)) === idKey(ch.elementId));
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

// ---------------- Form access (unpublished-aware) ----------------

const FORM_XML_KINDS: ReadonlySet<TranslationKind> = new Set(['form-tab', 'form-section', 'form-field', 'form-header']);
const isFormXmlKind = (k: TranslationKind) => FORM_XML_KINDS.has(k);

/**
 * Read the form definition that an edit must be based on. A plain GET returns
 * the PUBLISHED layer; writing a published copy back silently discards any
 * unpublished customizations (including a previous save that was not yet
 * published). RetrieveUnpublished returns the current working copy.
 */
export async function readFormXml(client: DataverseClient, formId: string, opts: { published?: boolean } = {}): Promise<{ formxml: string; name: string }> {
  const id = normalizeGuid(formId);
  if (opts.published) return client.get<{ formxml: string; name: string }>(`systemforms(${id})?$select=formxml,name`);
  try {
    const working = await client.get<{ formxml?: string; name?: string }>(`systemforms(${id})/Microsoft.Dynamics.CRM.RetrieveUnpublished()?$select=formxml,name`);
    if (working?.formxml) return { formxml: working.formxml, name: working.name ?? '' };
  } catch {
    /* fall through to the published copy */
  }
  return client.get<{ formxml: string; name: string }>(`systemforms(${id})?$select=formxml,name`);
}

/** Localized form display name (not stored in formxml). */
export async function readFormNameLabels(client: DataverseClient, formId: string, includeUnpublished: boolean): Promise<Record<number, string>> {
  const id = normalizeGuid(formId);
  const r = await client.get<any>(`RetrieveLocLabels(EntityMoniker=@p1,AttributeName=@p2,IncludeUnpublished=@p3)?@p1=${encodeURIComponent(JSON.stringify({ '@odata.id': `systemforms(${id})` }))}&@p2='name'&@p3=${includeUnpublished}`);
  const list: { Label: string; LanguageCode: number }[] = r?.Label?.LocalizedLabels ?? r?.Label ?? [];
  const out: Record<number, string> = {};
  for (const l of Array.isArray(list) ? list : []) out[l.LanguageCode] = l.Label;
  return out;
}

export interface ApplyResult {
  ok: string[];
  failed: { context: string; error: string }[];
  /** True only when PublishXml completed without error. */
  published: boolean;
  /** Labels re-read from the PUBLISHED definition and confirmed. */
  verified: number;
  /** Saved but not visible in the published definition. */
  unverified: { context: string; expected: string; actual?: string }[];
  /** The table publish did not make the labels visible, so everything was published (PublishAllXml). */
  republishedAll?: boolean;
}

/** Compare expected form labels with a published form XML (pure). */
export function verifyFormXmlLabels(publishedXml: string, expected: { elementId: string; languageCode: number; label: string; context: string }[]): { verified: number; unverified: ApplyResult['unverified'] } {
  const doc = new DOMParser().parseFromString(publishedXml, 'text/xml');
  const els = Array.from(doc.getElementsByTagName('*')).filter(isFormElement);
  let verified = 0;
  const unverified: ApplyResult['unverified'] = [];
  for (const ex of expected) {
    const el = els.find((e) => idKey(elementKey(e)) === idKey(ex.elementId));
    const labelsEl = el && Array.from(el.children).find((c) => c.tagName === 'labels');
    const lbl = labelsEl && Array.from(labelsEl.getElementsByTagName('label')).find((l) => Number(l.getAttribute('languagecode')) === ex.languageCode);
    const actual = lbl?.getAttribute('description') ?? undefined;
    if (actual === ex.label) verified++;
    else unverified.push({ context: `${ex.context} [${ex.languageCode}]`, expected: ex.label, actual });
  }
  return { verified, unverified };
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
      const f = await readFormXml(client, formId);
      const fid = normalizeGuid(formId);
      items.push(...parseFormXmlLabels(f.formxml, entity, fid, f.name));
      try {
        items.unshift({ id: itemId('form-name', entity, fid, fid), kind: 'form-name', entity, key: fid, formId: fid, context: `${f.name} › form display name`, labels: await readFormNameLabels(client, fid, true), editable: true });
      } catch {
        items.unshift({ id: itemId('form-name', entity, fid, fid), kind: 'form-name', entity, key: fid, formId: fid, context: `${f.name} › form display name`, labels: {}, editable: false, reason: 'RetrieveLocLabels is not available for this form (privileges or platform).' });
      }
    }
    return items;
  },

  /**
   * Persist a set of changes using the API appropriate to each label type,
   * then publish the affected table. Returns a per-item result list.
   */
  async applyChanges(client: DataverseClient, changes: TranslationChange[], onProgress?: (msg: string) => void): Promise<ApplyResult> {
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
      const gk = isFormXmlKind(c.item.kind) ? `form|${c.item.formId}` : c.item.kind === 'form-name' ? `formname|${c.item.formId}` : c.item.kind.startsWith('entity-') ? `entity|${c.item.entity}` : c.item.id;
      groups.set(gk, [...(groups.get(gk) ?? []), c]);
    }
    /** form id → what to confirm after publishing */
    const formChecks = new Map<string, { entity: string; xml: { elementId: string; languageCode: number; label: string; context: string }[]; names: { languageCode: number; label: string }[] }>();
    const check = (formId: string, entity: string) => {
      const cur = formChecks.get(formId) ?? { entity, xml: [], names: [] };
      formChecks.set(formId, cur);
      return cur;
    };

    for (const [gk, group] of groups) {
      const first = group[0].item;
      const ctx = first.kind.startsWith('form-') ? `Form ${first.formId}` : first.context;
      try {
        onProgress?.(`Saving ${ctx}…`);
        if (gk.startsWith('form|')) {
          // Base the edit on the working copy so unpublished customizations are never discarded.
          const f = await readFormXml(client, first.formId!);
          const xml = applyFormXmlLabels(f.formxml, group.map((c) => ({ elementId: c.item.key, languageCode: c.languageCode, label: c.after })));
          await client.patch(`systemforms(${first.formId})`, { formxml: xml }, { operation: 'Update form labels' });
          check(first.formId!, first.entity).xml.push(...group.map((c) => ({ elementId: c.item.key, languageCode: c.languageCode, label: c.after, context: c.item.context })));
        } else if (gk.startsWith('formname|')) {
          const current = await readFormNameLabels(client, first.formId!, true);
          const merged = { ...current };
          for (const c of group) merged[c.languageCode] = c.after;
          await client.action('SetLocLabels', {
            EntityMoniker: { '@odata.type': 'Microsoft.Dynamics.CRM.systemform', formid: first.formId },
            AttributeName: 'name',
            Labels: Object.entries(merged).map(([lc, label]) => ({ '@odata.type': 'Microsoft.Dynamics.CRM.LocalizedLabel', Label: label, LanguageCode: Number(lc) })),
          });
          check(first.formId!, first.entity).names.push(...group.map((c) => ({ languageCode: c.languageCode, label: c.after })));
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

    let published = false;
    if (entities.size || optionSets.size) {
      onProgress?.('Publishing customizations…');
      try {
        await MetadataService.publish(client, { entities: Array.from(entities), optionSets: Array.from(optionSets) });
        published = true;
      } catch (e) {
        // Do not lose the per-item results: everything saved is still unpublished.
        failed.push({ context: 'Publish customizations', error: `${(e as Error).message} — the saved labels are NOT visible to users until the table is published.` });
      }
      MetadataService.clearCache(client.env.id);
    }

    // Verify against the published definition; never report "published" on trust.
    const verifyAll = async () => {
      let okCount = 0;
      const bad: ApplyResult['unverified'] = [];
      for (const [formId, chk] of formChecks) {
        onProgress?.(`Verifying form ${formId}…`);
        try {
          if (chk.xml.length) {
            const pub = await readFormXml(client, formId, { published: true });
            const r = verifyFormXmlLabels(pub.formxml, chk.xml);
            okCount += r.verified;
            bad.push(...r.unverified);
          }
          if (chk.names.length) {
            const pubNames = await readFormNameLabels(client, formId, false);
            for (const n of chk.names) {
              if (pubNames[n.languageCode] === n.label) okCount++;
              else bad.push({ context: `Form display name [${n.languageCode}]`, expected: n.label, actual: pubNames[n.languageCode] });
            }
          }
        } catch (e) {
          bad.push({ context: `Form ${formId}`, expected: 'readable published definition', actual: (e as Error).message });
        }
      }
      return { okCount, bad };
    };
    let verified = 0;
    let unverified: ApplyResult['unverified'] = [];
    let republishedAll = false;
    if (published) {
      let v = await verifyAll();
      // A table publish should include its forms. When the published copy still lacks the labels,
      // publish everything once and check again before reporting a problem.
      if (v.bad.length && formChecks.size) {
        onProgress?.('Labels not visible yet — publishing all customizations…');
        try {
          await client.action('PublishAllXml', {}, { operation: 'PublishAllXml', timeoutMs: 600_000 });
          republishedAll = true;
          v = await verifyAll();
        } catch (e) {
          failed.push({ context: 'Publish all customizations', error: (e as Error).message });
        }
      }
      verified = v.okCount;
      unverified = v.bad;
    }
    return { ok, failed, published, verified, unverified, republishedAll };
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
