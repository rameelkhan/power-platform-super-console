/**
 * Troubleshooting parameters of model-driven apps, as documented by Microsoft:
 * https://learn.microsoft.com/power-apps/developer/model-driven-apps/troubleshoot-forms
 * They affect only the browser tab that carries them; nothing in the environment changes.
 */
export type DebugSwitchId = 'handlers' | 'businessRules' | 'libraries' | 'webResources' | 'commandBar' | 'bpf' | 'monitor' | 'commandChecker';

export interface DebugSwitch { id: DebugSwitchId; label: string; hint: string; group: 'off' | 'tool'; flag?: [name: string, value: string]; param?: string; formOnly: boolean }

export const DEBUG_SWITCHES: DebugSwitch[] = [
  { id: 'handlers', group: 'off', label: 'Form scripts', hint: 'No OnLoad, OnSave, OnChange or tab handler runs. Business rules stop too. Start here.', flag: ['DisableFormHandlers', 'true'], formOnly: true },
  { id: 'businessRules', group: 'off', label: 'Business rules only', hint: 'Scripts keep running.', flag: ['DisableFormHandlers', 'businessrule'], formOnly: true },
  { id: 'libraries', group: 'off', label: 'Form libraries', hint: 'The JavaScript files are not loaded at all. Can break more than the scripts switch.', flag: ['DisableFormLibraries', 'true'], formOnly: true },
  { id: 'webResources', group: 'off', label: 'Web resource controls', hint: 'HTML and image web resources on the form stay empty.', flag: ['DisableWebResourceControls', 'true'], formOnly: true },
  { id: 'commandBar', group: 'off', label: 'Form command bar', hint: 'Tells form problems from ribbon problems.', flag: ['DisableFormCommandbar', 'true'], formOnly: true },
  { id: 'bpf', group: 'off', label: 'Business process flow', hint: 'The process bar is not loaded.', flag: ['DisableBusinessProcessFlow', 'true'], formOnly: true },
  { id: 'monitor', group: 'tool', label: 'Live monitor', hint: 'Adds a Live monitor button to the command bar: form events, why a control is hidden, failed saves.', param: 'monitor', formOnly: false },
  { id: 'commandChecker', group: 'tool', label: 'Command Checker', hint: 'Adds a Command Checker button that explains why a ribbon button is hidden.', param: 'ribbondebug', formOnly: false },
];

/** [name, raw value] pairs of a query string, left exactly as written: Microsoft's flags contain unencoded "=" and ",". */
function pairs(url: string): { base: string; query: [string, string][]; hash: string } {
  const h = url.indexOf('#');
  const hash = h >= 0 ? url.slice(h) : '';
  const rest = h >= 0 ? url.slice(0, h) : url;
  const q = rest.indexOf('?');
  const query = q < 0 ? [] : rest.slice(q + 1).split('&').filter(Boolean).map((p): [string, string] => { const e = p.indexOf('='); return e < 0 ? [p, ''] : [p.slice(0, e), p.slice(e + 1)]; });
  return { base: q < 0 ? rest : rest.slice(0, q), query, hash };
}

const decode = (v: string) => { try { return decodeURIComponent(v); } catch { return v; } };
const flagsOf = (query: [string, string][]): [string, string][] =>
  query.filter(([k]) => k.toLowerCase() === 'flags').flatMap(([, v]) => decode(v).split(',').filter(Boolean)).map((f): [string, string] => { const e = f.indexOf('='); return e < 0 ? [f, ''] : [f.slice(0, e), f.slice(e + 1)]; });

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The switches the address carries now. */
export function readDebugSwitches(url: string): DebugSwitchId[] {
  const { query } = pairs(url);
  const flags = flagsOf(query);
  return DEBUG_SWITCHES.filter((s) => (s.flag
    ? flags.some(([n, v]) => same(n, s.flag![0]) && same(v, s.flag![1]))
    : query.some(([n, v]) => same(n, s.param!) && same(v, 'true')))).map((s) => s.id);
}

/** The same address with exactly these switches. Parameters and flags PPSC does not know are kept. */
export function withDebugSwitches(url: string, on: DebugSwitchId[]): string {
  const { base, query, hash } = pairs(url);
  const known = (n: string, v: string) => DEBUG_SWITCHES.some((s) => s.flag && same(n, s.flag[0]) && same(v, s.flag[1]));
  const flags = flagsOf(query).filter(([n, v]) => !known(n, v));
  // 'Form scripts' already includes the business rules, and both use the same flag name.
  const wanted = DEBUG_SWITCHES.filter((s) => on.includes(s.id) && !(s.id === 'businessRules' && on.includes('handlers')));
  for (const s of wanted) if (s.flag) flags.push(s.flag);
  const rest = query.filter(([k]) => !same(k, 'flags') && !DEBUG_SWITCHES.some((s) => s.param && same(k, s.param)));
  for (const s of wanted) if (s.param) rest.push([s.param, 'true']);
  if (flags.length) rest.push(['flags', flags.map(([n, v]) => (v ? `${n}=${v}` : n)).join(',')]);
  const q = rest.map(([k, v]) => `${k}=${v}`).join('&');
  return `${base}${q ? `?${q}` : ''}${hash}`;
}
