# Feature documentation

Every tool is available in the full console (sidebar, Ctrl+K). Tools marked ⚡ also have a compact panel in the popup.

## Environment & identity
**Environments**: automatic detection from CRM tabs (org URL, org id/unique name, version, user, app, entity/record, form). Manual add/edit/remove, type (DEV/TEST/UAT/PROD/OTHER) with customisable colour, Web API version, per-environment read-only, and authentication strategy. The toolbar badge shows the type.

**Impersonation Manager ⚡**: user search by name, email, domain, SystemUser ID or Entra object ID, with active/disabled/all filters and paging. Shows full name, email, domain, both IDs, business unit, access mode, roles and teams. The authenticated identity and the impersonated identity are shown separately. Activation is verified by WhoAmI, with a FetchXML eq-userid query as a fallback (WhoAmI can report the signed-in user on browser-session requests). Header mode is CallerObjectId by default, with legacy MSCRMCallerID opt-in. "Also impersonate the CRM page" is on by default: a declarativeNetRequest session rule sets the header on every /api/ request to the org, so the CRM page also runs as the user, and CRM tabs are reloaded on start and stop. Turn it off to impersonate PPSC requests only. Also: session-only/persisted mode, remembered target (pre-select only), switch, Stop, local history, and detailed failures with troubleshooting.

## Record & form
**Copy ID ⚡**: record, table, table metadata id, object type code, record URL, user, business unit, organization, user Entra id, app, form, and selected sub-grid rows.

**Open Record by ID ⚡**: table picker with GUID validation, optional existence check (clear error if missing or not visible), opens in the current app (new tab or the current CRM tab).

**Open List ⚡**: search tables by display or logical name; open the default view or a specific public/system view.

**All Attributes – Record Inspector & Editor ⚡**: see [RECORD_INSPECTOR_IMPACT.md](RECORD_INSPECTOR_IMPACT.md). Retrieves all readable columns, not just form fields. Lookup and choice columns show the stored value (GUID or option number) with the label underneath. Derived columns that the Web API does not return (e.g. `createdbyname`, `industrycodename`, `owneridtype`) are filled from the parent column's annotations and marked as derived (the *On form* badge shows which ones are on the open form). Shows display/logical name, type, formatted and raw value, lookup entity and GUID, editability with reason, required level, secured and modified flags. Filters: all, editable, read-only, empty, modified, required, data type; search. Modes: view (individual edit dialog), inline edit, edit all. The change set supports reset per attribute, reset all, discard and modified-only. Validation comes from metadata. One PATCH carries all changes. The preview shows environment, record, identity, original vs proposed values and the execution configuration. Advanced Update Execution Options cover CustomSync, CustomAsync, Power Automate suppression and If-Match concurrency. After an update you get the result panel and history, and the record is reloaded from the server. Export to JSON and CSV.

**Form Inspector ⚡** (formerly "GOD Mode"): read-only inspection of entity/record/form, attributes (type, value, required, submit mode, dirty, R/C/U privilege), controls (visible, disabled, tab/section), tabs and sections, business process flow, form libraries and event handlers (from formxml), metadata and all relationship types, roles and privileges (RetrieveUserPrivileges), available Client APIs, and raw JSON with copy.

**GOD Mode ⚡**: for the form open in the CRM tab: *show all fields* (hidden fields, tabs and sections, collapsed tabs expanded), *make all fields optional* (required level → none) and *enable all fields*. Each option can be switched separately. Columns the user cannot update because of field-level security stay read-only and are listed. Uses the Client API only and is never saved; **Restore form** (or reloading) brings back the original state. Dataverse still enforces security, server-side rules, plug-ins and validation on save. Also available as a keyboard command (assign a key) and the right-click menu.

**Logical Name Display Mode ⚡**: temporarily shows ⟨logicalname⟩ on fields, header fields, tabs, sections and sub-grid labels using `setLabel`, plus badges on Power Apps grid column headers. Turning it off, or reloading the page, restores the original labels. The form definition is never modified.

**Form Data Filler ⚡** (opens inline in the popup): detects form fields (type, format, limits, options, lookup targets, privileges) and generates realistic data with a preview. Fills all or selected fields, clears selected ones, and supports saveable templates. Lookup values use real accessible records. Values are only set on the form; you save the record yourself. Also generates **PDF/TXT dummy files** (custom name and content), downloads them, or uploads them **in bulk to several file columns at once**: select the columns, optionally add each column name to the file name, confirm once. Uploads run one per column with a size check per column, and results are shown per column (a failure or oversize column does not affect the others).

**Create / Update Record ⚡**: create a record in any table, or update an existing one (the current record or any table + GUID), with the same metadata-driven editors as the Record Inspector. In create mode, editability follows IsValidForCreate. Required fields are listed first, and empty required fields are flagged. Only changed fields are sent. Shows a confirmation with a value preview (type the environment name in production), the new record id with copy, Open in CRM, and Edit this record.

**Record Cloner ⚡**: field selection. Primary keys, system-managed, derived, non-createable and file/image columns are excluded with the reason shown. Lookups are re-bound through navigation properties, values can be overridden, and selected 1:N child relationships can be cloned. Shows a payload preview, confirmation, the new id and a link to the record.

## Metadata
**Logical Name Explorer ⚡**: tables, columns, relationships (N:1/1:N/N:N with navigation properties), choices, forms, web resources, and the current form's tabs/sections/grids/controls/header. Toggle between display and logical names; copy buttons and tooltips. A right-click context menu on CRM pages copies the record ID, table logical name and record URL.

**Option Set Explorer ⚡**: global choices plus all choice columns of a table (picklist, multi-select, state, status, boolean; local or global-bound). The table view shows every choice column as its own Label / Value (/ State / Description) table, defaults to the table open in the CRM tab, and can be filtered by name, column, label or value. Copy (per table) and Copy all put an HTML table and tab-separated text on the clipboard, so the tables paste cleanly into Excel, Word, Outlook and Teams. Also: labels in every provisioned language, colours, associated table/column, CSV export.

**Translation Manager**: covers table display/plural/description, column display name and description, choice options (local, global, state, status), and form tab/section/field/header labels for selected forms. Detects the base and provisioned languages, compares two languages, filters to missing translations, edits inline, and bulk pre-fills from the base language. Exports and imports CSV with validation (unknown rows, non-editable items, empty base language, unprovisioned languages). Changes are previewed as a diff, then saved with the right API per type and published. Grid column labels are explained as non-editable.

**Polymorphic Lookup Manager**: for a chosen table, lists its Lookup, Customer and Owner columns with the tables each one references (relationship, navigation property, delete behaviour). For custom, unmanaged lookups you can:
- **Add a table**: the picker offers only valid targets, suggests a relationship schema name, and creates it with `RelationshipDefinitions` + `Lookup.SchemaName`.
- **Remove a table**: deletes the relationship; the last table and managed relationships are protected.
- **Edit** the display name, description and required level (full-definition PUT, merge labels).
- **Delete the column**, with typed confirmation.
- **Create a multi-table lookup** with `CreatePolymorphicLookupAttribute`, with a per-table relationship name and delete behaviour.

Other features: an optional solution with its publisher prefix, eligibility checks, validation before sending, verification after each change and publishing. Details: [power-platform-super-console.md](../power-platform-super-console.md).

## Administration
**Environment Variables ⚡**: definitions with schema name, display name, description, type, default value, current value and effective value. Edit or create the current value, delete it, edit the default, validate per type, list related solutions, copy the schema name, search and filter by type, export to CSV. Every write needs confirmation.

**Plugin Trace Logs ⚡**: filters by plugin type, message, entity, correlation ID, exception text, date range and exceptions-only. Shows duration, depth and mode. Expanding a row shows exception, stack, trace block and profile. Copy correlation ID, page through results, export the loaded rows to CSV or up to 5,000 to JSON. Warns when trace logging is off.

**Audit History**: record history (current or selected) via RetrieveRecordChangeHistory, with old/new formatted values. Table history via the audit table with paging. Filters by date, user, attribute and operation, plus search, expandable entries and transaction ids. Export to CSV and JSON.

**Audit Administration**: configuration inspection (organization, table and column audit flags, retention), bulk review of many records, bulk navigation, analysis report (by user, operation, attribute, table, day), and **DeleteRecordChangeHistory** with a typed confirmation. It explains why rewriting audit values is unsupported and what to do instead.

**Auditing Manager**: enable or disable auditing per table and per column (all column types, including lookup, customer, owner and multi-select choice). Table list with search and filters (enabled, disabled, custom, standard). The column grid shows display/logical name, data type, primary flags and audit status, with search, status/type filters, select all and bulk enable/disable. A confirmation summary is shown before changes. Changes use a full-definition `PUT` with `MSCRM.MergeLabels: true` (optional solution), then a publish and a re-read; success is reported only when verified. Per-item results, retry of failures, export. Organization auditing status, with an enable action. Details: [power-platform-super-console.md](../power-platform-super-console.md).

## Data
**Data Migrator**: an 11-step wizard for moving records between environments. Modes: direct, export to JSON, import from JSON. The source is the active environment; the target is a saved environment or a temporary in-memory connection by URL. Each table has its own columns, FetchXML/filter builder (AND/OR, related-table conditions), lookup mapping rules (GUID, name, column, alternate key; owner/user/team/customer/polymorphic handling; skip/null/fail behaviour), GUID strategy (preserve, new GUID with run map and duplicate matching, upsert by GUID or alternate key) and operation settings. You set the execution sequence (drag and drop); dependency and cycle warnings come with a recommended order, and a staged relink pass handles circular references. Preview runs validation and a dry run. Execution pages through records with bounded parallelism, pause/resume/cancel, fail-fast or continue, retry of failed records, and JSON/CSV reports including a re-importable failed-records file. The versioned JSON format (`ppsc.datamigration` 1.0) is validated on load. Details: [power-platform-super-console.md](../power-platform-super-console.md).

## Access & cache
**Access Checker ⚡**: pick any user, any record and a model-driven app. Shows the effective record privileges (Read, Write, Delete, Append, Append To, Assign, Share) from `RetrievePrincipalAccess`, the same source as the built-in Check Access. Also shows *why* the user has that access (`RetrieveAccessOrigin`, where available), direct and team-inherited security roles, and whether the user can open the current or selected model-driven app. App access is matched through the app's security roles (root role ids), and System Administrator sees all apps. Runs as the authenticated user.

**Clear Cookies & Cache ⚡**: for the selected Dataverse environments only, removes cookies, cache storage, IndexedDB, service workers and optionally local storage (`chrome.browsingData` with an origin filter). Optionally reloads their open tabs bypassing the cache, so newly published customizations load immediately. The whole-browser HTTP cache is a separate, clearly labelled option, because Chrome cannot clear it per site. Needs confirmation; clearing cookies signs you out of those environments.

## Popup favourites
Use **Customize** in the popup to star tools. Favourites appear first, in your order: drag and drop them, or use the arrow buttons. The list is saved in Settings and synced. Tiles are never locked: if a tool needs a record or CRM tab that is not available, PPSC re-detects the context and then explains what is missing. When the active tab is not a CRM page, the popup uses the most recently used CRM tab.

## Development
**JavaScript Manager**: lists and searches web resources (JS by default, all text types available). Monaco editor with syntax highlighting, Xrm IntelliSense stubs and Format. Diff against the server, local drafts that autosave and restore, and a version snapshot before every save (restorable). Save, publish, or save & publish, each confirmed. The **sandboxed preview** runs only on explicit request, with mock fields and an entry function, and logs calls on the mocked `Xrm`.

## API
**Web API Playground ⚡**: GET/POST/PATCH/PUT/DELETE, URL relative to the environment's Web API root (version configurable per environment), params, OData builder ($select/$filter/$expand/$orderby/$top/$count), headers, JSON/raw body with formatting. The response view shows status, time, size, transport, identity, body tree, raw text, headers and error details; "Next page" follows `@odata.nextLink`; a `$metadata` explorer is included. Per-request "Send as authenticated user". Collections support folders, save, rename/describe, duplicate, delete and variables (`{{name}}`, secret variables kept in memory, built-ins `{{baseUrl}}` `{{webapiurl}}` `{{apiVersion}}`). Postman v2.0/v2.1 import with compatibility warnings and preserved extras, v2.1 export, request history and a built-in example library. Imported requests are never executed automatically. DELETE always needs confirmation; writes need confirmation in Production.

## System
**Connection Diagnostics ⚡**: runs WhoAmI through each transport (content script, injected proxy, direct) plus an end-to-end call through the normal client, showing status, timing and cause hints. A report can be copied.
**Operation Log**: all PPSC requests (redacted) and Record Inspector updates, with export.
**Settings**: theme (dark default, light, system), read-only mode, API version, timeout, retries, page size, logical-names default, log size, in-console shortcuts, configuration export/import (merge or replace).

## Global search (Ctrl/⌘+K)
Searches features, tables, columns (current table), environment variables, global choices, web resources, API requests and collections, and saved environments. Results are grouped by category and keyboard-navigable.
