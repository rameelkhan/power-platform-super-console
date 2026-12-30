import * as React from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Languages, Plus, Trash2, Undo2 } from 'lucide-react';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import { describeError } from '../../../shared/dataverse/errors';
import { ChoiceService, type ChoiceSet } from '../../../shared/services/ChoiceService';
import { ChoiceEditService, choiceAbilities, draftsOf, newValues, planChanges, rebase, scheduleRenumbers, type ChangeResult, type ChoiceChange, type ChoiceColumnRef, type OptionDraft, type UsageCount } from '../../../shared/services/ChoiceEditService';
import { lcidToBcp47, type RunResult } from '../../../shared/services/AutoTranslateService';
import type { TranslationItem } from '../../../shared/services/TranslationService';
import { languageName } from '../../../shared/utils/format';
import { Badge, Button, Checkbox, Input, Select } from '../../components/ui/primitives';
import { ErrorState, LoadingState, Notice } from '../../components/common';
import { Dialog, useConfirm } from '../../components/Dialog';
import { useAction, useAsync } from '../../hooks/useEnv';
import { useAppStore } from '../../state/appStore';
import { cn } from '../../lib/cn';
import { AutoTranslateDialog } from '../translations/AutoTranslateDialog';

interface Props {
  client: DataverseClient;
  choice: ChoiceSet;
  /** Every enabled language, the base language first. */
  languages: { base: number; provisioned: number[] };
  /** Statuses of the table, for new status reasons. */
  states: { value: number; label: string }[];
  onClose: () => void;
  onSaved: (now: ChoiceSet) => void;
}

type Field = 'labels' | 'descriptions';
/** One text of an option, as Auto-translate knows it. */
const textId = (row: string, field: Field) => `${field}|${row}`;

const changeText = (c: ChoiceChange) => (c.type === 'add' ? `Add ${c.title} (${c.value})` : c.type === 'update' ? `Change ${c.title} (${c.value})` : c.type === 'renumber' ? `Change the value of ${c.title}: ${c.value} → ${c.to}` : c.type === 'remove' ? `Remove ${c.title} (${c.value})` : 'Change the order');

export function ChoiceEditor({ client, choice, languages, states, onClose, onSaved }: Props) {
  const { confirm, dialog } = useConfirm();
  const notify = useAppStore((s) => s.notify);
  const [original, setOriginal] = React.useState<ChoiceSet | null>(null);
  const [rows, setRows] = React.useState<OptionDraft[]>([]);
  const [open, setOpen] = React.useState<Set<string>>(new Set());
  const [solution, setSolution] = React.useState('');
  const [progress, setProgress] = React.useState('');
  const [failed, setFailed] = React.useState<{ results: ChangeResult[]; publishError?: string; checkError?: string } | null>(null);
  const [autoOpen, setAutoOpen] = React.useState(false);
  /** `${textId}|${lcid}` of texts filled by machine translation and not edited since. */
  const [autoCells, setAutoCells] = React.useState<Set<string>>(new Set());
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [bypassLogic, setBypassLogic] = React.useState(false);
  const [suppressFlows, setSuppressFlows] = React.useState(false);
  const abort = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => abort.current?.abort(), []);
  const counter = React.useRef(0);

  // Always start from what Dataverse has now, not from the list that was read earlier.
  const fresh = useAsync(() => ChoiceService.read(client, choice), [client, choice]);
  React.useEffect(() => { if (fresh.data) { setOriginal(fresh.data); setRows(draftsOf(fresh.data)); } }, [fresh.data]);
  const solutions = useAsync(() => ChoiceEditService.solutions(client), [client]);
  const columns = useAsync(() => ChoiceEditService.columnsOf(client, choice), [client, choice]);

  const langs = languages.provisioned;
  const can = choiceAbilities(choice);
  const isStatus = choice.kind === 'Status';
  const prefix = solutions.data?.find((s) => s.uniqueName === solution)?.valuePrefix;
  const plan = original ? planChanges(original, rows, languages.base, prefix) : { changes: [], problems: [] };
  const values = original ? newValues(original, rows, prefix) : new Map<string, number>();
  const renumbers = plan.changes.flatMap((c) => (c.type === 'renumber' ? [c] : []));
  const dirty = plan.changes.length > 0 || rows.some((r) => r.isNew && !r.removed);

  const edit = (id: string, change: Partial<OptionDraft>) => setRows((list) => list.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const move = (i: number, by: number) => setRows((list) => { const next = [...list]; [next[i], next[i + by]] = [next[i + by], next[i]]; return next; });
  const toggle = (id: string) => setOpen((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; });
  const add = () => setRows((list) => [...list, { id: `new${++counter.current}`, isNew: true, value: '', labels: {}, descriptions: {}, color: '' }]);
  const remove = (r: OptionDraft) => (r.isNew ? setRows((list) => list.filter((x) => x.id !== r.id)) : edit(r.id, { removed: !r.removed }));

  // The same Auto-translate as in Translation Manager: descriptions take part when they have a text.
  const nameOf = (r: OptionDraft) => (r.isNew ? `new option ${r.value || values.get(r.id) || ''}`.trim() : `option ${r.from}`);
  const many = langs.length > 1;
  const kept = rows.filter((r) => !r.removed);
  const texts: TranslationItem[] = kept.flatMap((r) => (['labels', 'descriptions'] as const).filter((f) => f === 'labels' || Object.values(r.descriptions).some((x) => x.trim())).map((f) => ({
    id: textId(r.id, f), kind: 'option' as const, entity: choice.entity ?? '', key: r.id, context: `${nameOf(r)}${f === 'descriptions' ? ' description' : ''}`, labels: r[f], editable: true,
  })));
  const ticked = kept.filter((r) => selected.has(r.id));
  const tick = (ids: string[], on: boolean) => setSelected((s) => { const next = new Set(s); for (const id of ids) { if (on) next.add(id); else next.delete(id); } return next; });
  const applyAuto = (r: RunResult) => {
    const of = (id: string, f: Field) => r.translations[textId(id, f)];
    setRows((list) => list.map((x) => ({ ...x, labels: { ...x.labels, ...of(x.id, 'labels') }, descriptions: { ...x.descriptions, ...of(x.id, 'descriptions') } })));
    setAutoCells((s) => new Set([...s, ...Object.entries(r.translations).flatMap(([id, byLang]) => Object.keys(byLang).map((l) => `${id}|${l}`))]));
    // Translated descriptions are opened, so that nothing is saved unseen.
    setOpen((s) => new Set([...s, ...rows.filter((x) => of(x.id, 'descriptions')).map((x) => x.id)]));
    if (r.translated) notify({ tone: 'success', title: `${r.translated} label(s) machine translated`, message: 'Review them in the table, then use Review and save.' });
  };

  const save = useAction(async () => {
    if (!original) return;
    const { changes } = plan;
    const removals = changes.filter((c) => c.type === 'remove');
    const leaving = [...removals, ...renumbers].map((c) => (c as { value: number }).value);
    const isRemoved = (v: number) => !renumbers.some((r) => r.value === v);
    let defaults: string[] = [];
    const reused = renumbers.filter((r) => renumbers.some((x) => x.to === r.value) || changes.some((c) => c.type === 'add' && c.value === r.value)).map((r) => r.value);
    const exchange = scheduleRenumbers(renumbers, original.options.map((o) => o.value)).flat().filter((s) => s.temporary);
    let usage: UsageCount[] = [];
    let usedColumns: ChoiceColumnRef[] | undefined = columns.data;
    let usageError = '';
    if (leaving.length) {
      setProgress('Checking which records use the options…');
      try {
        usedColumns ??= await ChoiceEditService.columnsOf(client, choice);
        usage = await ChoiceEditService.usage(client, usedColumns, leaving);
        defaults = await ChoiceEditService.defaults(client, usedColumns, leaving);
      } catch (e) { usageError = describeError(e).message; } finally { setProgress(''); }
    }
    const inUse = usage.filter((u) => u.count && isRemoved(u.value));
    const toMove = usage.filter((u) => u.count && !isRemoved(u.value));
    const unknown = usage.filter((u) => u.error);
    // Languages without a label, for the options that are added or changed.
    const touched = new Set(changes.flatMap((c) => (c.type === 'add' || c.type === 'update' ? [c.value] : c.type === 'renumber' ? [c.to] : [])));
    const missing = langs.map((l) => ({ l, n: rows.filter((r) => !r.removed && touched.has(r.isNew ? values.get(r.id)! : Number(r.value)) && !r.labels[l]?.trim()).length })).filter((m) => m.n);
    const ok = await confirm({
      title: `Save ${changes.length} change(s) to ${choice.displayName || choice.name}?`, confirmLabel: 'Save and publish', destructive: leaving.length > 0,
      message: (
        <div className="space-y-2">
          <ul className="max-h-60 list-disc space-y-1 overflow-auto pl-5">
            {changes.map((c, i) => (
              <li key={i}>
                <b>{changeText(c)}</b>
                {c.type === 'add' && <div className="text-xs text-muted-foreground">{Object.entries(c.labels).map(([l, t]) => `${languageName(Number(l))}: ${t}`).join(' · ')}</div>}
                {(c.type === 'update' || c.type === 'renumber') && c.details.map((d) => <div key={d} dir="auto" className="text-xs text-muted-foreground">{d}</div>)}
              </li>
            ))}
          </ul>
          {!!renumbers.length && (
            <Notice tone="warning" title="Changing a value changes records">
              {toMove.map((u) => <div key={`${u.column}${u.value}`}><code className="font-mono">{u.column}</code>: {u.count!.toLocaleString('en-US')}{u.more ? ' or more' : ''} record(s) from {u.value} to {renumbers.find((r) => r.value === u.value)!.to}</div>)}
              {!toMove.length && !usageError && !unknown.length && <div>No record you can see has the old value.</div>}
              PPSC adds an option with the new value, publishes it, updates these records and then removes the old option. If a record cannot be changed, the old option is kept. {bypassLogic || suppressFlows ? `Skipped for these updates: ${[bypassLogic && 'custom plug-ins and workflows', suppressFlows && 'Power Automate flows'].filter(Boolean).join(' and ')}.` : 'Plug-ins, workflows and flows run for these updates.'} Records you cannot see are not changed. This cannot be undone.
              {!!reused.length && <div><b>{reused.join(', ')}</b> gets another meaning in this save: records you cannot see, and views, rules, flows and scripts with {reused.length > 1 ? 'these values' : 'this value'}, will then mean the other option.</div>}
              {!!exchange.length && <div>Options exchange their values, so the records of {exchange.map((s) => `${s.change.title} (${s.from})`).join(', ')} are updated twice, through a temporary value.</div>}
            </Notice>
          )}
          {!!defaults.length && <Notice tone="warning">Default value of {defaults.join(', ')}: set a new default in the maker portal afterwards.</Notice>}
          {!!inUse.length && <Notice tone="danger" title="Removed options are still used">{inUse.map((u) => <div key={`${u.column}${u.value}`}><code className="font-mono">{u.column}</code> = {u.value}: {u.count!.toLocaleString('en-US')}{u.more ? ' or more' : ''} record(s)</div>)}These records keep the number but lose its label. Give them another value first, for example with Bulk Update from FetchXML.</Notice>}
          {(usageError || !!unknown.length) && <Notice tone="warning" title="Could not check every use of the old values">{usageError || unknown.map((u) => <div key={`${u.column}${u.value}`}><code className="font-mono">{u.column}</code> = {u.value}: {u.error}</div>)}</Notice>}
          {!!removals.length && !inUse.length && !usageError && !unknown.length && <div>No record you can see uses the removed options.</div>}
          {!!leaving.length && <div>Views, business rules, flows, workflows and scripts that use an old value are neither checked nor changed.</div>}
          {!!missing.length && <Notice tone="warning">No label yet: {missing.map((m) => `${languageName(m.l)} (${m.n})`).join(', ')}.</Notice>}
          {choice.isGlobal && <Notice tone="warning">This is a global choice. {usedColumns ? `The changes apply to all ${usedColumns.length} column(s) that use it.` : 'The changes apply to every column that uses it.'}</Notice>}
          <div>{choice.isGlobal ? 'The global choice' : 'The table'}{choice.isGlobal && choice.entity ? ' and the table are' : ' is'} published, including other unpublished changes.</div>
        </div>
      ),
    });
    if (!ok) return;
    setFailed(null);
    const mine = new AbortController();
    abort.current = mine;
    try {
      const out = await ChoiceEditService.apply(client, original, changes, { solution: solution || undefined, signal: mine.signal, onProgress: setProgress,
        execution: { bypassBusinessLogicExecution: { customSync: bypassLogic, customAsync: bypassLogic }, suppressCallbackRegistrationExpanderJob: suppressFlows }, onItem: (n, title) => setProgress(`${n + 1} of ${changes.length}: ${title}`) });
      const bad = out.results.filter((r) => !r.ok);
      if (out.current) onSaved(out.current);
      if (!bad.length && !out.publishError && !out.checkError) {
        notify({ tone: 'success', title: 'Choice saved and published', message: `${changes.length} change(s) to ${choice.displayName || choice.name}. Reload open apps to see them.` });
        onClose();
        return;
      }
      setFailed({ ...out, results: bad });
      if (out.current) {
        // New rows get the value they were sent with, so that a saved one is recognised.
        const now = out.current;
        setRows((list) => rebase(list.map((r) => (r.isNew ? { ...r, value: String(values.get(r.id) ?? r.value) } : r)), now, out.applied));
        setOriginal(now);
      } else setOriginal(null);
    } finally { abort.current = null; setProgress(''); }
  }, 'The choice was not changed');

  const close = async () => {
    if (save.busy) return;
    if (dirty && !(await confirm({ title: 'Close without saving?', message: 'Your changes to this choice are lost.', confirmLabel: 'Close without saving' }))) return;
    onClose();
  };

  const before = new Map(original?.options.map((o) => [o.value, o]));
  const text = (r: OptionDraft, field: Field, l: number, name: string) => {
    const value = r[field][l] ?? '', cell = `${textId(r.id, field)}|${l}`;
    const changed = value !== ((r.isNew ? undefined : before.get(r.from!)?.[field]?.[l]) ?? '');
    const auto = changed && autoCells.has(cell);
    return (
      <div className="relative">
        <Input dir="auto" lang={lcidToBcp47(l)} title={auto ? 'Machine translated. Review before saving' : undefined} className={cn('h-8 min-w-36', changed && 'border-primary bg-primary/5', auto && 'pr-12', field === 'labels' && !value && !r.removed && 'border-warning/50')} disabled={r.removed || save.busy} aria-label={`${languageName(l)} ${field === 'labels' ? 'label' : 'description'} of ${name}`} placeholder={field === 'labels' && l === languages.base ? 'Required' : ''} value={value} onChange={(e) => { if (autoCells.has(cell)) setAutoCells((s) => { const next = new Set(s); next.delete(cell); return next; }); edit(r.id, { [field]: { ...r[field], [l]: e.target.value } }); }} />
        {auto && <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-mono text-[12px] text-primary">auto</span>}
      </div>
    );
  };

  return (
    <Dialog open onOpenChange={(v) => { if (!v) void close(); }} wide className="max-w-6xl"
      title={<>Edit options: {choice.displayName || choice.name}</>}
      description={choice.isGlobal ? `Global choice ${choice.globalName}` : `Column ${choice.entity}.${choice.attribute}`}
      footer={<>
        <span role="status" className="mr-auto self-center text-xs text-muted-foreground">{progress || (plan.changes.length ? `${plan.changes.length} change(s)` : 'No changes')}</span>
        {save.busy && !!renumbers.length && <Button variant="outline" title="Stops changing records; the old option is kept" onClick={() => abort.current?.abort()}>Cancel</Button>}
        <Button variant="outline" disabled={save.busy} onClick={() => void close()}>Close</Button>
        <Button disabled={!original || save.busy || !plan.changes.length || !!plan.problems.length} onClick={() => void save.run()}>Review and save</Button>
      </>}>
      {failed && (
        <Notice tone={failed.results.length ? 'danger' : 'warning'} className="mb-3" title={failed.results.length ? `${failed.results.length} change(s) not completed` : failed.publishError ? 'Saved, but not published' : 'Saved, but not checked'}>
          {failed.results.map((r, i) => <div key={i}><b>{changeText(r.change)}</b>: {r.message}</div>)}
          {failed.publishError && <div>Publishing failed: {failed.publishError} Publish the {choice.isGlobal ? 'choice' : 'table'} in the maker portal.</div>}
          {failed.checkError && <div>The choice could not be read again: {failed.checkError} Close the editor and open it again.</div>}
        </Notice>
      )}
      {fresh.error ? <ErrorState error={fresh.error} onRetry={fresh.reload} /> : !original ? (failed ? null : <LoadingState label="Reading the choice…" />) : (
        <div className="space-y-3 text-[13px]">
          {choice.isGlobal && (
            <Notice tone="info" title="Global choice">
              {columns.data ? columns.data.length ? <>Used by {columns.data.length} column(s): {columns.data.slice(0, 12).map((c) => `${c.table}.${c.column}`).join(', ')}{columns.data.length > 12 ? ` and ${columns.data.length - 12} more` : ''}. Changes apply to all of them.</> : 'No column uses this choice yet.' : columns.error ? 'The columns that use it could not be read. Changes apply to all of them.' : 'Reading the columns that use it…'}
            </Notice>
          )}
          {!can.list && <Notice tone="info">{choice.kind === 'State' ? 'Statuses are fixed by Dataverse: you can change their labels and descriptions only.' : 'A Yes/No choice always has two options: you can change their labels, descriptions and colours only.'}</Notice>}
          <div className="flex flex-wrap items-center gap-2">
            {can.list && <Button size="sm" variant="outline" disabled={save.busy} onClick={add}><Plus /> Add option</Button>}
            {choice.kind !== 'State' && <Select className="w-64" aria-label="Solution" value={solution} disabled={save.busy} onChange={(e) => setSolution(e.target.value)}><option value="">Do not add to a solution</option>{solutions.data?.map((s) => <option key={s.uniqueName} value={s.uniqueName}>{s.friendlyName}</option>)}</Select>}
            <span className="text-xs text-muted-foreground">{langs.length} enabled language(s). {can.list && 'A changed value is also changed in the records that have it.'}</span>
            <span className="ml-auto flex items-center gap-2">
              {many && !!ticked.length && <span className="text-xs text-muted-foreground">{ticked.length} selected <button type="button" className="text-primary hover:underline" onClick={() => setSelected(new Set())}>Clear</button></span>}
              <Button size="sm" variant="outline" disabled={!many || !texts.length || save.busy} title={many ? 'Machine translate labels for free' : 'Only one language is provisioned'} onClick={() => setAutoOpen(true)}><Languages /> Auto-translate</Button>
            </span>
          </div>
          {!!renumbers.length && <div className="flex flex-wrap items-center gap-4"><span>While changing records:</span><Checkbox checked={bypassLogic} onChange={setBypassLogic} disabled={save.busy} label="Bypass custom business logic" /><Checkbox checked={suppressFlows} onChange={setSuppressFlows} disabled={save.busy} label="Suppress Power Automate flows" /></div>}
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full">
              <thead className="bg-secondary/40 text-left text-xs text-muted-foreground">
                <tr>
                  {many && <th scope="col" className="w-7 pl-2"><input type="checkbox" className="accent-[hsl(var(--primary))]" aria-label="Select all options" disabled={!kept.length || save.busy} checked={!!kept.length && ticked.length === kept.length} onChange={(e) => tick(kept.map((r) => r.id), e.target.checked)} /></th>}
                  <th scope="col" className="w-8" aria-label="Descriptions" />
                  <th scope="col" className="px-2 py-1.5">Value</th>
                  {isStatus && <th scope="col" className="px-2">Status</th>}
                  {langs.map((l) => <th scope="col" key={l} className="whitespace-nowrap px-2">{languageName(l)} ({l}){l === languages.base && ' · base'}</th>)}
                  {can.color && <th scope="col" className="px-2">Colour</th>}
                  {can.list && <th scope="col" className="px-2" aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const name = nameOf(r);
                  const expanded = open.has(r.id);
                  return (
                    <React.Fragment key={r.id}>
                      <tr className={cn('border-t border-border/50', r.removed && 'bg-destructive/10', r.isNew && 'bg-primary/5')}>
                        {many && <td className="pl-2">{!r.removed && <input type="checkbox" className="accent-[hsl(var(--primary))]" aria-label={`Select ${name}`} disabled={save.busy} checked={selected.has(r.id)} onChange={(e) => tick([r.id], e.target.checked)} />}</td>}
                        <td className="pl-1"><Button size="iconSm" variant="ghost" aria-expanded={expanded} aria-label={`Descriptions of ${name}`} title="Descriptions" onClick={() => toggle(r.id)}>{expanded ? <ChevronDown /> : <ChevronRight />}</Button></td>
                        <td className="px-2 py-1">{r.isNew || (can.list && !r.removed) ? <><Input className="h-8 w-32 font-mono" inputMode="numeric" disabled={save.busy} aria-label={`Value of ${name}`} placeholder={String(values.get(r.id) ?? '')} value={r.value} onChange={(e) => edit(r.id, { value: e.target.value })} />{!r.isNew && r.value.trim() !== String(r.from) && <div className="text-xs text-muted-foreground">was {r.from}</div>}</> : <><code className={cn('font-mono text-cyan', r.removed && 'line-through')}>{r.from}</code>{r.removed && <Badge variant="destructive" className="ml-1.5">removed</Badge>}</>}</td>
                        {isStatus && <td className="px-2">{r.isNew ? <Select className="w-32" disabled={save.busy} aria-label={`Status of ${name}`} value={r.state ?? ''} onChange={(e) => edit(r.id, { state: e.target.value === '' ? undefined : Number(e.target.value) })}><option value="">Choose…</option>{states.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</Select> : states.find((s) => s.value === r.state)?.label ?? r.state}</td>}
                        {langs.map((l) => <td key={l} className="px-1 py-1">{text(r, 'labels', l, name)}</td>)}
                        {can.color && (
                          <td className="px-2"><span className="flex items-center gap-1">
                            <input type="color" className="size-7 shrink-0 cursor-pointer rounded border border-border bg-transparent" disabled={r.removed || save.busy} aria-label={`Pick a colour for ${name}`} value={/^#[0-9a-f]{6}$/i.test(r.color) ? r.color : '#000000'} onChange={(e) => edit(r.id, { color: e.target.value })} />
                            <Input className="h-8 w-24 font-mono" disabled={r.removed || save.busy} aria-label={`Colour of ${name}`} placeholder="none" value={r.color} onChange={(e) => edit(r.id, { color: e.target.value })} />
                          </span></td>
                        )}
                        {can.list && (
                          <td className="px-1"><span className="flex">
                            <Button size="iconSm" variant="ghost" disabled={!i || save.busy} aria-label={`Move ${name} up`} title="Move up" onClick={() => move(i, -1)}><ArrowUp /></Button>
                            <Button size="iconSm" variant="ghost" disabled={i === rows.length - 1 || save.busy} aria-label={`Move ${name} down`} title="Move down" onClick={() => move(i, 1)}><ArrowDown /></Button>
                            <Button size="iconSm" variant="ghost" disabled={save.busy} aria-label={`${r.removed ? 'Keep' : 'Remove'} ${name}`} title={r.removed ? 'Keep' : 'Remove'} onClick={() => remove(r)}>{r.removed ? <Undo2 /> : <Trash2 />}</Button>
                          </span></td>
                        )}
                      </tr>
                      {expanded && (
                        <tr className="bg-secondary/20">
                          {many && <td />}<td /><td className="px-2 py-1 text-xs text-muted-foreground" colSpan={isStatus ? 2 : 1}>Description</td>
                          {langs.map((l) => <td key={l} className="px-1 py-1">{text(r, 'descriptions', l, name)}</td>)}
                          {can.color && <td />}{can.list && <td />}
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!!plan.problems.length && <div role="alert" className="text-xs text-destructive">{plan.problems.map((p, i) => <div key={i}>{p}</div>)}</div>}
        </div>
      )}
      {original && many && (
        <AutoTranslateDialog open={autoOpen} onOpenChange={setAutoOpen} rows={texts} items={texts} selectedIds={new Set(ticked.flatMap((r) => [textId(r.id, 'labels'), textId(r.id, 'descriptions')]))} selectedCount={ticked.length}
          languages={langs} baseLanguage={languages.base} valueOf={(it, l) => it.labels[l] ?? ''} onApply={applyAuto} place="this choice" saveStep="Review and save" />
      )}
      {dialog}
    </Dialog>
  );
}
