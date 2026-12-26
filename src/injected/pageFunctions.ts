/**
 * Functions executed INSIDE the CRM page (MAIN world) through
 * chrome.scripting.executeScript({ func, world: 'MAIN' }).
 *
 * IMPORTANT: every function must be fully self-contained — Chrome serialises
 * the function source, so no imports, closures or module-level helpers.
 * Only the documented Client API (Xrm.Utility, Xrm.Page / formContext) is used.
 * These functions never bypass security: setValue changes are validated by
 * Dataverse on save, and setLabel only affects the current browser view.
 */

export function pageGetContext(): any {
  const w = window as any;
  const out: any = { url: location.href, origin: location.origin, hasXrm: false };
  try {
    const Xrm = w.Xrm;
    if (!Xrm || !Xrm.Utility || !Xrm.Utility.getGlobalContext) return out;
    out.hasXrm = true;
    const g = Xrm.Utility.getGlobalContext();
    const os = g.organizationSettings || {};
    const us = g.userSettings || {};
    out.organizationId = String(os.organizationId || '').replace(/[{}]/g, '').toLowerCase() || undefined;
    out.organizationUniqueName = os.uniqueName || (g.getOrgUniqueName && g.getOrgUniqueName());
    out.organizationName = os.uniqueName;
    out.orgVersion = g.getVersion && g.getVersion();
    out.userId = String(us.userId || '').replace(/[{}]/g, '').toLowerCase() || undefined;
    out.userName = us.userName;
    out.languageId = us.languageId;
    try {
      const roles: any[] = [];
      if (us.roles && us.roles.forEach) us.roles.forEach((r: any) => roles.push({ id: String(r.id).replace(/[{}]/g, '').toLowerCase(), name: r.name }));
      out.userRoles = roles;
    } catch { /* ignore */ }
    try {
      const page = Xrm.Page;
      if (page && page.data && page.data.entity) {
        out.entityName = page.data.entity.getEntityName();
        out.recordId = String(page.data.entity.getId() || '').replace(/[{}]/g, '').toLowerCase() || undefined;
        out.isDirty = page.data.entity.getIsDirty();
        const fs = page.ui && page.ui.formSelector && page.ui.formSelector.getCurrentItem && page.ui.formSelector.getCurrentItem();
        if (fs) {
          out.formId = String(fs.getId()).replace(/[{}]/g, '').toLowerCase();
          out.formName = fs.getLabel();
        }
      }
    } catch { /* not on a form */ }
  } catch (e: any) {
    out.error = String(e && e.message ? e.message : e);
  }
  return out;
}

/** Rows selected in the sub-grids of the open form. Walks every control, so it is read only by the tool that shows it. */
export async function pageGetSelectedRows(): Promise<any> {
  const page = (window as any).Xrm && (window as any).Xrm.Page;
  const selected: any[] = [];
  if (!page || !page.ui || !page.ui.controls) return selected;
  // Large forms: work in short slices so the page keeps answering, stop at a deadline or when nobody waits any more.
  const began = performance.now();
  let slice = began;
  const breathe = async () => {
    if (performance.now() - slice < 12) return true;
    await new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
    slice = performance.now();
    return slice - began < 15000 && !((window as any).__ppscStopReads > began);
  };
  const all: any[] = [];
  page.ui.controls.forEach((c: any) => all.push(c));
  for (const c of all) {
    if (!(await breathe())) break;
    try {
      if (!c.getControlType || c.getControlType() !== 'subgrid' || !c.getGrid) continue;
      c.getGrid().getSelectedRows().forEach((row: any) => {
        const er = row.getData().getEntity();
        selected.push({ grid: c.getName(), entityName: er.getEntityName(), id: String(er.getId()).replace(/[{}]/g, '').toLowerCase(), name: er.getPrimaryAttributeValue && er.getPrimaryAttributeValue() });
      });
    } catch { /* grid still loading */ }
  }
  return selected;
}

/**
 * The open form as Find on Form needs it: fields, where they are, and whether they are hidden, locked or unsaved.
 * No values, choices or texts, which are the slow part of a large form. `namesOnly` returns just the loaded columns.
 */
export async function pageGetFormMap(namesOnly?: boolean): Promise<any> {
  const Xrm = (window as any).Xrm;
  if (!Xrm || !Xrm.Page || !Xrm.Page.data || !Xrm.Page.data.entity) return { error: 'No model-driven form is open in this tab. Open a record form and try again.' };
  const page = Xrm.Page;
  const safe = (fn: () => any, fallback: any = null) => { try { const v = fn(); return v === undefined ? fallback : v; } catch { return fallback; } };
  // Large forms: work in short slices so the page keeps answering, stop at a deadline or when nobody waits any more.
  const began = performance.now();
  let slice = began;
  const breathe = async () => {
    if (performance.now() - slice < 12) return true;
    await new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
    slice = performance.now();
    return slice - began < 15000 && !((window as any).__ppscStopReads > began);
  };
  let partial = false;
  const entity = page.data.entity;
  const anyDirty = safe(() => entity.getIsDirty(), true) !== false;
  const attributes: any[] = [];
  const list: any[] = [];
  entity.attributes.forEach((a: any) => list.push(a));
  for (const a of list) {
    if (!(await breathe())) { partial = true; break; }
    attributes.push(namesOnly ? { name: a.getName() } : {
      name: a.getName(),
      requiredLevel: safe(() => a.getRequiredLevel()),
      isDirty: anyDirty && safe(() => a.getIsDirty(), false),
    });
  }
  const head = { entity: { name: entity.getEntityName(), id: String(entity.getId() || '').replace(/[{}]/g, '').toLowerCase() }, attributes };
  if (namesOnly) return { ...head, ...(partial ? { partial } : {}) };

  const tabs: any[] = [];
  const place = new Map<any, { section: string; tab: string }>();
  const allTabs: any[] = [];
  page.ui.tabs.forEach((t: any) => allTabs.push(t));
  for (const t of allTabs) {
    const tab = { name: t.getName(), label: safe(() => t.getLabel()), visible: safe(() => t.getVisible(), true), sections: [] as any[] };
    const sections: any[] = [];
    safe(() => t.sections.forEach((s: any) => sections.push(s)));
    for (const s of sections) {
      if (!(await breathe())) { partial = true; break; }
      const name = s.getName();
      tab.sections.push({ name, label: safe(() => s.getLabel()), visible: safe(() => s.getVisible(), true) });
      // Reading a section's fields once is cheaper than asking every field for its parents.
      safe(() => s.controls.forEach((c: any) => place.set(c.getName(), { section: name, tab: tab.name })));
    }
    tabs.push(tab);
  }
  const controls: any[] = [];
  const allControls: any[] = [];
  page.ui.controls.forEach((c: any) => allControls.push(c));
  for (const c of allControls) {
    if (!(await breathe())) { partial = true; break; }
    const name = c.getName();
    const at = place.get(name) ?? safe(() => { const s = c.getParent(); return { section: s.getName(), tab: s.getParent().getName() }; }, null);
    const attribute = safe(() => (c.getAttribute ? c.getAttribute()?.getName() : null));
    const disabled = safe(() => (c.getDisabled ? c.getDisabled() : null));
    controls.push({
      name, label: safe(() => c.getLabel()), visible: safe(() => c.getVisible(), true), disabled, attribute, section: at?.section ?? null, tab: at?.tab ?? null,
      // Only a locked field needs the reason.
      ...(disabled && attribute ? { privilege: safe(() => { const p = c.getAttribute().getUserPrivilege(); return { canUpdate: p.canUpdate, canCreate: p.canCreate }; }) } : {}),
    });
  }
  const fs = safe(() => page.ui.formSelector.getCurrentItem());
  const formType = safe(() => page.ui.getFormType());
  return {
    ...head, controls, tabs,
    form: { id: fs ? String(fs.getId()).replace(/[{}]/g, '').toLowerCase() : null, name: fs ? safe(() => fs.getLabel()) : null, formType, formTypeLabel: ['Undefined', 'Create', 'Update', 'Read Only', 'Disabled', 'Quick Create', 'Bulk Edit'][formType ?? 0] ?? 'Unknown' },
    ...(partial ? { partial } : {}),
  };
}

/**
 * Buttons the command bar shows now, read from the page (there is no Client API for it), plus the values of the
 * columns that value rules compare. `columns` are the only values read.
 */
export function pageGetCommandBar(columns: string[]): any {
  const page = (window as any).Xrm && (window as any).Xrm.Page;
  const entity = page && page.data && page.data.entity;
  const buttons: any[] = [];
  document.querySelectorAll('button[data-id*="|"],[role="menuitem"][data-id*="|"],li[data-id*="|"]').forEach((el) => {
    const id = el.getAttribute('data-id') || '';
    if (buttons.length >= 300 || !/\|(Form|HomePageGrid|SubGrid\w*)\|/i.test(id)) return;
    const e = el as HTMLElement;
    const inner = el.getAttribute('aria-disabled') !== null ? el : el.querySelector('[aria-disabled]');
    buttons.push({ id, label: (el.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 120), disabled: !!(inner && inner.getAttribute('aria-disabled') === 'true') || (e as HTMLButtonElement).disabled === true, shown: e.getClientRects().length > 0 });
  });
  const values: Record<string, any> = {};
  let formType: number | null = null;
  try { formType = page.ui.getFormType(); } catch { /* not on a form */ }
  if (entity) {
    for (const c of columns || []) {
      try {
        const a = entity.attributes.get(c);
        const v = a ? a.getValue() : undefined;
        if (a) values[c] = v === null || typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string' ? v : v instanceof Date ? v.toISOString() : Array.isArray(v) && v[0] && v[0].id ? String(v[0].id) : null;
      } catch { /* not on the form */ }
    }
  }
  return { buttons, values, formType, entityName: entity ? entity.getEntityName() : null };
}

export async function pageGetFormSnapshot(): Promise<any> {
  const Xrm = (window as any).Xrm;
  if (!Xrm || !Xrm.Page || !Xrm.Page.data || !Xrm.Page.data.entity) {
    return { error: 'No model-driven form is open in this tab. Open a record form and try again.' };
  }
  const page = Xrm.Page;
  const safe = (fn: () => any, fallback: any = null) => { try { const v = fn(); return v === undefined ? fallback : v; } catch { return fallback; } };
  // Large forms: work in short slices so the page keeps answering, stop at a deadline or when nobody waits any more.
  const began = performance.now();
  let slice = began;
  const breathe = async () => {
    if (performance.now() - slice < 12) return true;
    await new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
    slice = performance.now();
    return slice - began < 15000 && !((window as any).__ppscStopReads > began);
  };
  let partial = false;
  const attributes: any[] = [];
  const allAttributes: any[] = [];
  page.data.entity.attributes.forEach((a: any) => allAttributes.push(a));
  for (const a of allAttributes) {
    if (!(await breathe())) { partial = true; break; }
    const controls: string[] = [];
    safe(() => a.controls.forEach((c: any) => controls.push(c.getName())));
    let value = safe(() => a.getValue());
    if (value instanceof Date) value = value.toISOString();
    attributes.push({
      name: a.getName(),
      type: safe(() => a.getAttributeType()),
      format: safe(() => a.getFormat()),
      value,
      text: safe(() => (a.getText ? a.getText() : null)),
      requiredLevel: safe(() => a.getRequiredLevel()),
      submitMode: safe(() => a.getSubmitMode()),
      isDirty: safe(() => a.getIsDirty(), false),
      userPrivilege: safe(() => a.getUserPrivilege()),
      maxLength: safe(() => (a.getMaxLength ? a.getMaxLength() : null)),
      min: safe(() => (a.getMin ? a.getMin() : null)),
      max: safe(() => (a.getMax ? a.getMax() : null)),
      precision: safe(() => (a.getPrecision ? a.getPrecision() : null)),
      options: safe(() => (a.getOptions ? a.getOptions().map((o: any) => ({ value: o.value, text: o.text })) : null)),
      controls,
    });
  }
  const controls: any[] = [];
  const allControls: any[] = [];
  page.ui.controls.forEach((c: any) => allControls.push(c));
  for (const c of allControls) {
    if (!(await breathe())) { partial = true; break; }
    const parent = safe(() => c.getParent());
    controls.push({
      name: c.getName(),
      type: safe(() => c.getControlType()),
      label: safe(() => c.getLabel()),
      visible: safe(() => c.getVisible(), true),
      disabled: safe(() => (c.getDisabled ? c.getDisabled() : null)),
      attribute: safe(() => (c.getAttribute ? c.getAttribute()?.getName() : null)),
      section: safe(() => parent?.getName()),
      tab: safe(() => parent?.getParent()?.getName()),
      entityName: safe(() => (c.getEntityName ? c.getEntityName() : null)),
      relationship: safe(() => (c.getRelationship ? c.getRelationship()?.name : null)),
    });
  }
  const tabs: any[] = [];
  page.ui.tabs.forEach((t: any) => {
    const sections: any[] = [];
    t.sections.forEach((s: any) => sections.push({ name: s.getName(), label: safe(() => s.getLabel()), visible: safe(() => s.getVisible(), true) }));
    tabs.push({ name: t.getName(), label: safe(() => t.getLabel()), visible: safe(() => t.getVisible(), true), displayState: safe(() => t.getDisplayState()), sections });
  });
  let process: any = null;
  safe(() => {
    const p = page.data.process;
    const ap = p && p.getActiveProcess();
    if (ap) {
      const st = p.getActiveStage();
      const stages: any[] = [];
      ap.getStages().forEach((s: any) => stages.push({ id: s.getId(), name: s.getName(), status: safe(() => s.getStatus()), category: safe(() => s.getCategory().getValue()) }));
      process = { id: ap.getId(), name: ap.getName(), activeStage: st ? { id: st.getId(), name: st.getName() } : null, status: safe(() => p.getStatus()), stages, instanceId: safe(() => p.getInstanceId()) };
    }
  });
  const g = Xrm.Utility.getGlobalContext();
  const fs = safe(() => page.ui.formSelector.getCurrentItem());
  const navigation: any[] = [];
  safe(() => page.ui.navigation.items.forEach((n: any) => navigation.push({ id: n.getId(), label: n.getLabel(), visible: n.getVisible() })));
  const availableApis = {
    formContext: Object.keys(page).filter((k) => typeof (page as any)[k] !== 'undefined'),
    data: Object.keys(page.data || {}),
    ui: Object.keys(page.ui || {}),
    xrm: Object.keys(Xrm).filter((k) => !k.startsWith('_')),
  };
  return {
    entity: {
      name: page.data.entity.getEntityName(),
      id: String(page.data.entity.getId() || '').replace(/[{}]/g, '').toLowerCase(),
      primaryValue: safe(() => page.data.entity.getPrimaryAttributeValue()),
      isDirty: safe(() => page.data.entity.getIsDirty(), false),
      entityReference: safe(() => page.data.entity.getEntityReference()),
    },
    form: {
      id: fs ? String(fs.getId()).replace(/[{}]/g, '').toLowerCase() : null,
      name: fs ? fs.getLabel() : null,
      formType: safe(() => page.ui.getFormType()),
      formTypeLabel: ['Undefined', 'Create', 'Update', 'Read Only', 'Disabled', 'Quick Create', 'Bulk Edit'][safe(() => page.ui.getFormType(), 0)] ?? 'Unknown',
      viewPortHeight: safe(() => page.ui.getViewPortHeight()),
    },
    user: {
      id: String(g.userSettings.userId || '').replace(/[{}]/g, '').toLowerCase(),
      name: g.userSettings.userName,
      languageId: g.userSettings.languageId,
      roles: safe(() => { const r: any[] = []; g.userSettings.roles.forEach((x: any) => r.push({ id: x.id, name: x.name })); return r; }, []),
      securityRolePrivileges: safe(() => g.userSettings.securityRolePrivileges, []),
    },
    attributes,
    controls,
    tabs,
    process,
    navigation,
    availableApis,
    notes: [
      ...(partial ? ['The form was too slow to read completely, so some fields are missing here.'] : []),
      'Form notifications set via setFormNotification/setNotification are not readable through the Client API; PPSC cannot list them.',
      'Loaded form libraries are read from the form definition (systemform.formxml) through the Web API.',
    ],
  };
}

export async function pageGetFormFields(): Promise<any> {
  const Xrm = (window as any).Xrm;
  if (!Xrm || !Xrm.Page || !Xrm.Page.data || !Xrm.Page.data.entity) return { error: 'No model-driven form is open in this tab.' };
  const page = Xrm.Page;
  const safe = (fn: () => any, fallback: any = null) => { try { const v = fn(); return v === undefined ? fallback : v; } catch { return fallback; } };
  // Large forms: work in short slices so the page keeps answering, stop at a deadline or when nobody waits any more.
  const began = performance.now();
  let slice = began;
  const breathe = async () => {
    if (performance.now() - slice < 12) return true;
    await new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
    slice = performance.now();
    return slice - began < 15000 && !((window as any).__ppscStopReads > began);
  };
  let partial = false;
  const fields: any[] = [];
  const allAttributes: any[] = [];
  page.data.entity.attributes.forEach((a: any) => allAttributes.push(a));
  for (const a of allAttributes) {
    if (!(await breathe())) { partial = true; break; }
    const ctrl = safe(() => a.controls.get(0));
    let value = safe(() => a.getValue());
    if (value instanceof Date) value = value.toISOString();
    const lookupTargets = safe(() => (ctrl && ctrl.getEntityTypes ? ctrl.getEntityTypes() : null));
    fields.push({
      name: a.getName(),
      label: safe(() => (ctrl ? ctrl.getLabel() : a.getName()), a.getName()),
      type: safe(() => a.getAttributeType()),
      format: safe(() => a.getFormat()),
      requiredLevel: safe(() => a.getRequiredLevel()),
      disabled: safe(() => (ctrl && ctrl.getDisabled ? ctrl.getDisabled() : false), false),
      visible: safe(() => (ctrl ? ctrl.getVisible() : false), false),
      hasControl: !!ctrl,
      maxLength: safe(() => (a.getMaxLength ? a.getMaxLength() : null)),
      min: safe(() => (a.getMin ? a.getMin() : null)),
      max: safe(() => (a.getMax ? a.getMax() : null)),
      precision: safe(() => (a.getPrecision ? a.getPrecision() : null)),
      options: safe(() => (a.getOptions ? a.getOptions().filter((o: any) => o.value !== null && o.value !== -1).map((o: any) => ({ value: o.value, text: o.text })) : null)),
      targets: lookupTargets,
      canUpdate: safe(() => a.getUserPrivilege().canUpdate, true),
      canCreate: safe(() => a.getUserPrivilege().canCreate, true),
      value,
      text: safe(() => (a.getText ? a.getText() : null)),
    });
  }
  return {
    ...(partial ? { partial } : {}),
    entityName: page.data.entity.getEntityName(),
    recordId: String(page.data.entity.getId() || '').replace(/[{}]/g, '').toLowerCase() || null,
    formType: safe(() => page.ui.getFormType()),
    fields,
  };
}

export async function pageSetFieldValues(values: { name: string; type: string; value: any }[]): Promise<any> {
  // Goes through a collection in short slices, so the page keeps answering on large forms.
  let slice = performance.now();
  const each = async (list: any, fn: (x: any) => unknown) => {
    const all: any[] = [];
    list.forEach((x: any) => all.push(x));
    for (const x of all) {
      if (performance.now() - slice >= 12) {
        await new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
        slice = performance.now();
      }
      await fn(x);
    }
  };
  const Xrm = (window as any).Xrm;
  if (!Xrm || !Xrm.Page || !Xrm.Page.data) return { error: 'No model-driven form is open in this tab.' };
  const results: any[] = [];
  await each(values, (v: any) => {
    try {
      const a = Xrm.Page.getAttribute(v.name);
      if (!a) { results.push({ name: v.name, ok: false, error: 'Attribute not on form' }); return; }
      const priv = a.getUserPrivilege ? a.getUserPrivilege() : null;
      if (priv && priv.canUpdate === false && priv.canCreate === false) { results.push({ name: v.name, ok: false, error: 'Field-level security: no update privilege' }); return; }
      let value = v.value;
      if (v.type === 'datetime' && typeof value === 'string') value = new Date(value);
      a.setValue(value);
      try { a.fireOnChange(); } catch { /* ignore */ }
      results.push({ name: v.name, ok: true });
    } catch (e: any) {
      results.push({ name: v.name, ok: false, error: String(e && e.message ? e.message : e) });
    }
  });
  return { results };
}

export async function pageClearFields(names: string[]): Promise<any> {
  // Goes through a collection in short slices, so the page keeps answering on large forms.
  let slice = performance.now();
  const each = async (list: any, fn: (x: any) => unknown) => {
    const all: any[] = [];
    list.forEach((x: any) => all.push(x));
    for (const x of all) {
      if (performance.now() - slice >= 12) {
        await new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
        slice = performance.now();
      }
      await fn(x);
    }
  };
  const Xrm = (window as any).Xrm;
  if (!Xrm || !Xrm.Page || !Xrm.Page.data) return { error: 'No model-driven form is open in this tab.' };
  const results: any[] = [];
  await each(names, (n: any) => {
    try {
      const a = Xrm.Page.getAttribute(n);
      if (!a) { results.push({ name: n, ok: false, error: 'Attribute not on form' }); return; }
      a.setValue(null);
      try { a.fireOnChange(); } catch { /* ignore */ }
      results.push({ name: n, ok: true });
    } catch (e: any) {
      results.push({ name: n, ok: false, error: String(e && e.message ? e.message : e) });
    }
  });
  return { results };
}

/**
 * Temporary logical-name display mode. Uses control/tab/section setLabel (a
 * view-only Client API change that is never saved to the form definition) and
 * annotates grid column headers in the DOM. Original labels are kept in
 * window.__ppscLogicalNames and restored on disable or page reload.
 */
export async function pageToggleLogicalNames(enable: boolean): Promise<any> {
  // Goes through a collection in short slices, so the page keeps answering on large forms.
  let slice = performance.now();
  const each = async (list: any, fn: (x: any) => unknown) => {
    const all: any[] = [];
    list.forEach((x: any) => all.push(x));
    for (const x of all) {
      if (performance.now() - slice >= 12) {
        await new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
        slice = performance.now();
      }
      await fn(x);
    }
  };
  const w = window as any;
  const Xrm = w.Xrm;
  const state = w.__ppscLogicalNames || (w.__ppscLogicalNames = { enabled: false, controls: {}, tabs: {}, sections: {}, headers: [] });
  const counts = { controls: 0, tabs: 0, sections: 0, gridColumns: 0 };
  const STYLE_ID = 'ppsc-logical-style';
  const page = Xrm && Xrm.Page && Xrm.Page.ui ? Xrm.Page : null;

  if (enable) {
    if (page) {
      await each(page.ui.controls, (c: any) => {
        try {
          if (!c.getLabel || !c.setLabel) return;
          const name = c.getName();
          if (!(name in state.controls)) state.controls[name] = c.getLabel();
          const attr = c.getAttribute && c.getAttribute() ? c.getAttribute().getName() : name;
          const orig = state.controls[name];
          c.setLabel(`${orig} ⟨${attr}⟩`);
          counts.controls++;
        } catch { /* some controls do not support labels */ }
      });
      await each(page.ui.tabs, async (t: any) => {
        try {
          const n = t.getName();
          if (!(n in state.tabs)) state.tabs[n] = t.getLabel();
          t.setLabel(`${state.tabs[n]} ⟨${n}⟩`);
          counts.tabs++;
          await each(t.sections, async (s: any) => {
            try {
              const sn = s.getName();
              if (!(sn in state.sections)) state.sections[sn] = { tab: n, label: s.getLabel() };
              s.setLabel(`${state.sections[sn].label} ⟨${sn}⟩`);
              counts.sections++;
            } catch { /* ignore */ }
          });
        } catch { /* ignore */ }
      });
    }
    // Grid column headers (Power Apps grid uses col-id = logical name).
    document.querySelectorAll('[role="columnheader"][col-id], .ag-header-cell[col-id]').forEach((el: any) => {
      const col = el.getAttribute('col-id');
      if (!col || el.querySelector('.ppsc-ln-badge')) return;
      const badge = document.createElement('span');
      badge.className = 'ppsc-ln-badge';
      badge.textContent = col;
      badge.title = `Logical name: ${col} (click to copy)`;
      badge.style.cursor = 'pointer';
      badge.addEventListener('click', (e: Event) => { e.stopPropagation(); try { navigator.clipboard.writeText(col); } catch { /* ignore */ } });
      el.appendChild(badge);
      counts.gridColumns++;
    });
    if (!document.getElementById(STYLE_ID)) {
      const st = document.createElement('style');
      st.id = STYLE_ID;
      st.textContent = '.ppsc-ln-badge{display:inline-block;margin-left:4px;padding:0 4px;border-radius:3px;background:#312e81;color:#a5f3fc;font:11px/16px Consolas,monospace;position:relative;z-index:2}';
      document.head.appendChild(st);
    }
    // Click any ⟨logical name⟩ token to copy it (no DOM is modified, so the form keeps working).
    if (!state.onClick) {
      state.onClick = (ev: MouseEvent) => {
        try {
          const d: any = document;
          let node: Node | null = null; let off = 0;
          if (d.caretPositionFromPoint) { const p = d.caretPositionFromPoint(ev.clientX, ev.clientY); if (p) { node = p.offsetNode; off = p.offset; } }
          else if (d.caretRangeFromPoint) { const r = d.caretRangeFromPoint(ev.clientX, ev.clientY); if (r) { node = r.startContainer; off = r.startOffset; } }
          if (!node || node.nodeType !== 3) return;
          const text = node.textContent || '';
          const re = /⟨([^⟩]+)⟩/g; let m: RegExpExecArray | null;
          while ((m = re.exec(text))) {
            if (off >= m.index && off <= m.index + m[0].length) {
              const val = m[1];
              const done = () => {
                const t = document.createElement('div');
                t.textContent = 'Copied: ' + val;
                t.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#312e81;color:#a5f3fc;padding:6px 10px;border-radius:6px;font:12px Consolas,monospace';
                document.body.appendChild(t); setTimeout(() => t.remove(), 1500);
              };
              if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(val).then(done, done); else done();
              return;
            }
          }
        } catch { /* ignore */ }
      };
      document.addEventListener('click', state.onClick, true);
    }
    state.enabled = true;
  } else {
    if (page) {
      await each(page.ui.controls, (c: any) => {
        try {
          const name = c.getName();
          if (name in state.controls && c.setLabel) { c.setLabel(state.controls[name]); counts.controls++; }
        } catch { /* ignore */ }
      });
      await each(page.ui.tabs, async (t: any) => {
        try {
          const n = t.getName();
          if (n in state.tabs) { t.setLabel(state.tabs[n]); counts.tabs++; }
          await each(t.sections, async (s: any) => {
            try {
              const sn = s.getName();
              if (sn in state.sections) { s.setLabel(state.sections[sn].label); counts.sections++; }
            } catch { /* ignore */ }
          });
        } catch { /* ignore */ }
      });
    }
    if (state.onClick) document.removeEventListener('click', state.onClick, true);
    document.querySelectorAll('.ppsc-ln-badge').forEach((b) => { b.remove(); counts.gridColumns++; });
    document.getElementById(STYLE_ID)?.remove();
    w.__ppscLogicalNames = { enabled: false, controls: {}, tabs: {}, sections: {}, headers: [] };
  }
  return { enabled: enable, hasForm: !!page, counts };
}

export function pageGetLogicalNameState(): any {
  const w = window as any;
  return { enabled: !!(w.__ppscLogicalNames && w.__ppscLogicalNames.enabled) };
}

/** Tabs/sections/controls with names and labels for the Logical Name Explorer. */
export async function pageGetFormStructure(): Promise<any> {
  // Goes through a collection in short slices, so the page keeps answering on large forms.
  let slice = performance.now();
  const each = async (list: any, fn: (x: any) => unknown) => {
    const all: any[] = [];
    list.forEach((x: any) => all.push(x));
    for (const x of all) {
      if (performance.now() - slice >= 12) {
        await new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
        slice = performance.now();
      }
      await fn(x);
    }
  };
  const Xrm = (window as any).Xrm;
  if (!Xrm || !Xrm.Page || !Xrm.Page.ui) return { error: 'No model-driven form is open in this tab.' };
  const page = Xrm.Page;
  const st = (window as any).__ppscLogicalNames || { controls: {}, tabs: {}, sections: {} };
  const items: any[] = [];
  await each(page.ui.tabs, async (t: any) => {
    const tn = t.getName();
    items.push({ kind: 'tab', name: tn, label: st.tabs[tn] ?? t.getLabel() });
    await each(t.sections, async (s: any) => {
      const sn = s.getName();
      items.push({ kind: 'section', name: sn, label: st.sections[sn]?.label ?? s.getLabel(), parent: tn });
      await each(s.controls, (c: any) => {
        const cn = c.getName();
        let type = '';
        try { type = c.getControlType(); } catch { /* ignore */ }
        items.push({ kind: type === 'subgrid' ? 'grid' : 'control', name: cn, label: st.controls[cn] ?? (c.getLabel ? c.getLabel() : cn), parent: sn, controlType: type, attribute: c.getAttribute && c.getAttribute() ? c.getAttribute().getName() : null });
      });
    });
  });
  // header controls are not in sections
  await each(page.ui.controls, (c: any) => {
    const cn = c.getName();
    if (cn.startsWith('header_')) items.push({ kind: 'header', name: cn, label: st.controls[cn] ?? (c.getLabel ? c.getLabel() : cn), attribute: c.getAttribute && c.getAttribute() ? c.getAttribute().getName() : null });
  });
  return { entityName: page.data.entity.getEntityName(), items };
}

/**
 * GOD Mode (client-side, current form only, fully restorable):
 *  - showAll:   every control, tab and section visible (tabs expanded)
 *  - optional:  every attribute's required level set to "none"
 *  - enableAll: every control enabled (except columns the user cannot update
 *               because of field-level security — enabling them would only fail on save)
 * Original states are kept in window.__ppscGodMode and restored on disable.
 * Nothing is saved: Dataverse still enforces security and validation on save.
 */
export async function pageGodMode(enable: boolean, opts?: { showAll?: boolean; optional?: boolean; enableAll?: boolean }): Promise<any> {
  // Goes through a collection in short slices, so the page keeps answering on large forms.
  let slice = performance.now();
  const each = async (list: any, fn: (x: any) => unknown) => {
    const all: any[] = [];
    list.forEach((x: any) => all.push(x));
    for (const x of all) {
      if (performance.now() - slice >= 12) {
        await new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
        slice = performance.now();
      }
      await fn(x);
    }
  };
  const w = window as any;
  const Xrm = w.Xrm;
  const page = Xrm && Xrm.Page && Xrm.Page.ui && Xrm.Page.data ? Xrm.Page : null;
  if (!page) return { error: 'No model-driven form is open in this tab. Open a record form and try again.' };
  const o = { showAll: true, optional: true, enableAll: true, ...(opts || {}) };
  const st = w.__ppscGodMode || (w.__ppscGodMode = { enabled: false, controls: {}, tabs: {}, sections: {}, required: {}, opts: o });
  const counts = { shown: 0, tabs: 0, sections: 0, optional: 0, enabled: 0 };
  const restricted: string[] = [];
  const formType = (() => { try { return page.ui.getFormType(); } catch { return 2; } })();

  if (enable) {
    st.opts = o;
    await each(page.ui.controls, (c: any) => {
      try {
        const name = c.getName();
        if (!(name in st.controls)) st.controls[name] = { visible: c.getVisible ? c.getVisible() : undefined, disabled: c.getDisabled ? c.getDisabled() : undefined };
        if (o.showAll && c.setVisible && c.getVisible && !c.getVisible()) { c.setVisible(true); counts.shown++; }
        if (o.enableAll && c.setDisabled && c.getDisabled && c.getDisabled()) {
          const attr = c.getAttribute ? c.getAttribute() : null;
          const priv = attr && attr.getUserPrivilege ? attr.getUserPrivilege() : null;
          const allowed = !priv || (formType === 1 ? priv.canCreate !== false : priv.canUpdate !== false);
          if (allowed) { c.setDisabled(false); counts.enabled++; } else restricted.push(name);
        }
      } catch { /* control type without these APIs */ }
    });
    if (o.showAll) {
      await each(page.ui.tabs, async (t: any) => {
        try {
          const n = t.getName();
          if (!(n in st.tabs)) st.tabs[n] = { visible: t.getVisible(), state: t.getDisplayState ? t.getDisplayState() : undefined };
          if (!t.getVisible()) { t.setVisible(true); counts.tabs++; }
          if (t.setDisplayState && t.getDisplayState && t.getDisplayState() === 'collapsed') t.setDisplayState('expanded');
          await each(t.sections, async (s: any) => {
            try {
              const sn = `${n}|${s.getName()}`;
              if (!(sn in st.sections)) st.sections[sn] = s.getVisible();
              if (!s.getVisible()) { s.setVisible(true); counts.sections++; }
            } catch { /* ignore */ }
          });
        } catch { /* ignore */ }
      });
    }
    if (o.optional) {
      await each(page.data.entity.attributes, (a: any) => {
        try {
          const n = a.getName();
          const lvl = a.getRequiredLevel();
          if (!(n in st.required)) st.required[n] = lvl;
          if (lvl !== 'none') { a.setRequiredLevel('none'); counts.optional++; }
        } catch { /* ignore */ }
      });
    }
    st.enabled = true;
    return { enabled: true, counts, restricted };
  }

  // restore original states
  await each(page.ui.controls, (c: any) => {
    try {
      const prev = st.controls[c.getName()];
      if (!prev) return;
      if (prev.visible !== undefined && c.setVisible) c.setVisible(prev.visible);
      if (prev.disabled !== undefined && c.setDisabled) c.setDisabled(prev.disabled);
      counts.shown++;
    } catch { /* ignore */ }
  });
  await each(page.ui.tabs, async (t: any) => {
    try {
      const n = t.getName();
      const prev = st.tabs[n];
      if (prev) { t.setVisible(prev.visible); if (prev.state && t.setDisplayState) t.setDisplayState(prev.state); counts.tabs++; }
      await each(t.sections, async (s: any) => {
        try {
          const sn = `${n}|${s.getName()}`;
          if (sn in st.sections) { s.setVisible(st.sections[sn]); counts.sections++; }
        } catch { /* ignore */ }
      });
    } catch { /* ignore */ }
  });
  await each(page.data.entity.attributes, (a: any) => {
    try {
      const n = a.getName();
      if (n in st.required) { a.setRequiredLevel(st.required[n]); counts.optional++; }
    } catch { /* ignore */ }
  });
  w.__ppscGodMode = { enabled: false, controls: {}, tabs: {}, sections: {}, required: {}, opts: o };
  return { enabled: false, counts, restricted };
}

export function pageGodModeState(): any {
  const s = (window as any).__ppscGodMode;
  return { enabled: !!(s && s.enabled), opts: s ? s.opts : null };
}

/**
 * Quick toggles that only change what this browser tab shows: blur field values (demos, screenshots), outline unsaved
 * fields, collapse the form. State lives in window.__ppscTweaks. `cmd` is 'state' (read) or 'set'.
 * The answer also reports Logical Names and GOD Mode, so one call tells a surface everything that is on.
 */
export function pageTweaks(cmd: 'state' | 'set', name?: 'blur' | 'highlight' | 'collapse', on?: boolean): any {
  const w = window as any;
  const page = w.Xrm && w.Xrm.Page && w.Xrm.Page.data && w.Xrm.Page.data.entity ? w.Xrm.Page : null;
  const st = (w.__ppscTweaks = w.__ppscTweaks || { timer: null, collapse: null });
  const BLUR = 'ppsc-blur-style';
  const MARKS = 'ppsc-highlight-style';
  const formKey = () => { try { return `${page.data.entity.getEntityName()}|${page.data.entity.getId()}`; } catch { return ''; } };
  const style = (id: string, css: string) => {
    let el = document.getElementById(id);
    if (!el) { el = document.createElement('style'); el.id = id; (document.head || document.documentElement).appendChild(el); }
    if (el.textContent !== css) el.textContent = css;
  };
  const quote = (v: string) => `"${String(v).replace(/["\\]/g, '\\$&')}"`;
  let message = '';

  if (cmd === 'set' && name === 'blur') {
    if (on) {
      const value = 'input,textarea,select,button,[role="textbox"],[role="combobox"],[contenteditable="true"],[data-id*="selected_tag"]';
      style(BLUR, `[data-id*=".fieldControl"]:is(${value}),[data-id*=".fieldControl"] :is(${value}),[data-id*="fieldControl"] a,[data-id*="selected_tag"],`
        + '[data-id="header_title"],[id^="formHeaderTitle"],[role="gridcell"],[data-id*="timeline"] [role="listitem"],[data-id*="notescontrol"] [role="listitem"],'
        + '[data-id="form-body"] iframe,[data-id*="FieldSectionItemContainer"] iframe{filter:blur(7px)!important}');
    } else document.getElementById(BLUR)?.remove();
    // Survives a reload of this tab, so a demo does not show values again by surprise.
    try { if (on) sessionStorage.setItem('ppsc.blur', '1'); else sessionStorage.removeItem('ppsc.blur'); } catch { /* storage blocked */ }
  }

  if (cmd === 'set' && name === 'highlight') {
    clearTimeout(st.timer);
    st.timer = null;
    st.run = null;
    document.getElementById(MARKS)?.remove();
    if (on) {
      if (!page) message = 'Open a record form first.';
      else {
        const run = (st.run = {});
        // In short slices, and slow forms are checked less often: never more than about a twentieth of the page's time.
        const tick = async () => {
          const names: string[] = [];
          let busy = 0;
          if (!document.hidden) {
            const all: any[] = [];
            try { w.Xrm.Page.data.entity.attributes.forEach((a: any) => all.push(a)); } catch { /* the form is being replaced */ }
            let slice = performance.now();
            for (const a of all) {
              if (performance.now() - slice >= 12) {
                busy += performance.now() - slice;
                await new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
                if (st.run !== run) return;
                slice = performance.now();
              }
              try { if (a.getIsDirty()) a.controls.forEach((c: any) => names.push(c.getName())); } catch { /* no controls */ }
            }
            busy += performance.now() - slice;
            style(MARKS, names.length
              ? `${names.map((n) => `[data-id=${quote(n)}]`).join(',')}{outline:2px solid #d97706!important;outline-offset:-1px;background:rgba(245,158,11,.14)!important}`
              : '');
          }
          st.timer = setTimeout(() => void tick(), Math.max(1000, busy * 20));
        };
        st.timer = -1;
        void tick();
      }
    }
  }

  if (cmd === 'set' && name === 'collapse') {
    const ATTR = 'data-ppsc-collapsed';
    // Restore first, so switching on twice never records the collapsed state as the original.
    if (st.collapse) {
      document.querySelectorAll(`[${ATTR}]`).forEach((e) => e.removeAttribute(ATTR));
      if (page && st.collapse.key === formKey()) {
        page.ui.tabs.forEach((t: any) => { try { const p = st.collapse.tabs[t.getName()]; if (p) t.setDisplayState(p); } catch { /* tab without state */ } });
      }
      st.collapse = null;
    }
    if (on) {
      if (!page) message = 'Open a record form first.';
      else {
        const tabs: Record<string, string> = {};
        let count = 0;
        let sections = 0;
        page.ui.tabs.forEach((t: any) => {
          try {
            const before = t.getDisplayState();
            if (before !== 'expanded') return;
            t.setDisplayState('collapsed');
            if (t.getDisplayState() === 'collapsed') { tabs[t.getName()] = before; count++; }
          } catch { /* tab without state */ }
        });
        if (!count) {
          // Unified Interface shows one tab at a time and ignores 'collapsed': fold its sections to their headings instead.
          style('ppsc-collapse-style', `[${ATTR}]{display:none!important}`);
          page.ui.tabs.forEach((t: any) => t.sections.forEach((s: any) => {
            const el = document.querySelector(`section[data-id=${quote(s.getName())}],[data-id=${quote(s.getName())}][role="region"]`);
            const head = el && el.querySelector('h2,h3,h4,[role="heading"]');
            if (!el || !head) return;
            let box: Element = el;
            while (box.children.length === 1 && box.children[0] !== head) box = box.children[0];
            let hid = false;
            Array.from(box.children).forEach((c) => { if (!c.contains(head)) { c.setAttribute(ATTR, ''); hid = true; } });
            if (hid) sections++;
          }));
        }
        if (count || sections) st.collapse = { key: formKey(), tabs, count, sections };
        else message = 'This form has no tab or titled section that can be collapsed.';
      }
    }
  }

  const collapsed = !!(st.collapse && page && st.collapse.key === formKey());
  return {
    hasForm: !!page,
    blur: !!document.getElementById(BLUR),
    highlight: !!st.timer,
    collapse: collapsed,
    logicalNames: !!(w.__ppscLogicalNames && w.__ppscLogicalNames.enabled),
    godMode: !!(w.__ppscGodMode && w.__ppscGodMode.enabled),
    ...(collapsed ? { collapsedTabs: st.collapse.count, collapsedSections: st.collapse.sections } : {}),
    ...(message ? { error: message } : {}),
  };
}

/** What the rail shows: who is signed in and which fields are unsaved (names and labels only, never values). */
export async function pageRailState(): Promise<any> {
  // Goes through a collection in short slices, so the page keeps answering on large forms.
  let slice = performance.now();
  const each = async (list: any, fn: (x: any) => unknown) => {
    const all: any[] = [];
    list.forEach((x: any) => all.push(x));
    for (const x of all) {
      if (performance.now() - slice >= 12) {
        await new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
        slice = performance.now();
      }
      await fn(x);
    }
  };
  const w = window as any;
  const out: any = { hasForm: false, dirty: [] };
  const t0 = performance.now();
  try {
    const g = w.Xrm.Utility.getGlobalContext();
    out.userName = g.userSettings.userName;
    out.orgName = g.organizationSettings.uniqueName;
    out.version = g.getVersion && g.getVersion();
    const page = w.Xrm.Page;
    if (page && page.data && page.data.entity) {
      out.hasForm = true;
      out.entityName = page.data.entity.getEntityName();
      out.recordId = String(page.data.entity.getId() || '').replace(/[{}]/g, '').toLowerCase() || undefined;
      let clean = false;
      try { clean = page.data.entity.getIsDirty() === false; } catch { /* ask every field */ }
      if (!clean) await each(page.data.entity.attributes, (a: any) => {
        try {
          if (!a.getIsDirty()) return;
          const c = a.controls.get(0);
          out.dirty.push({ name: a.getName(), label: (c && c.getLabel()) || a.getName(), control: c ? c.getName() : undefined });
        } catch { /* attribute without controls */ }
      });
    }
  } catch { /* not a model-driven page */ }
  out.ms = Math.round(performance.now() - t0);
  return out;
}

/** Bring a field into view, focus it and flash it. With `reveal`, a hidden field and its section and tab are shown first (this tab only). */
export function pageJumpToField(controlName: string, reveal?: boolean): any {
  const page = (window as any).Xrm && (window as any).Xrm.Page;
  if (!page || !page.ui) return { ok: false, error: 'No model-driven form is open in this tab.' };
  let control: any = null;
  page.ui.controls.forEach((c: any) => { try { if (c.getName() === controlName) control = c; } catch { /* ignore */ } });
  if (!control) return { ok: false, error: 'The field is no longer on the form.' };
  const revealed: string[] = [];
  let section: any = null;
  let tab: any = null;
  try { section = control.getParent(); tab = section && section.getParent && section.getParent(); } catch { /* header control */ }
  if (reveal) {
    for (const [kind, x] of [['tab', tab], ['section', section], ['field', control]] as [string, any][]) {
      try { if (x && x.getVisible && !x.getVisible()) { x.setVisible(true); revealed.push(kind); } } catch { /* cannot be shown */ }
    }
  }
  try { if (tab && tab.setDisplayState && tab.getDisplayState() !== 'expanded') tab.setDisplayState('expanded'); } catch { /* one-tab form */ }
  const esc = String(controlName).replace(/["\\]/g, '\\$&');
  let tries = 0;
  const show = () => {
    const el = document.querySelector(`[data-id="${esc}"]`) as HTMLElement | null;
    // Unified Interface draws a tab only once it is opened, so the element can arrive a little later.
    if (!el) { if (tries++ < 12) setTimeout(show, 150); return; }
    const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
    try { if (control.setFocus) control.setFocus(); } catch { /* not focusable */ }
    const old = el.style.cssText;
    el.style.outline = '3px solid #0a84d8';
    el.style.outlineOffset = '2px';
    setTimeout(() => { el.style.cssText = old; }, 2200);
  };
  show();
  let visible = true;
  try { visible = control.getVisible() !== false && (!section || !section.getVisible || section.getVisible() !== false) && (!tab || !tab.getVisible || tab.getVisible() !== false); } catch { /* assume visible */ }
  return { ok: visible, revealed, ...(visible ? {} : { error: 'The field is hidden, so there is nothing to scroll to.' }) };
}
