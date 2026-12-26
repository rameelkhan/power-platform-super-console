# Architecture

## Components

```
 ┌──────────────┐   ┌──────────────────────┐
 │ Popup (React)│   │ Full console (React) │   ← same features, components, services, store
 └──────┬───────┘   └──────────┬───────────┘
        │  Zustand store ⇄ chrome.storage (single source of truth, onChanged sync)
        │  DataverseClient (impersonation, suppression headers, read-only, retry, log)
        ▼                       ▼
 chrome.runtime.sendMessage ({ type: 'dv.fetch' | 'page.exec' | 'page.context' | … })
        │
 ┌──────▼──────────────────────────────────────────────────────────────┐
 │ Background service worker (stateless, MV3)                           │
 │  transport: Entra token → content script → injected proxy → direct  │
 │  page ops: chrome.scripting MAIN world → Xrm Client API              │
 │  commands, context menus, badge, console tab management             │
 └──────┬──────────────────────────────┬───────────────────────────────┘
        │ executeScript(proxyFetch)     │ executeScript(pageFunctions)
 ┌──────▼───────────┐          ┌───────▼───────────┐   ┌─────────────────┐
 │ CRM tab ISOLATED │          │ CRM tab MAIN world│   │ Content script  │
 │ fetch same-origin│          │ Xrm / formContext │   │ detect, toasts, │
 │ + session cookies│          └───────────────────┘   │ clipboard       │
 └──────────────────┘                                   └─────────────────┘
```

| Layer | Location | Responsibility |
|---|---|---|
| Service worker | `src/background` | Routes messages; executes HTTP via the tab proxy or fallbacks; runs page functions; shortcuts; menus; badge. Holds no durable state, so suspension or a browser restart is safe. |
| Content script | `src/content` | Reports CRM URLs (badge / detection), shows toasts, performs clipboard writes for keyboard commands. |
| Injected functions | `src/injected/pageFunctions.ts` | Self-contained Client API functions: context, Form Inspector snapshot, GOD Mode toggle, form fields, set/clear values, logical-name toggle, form structure. |
| Shared services | `src/shared/services` | Domain logic; each takes a `DataverseClient`. |
| Dataverse client | `src/shared/dataverse` | The only path to Dataverse. |
| Storage | `src/shared/storage` | Typed wrapper over `chrome.storage.local` / `.session`. |
| UI | `src/ui`, `src/apps` | Shared components, feature modules, shell, store. |

## Why the tab proxy
Requests are executed with `chrome.scripting.executeScript({ world: 'ISOLATED' })` inside an open, signed-in tab of the same org. Content-script `fetch` is same-origin with the page, so Dataverse authorises it with the user's existing session cookies, under the user's own security roles, field security and validation. Page scripts cannot see that world. Fallbacks:
- **Entra PKCE** (optional, per environment): a bearer token held only in the service worker.
- **Direct** fetch from the worker with `credentials: 'include'` when no tab is open. This may fail under browser cookie policy, and the UI then explains that a tab is needed.

## DataverseClient pipeline (per request)
1. Resolve the URL against `https://<org>/api/data/<version>/`; refuse other origins.
2. Read-only check (global setting or per environment) for writes.
3. Build a **fresh** header object: OData defaults + caller headers + `buildExecutionHeaders(method, execution)` (suppression; POST, PATCH and DELETE only).
4. `applyImpersonation()`: add `CallerObjectId` (or legacy `MSCRMCallerID`) only for this environment's Web API and only if a verified context exists; `identity: 'authenticated'` strips it; strip on non-API URLs.
5. Send with timeout and cancellation (AbortSignal → `dv.abort` → controller inside the tab).
6. Retry: 429 (Retry-After) for any method; 502/503/504 for GET/DELETE; timeouts and network errors for GET. Never with changed settings.
7. Normalise errors (`DataverseError` with status, code, hint) and log locally: method, redacted path, status, identity, no bodies.

## Shared state and synchronisation
- `chrome.storage.local`: environments, active environment, settings, collections, history, templates, drafts, snapshots, operation and update logs, last impersonation target.
- `chrome.storage.session` (memory only, trusted contexts): **active impersonation contexts**, secret collection variables, Entra tokens.
- Every surface subscribes to `chrome.storage.onChanged`. Activating impersonation in the popup updates the console's banner immediately, and vice versa. The toolbar badge shows `IMP` while impersonating.
- `DataverseClient` reads the impersonation context from storage **at request time**, so all clients in all surfaces apply the same context.

## Impersonation lifecycle
`UserService.search` (as the authenticated user) → select target → `ImpersonationService.activate`: validate target → WhoAmI with the candidate header → **store only if the returned UserId equals the target** → history. `deactivate` clears it for that environment. Impersonation is never activated automatically; "remember target" only pre-selects a user.

## Record Inspector (Module 14) pipeline
`AttributeMetadataResolver` (metadata + typed casts + choices + N:1 relationships) → `EditorAttribute[]` (editor kind, editability and reason) → `RecordEditorService.load` (full record, ETag, entity sets) → immutable change set (`setProposed`, `resetAttribute`, `validateChangeSet`) → `buildUpdatePayload` (nav-property `@odata.bind`, multi-select strings, date behaviours, image base64, file uploads separate) → `UpdatePreviewDialog` with fresh `AdvancedUpdateOptions` → `DataverseUpdateExecutionService.execute` → `DataverseClient.updateRecord` (frozen options) → result, local history, reload from server.

## Rail and side panel
`src/content/rail.ts` is plain DOM in the content script; it talks to the worker with `rail.state`, `rail.open` and `page.exec`, which for a content script always acts on the sender's own tab. `sidepanel.html` renders `PopupApp docked` with the store surface `panel`, which has its own active environment. `chrome.sidePanel.open()` must run inside the user's click, so the worker opens the panel first and passes the tool through `ppsc.panelRequest` (session storage, window id, 15 s lifetime). `usePageFollow` tracks the active tab. The toolbar button's behaviour is set by `applyLaunchMode` in the worker.

## Reading a form without freezing it
The Client API is slow on large forms and runs on the page's only thread. Rules for functions in `pageFunctions.ts` that go through a whole form:
- Work in slices of about 12 ms (`breathe`), stop after 15 s and return `partial`.
- Ask only for what the tool shows. Find on Form uses `getFormMap` (no values, choices or texts); Record Workbench in the panel does not touch the form.
- The worker checks that the page answers before it starts a heavy read, shares one run between callers (`SHARED_READS`) and **never repeats** a read that timed out: the first one may still be running.
- Closing the side panel ends its `ppsc-panel` port, which stops reads in progress (`__ppscStopReads`).
- Functions that change the form (GOD Mode, Logical Names, fill and clear) also work in slices, but always run to the end; the worker runs them one after the other per tab (`FORM_WRITES`).
- Long lists on PPSC's own pages use `DataTable` or `Capped`, never a plain `map` over records or metadata.
- `useActiveEnv` and `useClient` keep their object while nothing relevant changed, so a context refresh does not restart tools.

## Popup vs console
One codebase: features render with `compact` in the popup (inline panels) and full layout in the console (workspace tabs that stay mounted so unsaved work survives tab switches). The popup's "Open Full Console" / "Console" buttons hand over the current tool and record.
