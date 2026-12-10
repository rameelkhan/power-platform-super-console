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
        // Selected rows in sub-grids on the form (Client API getGrid().getSelectedRows()).
        const selected: any[] = [];
        page.ui.controls.forEach((c: any) => {
          try {
            if (c.getControlType && c.getControlType() === 'subgrid' && c.getGrid) {
              c.getGrid().getSelectedRows().forEach((row: any) => {
                const er = row.getData().getEntity();
                selected.push({ grid: c.getName(), entityName: er.getEntityName(), id: String(er.getId()).replace(/[{}]/g, '').toLowerCase(), name: er.getPrimaryAttributeValue && er.getPrimaryAttributeValue() });
              });
            }
          } catch { /* ignore */ }
        });
        out.selectedRecords = selected;
      }
    } catch { /* not on a form */ }
  } catch (e: any) {
    out.error = String(e && e.message ? e.message : e);
  }
  return out;
}

export function pageGetFormSnapshot(): any {
  const Xrm = (window as any).Xrm;
  if (!Xrm || !Xrm.Page || !Xrm.Page.data || !Xrm.Page.data.entity) {
    return { error: 'No model-driven form is open in this tab. Open a record form and try again.' };
  }
  const page = Xrm.Page;
  const safe = (fn: () => any, fallback: any = null) => { try { const v = fn(); return v === undefined ? fallback : v; } catch { return fallback; } };
  const attributes: any[] = [];
  page.data.entity.attributes.forEach((a: any) => {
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
  });
  const controls: any[] = [];
  page.ui.controls.forEach((c: any) => {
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
  });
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
      'Form notifications set via setFormNotification/setNotification are not readable through the Client API; PPSC cannot list them.',
      'Loaded form libraries are read from the form definition (systemform.formxml) through the Web API.',
    ],
  };
}

export function pageGetFormFields(): any {
  const Xrm = (window as any).Xrm;
  if (!Xrm || !Xrm.Page || !Xrm.Page.data || !Xrm.Page.data.entity) return { error: 'No model-driven form is open in this tab.' };
  const page = Xrm.Page;
  const safe = (fn: () => any, fallback: any = null) => { try { const v = fn(); return v === undefined ? fallback : v; } catch { return fallback; } };
  const fields: any[] = [];
  page.data.entity.attributes.forEach((a: any) => {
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
  });
  return {
    entityName: page.data.entity.getEntityName(),
    recordId: String(page.data.entity.getId() || '').replace(/[{}]/g, '').toLowerCase() || null,
    formType: safe(() => page.ui.getFormType()),
    fields,
  };
}

export function pageSetFieldValues(values: { name: string; type: string; value: any }[]): any {
  const Xrm = (window as any).Xrm;
  if (!Xrm || !Xrm.Page || !Xrm.Page.data) return { error: 'No model-driven form is open in this tab.' };
  const results: any[] = [];
  for (const v of values) {
    try {
      const a = Xrm.Page.getAttribute(v.name);
      if (!a) { results.push({ name: v.name, ok: false, error: 'Attribute not on form' }); continue; }
      const priv = a.getUserPrivilege ? a.getUserPrivilege() : null;
      if (priv && priv.canUpdate === false && priv.canCreate === false) { results.push({ name: v.name, ok: false, error: 'Field-level security: no update privilege' }); continue; }
      let value = v.value;
      if (v.type === 'datetime' && typeof value === 'string') value = new Date(value);
      a.setValue(value);
      try { a.fireOnChange(); } catch { /* ignore */ }
      results.push({ name: v.name, ok: true });
    } catch (e: any) {
      results.push({ name: v.name, ok: false, error: String(e && e.message ? e.message : e) });
    }
  }
  return { results };
}

export function pageClearFields(names: string[]): any {
  const Xrm = (window as any).Xrm;
  if (!Xrm || !Xrm.Page || !Xrm.Page.data) return { error: 'No model-driven form is open in this tab.' };
  const results: any[] = [];
  for (const n of names) {
    try {
      const a = Xrm.Page.getAttribute(n);
      if (!a) { results.push({ name: n, ok: false, error: 'Attribute not on form' }); continue; }
      a.setValue(null);
      try { a.fireOnChange(); } catch { /* ignore */ }
      results.push({ name: n, ok: true });
    } catch (e: any) {
      results.push({ name: n, ok: false, error: String(e && e.message ? e.message : e) });
    }
  }
  return { results };
}

/**
 * Temporary logical-name display mode. Uses control/tab/section setLabel (a
 * view-only Client API change that is never saved to the form definition) and
 * annotates grid column headers in the DOM. Original labels are kept in
 * window.__ppscLogicalNames and restored on disable or page reload.
 */
export function pageToggleLogicalNames(enable: boolean): any {
  const w = window as any;
  const Xrm = w.Xrm;
  const state = w.__ppscLogicalNames || (w.__ppscLogicalNames = { enabled: false, controls: {}, tabs: {}, sections: {}, headers: [] });
  const counts = { controls: 0, tabs: 0, sections: 0, gridColumns: 0 };
  const STYLE_ID = 'ppsc-logical-style';
  const page = Xrm && Xrm.Page && Xrm.Page.ui ? Xrm.Page : null;

  if (enable) {
    if (page) {
      page.ui.controls.forEach((c: any) => {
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
      page.ui.tabs.forEach((t: any) => {
        try {
          const n = t.getName();
          if (!(n in state.tabs)) state.tabs[n] = t.getLabel();
          t.setLabel(`${state.tabs[n]} ⟨${n}⟩`);
          counts.tabs++;
          t.sections.forEach((s: any) => {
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
      page.ui.controls.forEach((c: any) => {
        try {
          const name = c.getName();
          if (name in state.controls && c.setLabel) { c.setLabel(state.controls[name]); counts.controls++; }
        } catch { /* ignore */ }
      });
      page.ui.tabs.forEach((t: any) => {
        try {
          const n = t.getName();
          if (n in state.tabs) { t.setLabel(state.tabs[n]); counts.tabs++; }
          t.sections.forEach((s: any) => {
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
export function pageGetFormStructure(): any {
  const Xrm = (window as any).Xrm;
  if (!Xrm || !Xrm.Page || !Xrm.Page.ui) return { error: 'No model-driven form is open in this tab.' };
  const page = Xrm.Page;
  const st = (window as any).__ppscLogicalNames || { controls: {}, tabs: {}, sections: {} };
  const items: any[] = [];
  page.ui.tabs.forEach((t: any) => {
    const tn = t.getName();
    items.push({ kind: 'tab', name: tn, label: st.tabs[tn] ?? t.getLabel() });
    t.sections.forEach((s: any) => {
      const sn = s.getName();
      items.push({ kind: 'section', name: sn, label: st.sections[sn]?.label ?? s.getLabel(), parent: tn });
      s.controls.forEach((c: any) => {
        const cn = c.getName();
        let type = '';
        try { type = c.getControlType(); } catch { /* ignore */ }
        items.push({ kind: type === 'subgrid' ? 'grid' : 'control', name: cn, label: st.controls[cn] ?? (c.getLabel ? c.getLabel() : cn), parent: sn, controlType: type, attribute: c.getAttribute && c.getAttribute() ? c.getAttribute().getName() : null });
      });
    });
  });
  // header controls are not in sections
  page.ui.controls.forEach((c: any) => {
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
export function pageGodMode(enable: boolean, opts?: { showAll?: boolean; optional?: boolean; enableAll?: boolean }): any {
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
    page.ui.controls.forEach((c: any) => {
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
      page.ui.tabs.forEach((t: any) => {
        try {
          const n = t.getName();
          if (!(n in st.tabs)) st.tabs[n] = { visible: t.getVisible(), state: t.getDisplayState ? t.getDisplayState() : undefined };
          if (!t.getVisible()) { t.setVisible(true); counts.tabs++; }
          if (t.setDisplayState && t.getDisplayState && t.getDisplayState() === 'collapsed') t.setDisplayState('expanded');
          t.sections.forEach((s: any) => {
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
      page.data.entity.attributes.forEach((a: any) => {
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
  page.ui.controls.forEach((c: any) => {
    try {
      const prev = st.controls[c.getName()];
      if (!prev) return;
      if (prev.visible !== undefined && c.setVisible) c.setVisible(prev.visible);
      if (prev.disabled !== undefined && c.setDisabled) c.setDisabled(prev.disabled);
      counts.shown++;
    } catch { /* ignore */ }
  });
  page.ui.tabs.forEach((t: any) => {
    try {
      const n = t.getName();
      const prev = st.tabs[n];
      if (prev) { t.setVisible(prev.visible); if (prev.state && t.setDisplayState) t.setDisplayState(prev.state); counts.tabs++; }
      t.sections.forEach((s: any) => {
        try {
          const sn = `${n}|${s.getName()}`;
          if (sn in st.sections) { s.setVisible(st.sections[sn]); counts.sections++; }
        } catch { /* ignore */ }
      });
    } catch { /* ignore */ }
  });
  page.data.entity.attributes.forEach((a: any) => {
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
