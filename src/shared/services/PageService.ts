import { sendBackground } from '../dataverse/transport';
import type { CrmPageContext } from '../types/environment';
import type { PageOperation } from '../types/messages';

/**
 * Bridge to the live CRM page. Operations run in the page's MAIN world (where
 * Xrm lives) via chrome.scripting, and only use the documented Client API
 * (formContext / Xrm.Utility / Xrm.Page). Nothing here bypasses security —
 * values set on a form are validated by Dataverse when the user saves.
 */
export const PageService = {
  context(tabId?: number): Promise<CrmPageContext> {
    return sendBackground<CrmPageContext>({ type: 'page.context', tabId });
  },

  exec<T>(op: PageOperation, args: unknown[] = [], target: { tabId?: number; envUrl?: string } = {}): Promise<T> {
    return sendBackground<T>({ type: 'page.exec', op, args, tabId: target.tabId, envUrl: target.envUrl });
  },
};
