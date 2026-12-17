import type { DataverseClient } from '../dataverse/DataverseClient';
import { normalizeGuid } from '../utils/guid';
import { ImpersonationService } from './ImpersonationService';
import { MetadataService } from './MetadataService';

/**
 * Personal options (the `usersettings` table) of one user.
 *
 * Whose settings are shown and changed is decided in one place: when impersonation is ON for the environment it is the
 * impersonated user; otherwise it is the signed-in user.
 */

export type SettingKind = 'text' | 'number' | 'bool' | 'choice' | 'timezone' | 'language';

export interface SettingDef {
  col: string;
  label: string;
  kind: SettingKind;
  group: 'Regional' | 'Formats' | 'Behaviour';
  options?: { value: number | string; label: string }[];
  hint?: string;
}

export const SETTING_DEFS: SettingDef[] = [
  { col: 'timezonecode', label: 'Time zone', kind: 'timezone', group: 'Regional' },
  { col: 'uilanguageid', label: 'User interface language', kind: 'language', group: 'Regional', hint: 'The language must be provisioned in the environment.' },
  { col: 'helplanguageid', label: 'Help language', kind: 'language', group: 'Regional' },
  { col: 'localeid', label: 'Regional format (locale)', kind: 'language', group: 'Regional', hint: 'Controls how dates, numbers and currency are displayed.' },
  { col: 'defaultcountrycode', label: 'Default country / region code', kind: 'text', group: 'Regional', hint: 'Dialling prefix used for phone numbers, e.g. +1' },
  { col: 'dateformatstring', label: 'Short date format', kind: 'text', group: 'Formats', hint: 'e.g. M/d/yyyy or dd/MM/yyyy' },
  { col: 'dateseparator', label: 'Date separator', kind: 'text', group: 'Formats' },
  { col: 'timeformatstring', label: 'Time format', kind: 'text', group: 'Formats', hint: 'e.g. h:mm tt or HH:mm' },
  { col: 'timeseparator', label: 'Time separator', kind: 'text', group: 'Formats' },
  { col: 'decimalsymbol', label: 'Decimal symbol', kind: 'text', group: 'Formats' },
  { col: 'numberseparator', label: 'Digit grouping symbol', kind: 'text', group: 'Formats' },
  { col: 'numbergroupformat', label: 'Digit grouping', kind: 'text', group: 'Formats', hint: 'e.g. 3 for 123,456,789' },
  { col: 'currencysymbol', label: 'Currency symbol', kind: 'text', group: 'Formats' },
  { col: 'currencyformatcode', label: 'Currency format', kind: 'choice', group: 'Formats', options: [{ value: 0, label: '$123' }, { value: 1, label: '123$' }, { value: 2, label: '$ 123' }, { value: 3, label: '123 $' }] },
  { col: 'weekstartdaycode', label: 'First day of the week', kind: 'choice', group: 'Formats', options: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((l, i) => ({ value: i, label: l })) },
  { col: 'paginglimit', label: 'Records per page', kind: 'number', group: 'Behaviour', hint: '25, 50, 100, 250 or 500' },
  { col: 'advancedfindstartupmode', label: 'Advanced Find starts in', kind: 'choice', group: 'Behaviour', options: [{ value: 1, label: 'Simple mode' }, { value: 2, label: 'Detailed mode' }] },
  { col: 'isguidedhelpenabled', label: 'Guided help enabled', kind: 'bool', group: 'Behaviour' },
  { col: 'autocreatecontactonpromote', label: 'Auto-create contacts on promote', kind: 'choice', group: 'Behaviour', options: [{ value: 0, label: 'Never' }, { value: 1, label: 'Always' }, { value: 2, label: 'Ask' }] },
];

export interface SettingsTarget {
  userId: string;
  name: string;
  /** true when the settings belong to the impersonated user, not the signed-in one. */
  impersonated: boolean;
  signedInName?: string;
}

export interface LoadedSettings {
  target: SettingsTarget;
  /** Only settings that exist in this environment. */
  defs: SettingDef[];
  values: Record<string, string | number | boolean | null>;
  timezones: { code: number; name: string }[];
}

export const UserSettingsService = {
  /** Impersonated user when impersonation is on for this environment, otherwise the signed-in user. */
  async target(client: DataverseClient): Promise<SettingsTarget> {
    const ctx = await ImpersonationService.getActive(client.env.id);
    if (ctx) return { userId: normalizeGuid(ctx.target.systemuserid), name: ctx.target.fullname, impersonated: true, signedInName: ctx.authenticatedUserName };
    // Fetched without any caller header: the real signed-in user.
    const who = await client.whoAmI();
    let name = who.UserId;
    try {
      const u = await client.get<{ fullname?: string }>(`systemusers(${normalizeGuid(who.UserId)})?$select=fullname`);
      name = u.fullname ?? name;
    } catch {
      /* the id is enough */
    }
    return { userId: normalizeGuid(who.UserId), name, impersonated: false };
  },

  async load(client: DataverseClient): Promise<LoadedSettings> {
    const target = await UserSettingsService.target(client);
    const attrs = new Set((await MetadataService.getAttributes(client, 'usersettings')).map((a) => a.LogicalName));
    const defs = SETTING_DEFS.filter((d) => attrs.has(d.col));
    const row = await client.get<Record<string, any>>(`usersettingscollection(${target.userId})?$select=${defs.map((d) => d.col).join(',')}`);
    const values: LoadedSettings['values'] = {};
    for (const d of defs) values[d.col] = row[d.col] ?? null;
    let timezones: LoadedSettings['timezones'] = [];
    if (defs.some((d) => d.kind === 'timezone')) {
      try {
        const r = await client.get<{ value: { timezonecode: number; userinterfacename: string }[] }>('timezonedefinitions?$select=timezonecode,userinterfacename&$orderby=bias desc,userinterfacename');
        timezones = r.value.map((t) => ({ code: t.timezonecode, name: t.userinterfacename }));
      } catch {
        /* the code can still be typed */
      }
    }
    return { target, defs, values, timezones };
  },

  /** Write only the changed settings, to the user the screen showed. */
  async save(client: DataverseClient, userId: string, changes: Record<string, string | number | boolean | null>): Promise<void> {
    if (!Object.keys(changes).length) return;
    await client.request({ method: 'PATCH', path: `usersettingscollection(${normalizeGuid(userId)})`, body: changes, headers: { 'If-Match': '*' }, operation: 'Update user settings' });
  },
};

