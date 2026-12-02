import { isGuid } from '../../utils/guid';
import type { EditorAttribute, EditorValue, FileValue, LookupValue, ValidationResult } from './types';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isEmpty(v: EditorValue): boolean {
  return v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
}

function decimals(n: number): number {
  const s = String(n);
  if (s.includes('e-')) return Number(s.split('e-')[1]);
  return s.includes('.') ? s.split('.')[1].length : 0;
}

/**
 * Client-side validation from Dataverse metadata. Advisory only — Dataverse
 * server-side validation is authoritative and still runs on submit.
 */
export const AttributeValidationService = {
  validate(attr: EditorAttribute, value: EditorValue): ValidationResult {
    if (!attr.editable) return { error: `Read-only: ${attr.readOnlyReason ?? 'not editable'}` };

    if (isEmpty(value)) {
      if (attr.requiredLevel === 'SystemRequired') return { error: 'Required (system required) — cannot be empty.' };
      if (attr.requiredLevel === 'ApplicationRequired') return { warning: 'Business required — the form would block an empty value, but the API allows it.' };
      if (attr.kind === 'state' || attr.kind === 'status') return { error: 'Status columns cannot be cleared.' };
      if (attr.kind === 'boolean') return { error: 'Yes/No columns cannot be null.' };
      return {};
    }
    const secured = attr.isSecured ? { warning: 'Field-level security: the update is rejected unless your profile grants update on this column.' } : {};

    switch (attr.kind) {
      case 'text':
      case 'memo': {
        if (typeof value !== 'string') return { error: 'Must be text.' };
        if (attr.maxLength && value.length > attr.maxLength) return { error: `Maximum length is ${attr.maxLength} (currently ${value.length}).` };
        const fmt = (attr.format ?? '').toLowerCase();
        if (fmt === 'email' && !EMAIL_RE.test(value)) return { error: 'Not a valid e-mail address.' };
        if (fmt === 'url' && !/^(https?|ftp):\/\/\S+$/i.test(value)) return { warning: 'Value does not look like a URL.' };
        return secured;
      }
      case 'integer':
      case 'bigint': {
        if (typeof value !== 'number' || !Number.isInteger(value)) return { error: 'Must be a whole number.' };
        return rangeCheck(attr, value) ?? secured;
      }
      case 'decimal':
      case 'double':
      case 'money': {
        if (typeof value !== 'number' || !Number.isFinite(value)) return { error: 'Must be a number.' };
        const r = rangeCheck(attr, value);
        if (r) return r;
        if (attr.precision !== undefined && attr.precision !== null && decimals(value) > attr.precision) {
          return { error: `At most ${attr.precision} decimal place(s) allowed.` };
        }
        if (attr.kind === 'money' && attr.precisionSource && attr.precisionSource > 0) {
          return { warning: 'Currency precision comes from the organization/transaction currency; the server may round the value.' };
        }
        return secured;
      }
      case 'date': {
        if (typeof value !== 'string' || !DATE_RE.test(value) || Number.isNaN(Date.parse(value))) return { error: 'Date must be YYYY-MM-DD.' };
        return secured;
      }
      case 'datetime': {
        if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return { error: 'Not a valid date/time.' };
        if (attr.dateTimeBehavior === 'TimeZoneIndependent' && !/Z$|[+-]\d{2}:\d{2}$/.test(value)) return { error: 'Internal: time-zone independent values must be serialized with Z.' };
        return secured;
      }
      case 'boolean':
        return typeof value === 'boolean' ? secured : { error: 'Must be Yes or No.' };
      case 'choice':
      case 'state':
      case 'status': {
        if (typeof value !== 'number') return { error: 'Select an option.' };
        if (attr.options && !attr.options.some((o) => o.value === value)) return { error: `${value} is not a valid option for this column.` };
        return secured;
      }
      case 'multichoice': {
        if (!Array.isArray(value)) return { error: 'Select one or more options.' };
        const bad = value.filter((v) => !attr.options?.some((o) => o.value === v));
        if (bad.length) return { error: `Invalid option value(s): ${bad.join(', ')}` };
        return secured;
      }
      case 'lookup':
      case 'customer':
      case 'owner': {
        const lv = value as LookupValue;
        if (!lv || typeof lv !== 'object' || !('entity' in lv)) return { error: 'Select a record.' };
        if (!isGuid(lv.id)) return { error: 'Lookup id must be a GUID.' };
        if (!attr.targets?.includes(lv.entity)) return { error: `"${lv.entity}" is not a valid target for this lookup (allowed: ${attr.targets?.join(', ')}).` };
        if (!attr.navigationProperties?.[lv.entity]) return { error: `No navigation property for target ${lv.entity}.` };
        return secured;
      }
      case 'file':
      case 'image': {
        const fv = value as FileValue;
        if (!fv || typeof fv !== 'object' || !('base64' in fv)) return { error: 'Choose a file.' };
        if (attr.maxSizeInKB && fv.size > attr.maxSizeInKB * 1024) return { error: `File is ${Math.ceil(fv.size / 1024)} KB; maximum is ${attr.maxSizeInKB} KB.` };
        if (attr.kind === 'image' && fv.mimeType && !/^image\/(png|jpe?g|gif|bmp|webp)$/i.test(fv.mimeType)) return { error: 'Image columns accept PNG, JPG, GIF or BMP.' };
        return secured;
      }
      default:
        return { error: 'This column type cannot be edited.' };
    }
  },
};

function rangeCheck(attr: EditorAttribute, v: number): ValidationResult | null {
  if (attr.minValue !== undefined && attr.minValue !== null && v < attr.minValue) return { error: `Minimum value is ${attr.minValue}.` };
  if (attr.maxValue !== undefined && attr.maxValue !== null && v > attr.maxValue) return { error: `Maximum value is ${attr.maxValue}.` };
  return null;
}
