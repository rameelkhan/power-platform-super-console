# Power Platform Super Console (PPSC): User Guide

PPSC is a browser extension for people who build, support and administer **Dataverse / Dynamics 365 / Power Apps / Power Pages**. It puts the tools you normally reach through several portals, the Web API and scripts behind one popup and one workspace, and it works with **your own signed-in session**, so you never hand it a password for normal use.

> **How to read this guide**
> Part 1 gets you running in five minutes. Part 2 explains how the screens and safety features work. Part 3 is a tool-by-tool reference. Part 4 covers deployment tools (Site Transfer, Data Migrator) and connection strings. Part 5 is troubleshooting and FAQ.

---

## Contents

1. [Getting started](#1-getting-started)
2. [How PPSC works](#2-how-ppsc-works)
3. [Tool reference](#3-tool-reference)
   - [Environment and identity](#environment-and-identity)
   - [Record and form tools](#record-and-form-tools)
   - [Metadata tools](#metadata-tools)
   - [Administration tools](#administration-tools)
   - [Data tools](#data-tools)
   - [Development tools](#development-tools)
   - [API tools](#api-tools)
   - [System tools](#system-tools)
4. [Moving data between environments safely](#4-moving-data-between-environments-safely)
5. [Troubleshooting and FAQ](#5-troubleshooting-and-faq)
6. [Appendix: shortcuts, privileges, glossary](#6-appendix)

---

# 1. Getting started

## 1.1 What you need

- **Microsoft Edge or Google Chrome, version 116 or later.** PPSC is available now on the Microsoft Edge Add-ons store; the Chrome Web Store listing is in review.
- A normal user account in a Dataverse environment. PPSC never gives you more rights than your account already has. If a tool says *403 / insufficient privileges*, your security role is the reason, and PPSC does not try to get around it.

## 1.2 Install

**Microsoft Edge (available now)**

1. Open the [Power Platform Super Console page on the Microsoft Edge Add-ons store](https://microsoftedge.microsoft.com/addons/detail/power-platform-super-cons/gfekilnhcilmpcahkennjdnjlnmbpgmn).
2. Select **Get**, then **Add extension**.
3. Pin **Power Platform Super Console** from the puzzle-piece (Extensions) menu so the icon is always visible.

**Google Chrome**

The Chrome Web Store listing is in review. Until it is published, use PPSC in Edge. When the listing is live, installation is the same: open the store page, select **Add to Chrome**, then pin the icon.

**Updates** are delivered automatically by the store. After an update, refresh any open Dynamics tabs so the new version is picked up. No developer mode and no manual files are needed.

## 1.3 First run (60 seconds)

1. Open any model-driven app page in a tab and sign in as usual, for example `https://contoso-dev.crm.dynamics.com/main.aspx?...`.
2. Click the **PPSC icon**. The environment is detected automatically and the toolbar badge shows its type (DEV, TEST, UAT, STG, PROD…).
3. Click a tile in **Favourites**, or press **Open full console** (or `Ctrl + Shift + P`) for the full workspace.
4. Optional: open **Environments** to rename the environment, change its type or colour, or mark it read-only.

> **Tip:** Open the help guide any time with the **?** button in the header of the popup and the console.

## 1.4 The two places you work

| | **Popup** | **Full console** |
|---|---|---|
| Opens from | The toolbar icon | *Open full console*, `Ctrl+Shift+P`, or a tile that needs room |
| Best for | One-click and simple jobs on the page you are looking at | Anything with tables, editors, wizards or long-running jobs |
| Size | Fits your screen; use **Pop out** for a resizable window | Full tab with a sidebar, workspace tabs and `Ctrl+K` search |

Simple tools (copy an ID, toggle logical names, GOD Mode, option sets, plug-in traces, user settings…) run **inside the popup**. Complex tools (Code Studio, Site Transfer, FetchXML Builder, Translation Manager, Data Migrator…) show a small *open in console* icon on their tile and open the full console in a new tab, carrying your context (for example the table and record you were on).

---

# 2. How PPSC works

## 2.1 Environments and the colour bar

PPSC detects an environment from the CRM tabs you open (organization, version, signed-in user, app, table and record). You can also add environments by URL in **Environments**.

- **Name.** A new environment is named from its URL: `https://rk-imm-dev.crm4.dynamics.com` becomes **rk-imm-dev**. You can rename it.
- **Type and colour.** The type is guessed from the host name, and you can change it:

  | Host contains | Type |
  |---|---|
  | `dev`, `develop`, `sandbox`, `sbx` | DEV |
  | `uat` | UAT |
  | `stg`, `stage`, `staging`, `preprod` | STG (staging, its own colour) |
  | `test`, `tst`, `qa`, `sit` | TEST |
  | `prod`, `prd` (also `live`) | **PROD** |
  | anything else | OTHER |

- **In-page banner.** On Dynamics pages PPSC can show a coloured bar with the environment name and type, so you never confuse DEV with PROD. It can be switched off per environment.

## 2.2 Safety features (read this once)

- **Read-only mode.** In **Settings** (global) or **Environments** (per environment) you can block every write. Reads still work.
- **Production confirmations.** Writes to a PROD environment ask for explicit confirmation, and the most dangerous ones ask you to **type the environment name**.
- **Previews before writes.** Anything that changes many records (role assignment, translations, migrations, site transfer, user settings) shows a preview or summary first.
- **Verification.** After changing metadata (translations, auditing, polymorphic lookups) PPSC re-reads the result and only says *done* when it is confirmed. If something is not confirmed, it tells you which item.
- **Nothing hidden.** Every request PPSC makes is written to the **Operation Log** (status, identity, time). Secrets are never logged.
- **Your session, your rights.** PPSC runs requests through a signed-in tab of the same environment, so Dataverse applies your security roles. It never bypasses field security, plug-ins or validation.

## 2.3 Impersonation

**Impersonation Manager** lets you run PPSC's own requests *as another user* (using the `CallerObjectId` header) to see what they see or to test their access.

- Pick a user and activate. PPSC proves it works by asking Dataverse *who am I* with the header. If Dataverse does not answer as the target, PPSC refuses to activate.
- A purple banner shows who you are impersonating. The real signed-in user and the impersonated user are shown separately.
- You need the **Act on Behalf of Another User** privilege (the Delegate role) on your own account.
- The setting **Also impersonate the CRM page** changes how the Dynamics page itself behaves while impersonation is on. Turn it off if you only want PPSC's requests affected.
- Tools that follow impersonation: **User Settings** edits the impersonated user's settings while it is on, and the signed-in user's when it is off.
- A **connection-string connection** (Part 4) is always its own identity. An active impersonation is never applied to it.

## 2.4 Progress indicators

Whenever PPSC is talking to Dataverse, a thin animated bar appears at the top of the window and, in the console, a small **Working…** pill names what is running. Long operations (fetching records, moving data, loading metadata) also show their own progress, such as "Fetching Web pages, 3 of 12".

## 2.5 Favourites in the popup

The popup opens with your **Favourites**. Until you change them, they are (alphabetically):

> Audit History, Create / Update Record, Custom Action & Custom API Tester, FetchXML Builder, Form Data Filler, GOD Mode, JavaScript Manager, Logical Names (Toggle), Option Set Explorer, Plugin Trace Logs, Power Pages Code Studio, Record Clone, Table Automation Explorer, Translation Manager, User Settings.

To change them press **Customize** and click the star on a tile to add or remove it. Favourites are always shown alphabetically. **All tools (including Favourites)** below lists every tool, alphabetically. Your favourites stay in both places; the star in Customize mode shows and changes a tool's favourite status from either list.

## 2.6 Dates, calendars and editors

- Date and date-time fields use a calendar picker with month and year selection, **Today / Now**, and a **Clear** button. Date-time fields have hour and minute selectors.
- Code editors (Monaco) support `Ctrl+S` to save, `Ctrl+Space` for suggestions, `Ctrl+F` to search.

---

# 3. Tool reference

Tools marked **⚡** run inside the popup as well as in the console.

## Environment and identity

### Environments
Detected and saved environments in one list. Add by URL, rename, set the **type** (DEV, TEST, UAT, STG, PROD, OTHER), choose the **colour**, set the Web API version, mark **read-only**, and set the Power Platform environment ID (needed for make.powerapps.com and Power Automate links). Optional **Microsoft Entra sign-in** is available per environment for users who do not want to rely on a browser tab.

### Impersonation Manager ⚡
1. Search a user by name, email, domain name, user ID or Entra object ID. Filter by active, disabled or all.
2. Review the user card (business unit, roles, teams, access mode).
3. **Activate impersonation**. PPSC verifies it, then shows the banner.
4. **Stop** impersonation when finished. By default it is kept in memory only and ends when the browser closes.

## Record and form tools

### Copy ID ⚡
One click copies the current record ID. The panel also gives the table logical name, table metadata ID, object type code, record URL, user ID, business unit ID, organization ID, the user's Entra ID, app ID, form ID and the IDs of selected sub-grid rows.
Keyboard: `Alt + Shift + C`.

### Open Record by ID ⚡
Choose a table, paste a GUID, optionally check it exists first, and open it in the current app (new tab or the current CRM tab). Bad GUIDs and missing records get a clear message.

### Open List ⚡
Search tables by display or logical name and open the default view or any public or system view.

### Record Workbench: Inspector and Editor ⚡
Shows **every readable column** of a record (not just the form's fields): raw value, formatted value, lookup target, type, editability and whether the column is on the open form. You can edit values with type-aware editors, review the change preview, and save only what changed. Execution options let you bypass custom logic or suppress flows when you have the privilege.

### Record Workbench: Test Data / Form Data Filler ⚡
Fills the open form with realistic data you can preview first. It respects field types, formats, lengths, options and lookups (real accessible records). Fill all or only selected fields, clear fields, save templates. It also creates **PDF/TXT dummy files** and can upload them to several file columns at once. Values are only set on the form; **you** press Save.

### Create / Update Record ⚡
Create a record in any table, or update the current record (or any table + GUID) with the same editors as the Inspector. In create mode required fields are listed first. A confirmation shows exactly what will be sent; the result gives the new ID, *Open in CRM* and *Edit this record*.

### Create / Update from JSON (console)
Paste a Web API JSON body (one record, an array, or an OData response) and send it.

1. Choose the **table** and, optionally, a **record ID**.
2. Choose what an ID means: *create*, *update*, or *upsert*.
3. Press **Generate sample body** to get a random, valid body for the table. Choice and multi-select values use the column's real option values, and lookups point at real records in your environment. Options: number of records (up to 25), *required columns only*, *include lookups*. Press again for a different random body.
4. **Preview request** shows the exact method, URL and body (annotations such as `@odata.etag` are stripped). **Send** runs it.

### Record Cloner ⚡
Select the columns to copy (system, read-only and file/image columns are excluded with the reason shown), optionally override values and include child records, review the payload and create the copy.

### GOD Mode ⚡
Client-side unlock of the open form:

- **Show all fields**: every hidden field, tab and section becomes visible.
- **Make all fields optional**: required levels become "none".
- **Enable all fields**: read-only fields become editable.

**In the popup, one click turns on all three. Click again to restore.** The console version keeps the option panel so you can choose each option. Nothing is saved to the form definition; reloading the page or **Restore form** brings the original back. Fields you have no update right to (field security) stay read-only and are listed. Dataverse still enforces security and validation when you save.

### Form Inspector ⚡
Read-only look inside the open form: attributes (type, value, required level, dirty, privileges), controls, tabs and sections, business process flow, form libraries and event handlers, relationships, roles, available Client API calls, and raw JSON.

### Logical Names (Toggle) ⚡
Temporarily shows the **logical name** next to field, tab and section labels, and on grid column headers. Toggle off, or reload the page, to restore. Keyboard: `Alt + Shift + L`.

## Metadata tools

### Logical Names Explorer ⚡
Browse tables, columns, relationships (N:1, 1:N, N:N with navigation properties), choices, forms and web resources, with one-click copy of logical names.

### Option Set Explorer ⚡
All choice columns of a table (and global choices) as tidy Label / Value tables. **Copy** puts a table on the clipboard that pastes cleanly into Excel, Word, Outlook and Teams. Filter by name, label or value; export CSV; see labels in every provisioned language.

### Polymorphic Lookup Manager
Create multi-table lookups, and add or remove target tables on existing unmanaged ones, with eligibility checks, validation and a verified result.

### Translation Manager
Edit and compare labels across the languages provisioned in the environment.

- **What it covers:** table display, plural and description; column display name and description; choice options; and form **tab, section, field and header labels** for forms you select.
- **How:** choose a table, tick the forms, **Load labels**, then edit inline, filter to *only missing translations*, or compare two languages side by side.
- **Auto-translate:** machine-translates for free. Scope: untranslated only, everything in the current filter, or rows you ticked. Engines: Chrome's on-device translator (private) or the MyMemory service (text is sent to a third party; you must tick consent). Results are **only added to your unsaved edits** for review.
- **Import / Export CSV** for translators outside the system.
- **Save:** *Preview & save* shows every change. Saving writes the labels, **publishes**, then **re-reads the published form to confirm each label**. If a label is not visible after the first publish, PPSC publishes everything once and checks again. Anything still unconfirmed is listed by name.
- **If you do not see a translation in the app:** the language pack must be provisioned and the user's display language must be that language; then use **Clear Cookies & Cache** because open apps cache forms.

### Table Automation Explorer
Pick a table to see everything that touches it: plug-in steps, workflows and processes, cloud flows, form scripts, Custom APIs, relationships, field dependencies and a dependency graph. Each result is marked **confirmed** (read from metadata) or **inferred** (text match).
Each component has the right links:

| Component | Opens in |
|---|---|
| Cloud flow | make.powerautomate.com only |
| Workflow, business rule, action | the classic process editor on your environment URL |
| Business process flow | the process record on your environment URL |
| JavaScript library or handler | the **JavaScript Manager** only |
| Table, solutions | make.powerapps.com and the model-driven app |

Power Automate and Maker links need the Power Platform environment ID (set it in **Environments**).

## Administration tools

### Security Role Assignment
Assign roles to users and teams, or **clone the roles of one user or team** to others. A per-target preview shows what will be added, what is already held and what cannot be matched. Roles are matched per business unit. *Replace* mode also removes roles that are not in the source (additions first, removals last).

### Table Permissions by Role ⚡
Pick a table and see every role with a privilege on it and the access level (User, Business Unit, Parent: Child BU, Organization) for Create, Read, Write, Delete, Append, Append To, Assign and Share. Filter, export CSV/JSON, click a role to open its tables.

### Role Tables ⚡
The reverse: pick a role and see every table it has permissions on, with the level of each privilege.

### User Settings ⚡
Edit the personal options of **the signed-in user, or of the impersonated user while impersonation is on**. The header always names whose settings you are changing.

Covers time zone, user interface and help language, regional format, default country code, short date and time formats and separators, decimal and digit-grouping symbols, currency symbol and format, first day of the week, records per page, Advanced Find start mode and a few behaviours. Only changed values are saved. The settings take effect the next time the user opens or refreshes an app.

### Access Checker ⚡
Pick a user and a record, and see their effective privileges, **why** they have access (role, team, share, hierarchy) and whether they can open a given model-driven app.

### Environment Variables ⚡
Definitions, default values, current values and the effective value side by side. Edit or create current values, edit defaults, validate by type, copy the schema name, export CSV. Every write is confirmed.

### Plugin Trace Logs ⚡
Search plug-in trace logs by plug-in type, message, table, correlation ID, exception text, date range, or *exceptions only*. Expand a row for the exception, stack and trace text. Export loaded rows to CSV or up to 5,000 to JSON.

**Trace logging setting.** Above the grid, **Trace logging for this organization** shows the current level and lets you set it:

| Level | What it does | Use it for |
|---|---|---|
| Off | Nothing is written | Normal operation if you do not need traces |
| Exception | Only runs that fail are logged | The usual setting, including production |
| All | Every plug-in and workflow-activity run is logged | Short debugging sessions only (fills storage, slows busy systems) |

Changing it affects the **whole organization**, asks for confirmation (and, for *All* on PROD, typing the environment name), then reads the value back to confirm. It needs a System Administrator. Remember to put it back to *Exception* afterwards.

### Audit History
Before and after values for the current record or for a whole table, with filters by date, user, attribute and operation, and CSV/JSON export.

### Audit Administration
Audit configuration, bulk review, analysis (by user, operation, attribute, table and day) and the supported way to delete audit history (typed confirmation).

### Auditing Manager
Turn auditing on or off for tables and individual columns, with search, filters and bulk actions. A summary is shown before changes, and the result is verified.

## Data tools

### Data Migrator
Move records between two environments directly, or through a versioned JSON file.

1. **Connections.** The *source* is the active environment, or any environment you connect with a **connection string**. The *target* is a saved environment, a URL, or a connection string.
2. **Tables.** Add tables; PPSC suggests an order that respects lookups.
3. **Per table:** choose columns, filter (visual builder or FetchXML), lookup rules, and identity (preserve IDs, create new, or upsert).
4. **Preview** shows what would be created, updated or skipped. **Dry run** tests without writing.
5. **Run** with progress, pause, stop and a downloadable log. Failed records can be retried.

### Power Pages Site Transfer
See [Part 4](#power-pages-site-transfer-1).

### Power Pages Code Studio
Edit a Power Pages site's code in a real editor.

**One site, any data model.** Websites are listed once by name. PPSC detects the data model for each component itself:

- **Classic portals (`adx_`)** and the **standard model (`mspp_`)** keep each component in its own table, and a web file's content is an **attachment** on the record.
- The **enhanced model** keeps components in `powerpagecomponent`; a web file's content is in that record's **file column**.

If a site exists in several models, components come from the model that offers them (for example web files from the enhanced model, templates from `mspp_`), and a file that exists in both is listed once.

**Components:** web templates, web pages (copy, CSS, JavaScript), web files, content snippets, basic-form, list and advanced-form-step startup scripts, and site settings.

**Everyday actions**

| Action | Where | Notes |
|---|---|---|
| Open and edit | Click a record in the left list | `Ctrl+S` saves; conflicts are detected and you choose *Overwrite* or keep editing |
| **New** | Header of the list | Available for web templates, pages, files, snippets and site settings (not for basic-form, list or advanced-form-step startup scripts) |
| **Clone** | Editor toolbar | Web templates, content snippets and site settings: asks for a new name and keeps everything else |
| **Translate** | Editor toolbar (content snippets) | Reads the snippet's language, you pick a target website language and an engine, review, then save as the same-named snippet in that language. Liquid tags and HTML tags are not translated |
| **IntelliSense** | Editor toolbar | See below |

**Web files**

- **Editable and replaceable:** `.css`, `.js`, `.txt`.
- **Shown, not editable, replaceable and downloadable:** images (png, jpg, gif, webp, svg, ico and favicons), video, audio, fonts (a sample is drawn), and PDFs.
- Anything else is listed with its name, type and size.
- **Upload** creates a new web file; **Replace file** and **Download** work on the open one.

**IntelliSense** (press `Ctrl+Space` or just type)

- **Liquid:** tags, filters, objects and members (`user.`, `page.`, `request.`) with hover help; real names inside `snippets['…']`, `settings['…']`, `{% include '…' %}`, `weblinks['…']`, `sitemarkers['…']`.
- **FetchXML** inside `{% fetchxml %}`: table names, and column names of the enclosing table (including `link-entity` `from` and `to`).
- **Web API URLs** in JavaScript: after `/_api/` the entity sets; after `?$select=`, `$filter=`, `$orderby=` the table's columns (lookups as `_name_value`).
- **Client API typings:** `webapi.safeAjax`, `shell`, `Page_Validators`, `Page_ClientValidate`, `ValidatorEnable`, and jQuery.
- **Your own typings:** open **IntelliSense**, paste `.d.ts` declarations for your libraries, and optionally switch on JavaScript type-checking.

## Development tools

### FetchXML Builder
Build, validate, run and page FetchXML with a visual builder or raw XML; see results, export, save and organise queries. Aggregate queries are not paged (Dataverse's 50,000 limit applies).

### FetchXML ⇄ OData Converter
Convert FetchXML to a Web API (OData) query and back. Anything that cannot be converted is listed as a warning, so you know what was dropped.

### JavaScript Manager
Browse, edit, diff, preview and publish web resources (JS, HTML, CSS, XML, RESX…).

- **Edit** with a code editor; **Diff** against the server; **Snapshots** are kept automatically before each save; **Preview** runs scripts in a sandbox that never touches your live session; **drafts** are saved locally as you type.
- **Save** and **Save & publish** always ask for confirmation.
- **Read-only code.** **Managed components** and **Microsoft-generated** web resources (names such as `msdyn_`, `mscrm_`, `msft_`, `Microsoft.`, `adx_`, `mspp_`, control bundles) and anything marked not customizable are **strictly read-only**: the editor is locked, a padlock is shown in the list, Save/Publish are hidden, and PPSC itself refuses to write them. You can still read, search, diff and copy.

### Dataverse Constant Generator
Generate JavaScript or C# constants for tables, columns, choices and relationships, per table or per solution, with ZIP export.

### Clear Cookies & Cache ⚡
Removes cookies and cached data for chosen Dynamics environments (and optionally reloads the tabs) so form and metadata changes appear immediately. Use it after translation or form changes.

## API tools

### Custom Action & Custom API Tester
One tool to try out any **custom API** or **custom process action** in the environment.

1. Pick an operation from the list (search by name or table; filter *APIs only* or *actions only*). Each entry shows whether it is a function (GET) or an action (POST), whether it is global or bound to a table, and its inputs and outputs.
2. Fill in the parameters. Fields are typed: true/false, whole numbers, decimals, dates, GUIDs, comma-separated string arrays, **table:guid** for record references, and JSON for whole records or collections. A parameter marked **\*** is required; leave an optional one empty to omit it.
3. For an operation **bound to a table**, enter the record id it runs on.
4. The **Request preview** shows the exact URL and body as you type, and lists anything that is still invalid. **Copy** puts it on the clipboard.
5. **Run**. Actions that change data, and anything on a PROD environment, ask for confirmation first (typing the environment name for PROD actions). The result shows the HTTP status, time and the response as a tree, or the full error text if the call fails.

Notes: custom API parameters come from the API's definition. For custom actions they are read from the process definition, which does not record which ones are optional, so all are treated as optional. Plug-ins and steps behind the operation run exactly as for any caller, and read-only mode blocks actions.


### Web API Playground ⚡
A request builder for the Dataverse Web API: methods, headers, body, saved collections and environment variables (with secret values kept out of exports). The response bar shows status, time and how the request travelled.

## System tools

### Connection Diagnostics ⚡
Tests every way PPSC can reach Dataverse (signed-in tab, content script, direct) with timings and the exact error. Start here when something is slow or failing.

### Operation Log
Everything PPSC has sent, with status, duration and identity.

### Settings
Theme, read-only mode, request timeout and retries, page size, production confirmations, impersonation options, keyboard shortcuts, popup size, in-page banner, and import/export of PPSC configuration.

---

# 4. Moving data between environments safely

## Power Pages Site Transfer

Moves one website's records from a source to a target environment. It works with both `adx_` and `mspp_` data models and is built for large sites: it pages the data, limits parallel requests, retries when Dataverse throttles, shows progress, and can be **paused or stopped** at any time. The enhanced (`powerpagecomponent`) model is not moved by this tool.

### Step 1: Connect
Choose the **Source** (the current environment, a saved environment, or a connection string) and the **Target**. Source and target must use the same data model.

### Step 2: Choose what to move
The screen has three parts:

1. **Top bar.** Pick the **website**, optionally a **date filter** (*Created on* or *Modified on*, from and to, both inclusive), and press **Fetch records**. A progress bar shows each table as it loads.
2. **Left: tables.** Grouped as Site, Content, Forms and lists, Security. Tick the tables to move. Each shows a count (or `kept/total` after fetching). Click a table to see its records.
3. **Right: records.** The records of the selected table with created and modified dates. Search by name, untick any record you do not want, or use **Keep all / Keep none**.

Notes:

- Fetch always lists records, even with no date set.
- The date filter uses each table's own date columns (for `mspp_`: `mspp_createdon` / `mspp_modifiedon`). If a table lacks the chosen one, the other is used and a warning says so.
- The website record itself is never date-filtered.
- A footer shows *N tables, about M records* and the **Options** menu:
  - update records that already exist (or leave them alone);
  - move web file contents;
  - re-create links between records (web roles ↔ table permissions ↔ page access rules);
  - keep inactive records inactive;
  - bypass custom plug-ins and flows (needs the privilege);
  - end temporary connections when finished.

### Step 3: Move and results
A confirmation shows source, target and the size of the move (typing the environment name is required for PROD). Records **keep their IDs**, existing records are updated (or skipped), and **nothing is deleted from the target**. The results table shows read, created, updated, skipped and failed per table, with a CSV log. Fix the cause of any failure and run again: records that already moved are updated, not duplicated.

## Connection strings (temporary connections)

Both **Site Transfer** and **Data Migrator** can connect with a connection string instead of your browser session. This is for deploying to an environment where you sign in with a different account, or with an application.

### Formats

```
AuthType=ClientSecret;Url=https://contoso.crm.dynamics.com;ClientId=<app id>;ClientSecret=<secret>
AuthType=OAuth;Url=https://contoso.crm.dynamics.com;Username=user@contoso.com;Password=<password>
AuthType=OAuth;Url=https://contoso.crm.dynamics.com;Username=user@contoso.com
```

Optional parts: `TenantId=<guid or domain>` (otherwise found automatically), `AppId=<guid>` to use your own app registration for user sign-in. Values containing `;` or spaces can be wrapped in quotes. You can also use the **Fields** tab instead of typing a string.

### What happens

| You give | PPSC does |
|---|---|
| Client ID + secret | Signs in as the application (it needs an *application user* with a role that can write the data in the target) |
| User name + password | Tries a direct sign-in. If MFA, conditional access or federation blocks it, it switches to a **code sign-in** automatically |
| User name only, or **Connect with MFA / code sign-in** | Shows a **code** and a Microsoft address: open it in a **private window**, enter the code, sign in and approve MFA. PPSC continues by itself |

### Isolation and lifetime

- It uses its **own token**. It does not read or change your browser's cookies, so the account you are signed in with in the browser is **not affected**, and impersonation is never applied to it.
- Tokens, passwords and secrets live **in memory only**. They are dropped when you press **Disconnect**, when the move or migration finishes (default, can be switched off), when you close the tool tab, and when the extension reloads or the browser restarts.
- Secrets are never stored on disk, never written to the Operation Log, and never shown again after you connect.

---

# 5. Troubleshooting and FAQ

## Quick fixes

| Symptom | What to do |
|---|---|
| "No environment selected" | Open a Dynamics tab (it is detected) or add the environment in **Environments** |
| Requests are slow or never return | Open **Connection Diagnostics**. Reload the CRM tab once; if the tab is frozen, click it or exclude `*.dynamics.com` from Chrome Memory Saver |
| HTTP 401 / session expired | Refresh the CRM tab and sign in again |
| HTTP 403 | Your security role lacks the privilege. PPSC never bypasses security |
| HTTP 429 | Dataverse throttling. PPSC retries automatically; reduce the volume or wait |
| Impersonation: "prvActOnBehalfOfAnotherUser" | Give the signed-in user the Delegate role |
| Impersonation: "verify mismatch" | Dataverse ignored the header; PPSC did not activate it. Check tenant policies and the user's licence and roles |
| A tool says the form "did not respond" | Wait for the form to finish loading, or click the frozen tab, then retry |
| "No model-driven form is open" | Open a record form (not a list or dashboard) and press refresh in PPSC |
| A translation saved but is not visible | Check the language pack and the user's display language; then **Clear Cookies & Cache** and reload the app |
| Web file shows no preview | Only `.css`, `.js`, `.txt` open in the editor; images, video, audio, fonts and PDFs show a preview; other types show their details only |
| Site Transfer: a table is greyed out | It does not exist in the target, or PPSC cannot tell which website it belongs to; the reason is shown on hover |
| Connection string: "AADSTS50076" or similar | MFA is required: use **Connect with MFA / code sign-in** |
| Connection string: sign-in rejected for the client secret | The app needs an application user in the target environment with a suitable role |
| Shortcut does nothing | Check for conflicts at `edge://extensions/shortcuts` (Chrome: `chrome://extensions/shortcuts`) |
| Errors after an update | Refresh the CRM tabs. If it persists, turn PPSC off and on again in `edge://extensions` (Chrome: `chrome://extensions`) |

## FAQ

**Does PPSC store my password or token?**
No. Normal use relies on your own browser session. For connection strings, credentials are held in memory only and discarded as described in Part 4. PPSC has no server; nothing is sent anywhere except to your Dataverse environment (and, if you choose the MyMemory engine for translation, the label text you are translating).

**Does GOD Mode change my form for other users?**
No. It only changes the form in your browser tab. Reload or **Restore form** brings it back.

**Can I use PPSC on a production environment?**
Yes, with care. Writes ask for confirmation and the heaviest ask for the environment name. You can mark an environment **read-only** to make every write impossible.

**Why can't I edit a web resource in JavaScript Manager?**
It is a managed component, Microsoft-generated code, or marked not customizable. These are locked by design. Make an unmanaged copy under your own prefix if you need to change behaviour.

**Why does the same file or site appear only once in Code Studio?**
Sites and web files that exist in more than one Power Pages data model are merged by name. The enhanced-model copy is preferred.

**Can Site Transfer move the enhanced (`powerpagecomponent`) model?**
Not yet. It moves `adx_` and `mspp_` sites. Code Studio can edit all three models' web files.

**Where is the Operation Log?**
System → **Operation Log**. It lists every request PPSC sent, locally on your machine.

**How do I reset my favourites to the default?**
Add and remove favourites in **Customize** until the list matches the default above, or clear PPSC's stored settings in **Settings**.

---

# 6. Appendix

## 6.1 Keyboard shortcuts

| Shortcut | Action | Where |
|---|---|---|
| `Ctrl + Shift + P` | Open the full console | Browser-level (change at `edge://extensions/shortcuts`, Chrome: `chrome://extensions/shortcuts`) |
| `Alt + Shift + C` | Copy the current record ID | Browser-level |
| `Alt + Shift + L` | Toggle logical names | Browser-level |
| `Alt + Shift + A` | Open All Attributes | Browser-level |
| GOD Mode, Form Inspector | Unassigned by default | Assign at `edge://extensions/shortcuts` (Chrome: `chrome://extensions/shortcuts`) |
| `Ctrl + K` | Global search for tools | Console |
| `Ctrl + Alt + A / G / I / W / T` | All Attributes, GOD Mode, Form Inspector, Web API Playground, toggle theme | Console |
| `Alt + W` | Close the current workspace tab | Console |
| `Ctrl + S` | Save in code editors | Editors |
| `Ctrl + Space` | Open suggestions | Editors |

All console shortcuts can be changed in **Settings**.

## 6.2 Privileges that unlock features

| Feature | Privilege or role |
|---|---|
| Impersonation | Act on Behalf of Another User (Delegate role) |
| Bypass plug-ins / suppress flows | Bypass Custom Business Logic |
| Trace logging setting | System Administrator |
| Publishing web resources and metadata | System Customizer or System Administrator |
| Security role assignment | Assign role privileges in the target business unit |
| Site Transfer / Data Migrator targets | Create and write on the tables moved; application users need a role with the same |

## 6.3 Glossary

| Term | Meaning |
|---|---|
| **Logical name** | The technical name of a table or column (for example `account`, `name`) |
| **Entity set** | The plural name used in Web API URLs (for example `accounts`) |
| **Web resource** | A script, page, style sheet or image stored in Dataverse and used by model-driven apps |
| **Managed / unmanaged** | Managed components come from an imported managed solution and are locked; unmanaged ones are yours to edit |
| **Impersonation** | Running requests as another user |
| **FetchXML** | Dataverse's XML query language |
| **Liquid** | The template language used by Power Pages |
| **Standard / classic / enhanced model** | The three Power Pages data models: `mspp_` tables, `adx_` tables, and the single `powerpagecomponent` table |
| **Application user** | A non-human Dataverse user bound to an Entra app registration (used with client ID + secret) |

---

*PPSC does not send your data to any server of its own. For permissions and privacy details see the PERMISSIONS and PRIVACY documents that ship with the extension.*
