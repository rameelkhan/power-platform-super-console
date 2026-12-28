# Feature documentation

Every tool is available in the full console (sidebar, Ctrl+K). Sidebar sections can be collapsed or expanded one by one or all at once with one Collapse all / Expand all button, and PPSC remembers the choice. Section titles are highlighted apart from tool names, and a search box filters the sidebar by tool name, description or keyword. Tools marked ⚡ also have a compact panel in the popup.

## Environment & identity
**Environments**: automatic detection from CRM tabs (org URL, org id/unique name, version, user, app, entity/record, form). Manual add/edit/remove, type (DEV/TEST/UAT/PROD/OTHER) with customisable colour, Web API version, per-environment read-only, and authentication strategy. The toolbar badge shows the type.

**Impersonation Manager ⚡**: user search by name, email, domain, SystemUser ID or Entra object ID, with active/disabled/all filters and paging. Shows full name, email, domain, both IDs, business unit, access mode, roles and teams. The authenticated identity and the impersonated identity are shown separately. Activation is verified by WhoAmI, with a FetchXML eq-userid query as a fallback (WhoAmI can report the signed-in user on browser-session requests). Header mode is CallerObjectId by default, with legacy MSCRMCallerID opt-in. "Also impersonate the CRM page" is on by default: a declarativeNetRequest session rule sets the header on every /api/ request to the org, so the CRM page also runs as the user, and CRM tabs are reloaded on start and stop. Turn it off to impersonate PPSC requests only. Also: session-only/persisted mode, remembered target (pre-select only), switch, Stop, local history, and detailed failures with troubleshooting.

## Rail and side panel
**Rail**: strip on the edge of Dynamics 365 pages, titled with the environment type in the environment colour, or with the environment's name (capitals) when hidden: environment facts, unsaved fields (jump to one), signed-in or impersonated user, quick toggles and up to six chosen tools. Left or right, hideable, keyboard operable (toolbar pattern), drawn in a closed shadow root.
**Side panel**: opens from the toolbar button (default) and the rail, stays open while you change pages, follows the active Dynamics 365 tab, and asks before it moves an open tool to another record. It keeps its own environment, so it never switches the console's. A *Filter tools* box searches names, descriptions and keywords. The popup stays available in Settings and for browsers without a side panel.
**Context and recent tools**: record tools on a record, query and bulk tools on a list, then the last eight tools; in the panel, popup, Home and Ctrl+K.
**Display**: text size (normal, large, extra large) and spacing (comfortable, compact).
**Accessibility**: labels, hints and errors linked to fields; keyboard rows, `aria-sort` and named checkboxes in tables; arrow keys and linked panels in tabs; combobox pattern in Ctrl+K; text contrast of at least 4.5:1 and control borders of 3:1 in both themes; reduced motion and Windows high contrast; no text below 12 px.

## Record & form
**Quick Toggles ⚡**: blur values, outline unsaved fields, collapse the form, logical names and GOD Mode, with ON state and *Turn all off*. This tab only.

**Find on Form ⚡**: jump to a field; explains why a field is hidden or locked by comparing the live form with its published definition, column metadata and column security; lists columns that are not on the form.

**Command Bar Inspector ⚡**: classic buttons from `RetrieveEntityRibbon` and modern ones from `appaction`, for form, main list and sub-grid. Checks form state, table, record and miscellaneous privileges, column values, client and table rules; names JavaScript and Power Fx rules without running them; compares with the buttons on the open page. The page's buttons and modern commands show at once; the classic definition follows and is kept in memory for an hour. Read-only.

**Column Metadata ⚡**: every property of a column in readable groups, choices, formula and raw JSON; CSV of a table's columns. Copy one section or everything, choices included, as tables. *Logical columns only* (on by default) leaves out companions such as `createdbyname` (`AttributeOf` is set) from the list and the CSV.

**Debug Switches ⚡**: Microsoft's documented form flags (`DisableFormHandlers`, `DisableFormLibraries`, `DisableWebResourceControls`, `DisableFormCommandbar`, `DisableBusinessProcessFlow`) plus `monitor` and `ribbondebug`, in this tab or a new one. Keeps other URL parameters.

**Copy ID ⚡**: record, table, table metadata id, object type code, record URL, user, business unit, organization, user Entra id, app, form, and selected sub-grid rows.

**Open Record by ID ⚡**: table picker with GUID validation, optional existence check (clear error if missing or not visible), opens in the current app (new tab or the current CRM tab).

**Open List ⚡**: search tables by display or logical name; open the default view or a specific public/system view.

**All Attributes – Record Inspector & Editor ⚡**: see [RECORD_INSPECTOR_IMPACT.md](RECORD_INSPECTOR_IMPACT.md). Retrieves all readable columns, not just form fields. Lookup and choice columns show the stored value (GUID or option number) with the label underneath. Derived columns that the Web API does not return (e.g. `createdbyname`, `industrycodename`, `owneridtype`) are filled from the parent column's annotations and marked as derived (the *On form* badge shows which ones are on the open form). Shows display/logical name, type, formatted and raw value, lookup entity and GUID, editability with reason, required level, secured and modified flags. Filters: all, editable, read-only, empty, modified, required, data type; search. Modes: view (individual edit dialog), inline edit, edit all. The change set supports reset per attribute, reset all, discard and modified-only. Validation comes from metadata. One PATCH carries all changes. The preview shows environment, record, identity, original vs proposed values and the execution configuration. Advanced Update Execution Options cover CustomSync, CustomAsync, Power Automate suppression and If-Match concurrency. After an update you get the result panel and history, and the record is reloaded from the server. Export to JSON and CSV.

**Form Inspector ⚡** (formerly "GOD Mode"): read-only inspection of entity/record/form, attributes (type, value, required, submit mode, dirty, R/C/U privilege), controls (visible, disabled, tab/section), tabs and sections, business process flow, form libraries and event handlers (from formxml), metadata and all relationship types, roles and privileges (RetrieveUserPrivileges), available Client APIs, and raw JSON with copy.

**GOD Mode ⚡**: for the form open in the CRM tab: *show all fields* (hidden fields, tabs and sections, collapsed tabs expanded), *make all fields optional* (required level → none) and *enable all fields*. Each option can be switched separately. Columns the user cannot update because of field-level security stay read-only and are listed. Uses the Client API only and is never saved; **Restore form** (or reloading) brings back the original state. Dataverse still enforces security, server-side rules, plug-ins and validation on save. Also available as a keyboard command (assign a key) and the right-click menu.

**Logical Names (Toggle) ⚡**: temporarily shows ⟨logicalname⟩ on fields, header fields, tabs, sections and sub-grid labels using `setLabel`, plus badges on Power Apps grid column headers. Turning it off, or reloading the page, restores the original labels. The form definition is never modified.

**Form Data Filler ⚡** (opens inline in the popup): detects form fields (type, format, limits, options, lookup targets, privileges) and generates realistic data with a preview. Fills all or selected fields, clears selected ones, and supports saveable templates. Lookup values use real accessible records. Values are only set on the form; you save the record yourself. Also generates **PDF/TXT dummy files** (custom name and content), downloads them, or uploads them **in bulk to several file columns at once**: select the columns, optionally add each column name to the file name, confirm once. Uploads run one per column with a size check per column, and results are shown per column (a failure or oversize column does not affect the others).

**Create / Update Record ⚡**: create a record in any table, or update an existing one (the current record or any table + GUID), with the same metadata-driven editors as the Record Inspector. In create mode, editability follows IsValidForCreate. Required fields are listed first, and empty required fields are flagged. Only changed fields are sent. Shows a confirmation with a value preview (type the environment name in production), the new record id with copy, Open in CRM, and Edit this record.

**Record Cloner ⚡**: field selection. Primary keys, system-managed, derived, non-createable and file/image columns are excluded with the reason shown. Lookups are re-bound through navigation properties, values can be overridden, and selected 1:N child relationships can be cloned. Shows a payload preview, confirmation, the new id and a link to the record.

## Metadata
**Logical Names Explorer ⚡**: tables, columns, relationships (N:1/1:N/N:N with navigation properties), choices, forms, web resources, and the current form's tabs/sections/grids/controls/header. Toggle between display and logical names; copy buttons and tooltips. A right-click context menu on CRM pages copies the record ID, table logical name and record URL.

**Option Set Explorer ⚡**: global choices plus all choice columns of a table (picklist, multi-select, state, status, boolean; local or global-bound). The table view shows every choice column as its own Label / Value (/ State / Description) table, defaults to the table open in the CRM tab, and can be filtered by name, column, label or value. Copy (per table) and Copy all put an HTML table and tab-separated text on the clipboard, so the tables paste cleanly into Excel, Word, Outlook and Teams. Also: labels in every provisioned language, colours, associated table/column, CSV export.

**Translation Manager**: covers table display/plural/description, column display name and description, choice options (local, global, state, status), and form tab/section/field/header labels for selected forms. Detects the base and provisioned languages, compares two languages, filters to missing translations, edits inline, and bulk pre-fills from the base language. **Auto-translate** machine-translates labels at no cost, for untranslated labels only, every label in the current filter, or rows ticked in the table, from any provisioned language into the chosen target languages. The default engine is Chrome's built-in on-device Translator API (Chrome 138+), so labels never leave the browser. The MyMemory public web service is an opt-in fallback that asks for consent before sending labels. Each unique text is translated once per language. Results go into the unsaved edits marked "auto", for review before Preview & save. Exports and imports CSV with validation (unknown rows, non-editable items, empty base language, unprovisioned languages). Changes are previewed as a diff, then saved with the right API per type and published. Grid column labels are explained as non-editable.

**Polymorphic Lookup Manager**: for a chosen table, lists its Lookup, Customer and Owner columns with the tables each one references (relationship, navigation property, delete behaviour). For custom, unmanaged lookups you can:
- **Add a table**: the picker offers only valid targets, suggests a relationship schema name, and creates it with `RelationshipDefinitions` + `Lookup.SchemaName`.
- **Remove a table**: deletes the relationship; the last table and managed relationships are protected.
- **Edit** the display name, description and required level (full-definition PUT, merge labels).
- **Delete the column**, with typed confirmation.
- **Create a multi-table lookup** with `CreatePolymorphicLookupAttribute`, with a per-table relationship name and delete behaviour.

Other features: an optional solution with its publisher prefix, eligibility checks, validation before sending, verification after each change and publishing. Details: [power-platform-super-console.md](../power-platform-super-console.md).

**Email Template Properties ⚡**: the dynamic-text placeholder (`{!table:column;}`) of every column for one table, several tables, all custom tables or all tables. Lookups, owners, customers and choices use `/@name`; dates give `/@date` and `/@time`. Ids, images and files are left out. Each column shows its placeholder type and a sample result. Filter by table, column or type, copy one or all, export TXT / CSV / JSON.

## Administration
**Environment Variables ⚡**: definitions with schema name, display name, description, type, default value, current value and effective value. Edit or create the current value, delete it, edit the default, validate per type, list related solutions, copy the schema name, search and filter by type, export to CSV. Every write needs confirmation.

**Plugin Trace Logs ⚡**: filters by plugin type, message, entity, correlation ID, exception text, date range and exceptions-only. Shows duration, depth and mode. Expanding a row shows exception, stack, trace block and profile. Copy correlation ID, page through results, export the loaded rows to CSV or up to 5,000 to JSON. Warns when trace logging is off.

**Audit History**: record history (current or selected) via RetrieveRecordChangeHistory, with old/new formatted values. Table history via the audit table with paging. Filters by date, user, attribute and operation, plus search, expandable entries and transaction ids. Export to CSV and JSON.

**Audit restore**: in record history, preview now / before for one update and write back the ticked columns, with `If-Match` so a record changed meanwhile is left alone.

**Audit Administration**: configuration inspection (organization, table and column audit flags, retention), bulk review of many records, bulk navigation, analysis report (by user, operation, attribute, table, day), and **DeleteRecordChangeHistory** with a typed confirmation. It explains why rewriting audit values is unsupported and what to do instead.

**Auditing Manager**: enable or disable auditing per table and per column (all column types, including lookup, customer, owner and multi-select choice). Table list with search and filters (enabled, disabled, custom, standard). The column grid shows display/logical name, data type, primary flags and audit status, with search, status/type filters, select all and bulk enable/disable. A confirmation summary is shown before changes. Changes use a full-definition `PUT` with `MSCRM.MergeLabels: true` (optional solution), then a publish and a re-read; success is reported only when verified. Per-item results, retry of failures, export. Organization auditing status, with an enable action. Details: [power-platform-super-console.md](../power-platform-super-console.md).

**Security Role Assignment**: assign security roles to users and teams, or clone the roles of a user or team onto other users and teams (one or many targets). A preview lists, per target, what will be assigned, what is already held and what cannot be matched, before anything is written. Roles are matched per business unit through their root role, so a role is only ever assigned from the target's own business unit. Optional *Replace* mode also removes roles that are not in the source set (adds first, removals last). Runs as the authenticated user.

**Table Permissions by Role**: pick a table and see every security role that has a privilege on it, with the access level (User, Business Unit, Parent: Child BU, Organization) of Create, Read, Write, Delete, Append, Append To, Assign and Share. Filter by role, business unit, privilege and minimum level; export CSV/JSON; click a role to open its tables.

**Role Tables**: pick a security role and see every table it has permissions on (same matrix), with filters for custom tables and full access, a tab for non-table privileges, and CSV/JSON export. Click a table to see every role with permissions on it.

**User Security Explorer**: for one user, every security role (direct and through teams) and the table permissions they add up to (highest level per privilege, with the roles that give it); or every user with their roles, filterable by role, with CSV/JSON export.

**Users with Table Access ⚡**: for a table, every user who can reach it (directly or through a team) with each privilege and access level, the roles that give it, filters and CSV/JSON export.

## Data
**Compare**: two records, users or security roles side by side, differences first, with search and CSV. Read-only.

**Bulk Update from FetchXML**: update or delete what a FetchXML query selects, with a list to untick records, typed confirmation for broad changes, up to 5,000 records. Uses the same engine as SQL Query.

**Create / Update from JSON**: send a Web API (OData) JSON body, or an array of bodies, to create or update records. The record id is optional: with an id you choose *upsert* (create-or-update, `PATCH entityset(id)`), *create only* (POST with the id in the body, fails if it exists) or *update only* (`If-Match: *`). Without an id the record is created with a new id. Annotations copied from a read response (`@odata.etag`, formatted values, `_x_value`) are removed, `@odata.bind` is kept. A request preview comes first; options for returning the saved record and for bypassing plug-ins / flows.

**Data Migrator**: an 11-step wizard for moving records between environments. Modes: direct, export to JSON, import from JSON. The source is the active environment; the target is a saved environment or a temporary in-memory connection by URL. Each table has its own columns, FetchXML/filter builder (AND/OR, related-table conditions), lookup mapping rules (GUID, name, column, alternate key; owner/user/team/customer/polymorphic handling; skip/null/fail behaviour), GUID strategy (preserve, new GUID with run map and duplicate matching, upsert by GUID or alternate key) and operation settings. You set the execution sequence (drag and drop); dependency and cycle warnings come with a recommended order, and a staged relink pass handles circular references. Preview runs validation and a dry run. Execution pages through records with bounded parallelism, pause/resume/cancel, fail-fast or continue, retry of failed records, and JSON/CSV reports including a re-importable failed-records file. The versioned JSON format (`ppsc.datamigration` 1.0) is validated on load. Details: [power-platform-super-console.md](../power-platform-super-console.md).

**Solution Component Mover**: copy or move components between two solutions of one environment, with names, type filter and search. A move removes a component from the source only after the target was read again and contains it; tables take their listed parts along. Results per component, CSV.

**Document Template Manager**: list, filter, download (one or ZIP), upload, edit, activate, deactivate and delete organization and personal Word / Excel templates, and copy them to another environment (saved or connection string). Word files get the table type code of the target; the template ID is kept for new copies; existing ones are skipped or replaced. Results per template, CSV.

**Table Icon Manager**: assign one SVG icon to one or many custom tables, from a gallery of 60 icons, an SVG file or an existing web resource, or remove it. SVG files are checked for scripts and external links. Optional solution; each change is read back, then icon and tables are published.

**Modern Theme Designer**: create, open and edit modern themes (`CustomTheme` XML web resources): base colour, font, logo, header colours with contrast check, single palette slots, approximate preview, XML copy / download / import. Apply to the whole environment or one app through the *Custom theme definition* setting, and see which theme is in use.

**Plugin Registration Manager**: register, update and unregister plug-in assemblies, classes, steps and images in the browser. Reads the DLL's identity and classes locally, checks an update before sending it, optional solution, enable/disable and copy steps.

**Plugin Assembly Backup**: download registered DLLs one by one or as a ZIP, with their steps and images as JSON. Read-only.

**Solution Import Status**: import jobs and Solution History joined into one row per import: result, error message, version, managed state, progress, duration and who imported it, including queued imports, and other operations (uninstall, export, publish) on request. Running imports are followed automatically. Search, filter, CSV; the import log's errors and warnings open per row. Works with one source when the other cannot be read. Read-only.

## Access & cache
**Access Checker ⚡**: pick any user, any record and a model-driven app. Shows the effective record privileges (Read, Write, Delete, Append, Append To, Assign, Share) from `RetrievePrincipalAccess`, the same source as the built-in Check Access. Also shows *why* the user has that access (`RetrieveAccessOrigin`, where available), direct and team-inherited security roles, and whether the user can open the current or selected model-driven app. App access is matched through the app's security roles (root role ids), and System Administrator sees all apps. Runs as the authenticated user.

**Clear Cookies & Cache ⚡**: for the selected Dataverse environments only, removes cookies, cache storage, IndexedDB, service workers and optionally local storage (`chrome.browsingData` with an origin filter). Optionally reloads their open tabs bypassing the cache, so newly published customizations load immediately. The whole-browser HTTP cache is a separate, clearly labelled option, because Chrome cannot clear it per site. Needs confirmation; clearing cookies signs you out of those environments.

## Popup favourites
Use **Customize** in the popup to star tools. Favourites appear first, always alphabetically; choose them with the star. The list is saved in Settings and synced. Tiles are never locked: if a tool needs a record or CRM tab that is not available, PPSC re-detects the context and then explains what is missing. When the active tab is not a CRM page, the popup uses the most recently used CRM tab.

## Power Pages
The Power Pages tools have their own section: **Power Pages Code Studio** and **Power Pages Site Transfer** (described below) and the security tools. All read the site with the signed-in user, for the classic (`adx_`) and Power Pages (`mspp_`, standard and enhanced as one model) tables.

**Table Permissions by Table**: a searchable list of the tables that have permissions (with counts and scopes); for the selected table, the table permissions on it, the web roles that carry each, the scope and logic (Global / Contact / Account / Parent / Self, relationship, parent permission) and the privileges.

**Web Role Permissions**: for a web role, every table permission with scope, logic and privileges, and the contacts that hold the role.

**Portal User Access Checker**: for a contact or an anonymous visitor, whether they can create, read, write, delete, append on a table or one specific record, and whether they can open a page, with the web role, table permission or page access rule that decides it. Read-only.

**Contact Web Roles & Access**: for a contact, the web roles (own, through the parent account, and the roles flagged Authenticated Users), with an Anonymous visitor view from the Anonymous Users flag, and the table permissions they add up to; or all contacts with their web roles.

## Development
**SQL Query**: SELECT (joins, aggregates, GROUP BY), INSERT, UPDATE, DELETE and basic metadata queries in a SQL subset, translated to FetchXML and Web API calls. Shows the generated FetchXML and requests, previews and confirms every data change (optionally as one all-or-nothing transaction, and optionally bypassing custom business logic or suppressing Power Automate flows), and exports results to CSV. Details and compatibility matrix: [SQL_QUERY.md](SQL_QUERY.md).

**JavaScript Manager**: lists and searches web resources (JS by default, all text types available). Monaco editor with syntax highlighting, Xrm IntelliSense stubs and Format. Diff against the server, local drafts that autosave and restore, and a version snapshot before every save (restorable). Save, publish, or save & publish, each confirmed. The **sandboxed preview** runs only on explicit request, with mock fields and an entry function, and logs calls on the mocked `Xrm`.

**Query Converter** (formerly FetchXML ⇄ OData Converter): converts between SQL, FetchXML and Dataverse Web API (OData) queries in any direction, using the environment's metadata. Pick *From* and *To* (or swap), convert with Ctrl/⌘+Enter, test-run the result, copy it or open the SQL in SQL Query. Anything that cannot be converted exactly is listed as a note or refused. FetchXML operators without a SQL word appear as `FETCH_OP(…)`.

**Power Pages Code Studio**: edits Power Pages / portal code in Dataverse for both data models — classic `adx_` and enhanced `mspp_` (the prefix is detected; both are offered when both exist). Web templates, web pages (copy, CSS, JavaScript), web files (text attachments such as CSS/JS), content snippets, basic-form / list / advanced-form-step startup scripts and site settings, with Monaco syntax highlighting, Ctrl+S, unsaved-change warnings and optimistic concurrency (`If-Match` with the record ETag; a conflict offers *Overwrite*). **Purge cache** posts the portal's own *Clear cache* action from `/_services/about` (needs a portal administrator signed in to this browser; the browser asks once for access to the portal's site); *Purge cache after save* does it automatically; *Admin page* opens the page for a manual click.

**Power Pages Code Studio — site markers, table permissions and web roles**: create, read and update them from the Code Studio with forms (name, table, access type, privileges, relationships, parent permission, web roles of a permission, table permissions of a role, role flags, marker page). Classic / standard sites use the `<prefix>_sitemarker`, `_entitypermission`, `_webrole` tables and the `<prefix>_entitypermission_webrole` N:N relationship; enhanced sites use `powerpagecomponent` rows (types Site Marker, Table Permission, Web Role) with the roles stored in the permission's content. There is no delete: the Power Pages tools never delete records. The parent page pickers (web page, web file, site marker) list only root web pages, not localized copies.

**Power Pages Code Studio — authoring (added)**: titled *components* and *editor preview* panes; **New** for web templates, web pages, web files, content snippets, lists and site settings (not basic-form or advanced-form startup scripts); **Clone** (new name, everything else kept) for web templates, content snippets and site settings; **Translate** for content snippets (source language read from the snippet, pick a target website language, Chrome on-device or MyMemory engine, Liquid tags and HTML markup untouched, review then save as the same-named snippet in the target language). **Web files**: the classic (`adx_`) and standard (`mspp_`) models keep content as an attachment (note); the enhanced model keeps it in the `filecontent` file column of the `powerpagecomponent` row (a third model, *Power Pages enhanced*, is offered for web files). All three are handled. Upload a new web file or replace/download an existing one from the UI; only `.css`, `.js` and `.txt` files are shown in the editor, every other type is listed but never rendered.

**Power Pages Site Transfer**: moves one website between environments for both `adx_` and `mspp_`. Pick the data model and website, tick the tables (web templates, pages, files, snippets, settings, links, forms, lists, web roles, table permissions, page access rules …) with live counts, then move. Records keep their ids, existing ones are updated (or left alone), web file contents (attachments on classic sites, the component's file column on `mspp_` sites) and many-to-many links (web role ↔ permissions ↔ page rules) are copied, nothing is deleted from the target (except generated duplicate pages approved in a repair). Portal records are matched by id only, never by name. It runs on the Data Migrator engine; web pages of `mspp_` sites are written to `powerpagecomponent`, those of `adx_` sites created with custom logic bypassed so no language page is generated twice, parents and root pages first (paged, bounded parallelism, throttling retry, pause / stop) and updates the screen in batches, so the page stays responsive. Both sides can be a saved environment or a temporary connection string.

**Temporary connection strings (Power Pages Site Transfer and Data Migrator)**: recommended is `AuthType=OAuth;Url=…;Username=…` with a code sign-in. Also accepted: `AuthType=ClientSecret;Url=…;ClientId=…;ClientSecret=…` or `AuthType=OAuth;Url=…;Username=…;Password=…` (or the same fields in a form). Signs in with the tool's own Microsoft Entra token inside the service worker; no cookie is read or written, so the browser's own session is not used or changed. A password sign-in that MFA / conditional access refuses (and a user name without a password) switches to a device-code sign-in: open the shown address in a private window, enter the code, approve MFA. Tokens and secrets live in `chrome.storage.session` only and are removed on Disconnect, when the migration finishes (default), when the tool tab closes, and when the extension reloads.

## API
**Web API Playground ⚡**: GET/POST/PATCH/PUT/DELETE, URL relative to the environment's Web API root (version configurable per environment), params, OData builder ($select/$filter/$expand/$orderby/$top/$count), headers, JSON/raw body with formatting. The response view shows status, time, size, transport, identity, body tree, raw text, headers and error details; "Next page" follows `@odata.nextLink`; a `$metadata` explorer is included. Per-request "Send as authenticated user". Collections support folders, save, rename/describe, duplicate, delete and variables (`{{name}}`, secret variables kept in memory, built-ins `{{baseUrl}}` `{{webapiurl}}` `{{apiVersion}}`). Postman v2.0/v2.1 import with compatibility warnings and preserved extras, v2.1 export, request history and a built-in example library. Imported requests are never executed automatically. DELETE always needs confirmation; writes need confirmation in Production.

## System
**Connection Diagnostics ⚡**: runs WhoAmI through each transport (content script, injected proxy, direct) plus an end-to-end call through the normal client, showing status, timing and cause hints. A report can be copied.
**Operation Log**: all PPSC requests (redacted) and Record Inspector updates, with export.
**Settings**: theme (dark default, light, system), read-only mode, API version, timeout, retries, page size, logical-names default, log size, in-console shortcuts, configuration export/import (merge or replace).

## Global search (Ctrl/⌘+K)
Choosing a table shows its actions (Backspace returns). Before you type it shows the tools for the open page and the recent ones. Searches features, tables, columns (current table), environment variables, global choices, web resources, API requests and collections, and saved environments. Results are grouped by category and keyboard-navigable.


**Power Pages Site Transfer — problems**: known problems (names too long, empty records in the target) are shown before anything is written; records, links and web file contents that do not move, and tables that stop, are grouped by cause with what to do, on screen and in the CSV; empty `powerpagecomponent` rows left by an interrupted import are filled from the source (option, `mspp_` only). Home pages that an earlier move stored wrongly are found before the move and repaired after approval.

**Power Pages Site Transfer — filters**: filter by *Created on* or *Modified on* (from / to, inclusive), press **Fetch records** to list the records of every ticked table (everything when no date is set), then open a table to untick individual records. Form metadata shows its form (and step), and every column has a text filter. The move uses exactly what is kept.

**User Settings**: edits the personal options (time zone, language, locale, date / time / number / currency formats, records per page …) of the signed-in user, or of the impersonated user when impersonation is on; the screen always names whose settings it is changing.

**Environments**: a new or detected environment is named from its URL (`rk-imm-dev.crm4…` → `rk-imm-dev`); a host containing `prd` / `prod` is PROD and `stg` is STG (own colour, editable). Existing environments keep their name, type and colour.

**Power Pages Code Studio — IntelliSense** (Ctrl+Space, or just type): Liquid tags / filters / objects / members with hover help; real snippet, web template, site setting, link set and site marker names inside `snippets['…']`, `settings['…']`, `{% include '…' %}`; FetchXML inside `{% fetchxml %}` (tables and the columns of the enclosing table, including link-entity `from` / `to`); portal Web API URLs (`/_api/` entity sets, then `$select` / `$filter` / `$orderby` columns, lookups as `_name_value`); typings for `webapi.safeAjax`, `shell`, the page validators and jQuery; your own pasted `.d.ts` typings and an optional JavaScript type-check switch (the **IntelliSense** button).

**Plugin Trace Log Viewer — trace logging**: set the organization's trace logging to Off / Exception / All from the viewer, with a confirmation (type-to-confirm for All on PROD), a read-back check and reminders to switch back from All.


**JavaScript Manager — read-only code**: managed components, Microsoft-generated web resources (`msdyn_`, `mscrm_`, `msft_`, `Microsoft.`, `adx_`, `mspp_`, control bundles …) and web resources marked not customizable are strictly read-only: the editor is locked, Save / Publish / Revert / Format are hidden, no draft is stored, and the service itself refuses to save or publish them.

**Popup**: simple, single-click tools run inside the popup (including User Settings, Role Tables and Table Permissions by Role); complex tools open in the full console. Default favourites (alphabetical, until you change them): Audit History, Create / Update Record, FetchXML Builder, Form Data Filler, GOD Mode, JavaScript Manager, Logical Names (Toggle), Option Set Explorer, Plugin Trace Logs, Power Pages Code Studio, Record Clone, Table Automation Explorer, Translation Manager, User Settings.


**Custom Action & Custom API Tester**: lists every custom API (from its definition) and custom process action (parameters read from the process XAML), builds typed requests (global, entity-bound or collection-bound; function = GET with aliases, action = POST), shows a live request preview with validation, confirms writes (type-to-confirm on PROD) and shows the status, time and response or error. It is one of the default popup favourites. The popup's **All tools (including Favourites)** section lists every tool, and favourites remain in both sections.

**CSV exports**: related values sit in neighbouring columns: the label or record name, then the numeric choice value or GUID, then the table name (`col`, `col__value` or `col__id`, `col__table`).

**SQL Query confirmation**: changes to more than 50 records, without WHERE, or with business logic skipped need the word `UPDATE`, `DELETE` or `CREATE` typed (Production uses the production confirmation).
