# Permissions, security and safety

## Principles
- PPSC uses the authenticated user's permissions. It never bypasses role-based security, field-level security, business rules or server validation.
- Every Dataverse request goes through one `DataverseClient`. Unsupported operations fail with an explanation instead of a workaround.
- Destructive operations are never automatic. Deletes, publishes, uploads, clones, translation saves, audit deletion and env-var writes all need confirmation. In **Production** a typed confirmation is required.
- **Read-only mode** (global, or per environment) blocks POST/PATCH/PUT/DELETE before they leave the browser.
- A prominent banner shows Production environments, read-only mode and active impersonation.
- The local operation log keeps method, redacted path, status, duration and identity, never request or response bodies. Record Inspector history keeps attribute names and execution flags, not values.

## Impersonation (CallerObjectId)
- Required privilege: **prvActOnBehalfOfAnotherUser** ("Act on Behalf of Another User", included in the **Delegate** role) on the authenticated user.
- Header: `CallerObjectId: <target Entra object id>` (preferred). `MSCRMCallerID: <systemuserid>` is available only when you enable the legacy option in Settings.
- Activation is confirmed by calling WhoAmI with the header. The context is stored only if Dataverse returns the target's UserId.
- Applied centrally to eligible requests of the **same environment's** `/api/data/vX.Y/` path only. Not sent to `login.microsoftonline.com`, navigation, web resources or other orgs. The `$metadata` document is treated as not applicable.
- Any request can opt out with "Send as authenticated user" (Playground checkbox / `identity: 'authenticated'`). User discovery always runs as the authenticated user.
- Session-only by default. It is never auto-activated, history is kept locally, and **Stop Impersonation** is available in both UIs.
- It does not change who is signed in. With **Also impersonate the CRM page** on (the default), a `declarativeNetRequest` session rule adds the header to every `/api/` request to that environment, including the CRM page's own requests, until you stop. With it off, only PPSC's requests are affected.
- **Flow Connection Reference Switcher** with *Who saves the flows? The owner of each flow* sends the header only with the request that saves a flow and the test requests before it. It needs no activation, installs no rule and does not affect the CRM page. Nothing is saved unless Dataverse ran the test as the owner.

## Business-logic suppression (Record Workbench, SQL Query, Create / Update from JSON, Data Migrator)
- `MSCRM.BypassBusinessLogicExecution: CustomSync | CustomAsync | CustomSync,CustomAsync` requires **prvBypassCustomBusinessLogic**. This is a different privilege from Delegate. It suppresses custom plug-ins and workflows only; Microsoft system logic still runs.
- `MSCRM.SuppressCallbackRegistrationExpanderJob: true` stops Power Automate (Dataverse trigger) callbacks from being queued for that update. It is independent of the options above, and PPSC does not assume a privilege for it. The server's response decides.
- Options are **off by default**, scoped to one operation, frozen per request, and never persisted or inherited. They apply only to writes: create (POST), update (PATCH) and delete. The Record Workbench requires an explicit acknowledgement; SQL Query shows a warning and requires a typed confirmation. In Production the production confirmation applies.
- If a suppressed request fails, PPSC never falls back silently. The user can explicitly reopen the preview with suppression disabled.

## Chrome permissions and why
| Permission | Use |
|---|---|
| storage | Settings, environments, collections; session storage for impersonation and tokens |
| scripting | Tab-proxy fetch (ISOLATED world) and Client API functions (MAIN world) |
| tabs, activeTab | Find CRM tabs for an environment, open records and lists, focus the console |
| sidePanel | Shows PPSC in the browser's side panel, opened by the toolbar button, the rail, the right-click menu or a shortcut |
| contextMenus | "Copy record ID / logical name / URL", "Toggle logical names" on CRM pages |
| clipboardWrite | Copy buttons |
| identity | Optional Entra PKCE sign-in |
| declarativeNetRequestWithHostAccess | Impersonation only: session rule that sets the caller header on one environment's `/api/` requests |
| browsingData | Clear Cookies & Cache: removes site data for selected Dataverse origins only (and the global HTTP cache only on explicit request) |
| Host: Dynamics domains | Content script + requests to orgs |
| Host: login.microsoftonline.com | Token exchange for Entra sign-in only |
| Optional host: `https://*/*` | Not granted at installation. Table Icon Manager, *From URL*: when a site blocks the download, the browser asks for access to that one site after a click; PPSC removes the access after the download |

## The rail
The content script draws the rail in a closed shadow root on Dynamics 365 pages. While it is visible it asks the page (Client API) for the signed-in user, organization name and version, table and record ID, and the **names and labels** of unsaved fields. It never reads field values, sends nothing to a server and stores nothing except its own settings. Switched off or hidden, it reads nothing.

Command Bar Inspector reads the button names on the command bar, and the values of only those columns that the buttons' own value rules compare. They stay in the tool.

## GOD Mode
GOD Mode only uses the documented Client API (`setVisible`, `setDisabled`, `setRequiredLevel`) on the form in your browser. It is temporary and restorable, and is never saved to the form definition. It does not bypass Dataverse security: columns without update privilege (field-level security) are left read-only, and the server still applies security roles, field security, business rules, plug-ins and validation when the record is saved.

## Sandboxed JavaScript preview
Edited code runs only when you click **Run preview**, in a manifest `sandbox` page with an opaque origin: no chrome APIs, no cookies, no CRM access, a mocked `Xrm`, and `fetch`/`XMLHttpRequest` shadowed. Saving and publishing are separate, confirmed actions.


**Temporary connections (connection strings)**: use the existing `https://login.microsoftonline.com/*` host permission from the service worker (client-credentials, password and device-code grants) and an unauthenticated request to the org's own `/api/data/` URL to discover the tenant. No cookies are sent (`credentials: omit`). Tokens and secrets are kept in `chrome.storage.session` only.
