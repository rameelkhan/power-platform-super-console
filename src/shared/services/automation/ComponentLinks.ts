import { normalizeOrigin } from '../../utils/url';
import { normalizeGuid } from '../../utils/guid';

/**
 * Where a component can be opened. Pure: builds URLs only, never calls out.
 *
 *  - crm     the record in the model-driven app of the environment (always available)
 *  - classic the legacy editor inside the environment (workflows, business rules, actions, form editor)
 *  - maker   make.powerapps.com
 *  - flow    make.powerautomate.com
 *  - admin   Power Platform admin center
 *
 * Maker / flow / admin links need the Power Platform environment GUID, which is not the Dataverse organization id.
 * When it is unknown those links are simply not offered.
 */

export type LinkTarget = 'crm' | 'classic' | 'maker' | 'flow' | 'admin' | 'editor';

export interface ComponentLink {
  target: LinkTarget;
  label: string;
  url: string;
  /** Opens a tool inside this extension instead of a URL (target 'editor'). */
  tool?: { id: string; params: Record<string, string> };
}

export interface LinkContext {
  /** Environment origin, e.g. https://contoso.crm.dynamics.com */
  origin: string;
  /** Power Platform environment GUID (make.powerapps.com/environments/<id>). */
  envId?: string;
  appId?: string;
}

export type ComponentKind = 'table' | 'step' | 'plugintype' | 'assembly' | 'process' | 'flow' | 'form' | 'handler' | 'webresource' | 'customapi' | 'relationship' | 'column' | 'view' | 'chart' | 'image' | 'component';

export interface ComponentRef {
  kind: ComponentKind;
  /** Primary id of the component (form id for handlers, step id for steps…). */
  id?: string;
  /** Web resource / library name (JavaScript opens in the JS editor by name). */
  name?: string;
  /** Table the component belongs to / is the table itself. */
  entity?: string;
  /** Workflow category code (0 workflow, 2 business rule, 3 action, 4 BPF, 5 cloud flow…). */
  category?: number;
  /** Form type (2 main, 7 quick create, 6 quick view, 11 card). */
  formType?: number;
}

/** The "Default Solution": always exists, so maker URLs that need a solution id can use it. */
export const DEFAULT_SOLUTION_ID = 'fd140aaf-4df4-11dd-bd17-0019b9312238';

const FORM_TYPES: Record<number, string> = { 2: 'main', 6: 'quickView', 7: 'quick', 11: 'card' };

function crmRecord(ctx: LinkContext, etn: string, id: string): string {
  const q = new URLSearchParams();
  if (ctx.appId) q.set('appid', ctx.appId);
  q.set('pagetype', 'entityrecord');
  q.set('etn', etn);
  q.set('id', id);
  return `${normalizeOrigin(ctx.origin)}/main.aspx?${q.toString()}`;
}

const makerBase = (ctx: LinkContext) => (ctx.envId ? `https://make.powerapps.com/environments/${ctx.envId}` : undefined);
const flowBase = (ctx: LinkContext) => (ctx.envId ? `https://make.powerautomate.com/environments/${ctx.envId}` : undefined);

/** Classic form editor inside the environment (works without the Power Platform environment id). */
export function classicFormEditorUrl(ctx: LinkContext, entity: string, formId: string, formType = 2): string {
  const type = FORM_TYPES[formType] ?? 'main';
  const extra = `formtype=${type}&formId={${formId}}&solutionId={${DEFAULT_SOLUTION_ID}}`;
  return `${normalizeOrigin(ctx.origin)}/main.aspx?pagetype=formeditor&etn=${encodeURIComponent(entity)}&extraqs=${encodeURIComponent(extra)}`;
}

/** Environment-level entry points (shown once above the lists). */
export function environmentLinks(ctx: LinkContext): ComponentLink[] {
  const out: ComponentLink[] = [{ target: 'crm', label: 'Environment', url: `${normalizeOrigin(ctx.origin)}/` }];
  if (ctx.envId) {
    out.push(
      { target: 'maker', label: 'Solutions (Maker)', url: `https://make.powerapps.com/environments/${ctx.envId}/solutions` },
      { target: 'flow', label: 'Flows (Power Automate)', url: `https://make.powerautomate.com/environments/${ctx.envId}/flows` },
      { target: 'admin', label: 'Admin center', url: `https://admin.powerplatform.microsoft.com/environments/${ctx.envId}/hub` },
    );
  }
  return out;
}

export function componentLinks(ctx: LinkContext, c: ComponentRef): ComponentLink[] {
  const out: ComponentLink[] = [];
  const id = normalizeGuid(c.id);
  const maker = makerBase(ctx);
  const flow = flowBase(ctx);
  const origin = normalizeOrigin(ctx.origin);
  const tableLink = (label: string) => {
    if (maker && c.entity) out.push({ target: 'maker', label, url: `${maker}/entities/entity/${encodeURIComponent(c.entity)}` });
  };

  switch (c.kind) {
    case 'table':
      if (c.entity) {
        out.push({ target: 'crm', label: 'Table list', url: `${origin}/main.aspx?pagetype=entitylist&etn=${encodeURIComponent(c.entity)}` });
        tableLink('Table in make.powerapps.com');
      }
      break;
    case 'step':
      if (id) out.push({ target: 'crm', label: 'Step', url: crmRecord(ctx, 'sdkmessageprocessingstep', id) });
      break;
    case 'plugintype':
      if (id) out.push({ target: 'crm', label: 'Plug-in type', url: crmRecord(ctx, 'plugintype', id) });
      break;
    case 'assembly':
      if (id) out.push({ target: 'crm', label: 'Assembly', url: crmRecord(ctx, 'pluginassembly', id) });
      break;
    case 'flow':
      // Cloud flows live in Power Automate only.
      if (id && flow) {
        out.push({ target: 'flow', label: 'Power Automate', url: `${flow}/flows/${id}/details` });
        out.push({ target: 'flow', label: 'Run history', url: `${flow}/flows/${id}/runs` });
      }
      break;
    case 'process':
      if (id) {
        if (c.category === 5) {
          // Modern cloud flow: Power Automate only.
          if (flow) out.push({ target: 'flow', label: 'Power Automate', url: `${flow}/flows/${id}/details` });
        } else if (c.category !== undefined && [0, 2, 3].includes(c.category)) {
          // Workflow / business rule / action: the classic (Xamarin-era) designer hosted on the environment URL.
          out.push({ target: 'classic', label: 'Classic editor', url: `${origin}/sfa/workflow/edit.aspx?id=%7B${id}%7D` });
        } else {
          // BPF, desktop flow, etc.: the display window (record form) on the environment URL.
          out.push({ target: 'crm', label: 'Process', url: crmRecord(ctx, 'workflow', id) });
        }
      }
      break;
    case 'handler':
      // JavaScript: only the JS editor.
      if (c.name) out.push({ target: 'editor', label: 'JS editor', url: '', tool: { id: 'javascript', params: { name: c.name } } });
      break;
    case 'form':
      if (id) {
        out.push({ target: 'crm', label: 'Form', url: crmRecord(ctx, 'systemform', id) });
        if (c.entity) out.push({ target: 'classic', label: 'Form editor', url: classicFormEditorUrl(ctx, c.entity, id, c.formType) });
      }
      tableLink('Table in make.powerapps.com');
      break;
    case 'webresource':
      if (c.name) out.push({ target: 'editor', label: 'JS editor', url: '', tool: { id: 'javascript', params: { name: c.name } } });
      break;
    case 'customapi':
      if (id) out.push({ target: 'crm', label: 'Custom API', url: crmRecord(ctx, 'customapi', id) });
      if (maker) out.push({ target: 'maker', label: 'Solutions (Maker)', url: `${maker}/solutions` });
      break;
    case 'relationship':
    case 'column':
    case 'view':
    case 'chart':
      tableLink('Table in make.powerapps.com');
      break;
    default:
  }
  return out;
}

export const TARGET_LABEL: Record<LinkTarget, string> = {
  crm: 'CRM', classic: 'Classic', maker: 'Maker', flow: 'Power Automate', admin: 'Admin center', editor: 'JS editor',
};
