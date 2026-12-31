# Power Platform Super Console (PPSC): User Guide

PPSC is a browser extension for people who build, support and administer **Dataverse / Dynamics 365 / Power Apps / Power Pages**. This guide covers version **2026.12.31.7**. PPSC puts the tools you normally reach through several portals, the Web API and scripts in a rail and a side panel next to your form, and in one full workspace, and it works with **your own signed-in session**, so you never hand it a password for normal use.

> **How to read this guide**
> Part 1 gets you running in five minutes. Part 2 explains how the screens and safety features work. Part 3 is a tool-by-tool reference. Part 4 covers deployment tools (Site Transfer, Data Migrator) and connection strings. Part 5 is troubleshooting and FAQ.

---

## Contents

1. [Getting started](#1-getting-started)
   - [The rail, the side panel and the full console](#14-the-three-places-you-work)
2. [How PPSC works](#2-how-ppsc-works)
3. [Tool reference](#3-tool-reference)
   - [All tools at a glance](#all-tools-at-a-glance)
   - [Environment and identity](#environment-and-identity)
   - [Record and form tools](#record-and-form-tools)
   - [Metadata tools](#metadata-tools)
   - [Administration tools](#administration-tools)
   - [Data tools](#data-tools)
   - [Power Pages tools](#power-pages-tools)
   - [Development tools](#development-tools)
   - [API tools](#api-tools)
   - [System tools](#system-tools)
4. [Moving data between environments safely](#4-moving-data-between-environments-safely)
5. [Troubleshooting and FAQ](#5-troubleshooting-and-faq)
6. [Appendix: shortcuts, privileges, glossary](#6-appendix)

---

# 1. Getting started

## 1.1 What you need

- **Microsoft Edge or Google Chrome, version 116 or later.** PPSC is available on both the Chrome Web Store and the Microsoft Edge Add-ons store.
- A normal user account in a Dataverse environment. PPSC never gives you more rights than your account already has. If a tool says *403 / insufficient privileges*, your security role is the reason, and PPSC does not try to get around it.

## 1.2 Install

**Google Chrome**

1. Open the [Power Platform Super Console page on the Chrome Web Store](https://chromewebstore.google.com/detail/power-platform-super-cons/omgompkpojjanknocodmikipbigbldfo).
2. Select **Add to Chrome**, then **Add extension**.
3. Pin **Power Platform Super Console** from the puzzle-piece (Extensions) menu so the icon is always visible.

**Microsoft Edge**

1. Open the [Power Platform Super Console page on the Microsoft Edge Add-ons store](https://microsoftedge.microsoft.com/addons/detail/power-platform-super-cons/gfekilnhcilmpcahkennjdnjlnmbpgmn).
2. Select **Get**, then **Add extension**.
3. Pin **Power Platform Super Console** from the puzzle-piece (Extensions) menu so the icon is always visible.

**Updates** are delivered automatically by the store. After an update, refresh any open Dynamics tabs so the new version is picked up. No developer mode and no manual files are needed.

## 1.3 First run (60 seconds)

1. Open any model-driven app page in a tab and sign in as usual, for example `https://contoso-dev.crm.dynamics.com/main.aspx?...`.
2. Click the **PPSC icon**. The environment is detected automatically and the toolbar badge shows its type (DEV, TEST, UAT, STG, PROD…).
3. PPSC opens as a **side panel** next to the page. Click a tile, or press **Open full console** (or `Ctrl + Shift + P`) for the full workspace.
4. Optional: open **Environments** to rename the environment, change its type or colour, or mark it read-only.

> **Tip:** Open the help guide any time with the **?** button in the header of the side panel and the console.

## 1.4 The three places you work

| | **Rail** | **Side panel** | **Full console** |
|---|---|---|---|
| Opens from | Always there, on the edge of Dynamics 365 pages | The toolbar icon, or a tool on the rail | *Open full console*, `Ctrl+Shift+P`, or a tile that needs room |
| Best for | Seeing where and who you are, and quick toggles | Simple jobs next to the form you are working on | Anything with tables, editors, wizards or long-running jobs |
| Size | A narrow strip; the arrows hide it | Drag its edge; it stays open while you change pages | Full tab with a sidebar, workspace tabs and `Ctrl+K` search |

### The rail

A narrow strip on the edge of every Dynamics 365 page. From top to bottom:

| Part | What it does |
|---|---|
| **Environment type**, for example **DEV**, in the environment's colour | Select it for the name, address, organization, version, table and record ID, with copy buttons |
| **Unsaved fields**, with a count | Lists the fields you changed on the open form; select one to jump to it |
| **Initials** | The signed-in user, or the person PPSC acts as |
| **Quick toggles**, with the number that is on | Switches such as *Blur field values*; see [Quick Toggles](#quick-toggles-) |
| **Your tools**, up to six | At first *Find on Form*, *Record Workbench* and *Debug Switches*. They open in the side panel, or in the console when they need more room |
| **Open the PPSC side panel** | Opens the panel for this page |
| **Hide the rail** (arrows) | Leaves only a small label with the environment's name, for example **CONTOSO-DEV**. Select it to bring the rail back |

**Change it:** in **Settings** you can switch the rail off, move it to the left or right, and choose its tools.

**With the keyboard:** press Tab to reach the rail, use the arrow keys to move, Enter to open and Escape to close.

### The side panel

**Open it** with the PPSC toolbar icon, from the rail, or with a shortcut you assign yourself (see [Keyboard shortcuts](#61-keyboard-shortcuts)). Drag its edge to make it wider. It stays open while you change pages.

From top to bottom it shows:

1. **Open full console**, and buttons for help, refresh, diagnostics and theme.
2. **Where you are:** environment, signed-in user, impersonation, and the open table and record. The coloured line at the top is the environment's colour.
3. **Filter tools:** type a name or a word such as *audit* or *role*. Press Enter to open the first tool.
4. **Quick toggles** for the open page.
5. **Tools for the open page:** they start on that record or list.
6. **Recent** and **Favourites**. **Customize** lets you star the tools you want.
7. **All tools**, alphabetically.

**Work with a tool in the panel**

1. Select a tile. The tool opens inside the panel; a tile with a small arrow icon opens in the full console instead, with the same table and record where the tool supports it.
2. **Back** returns to the list. **Open in console** continues with the same tool in a full tab.
3. If you go to another record while a tool is open, the panel does not switch by itself, so nothing you typed is lost. It says that you moved; **Use this page** starts the tool again on the new page.

On a very large form, reading the fields can take a few seconds. You can keep working in the form meanwhile, and closing the panel stops the reading.

### If you prefer a popup

Choose it in **Settings → Toolbar button opens**. The popup has the same content as the side panel, but closes when you click elsewhere. Browsers without a side panel use the popup automatically.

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

- **In-page banner.** On Dynamics pages PPSC shows a thin coloured line with a small label (environment type and name), so you never confuse DEV with PROD. This is the default, including for installs that already had the extension; you can switch to the full-width bar in the banner settings. It can be switched off per environment.

## 2.2 Safety features (read this once)

- **Read-only mode.** In **Settings** (global) or **Environments** (per environment) you can block every write. Reads still work.
- **Production confirmations.** Writes to a PROD environment ask for explicit confirmation, and the most dangerous ones ask you to **type the environment name**.
- **Previews before writes.** Anything that changes many records (role assignment, translations, migrations, site transfer, user settings) shows a preview or summary first.
- **Verification.** After changing metadata (translations, auditing, polymorphic lookups) PPSC re-reads the result and only says *done* when it is confirmed. If something is not confirmed, it tells you which item.
- **Nothing hidden.** Every request PPSC makes is written to the **Operation Log** (status, identity, time). Secrets are never logged.
- **Your session, your rights.** PPSC runs requests through a signed-in tab of the same environment, so Dataverse applies your security roles, column security, plug-ins and validation. See [Security roles and permissions](#23-security-roles-and-permissions).

## 2.3 Security roles and permissions

PPSC has no permissions of its own. **Dataverse checks the security role on every request**, so you can only read, create, update or delete what your account could anyway. If a privilege is missing, Dataverse rejects the request and PPSC shows the error.

Whose permissions apply depends on how you connect:

| Situation | Whose permissions apply |
|---|---|
| Normal use, or Entra sign-in | The signed-in user's |
| [Impersonation](#24-impersonation) | The impersonated user's, limited to what you are also allowed to do |
| [Connection string](#connection-strings-temporary-connections) (for example Site Transfer, Data Migrator, copying document templates) | The account or app in the connection string, **not yours** |

- **Connection strings.** If the account is a System Administrator, anyone using that connection has administrator rights in that environment. Use an account with only the roles it needs.
- **GOD Mode** only shows and unlocks fields on your screen. Dataverse still checks your permissions when you save, but rules that exist only on the form, such as hidden or read-only fields, are bypassed.
- **Bypass custom business logic** is optional and off by default. It skips plug-ins and workflows, not security roles, and Dataverse allows it only for users with the bypass privilege (System Administrators have it by default).
- **Admin tools** can be opened by anyone, but Dataverse rejects changes from users without the needed role. One tool, [Flow Connection Reference Switcher](#flow-connection-reference-switcher), is also locked in PPSC itself unless you are a System Administrator or System Customizer. See [Privileges that unlock features](#62-privileges-that-unlock-features).

Read-only mode and production confirmations help prevent mistakes; the security roles are the actual protection. To check your own setup, sign in to a DEV environment as a user with a limited role and try to edit a record they cannot change: Dataverse refuses it.

## 2.4 Impersonation

**Impersonation Manager** lets you run PPSC's own requests *as another user* (using the `CallerObjectId` header) to see what they see or to test their access.

- Pick a user and activate. PPSC proves it works by asking Dataverse *who am I* with the header. If Dataverse does not answer as the target, PPSC refuses to activate.
- A purple banner shows who you are impersonating. The real signed-in user and the impersonated user are shown separately.
- You need the **Act on Behalf of Another User** privilege (the Delegate role) on your own account.
- The setting **Also impersonate the CRM page** changes how the Dynamics page itself behaves while impersonation is on. Turn it off if you only want PPSC's requests affected.
- Tools that follow impersonation: **User Settings** edits the impersonated user's settings while it is on, and the signed-in user's when it is off.
- A **connection-string connection** (Part 4) is always its own identity. An active impersonation is never applied to it.

## 2.5 Progress indicators

Whenever PPSC is talking to Dataverse, a thin animated bar appears at the top of the window and, in the console, a small **Working…** pill names what is running. Long operations (fetching records, moving data, loading metadata) also show their own progress, such as "Fetching Web pages, 3 of 12".

## 2.6 Tools for the page you are on, recent tools and favourites

The console's Home page starts with **Environment & Identity**; **Search tools** at the top right finds a tool by name or by what it does (Enter opens the first one). After that, and first in the side panel and `Ctrl+K`, come the tools that fit the open page: **record tools** (workbench, find on form, history, compare, clone…) on a record, and **query and bulk tools** on a list. They open on that table or record. Then come the tools you used last. PPSC remembers eight tool names, nothing about the records.

Your **Favourites** come next in the side panel. Until you change them, they are (alphabetically):

> Audit History, Create / Update Record, Custom Action & Custom API Tester, FetchXML Builder, Form Data Filler, GOD Mode, JavaScript Manager, Logical Names (Toggle), Option Set Explorer, Plugin Trace Logs, Power Pages Code Studio, Record Clone, Table Dependency Explorer, Translation Manager, User Settings.

To change them press **Customize** and click the star on a tile to add or remove it. Favourites are always shown alphabetically. **All tools (including Favourites)** below lists every tool, alphabetically. Your favourites stay in both places; the star in Customize mode shows and changes a tool's favourite status from either list.

## 2.7 Finding tools and working in the console

- **Global search** (`Ctrl/⌘ + K`): choose a **table** to see what you can do with it (its columns, FetchXML, bulk update, open its list…); `Backspace` goes back to all results. It finds tools, tables, columns of the current table, environment variables, global choices, web resources, saved API requests and collections, and environments. Use the arrow keys and `Enter`.
- **Workspace tabs** keep several tools open at once; `Alt + W` closes the current one.
- **Right-click menu** on a Dynamics page, under *Power Platform Super Console*: Copy record ID, Copy table logical name, Copy record URL, Logical Names (Toggle), Open All Attributes, Toggle GOD Mode and Open Form Inspector.
- **Text size and spacing** (**Settings**): normal, large or extra large text, and comfortable or compact spacing.
- **Toolbar button opens** (**Settings**): *Side panel* (default), or a popup: *Auto* (from your screen), *Custom size* (width 360–800, height 420–600, the browser's limit) or *Resizable window*, which remembers its size and position.

**Notifications**: a long message is cut to a few lines. Point at it to see the full text; it stays open while the pointer is on it. The bell at the top right keeps the latest messages in full.

## 2.8 CSV exports

Related values sit in neighbouring columns, always in the same order: the **label or record name** first, then the **numeric choice value or GUID**, then the **table name**.

| Value | Columns |
|---|---|
| Choice, status, Yes/No | `statuscode`, `statuscode__value` |
| Lookup, owner, customer | `ownerid`, `ownerid__id`, `ownerid__table` |
| Formatted date or money | `createdon`, `createdon__value` |

This applies to SQL Query and FetchXML Builder results. Audit History uses the same pattern for old and new values, and the other exports place each name next to its GUID.

## 2.9 Dates, calendars and editors

- **Choosing a table** works the same in every tool and dialog, also where only some tables are possible (for example a plug-in step or a lookup target): click the box and type part of the display name or the logical name; the closest match is first and the matching letters are marked. Before you type, the table open in your CRM tab and the tables you used last are on top. **All / Custom / Standard** shortens the list. Use the arrow keys and `Enter`, or click; `Esc` keeps the table you had, and **×** clears it. The recent tables are forgotten when PPSC is closed.
- Date and date-time fields use a calendar picker with month and year selection, **Yesterday**, **Today / Now**, **Tomorrow** and a **Clear** button. Date-time fields have hour and minute selectors.
- **Filtering by date** works the same in Audit History, Audit Administration (Analysis), Plugin Trace Logs and Power Pages Site Transfer. Choose a condition; only the boxes it needs appear, and the resulting range is shown next to it:

  | Condition | You fill in |
  |---|---|
  | Any time, Today, Yesterday, This / Last week, This / Last month | Nothing |
  | Last X days | The number of days, counting today |
  | On, Greater than (after), Greater than or equal, Less than (before), Less than or equal | One date |
  | Between | Start and end, both included |

  A date without a time stands for the whole day: *greater than 30 Dec* starts on 31 Dec, and *less than or equal 30 Dec* includes all of 30 Dec. In the audit and trace tools you can choose a time in the calendar instead of *Whole day*. Weeks start on Monday, and "today" follows the clock and time zone of your computer.
- Code editors (Monaco) support `Ctrl+S` to save, `Ctrl+Space` for suggestions, `Ctrl+F` to search.

---

# 3. Tool reference

Tools marked **⚡** run inside the side panel as well as in the console. Sections match the console sidebar.

**Collapsing sections.** In the console, every section of the sidebar has a title you can click to collapse or expand it, and a single **Collapse all / Expand all** button next to the search box (it collapses every section, and expands them all again once everything is collapsed; it is disabled while you search). The Home page groups the tools by section as before (Power Pages has its own), without collapse controls. Section titles are highlighted (bold, tinted, with an accent bar) and their tools are indented underneath, so sections and tools are easy to tell apart. A collapsed sidebar section shows how many of its tools are open in tabs. **Find a tool** (above the sidebar list) filters the tools by name, description or keyword; sections without a match are hidden and matching sections open automatically. Press Esc or ✕ to clear it. PPSC remembers what you collapsed in the sidebar. In the narrow icon-only sidebar every tool stays visible.

**Favourites in the sidebar.** Point at a tool in the console sidebar and click its **star** to add it to the **Favourites** section at the top. The tool also stays in its own section, with a filled star. Click the star again, in either place, to remove it. **Find a tool** searches both: a favourite that matches is listed under Favourites and under its own section. Favourites are always alphabetical, and in the icon-only sidebar they come first. They are separate from the favourites of the side panel.

### All tools at a glance

| Section | Tools |
|---|---|
| Environment and identity | Environments, Impersonation Manager |
| Record and form | Command Bar Inspector, Copy ID, Create / Update Record, Debug Switches, Find on Form, Form Inspector, GOD Mode, Logical Names (Toggle), Open List, Open Record by ID, Quick Toggles, Record Cloner, Record Workbench (Inspector, Editor, Test Data) |
| Metadata | Column Metadata, Logical Names Explorer, Email Template Properties, File & Image Size Manager, Option Set Explorer, Polymorphic Lookup Manager, Table Dependency Explorer, Table Icon Manager, Translation Manager |
| Administration | Access Checker, Audit Administration, Audit History, Auditing Manager, Document Template Manager, Environment Variables, Flow Connection Reference Switcher, Plugin Trace Logs, Role Tables, Security Role Assignment, Solution Component Mover, Solution Import Status, Table Permissions by Role, User Security Explorer, User Settings, Users with Table Access |
| Data | Bulk Update from FetchXML, Compare, Create / Update from JSON, Data Migrator |
| Development | Clear Cookies & Cache, Dataverse Constant Generator, FetchXML Builder, JavaScript Manager, Modern Theme Designer, Plugin Assembly Backup, Plugin Registration Manager, Query Converter, SQL Query |
| Power Pages | Portal User Access Checker, Contact Web Roles & Access, Power Pages Code Studio, Power Pages Site Transfer, Table Permissions by Table, Web Role Permissions |
| API | Custom Action & Custom API Tester, Web API Playground |
| System | Connection Diagnostics, Operation Log, Settings |

## Environment and identity

### Environments
Detected and saved environments in one list. **Add environment** by URL, **Activate** the one to work with, edit or remove it. Per environment you can set:

- the display name, **type** (DEV, TEST, UAT, STG, PROD, OTHER), **colour** and Web API version;
- **Read-only**;
- the in-page **banner**: show it or not, and your own banner text, with a preview;
- the **Power Platform environment ID** (needed for make.powerapps.com and Power Automate links; PPSC can try to detect it);
- **Authentication**: your signed-in browser tab, or optional **Microsoft Entra sign-in** with an app registration (client ID, tenant, redirect URI), with sign-out.

No passwords or client secrets are stored with an environment.

**Set up an environment**

1. Open the app in a browser tab and sign in; it appears in the list by itself. Or select **Add environment** and enter the organization URL and a display name.
2. Choose the type and colour, and check the banner preview.
3. For Power Automate and Maker links, fill in the **Power Platform environment ID**.
4. Select **Activate**. Every tool in the console now works against this environment, so check the name before you write anything.

The toolbar badge and the in-page banner follow the type you choose. **Remove** only deletes PPSC's saved entry; nothing changes in Dataverse.

### Impersonation Manager ⚡
1. Search a user by name, email, domain name, user ID or Entra object ID. Filter by active, disabled or all.
2. Review the user card (business unit, roles, teams, access mode).
3. **Activate impersonation**. PPSC verifies it, then shows the banner.
4. **Stop** impersonation when finished. By default it is kept in memory only and ends when the browser closes.

With *Also impersonate the CRM page* on, open CRM tabs are reloaded when impersonation starts and stops. You can switch to another user directly, the last target can be pre-selected (never activated by itself), and a local history is kept.

**Example: test what a sales user can see**

1. Search for the user, open the card and check their business unit, roles and teams.
2. **Activate impersonation** and confirm the banner shows that user.
3. Run your test: open a record, run an SQL Query, or use Web API Playground.
4. **Stop**. Writes made while impersonating are recorded in Dataverse as made on behalf of that user, so stop as soon as you are done.

If activation is refused, the message says why (usually a missing Delegate role) and what to check.

## Record and form tools

### Quick Toggles ⚡
Switches for what **this browser tab** shows. An active one is marked **ON**, and **Turn all off** resets everything. They are on the rail, at the top of the side panel, and here.

- **Blur field values**: for demos and screenshots. It stays on when the tab reloads. Look at the page before you share it: custom controls, the browser tab title and notifications are not blurred, and values can show for a moment while a page loads.
- **Highlight unsaved fields**: outlines every field changed since the last save.
- **Collapse the form**: folds the tabs or sections to their headings.
- **Logical names** and **GOD Mode**: the same as the tools of that name.

### Find on Form ⚡
Type a label or column name and **Go to** the field, also on another tab of the form. **Hidden**, **Locked** and **Not on form** list the rest, each with the reason:

- *Form design*: set in the form itself.
- *Script or rule*: the form design says otherwise, so a script or business rule changed it. **Look for the script or business rule** opens Table Dependency Explorer.
- *Platform or security*: a read-only record, a calculated or system column, or column security.
- *Not certain*: PPSC could not read the form definition.

**Show** makes a hidden field visible in this tab until you reload it.

### Command Bar Inspector ⚡
Answers "why is this button missing?" for a form, a main list or a sub-grid. It lists classic (ribbon) and modern buttons, marks the ones that show on the open page, and gives the reason for the others.

1. Open the form or list, then open the tool from the side panel. The table is filled in for you.
2. Choose the command bar: **Form**, **Main list** or **Sub-grid**.
3. The tabs are **Shown**, **Not shown** and **All**. Look under **Not shown** for a missing button, or search by name, label, command or script.
4. Each row starts with the button's full name, for example `Mscrm.Form.account.Assign`, with a copy button. Its label and the reason follow. Open the button to see its rules and what it runs.

**The first time for a table takes longer.** The buttons on your page show straight away. The rules follow when Dataverse has prepared them, which can take a minute or more; you can use the list meanwhile. They are then kept for an hour, for the side panel and the console. **Check again** (the round arrow) reads them anew, for example after you published a change.

An open button lists its checks in three groups. Each line says what is needed, followed by what you have or what it is now:

- **Not met**: this hides the button, for example *Create privilege on opportunity · needs user level, you have none*.
- **Not certain**: JavaScript, Power Fx or the page decides. PPSC shows the function and library but does not run them.
- **Met**: PPSC checked it, for example the form state, your privileges, your rights on the record, or a column value.

**One is enough** marks alternatives, for example *Append To* on account **or** on contact. When one is met you see that one; the others are folded away as not needed. **Command and rule names** holds the technical names for Ribbon Workbench or solution XML.

Still not clear? [Debug Switches](#debug-switches-) can add Microsoft's Command Checker, which runs the scripts too.

*Not seen* can also mean the button sits under **More commands** (⋮). A button removed with a "hide" customization is not in the definition at all, so it cannot be listed. Nothing is changed.

### Debug Switches ⚡
Reload the open form without **form scripts**, **business rules**, **libraries**, **web resources**, the **command bar** or the **business process flow**. If the problem is gone, that part causes it. Turn on one at a time. You can also add Microsoft's **Live monitor** and **Command Checker** buttons.

**Reload this page** warns you about unsaved fields first; **Open in a new tab** keeps your form as it is. Only that tab is affected.

### Copy ID ⚡
One click copies the current record ID. The panel also gives the table logical name, table metadata ID, object type code, record URL, user ID, business unit ID, organization ID, the user's Entra ID, app ID, form ID and the IDs of selected sub-grid rows.
Keyboard: `Alt + Shift + C`.

**Refresh context** re-reads the active tab after you move to another record. If the tab is not a Dataverse page, the record values are unavailable and only the environment and user IDs are shown.

### Open Record by ID ⚡
Choose a table, paste a GUID, optionally check it exists first, and open it in the current app (new tab or the current CRM tab). Bad GUIDs and missing records get a clear message.

1. Choose the table and paste the GUID. An invalid value is reported before anything opens.
2. Leave **Verify the record exists first** on to get a clear message for a missing record or one you cannot read.
3. Tick **Open in the current CRM tab** to reuse the tab instead of opening a new one.

### Open List ⚡
Search tables by display or logical name and open the default view or any public or system view.

Type part of the table name, pick the table, then either **Open default view** or choose a system view from its list. The list opens in the current model-driven app.

### Record Workbench: Inspector and Editor ⚡
Shows **every readable column** of a record (not just the form's fields): raw value, formatted value, lookup target, type, editability and whether the column is on the open form. You can work through the form layout or through every attribute; search and filter (editable, read-only, empty, modified, required, data type); edit one value, edit inline or edit all; reset a column or discard everything. You review the change preview and save only what changed, and can export to JSON or CSV. Execution options let you bypass custom logic or suppress flows when you have the privilege.

**Open it** from the rail, the side panel or the console. It takes the record open in the CRM tab; in the console you can also pick a table, paste a record GUID and **Retrieve all attributes**.

**Views:** *Form view* (the record through its main form layout), *All attributes* (every column) and *Test data* (the open form). Both editing views share one set of pending changes.

**Edit and save**

1. Change values. Use **Modified only** to see just your changes, **Reset** for one column, **Reset all** or **Discard** for everything.
2. Select **Review & submit**. The preview shows environment, record, identity and each original and proposed value.
3. Choose execution options if you need them, then **Confirm and Execute Update**. Production requires typing the environment name.
4. PPSC reloads the record from the server and shows the columns Dataverse confirmed.

| Execution option | Effect |
|---|---|
| Suppress synchronous custom plug-ins and workflows | Skips custom synchronous steps and real-time workflows. Needs *Bypass Custom Business Logic* |
| Suppress asynchronous custom plug-ins and workflows | Skips custom asynchronous steps and background workflows. It does **not** stop Power Automate flows |
| Suppress Power Automate callback triggers | Stops Dataverse-triggered cloud flows being queued for this update |
| Optimistic concurrency | Fails (HTTP 412) if someone changed the record since you loaded it |

State and Status Reason are changed together. File columns are uploaded after the record update, and suppression does not apply to the upload.

### Record Workbench: Test Data / Form Data Filler ⚡
Fills the open form with realistic data you can preview first. It respects field types, formats, lengths, options and lookups (real accessible records). Fill all or only selected fields, clear fields, save templates. It also creates **PDF/TXT dummy files** and can upload them to several file columns at once. Values are only set on the form; **you** press Save.

1. Open a record form. **Re-detect fields** if you moved to another one.
2. Choose fields: **Select all**, **All**, **None**, *Pre-select empty fields only*, *Include hidden fields*, or load a saved template.
3. Check the generated values, then **Fill form** (or **Clear selected**).
4. Review the form and press **Save** in the app yourself.

**Files:** choose PDF or TXT, set a file name, title and content (**Random text** helps), then download it or attach it to file columns. The record must already be saved, and a file too large for a column is skipped and reported.

### Create / Update Record ⚡
Create a record in any table, or update the current record (or any table + GUID) with the same editors as the Inspector. In create mode required fields are listed first. A confirmation shows exactly what will be sent; the result gives the new ID, *Open in CRM* and *Edit this record*.

- **Create:** choose the table, fill the required fields (listed first) and any others, then **Create record**. Missing required values are named before anything is sent.
- **Update:** enter a record ID or use the current record, change values, then **Save changes**. Only changed columns are sent.
- **Show fields** controls which columns are listed; **Undo this change** reverts one field and **Reset** clears the form.

### Record Cloner ⚡
Select the columns to copy (system, read-only and file/image columns are excluded with the reason shown), optionally override values and include child records (1:N relationships you tick), review the payload and create the copy. The result gives the new ID and a link to the record.

1. Open the source record or give its table and GUID.
2. Untick columns you do not want (**All**, **None**; **Show excluded** explains what cannot be copied) and enter any override values (date columns have a calendar).
3. Optionally tick child relationships under **Clone related child records** (up to 50 records each).
4. Check the payload preview, **Create clone**, then **Open cloned record**.

### GOD Mode ⚡
Client-side unlock of the open form:

- **Show all fields**: every hidden field, tab and section becomes visible.
- **Make all fields optional**: required levels become "none".
- **Enable all fields**: read-only fields become editable.

**In the side panel, one click turns on all three. Click again to restore.** The console version has an option panel so you can choose each option. Nothing is saved to the form definition; reloading the page or **Restore form** brings the original back. Fields you have no update right to (field security) stay read-only and are listed. Dataverse still enforces security and validation when you save.

**More operations in the console.** The console screen also has **Quick actions**, **Advanced** and **Log** tabs for a chosen table and record:

| Group | Operations |
|---|---|
| Auditing | Enable auditing, Disable auditing (history is kept) |
| Metadata | Table metadata, All attributes, Relationships, Form definitions, Table dependencies, Export selected metadata (one JSON file), Generate table constants (ZIP) |
| Automation | Registered plug-ins (secure configuration is never read), Workflows & automation |
| Record | Retrieve record, **Delete record** (permanent) |
| Form | Unlock current form |

In **Advanced**, tick the operations, set the table and record, and run them in order; each write asks for confirmation. Star operations to pin them to **Quick actions**, and rename them if you like. **Log** keeps a local list of recent runs without data values.

### Form Inspector ⚡
Read-only look inside the open form: attributes (type, value, required level, dirty, privileges), controls, tabs and sections, business process flow, form libraries and event handlers, relationships, roles, available Client API calls, and raw JSON.

| Tab | Shows |
|---|---|
| Overview | Table, record, form, unsaved changes and the signed-in user |
| Attributes, Controls | Values, types, required level, dirty state, privileges; *Hidden/disabled only* filter |
| Tabs & sections, Business process | Layout and the active process flow |
| Form libraries | Web resources and event handlers |
| Metadata & relationships, Roles & privileges | Table metadata and your security roles |
| Client APIs, Raw JSON | Available calls and the full inspection to copy |

Use **Re-inspect** after the form changes. In the side panel, **Open full Form Inspector** moves to the console. Nothing on the form is modified.

### Logical Names (Toggle) ⚡
Temporarily shows the **logical name** next to field, tab and section labels, and on grid column headers. Toggle off, or reload the page, to restore. Keyboard: `Alt + Shift + L`.

After switching it on, a count shows how many fields, tabs, sections and grid columns were relabelled. The change is only in your browser. Run it again after the form reloads or when you open another record.

## Metadata tools

### Column Metadata ⚡
Everything Dataverse knows about a column: data type, limits, required level, default, choices, lookup targets, formula, column security, auditing and origin.

1. Pick a table. On an open record or list it is already filled in.
2. Find the column by name, or type a data type (*Lookup*), *secured* or *custom*.
3. Select it to read its details. **All properties (JSON)** at the bottom shows the raw definition.

**Logical columns only** is on at first. It lists columns such as `createdby` and hides the companions Dataverse adds by itself, such as `createdbyname` and `createdbyyominame`; the line below says how many are hidden. Clear it to see everything.

**Copy and export**

| To get | Use |
|---|---|
| One section, for example *General* or *Choices* | The copy button next to its title |
| The whole column, with choices and formula | **Copy all** |
| The list of columns as shown | **CSV** (in the console) |

Copies paste as tables into Excel, Word, Outlook and Teams, and as text elsewhere. Choices include every label and value, also for multi-select, status and yes/no columns, with state and description where they exist. If the choices could not be read, a warning says so.

*Find on Form* links here from each field.

### Logical Names Explorer ⚡
Browse tables, columns, relationships (N:1, 1:N, N:N with navigation properties), choices, forms and web resources, plus the current form's tabs, sections, grids, controls and header. Switch between display and logical names, with one-click copy.

Pick a table, then the tab you need: **Tables, Columns, Relationships, Choices, Forms, Web resources** or **Current form**. Search by display or logical name and select the copy button next to a value. **Current form** needs a record form open in a CRM tab.

### Email Template Properties ⚡
Gets the **dynamic-text placeholder** of every column, ready to paste into the subject or body of an email template (for example `{!contact:firstname;}`).

1. Type a table logical name and **Add table** (repeat for several), then **Generate**. Or select **All custom tables** or **All tables**; those read one table at a time, so *All tables* can take a minute or two (you can **Cancel**).
2. Filter by table, column, display name or column type. Each row shows the table, the column (display and logical name), the column type, the placeholder with a copy button, the **placeholder type** (what the placeholder returns: text value, number, currency amount, name of the related record, label of the choice, date, time) and a **sample result** (what the recipient would read, for example `Jane` for `{!contact:firstname;}` or `12/22/2026` for the date form). Samples are illustrative; the real value comes from the record.
3. **Copy all shown**, or export **TXT** (grouped by table), **CSV** or **JSON**.

Placeholders follow the Dataverse syntax: text, number and currency columns use `{!table:column;}`; lookups, owners, customers and choices use `/@name` for the label; dates give both `/@date` and `/@time`. Columns that cannot hold a value an email can show (ids, images, files) are left out. Dataverse does not support placeholders inside a hyperlink.

### Option Set Explorer ⚡
All choice columns of a table (and global choices) as tidy Label / Value tables. **Copy** puts a table on the clipboard that pastes cleanly into Excel, Word, Outlook and Teams. Filter by name, label or value; export CSV; see labels in every provisioned language.

1. Choose **Global choices** or **Table choices (local + bound)**. The latter includes choices, multi-select, Yes/No, Status and Status Reason, and starts on the table open in your CRM tab.
2. Set the **Label language** (your own by default, or any provisioned language).
3. **Copy table** or **Copy all**, or **Export CSV** (label, value, table, column, then one column per language).

**Editing options.** Select **Edit options** on a global choice or on a column's own (local) choice. The editor reads the choice again and shows one label box per enabled language, the base language first.

- **Add option:** enter the labels. Leave the value empty to use the suggested one, which follows the publisher of the chosen solution, or type your own. A new status reason also needs its status.
- **Change:** labels, descriptions (open them with the arrow at the start of the row) and the colour.
- **Auto-translate** (with two or more enabled languages) works as in [Translation Manager](#translation-manager): choose untranslated labels only, all, or the options you ticked; the source and target languages; and the translator, Chrome's on-device translator or, with your consent, the MyMemory web service. Descriptions that have a text are translated too, and opened for you. Results are **only added to your unsaved edits**, marked *auto* until you change them. Check them, then use **Review and save**.
- **Change a value:** type another number over it. Dataverse cannot do this itself, so PPSC adds an option with the new value and the same texts, publishes it, updates every record that has the old value, and removes the old option once no record has it. This works for multi-select columns and for all columns of a global choice. The review shows the number of records. Plug-ins, workflows and flows run for these updates unless you tick **Bypass custom business logic** or **Suppress Power Automate flows**. If a record cannot be changed, or you cancel, both options stay. Move the remaining records with **Bulk Update from FetchXML**, then remove the old option.
- **Shift or exchange values:** change several values in one save, for example 0 → 1 and 1 → 2. PPSC first moves the option that has the value you need. When options exchange values, the records of one are updated twice, through a temporary value.
- **Order:** the up and down arrows.
- **Remove:** the bin; select it again to keep the option.
- **Solution** (optional): the changed choice or column is added to it.
- **Review and save** lists every change, the languages without a label and, for removed options, how many records still use them. After you confirm, PPSC saves the changes one by one, publishes, and reads the choice again to check. What fails is listed and stays in the editor.

| Kind | What you can do |
|---|---|
| Global choice, choice, multi-select | Everything. A change to a global choice applies to every column that uses it; the editor lists them |
| Status Reason | Everything; each status keeps at least one status reason |
| Yes/No | Labels, descriptions and colours |
| Status | Labels and descriptions |

**Edit options** is off for choices locked by their publisher and in read-only mode; point at the button to see why.

### Polymorphic Lookup Manager
Lists a table's Lookup, Customer and Owner columns with the tables each one references. For custom, unmanaged lookups you can:

- **Add** or **remove** a target table (the last table and managed relationships are protected);
- **edit** the display name, description and required level;
- **delete** the column (typed confirmation);
- **create** a new multi-table lookup, with a relationship name and delete behaviour per table.

To create a lookup or add a table, choose a **solution** first: its publisher prefix starts every new name and cannot be edited; the rest of the name can. Every change is checked before sending, published and verified afterwards.

**Add a table to a lookup**

1. Choose the table and a solution. Select the lookup (use *Only multi-table lookups* to narrow the list).
2. **Add a table**: only valid targets are offered. Check the suggested relationship schema name and the delete behaviour (*Remove link* or *Restrict*).
3. Confirm. PPSC re-reads the relationships before reporting success.

**Before removing a table:** values pointing to it are lost, and forms, views, rules, flows and code that use it stop working. You must type the table's logical name. After a lookup has several tables, set values through the table-specific navigation property, for example `new_MediaRef_new_book@odata.bind`.

Customer, Owner, system and managed lookups are read-only, and the reason is shown.

### Translation Manager
Edit and compare labels across the languages provisioned in the environment.

- **What it covers:** table display, plural and description; column display name and description; choice options; and form **tab, section, field and header labels** for forms you select.
- **Form labels of all languages** are read with Dataverse's own *Export translations*, from the smallest unmanaged solution that contains the table. This can take a few minutes for a large solution; the message above the table names the solution. If the table is in no unmanaged solution, add it to one.
- **Switch my display language if needed** (on by default): labels that are not in that export can only be read by switching your own display language for a few seconds per language; PPSC sets it back. Do not close PPSC or reload an app during that time. If a run is interrupted, your language is set back the next time you open the tool (after five minutes). The switch is not available during impersonation or in read-only mode.
- **How:** choose a table, tick the forms, **Load labels**, then edit inline, filter to *only missing translations*, or compare two languages side by side.
- **Auto-translate:** machine-translates for free. Scope: untranslated only, everything in the current filter, or rows you ticked. Engines: Chrome's on-device translator (private) or the MyMemory service (text is sent to a third party; you must tick consent). Results are **only added to your unsaved edits** for review.
- **Import / Export CSV** for translators outside the system.
- **Save:** *Preview & save* shows every change. Saving writes the labels (form labels with Dataverse's *Import translations*), **publishes**, then **reads them again to confirm each label**. If a label is not visible after the first publish, PPSC publishes everything once and checks again. Anything still unconfirmed is listed by name.
- **If you do not see a translation in the app:** the language pack must be provisioned and the user's display language must be that language; then use **Clear Cookies & Cache** because open apps cache forms.

**Typical round with a translator**

1. Choose the table, tick **Include choices** and the forms, then **Load labels**.
2. Set *Language A* (base) and *Language B* (target) and switch on **Only missing translations**.
3. **Export CSV**, have it translated, **Import CSV** and drop the file in the window (or click to choose it). You see the changes before anything is saved. Unknown rows, non-editable items and unprovisioned languages are reported.
4. **Preview & save**.

The free MyMemory service allows about 5,000 characters a day without an account, and labels up to 500 bytes. Grid column headings are not editable labels of their own; translate the column instead.

### Table Dependency Explorer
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

| Tab | Answers |
|---|---|
| All components | Everything found, in one filterable list |
| Plug-in steps | Message, stage, mode, order, filtering attributes, assembly, state |
| Workflows & processes, Power Automate flows | What runs, when, and whether it is on |
| JavaScript / form events | Libraries and handlers per form |
| Custom APIs / actions, Relationships | APIs bound to or using the table, and its relationships |
| Field dependencies | Pick a column (the picker works like the table picker) to see every form, view, process, step, flow and script that uses it, with the lines of code; the command bar on request |
| Dependencies, Graph | Relationship chains, as a tree or a zoomable diagram |

Each source is read when you open its tab; use **Load all remaining** before judging impact, because the combined views only include what has loaded. A failed source has its own **Retry**. Tables export to CSV or JSON. Flows outside solutions are not visible to this tool.

**Scripts in Field dependencies.** PPSC collects the JavaScript that the table really uses and searches its code for the column:

- **Forms**: libraries, event handlers and HTML web resources of every form of the table.
- **Command bar** (on request): click actions and enable rules of classic buttons, and modern commands that run JavaScript.
- **Views**: icon scripts of view columns, and events of the editable grid.
- Libraries that these scripts list as a dependency, and script files that an HTML page loads.

Each script shows where it runs (form and event, button, view), the line numbers and the code. **JS editor** opens it in JavaScript Manager. A constant is followed too: with `Status: "new_status"` in one file, `AccountConstant.Status` in another file is found. A script is **confirmed** when its handler or icon belongs to the column or when it lists the column as a dependency; a match in the code alone is **inferred**.

The **command bar** is not read by itself, because Dataverse can need up to 3 minutes for it the first time. A line above the list says so; select the blue **Read command bar** button to add its buttons, rules and scripts. You can keep working with the list meanwhile.

Open **Scripts searched** under the list to see which scripts were searched, skipped (Microsoft's own) or not readable before you decide that nothing uses a column.

### Table Icon Manager
Gives custom tables their own icon in model-driven apps.

1. Optionally choose a **Solution**; the changed tables are added to it.
2. Tick one or more tables (**Only without an icon** helps) and select **Choose icon**.
3. Take an icon from the **gallery**, **upload an SVG** (drop the file or click to choose it), read one **from a URL**, or pick an **existing web resource**. For a new icon, select the **solution** in the same window. The web resource name is fixed: `<prefix>_/images/entity/<table name without its prefix>.svg`, for example `moj_/images/entity/penalty.svg` for `moj_penalty`. Several tables get one web resource each. You can add a **suffix**: type one, or select **Random** for six letters and digits, for example `penalty-A7P992.svg`. Use it when the table already has an icon under the plain name; existing web resources are never changed.
   - **From URL**: enter the public `https://` address of the SVG file itself, not of a page that shows it. If the site does not let other sites read its files, choose **Allow and get icon**; the browser asks for access to that one site, and PPSC gives it back after the download.
4. **Assign**, then confirm. PPSC changes the tables one by one, checks each, and publishes them. Reload the app to see the icon.

**Remove icon** brings back the default icon; the web resource is not deleted. Standard tables cannot have their own icon, and tables locked by their publisher are marked.

### File & Image Size Manager
Changes the maximum size of file and image columns that already exist. The maker portal locks this setting once a column is created; the column does not have to be created again.

1. The list shows every file and image column of the environment with its current maximum. Pick a **table** to see only its columns (the picker suggests only tables that have such columns; empty shows all). You can also search, or show only one type. Picking another table clears the ticked columns.
2. Tick one or more columns and enter the **new maximum in MB**. Optionally choose a **Solution**; the changed columns are added to it.
3. Select **Set size**, check the old and new sizes, and confirm. PPSC changes the columns one by one, reads each again to check, and publishes the tables. Reload the app to use the new size.

| Column | Default | Highest maximum |
|---|---|---|
| File | 32 MB | 10,240 MB (10 GB); forms and apps handle files up to 128 MB |
| Image | 10 MB | 30 MB |

**Thumbnail only** marks image columns that do not keep the original image. Tick **Also store full images** to change that together with the size; it uses file storage and applies to images uploaded afterwards. A lower maximum is possible too; you are warned first. Columns locked by their publisher are hidden until you clear **Hide locked columns**.

## Administration tools

### Security Role Assignment
Assign roles to users and teams, or **clone the roles of one user or team** to others. A per-target preview shows what will be added, what is already held and what cannot be matched. Roles are matched per business unit. *Replace* mode also removes roles that are not in the source (additions first, removals last). You can target one or many users and teams.

1. Choose the **targets** (users and teams).
2. Choose the roles with **Pick roles**, **Clone from a user** or **Clone from a team**. Tick *Replace* only if targets should end up with exactly this set.
3. **Preview changes**. Each line is *Assign*, *Already has*, *Remove* or *No match in BU* (the target's business unit has no copy of the role). The plan exports to CSV.
4. Confirm to apply, and check the result column.

### Table Permissions by Role ⚡
Pick a table and see every role with a privilege on it and the access level (User, Business Unit, Parent: Child BU, Organization) for Create, Read, Write, Delete, Append, Append To, Assign and Share. Filter, export CSV/JSON, click a role to open its tables.

Enter the table and select **Find roles**. Narrow the list by role or business unit name, privilege, **Minimum access level** or **Hide managed roles**.

### Role Tables ⚡
The reverse: pick a role and see every table it has permissions on, with the level of each privilege.

The **Tables** tab can show *Custom tables only* or *Full access (Organization on all 8)*. **Other privileges** lists permissions that do not belong to a table. Select a table to see every role with permissions on it. Export to CSV or JSON.

### User Security Explorer
Two views of who holds which security role.

- **One user**: search a user to see their security roles in a table (role, business unit, managed, and **Granted via**: assigned to the user, or through which team), and the **table permissions** those roles add up to. For each privilege the highest access level of all the user's roles wins; hover a row to see which roles give it. Click a table to see every user with access to it. Filter tables, export CSV/JSON.
- **All users and their roles**: every user in the environment with their roles, filterable by name, e-mail and **security role**, so you can locate everybody who holds a given role. Choose **Include disabled users** if needed. Click a user to open the first view. Export CSV/JSON. Non-interactive (application) users are left out.

### Users with Table Access ⚡
Pick a table and see **every user who can reach it**, with the privilege and access level they end up with, and the roles (or teams) that give it. Filter by user, e-mail or role, by privilege and **minimum access level**, include disabled users, and export CSV/JSON. Click a user to open their roles in the User Security Explorer. Members of Entra group teams appear once they have signed in to Dataverse.

### User Settings ⚡
Edit the personal options of **the signed-in user, or of the impersonated user while impersonation is on**. The header always names whose settings you are changing.

Covers time zone, user interface and help language, regional format, default country code, short date and time formats and separators, decimal and digit-grouping symbols, currency symbol and format, first day of the week, records per page, Advanced Find start mode and a few behaviours. Only changed values are saved. The settings take effect the next time the user opens or refreshes an app.

Change the values, then save; **Discard** drops your edits and **Reload** reads them again. A language change also needs that language pack to be provisioned.

### Access Checker ⚡
Pick a user and a record, and see their effective privileges, **why** they have access (role, team, share, hierarchy) and whether they can open model-driven apps. Check one, several or all apps, with or without a record.

1. **Choose user** by name, email, domain or GUID.
2. Pick the record (or use the one open in the CRM tab) and/or the model-driven apps.
3. Read the privileges, **Why this access**, and the user's security roles and teams.

If a user can read a record but cannot open it in an app, check the app result: app access comes from the app's own security roles.

### Environment Variables ⚡
Definitions, default values, current values and the effective value side by side. Edit or create current values, edit defaults, validate by type, copy the schema name, export CSV. Every write is confirmed.

- Search by schema name, display name or value, and filter by type.
- Change **Current environment value**, then **Review & save**. **Delete current value** makes the variable fall back to its default.
- Changing the **default value** of a managed definition creates an unmanaged layer; prefer setting the current value.
- **Related solutions** shows where the variable belongs.

### Plugin Trace Logs ⚡
Search plug-in trace logs by plug-in type, message, table, correlation ID, exception text, [date condition](#29-dates-calendars-and-editors) (for example *Today*, *Last X days* or *Between*), or *exceptions only*, then press **Apply**. Expand a row for the exception, stack and trace text. Export loaded rows to CSV or up to 5,000 to JSON.

**Trace logging setting.** Above the grid, **Trace logging for this organization** shows the current level and lets you set it:

| Level | What it does | Use it for |
|---|---|---|
| Off | Nothing is written | Normal operation if you do not need traces |
| Exception | Only runs that fail are logged | The usual setting, including production |
| All | Every plug-in and workflow-activity run is logged | Short debugging sessions only (fills storage, slows busy systems) |

Changing it affects the **whole organization**, asks for confirmation (and, for *All* on PROD, typing the environment name), then reads the value back to confirm. It needs a System Administrator. Remember to put it back to *Exception* afterwards.

**Debug a failing plug-in**

1. Set trace logging to *Exception* (or *All* briefly).
2. Reproduce the problem, then **Refresh**.
3. Tick *Exceptions only* or filter by plug-in type or message; expand a row for the exception and trace text.
4. Copy the correlation ID to find the other steps of the same operation.

Nothing appears if logging is *Off*, and Dataverse removes old trace logs on its own schedule.

### Audit History
Before and after values for the current (or a chosen) record, or for a whole table with paging. Filter by [date condition](#29-dates-calendars-and-editors), user, attribute and operation, search, expand entries (with transaction IDs) and export CSV/JSON.

**Restore old values:** in *Record history*, expand an update and choose **Restore old values…**. You see each column as it is now and as it would become, with a note when it was *changed again since*. Tick the columns you want and select **Restore**. If someone changes the record in the meantime, nothing is written. A restore is a normal update: plug-ins run and it is audited under your name. Files, calculated columns and texts the audit log cut off cannot be restored.

Choose **Record history** or **Table history**. History exists only where auditing was enabled for the organization, the table and the column at the time of the change.

### Audit Administration
- **Configuration:** organization, table and column audit flags and retention (change them in **Auditing Manager**).
- **Bulk review** and navigation across many records.
- **Analysis** by user, operation, attribute, table and day, for a date condition you choose (the last 30 days to start with).
- **Delete audit history** the supported way (`DeleteRecordChangeHistory`), with a typed confirmation. Audit values cannot be rewritten; the tool explains why and what to do instead.

To delete history, open **Bulk review & deletion**, load record GUIDs (one per line, or separated by commas or spaces), check them, then **Delete history of selected**. This needs the privilege to delete audit history (usually System Administrator) and cannot be undone, so export first.

### Auditing Manager
Turn auditing on or off for tables and individual columns (including lookup, customer, owner and multi-select columns).

1. Check the organization status at the top; if auditing is off there, **Enable organization auditing**.
2. Pick a table (filter by enabled, disabled, custom, standard) and enable or disable it, or select columns and use **Enable selected** / **Disable selected**. Columns locked by the publisher are shown with the reason.
3. Confirm the summary. Optionally name a solution; **Publish after changes** is on by default.
4. Results show *Updated and verified* or the Dataverse error. **Retry failed** re-runs only failures; **Export** saves the results as JSON.

Turning auditing off stops new entries; it does not delete existing history. Retention and read or user-access auditing are managed in the Power Platform admin center.

### Document Template Manager
Manages Word and Excel **document templates** and copies them between environments. (Solutions do not carry these templates.) **Organization** and **personal** templates have their own tab.

- **Download** one file, or tick several and **Download ZIP** (with a `templates.json` overview).
- **Upload New** adds a .docx or .xlsx as a new template: drop the file in the green area or click to choose it, check the name and table, and press **Upload**. For a Word file the table is read from the file and adapted to this environment, so a file from another environment works. A new template is activated; if that fails, PPSC tells you.
- **Several files at once**: choose or drop them together in **Upload New**. PPSC first shows what happens to each file: a template with the same name and type gets the new file, any other file becomes a new template, and unusable files are left out with the reason. Choose the table for new Excel templates, then press **Upload**.
- **Edit** (the blue button in each row, or click the template's name) changes the name and description or replaces the file: drop the new file in the blue area or click to choose it. It must be of the same type, and is stored when you press **Save**. The other settings of the template, such as the data range of an Excel template and who may see it, stay as they are. **Activate**, **Deactivate** or **Delete** the ticked templates.

- **Word fields**: a Word template keeps its own list of columns, so columns added to the table later do not appear in Word. Tick one Word template and press **Word fields** to refresh the list and to choose which related tables it offers. Save it in the template or download the updated file. With nothing ticked, you can do the same for a .docx from your computer. Fields that the document already uses always stay.
- PPSC checks every file for damage when it is downloaded, uploaded and copied, and reads a stored file back afterwards.

**Copy to another environment**

1. Tick the templates and select **Copy to environment**.
2. Choose a saved environment or connect with a connection string.
3. Choose whether templates that are already there are **replaced** or skipped. A template counts as the same when the ID matches, or the name, type and table.
4. **Copy** and confirm. The result per template can be saved as CSV.

A Word template contains the type code of its table, which differs per environment for custom tables; that is why a hand-copied template often fails. PPSC corrects it in the copy; the source is not changed. New copies keep the template ID, so flows that refer to it keep working.

### Flow Connection Reference Switcher
Replaces **connection references** in many cloud flows at once, for example to move flows from personal connections to a service account, or to merge the duplicates that solutions leave behind.

**Who can use it:** only users with the security role **System Administrator** or **System Customizer**, assigned directly or through a team. For everybody else the tool is visible but locked: a red box names the roles you need and the roles you have, everything below it is disabled, and no flows are read. Once you have the role, select **Check again**. While you impersonate somebody, that user's roles count. PPSC compares the names of the roles only, so a renamed, translated or copied role is not recognised.

A *connection reference* tells a flow which connection, and so which account, it uses to sign in to a service such as SharePoint or Outlook. The tool asks one question at a time. The steps at the top show your answers; select a step, or **Back**, to change one.

1. **Old reference**: tick what you want to replace, then **Next**. Each entry shows its service, its owner and how many flows use it. After the first tick, only references of the same service stay in the list.
2. **New reference**: choose what the flows should use instead. Only references of the same service are offered.
3. **Flows**: tick the flows to change, or use **Select all**. Search by flow or owner, or filter by status. A flow's name opens it in Power Automate.
4. **Review**: compare *Now* and *After*, read the warnings, choose who saves the flows, then press **Switch** and confirm. PPSC downloads a backup file, saves the flows one by one, and reads each one back to check it.

The result says how many flows were changed and gives the reason for each one that was not. **Undo** puts the earlier references back, **Try again** repeats the flows that failed or were not done, and **Switch other flows** starts from the beginning.

- **Missing** marks a reference that flows still use but that is not in this environment. You can replace it like any other. **No connection** means that no connection is chosen for the reference yet, so flows cannot run with it.
- **Who saves the flows?** Whoever saves a flow needs access to the connection behind the new reference. *The owner of each flow* is the usual choice; it needs the privilege *Act on Behalf of Another User*. *Me* saves them as you. Flows owned by a team are always saved as you. While you impersonate somebody, flows are saved as that user.
- Only the reference is changed. The triggers, actions and everything else in the flow stay exactly as they were.
- If a flow cannot be saved, the others continue. A flow that somebody edited in the meantime is not overwritten. **Cancel** stops after the flow that is being saved.
- **Undo from file** does the same as *Undo* later on, with the backup file. Other edits made to the flows since then stay.
- **Usage CSV** lists which flow uses which connection reference, for the whole environment.

The backup file contains the complete definitions of the changed flows. Keep it as safe as the flows themselves.

### Solution Component Mover
Copies or moves components from one solution to another **in the same environment**, for example to split a large solution or collect a release. (To take a solution to another environment, export and import it.)

1. Choose the **From** and **To** solutions. The target must be unmanaged and cannot be the default solution.
2. Choose **Copy** (the component is then in both solutions) or **Move** (it is also removed from the source). From a managed or the default solution you can only copy.
3. Search or filter by type, tick the components, and press the button. Selections stay when you change the filter.

- The component itself is never changed or deleted: a solution only refers to it.
- In a move, everything is added first, the target is read again, and only what is really there is removed from the source.
- Moving a table takes along the columns, forms and other parts listed under it. If one of them cannot be added, the table stays in the source too.
- A table keeps how it is included (all or selected subcomponents). **Also add required components** lets Dataverse add what the component depends on.
- The result lists each component, with the reason for anything that failed, and can be saved as CSV.

### Solution Import Status
One list that joins two sources: **import jobs** (progress, who imported, the detailed log) and **Solution History**, the list the maker portal shows (real result, error message, version, managed or not, queued imports). Each import is one row. It is read-only.

- **Latest per solution** or **Full history**; **Imports only** or **All operations** (uninstall, export, publish and more).
- Search by solution, version, person, publisher or error; filter by status; export to CSV.
- Expand a row for the error message, the errors and warnings of the import log, and the IDs.
- **Follow running imports** (on by default) reads the list again every 15 seconds while something is pending or in progress and the page is visible. **Refresh** does it at once.

| Status | Meaning |
|---|---|
| Pending | Queued, or the import job has not started |
| In progress | Started, not completed |
| Not finished | No completion after 24 hours |
| Completed / Failed | From Solution History; from the import log when history has no result |
| Completed with warnings | The import log has warnings. For imports with a history result the log is read when you open the row |
| Finished, result not checked | Neither source gave a result yet |

If one source cannot be read, the other is shown with a note. At most 2,000 entries are read from each.

## Data tools

### Compare
Put two **records** of a table, two **users** or two **security roles** side by side.

1. Choose what to compare and pick both sides. From an open record, side A is already filled in.
2. Select **Compare**. **Swap sides** turns them around.
3. **Only differences** is on at first; clear it to see everything. Search and **CSV** work on what is shown.

- **Records**: type a name or paste an ID. Stored values are compared, so two customers with the same name still count as different. Dates, owners' business units and other system columns are behind **System columns**.
- **Users**: business unit, status, roles (direct or through which team) and the table privileges they add up to.
- **Security roles**: access level per table and privilege, and the other privileges.

### Bulk Update from FetchXML
Update or delete the records a FetchXML query finds.

1. **Which records**: paste a query, pick a saved one, or press **Bulk change…** in FetchXML Builder. Filters, joins, order and `top` count; the columns do not.
2. **What to do**: choose columns and their new values, or **Delete**.
3. **Find the records** lists them. Untick any you want to keep, then run.

Limits and safety: up to 5,000 records at a time. `count` in a query is only the page size, so every matching record is included; use `top` to limit them. More than 50 records, a query without a filter, or skipped business logic needs a typed word. Records are changed one by one and are not rolled back. Read-only mode blocks it.

### Create / Update from JSON
Paste a Web API JSON body (one record, an array, or an OData response) and send it.

1. Choose the **table** and, optionally, a **record ID**.
2. Choose what an ID means: *create*, *update*, or *upsert*.
3. Press **Generate sample body** to get a random, valid body for the table. Choice and multi-select values use the column's real option values, and lookups point at real records in your environment. Options: number of records (up to 25), *required columns only*, *include lookups*. Press again for a different random body.
4. **Preview request** shows the exact method, URL and body (annotations such as `@odata.etag` are stripped). **Send** runs it.

```json
{
  "name": "Contoso Ltd",
  "telephone1": "555-0100",
  "primarycontactid@odata.bind": "/contacts(00000000-0000-0000-0000-000000000000)"
}
```

Under execution options you can return the saved record, stop an array at the first error, and (with the *Bypass Custom Business Logic* privilege) bypass plug-ins or not trigger flows. **Copy id** copies the new record's ID.

### Data Migrator
Move records between two environments directly, or through a versioned JSON file (**Export to JSON**, then **Import from JSON**). It opens as a step-by-step wizard, and the plan (configuration only, no records or tokens) is saved as a draft. To load a data file or a saved plan template, open the **Migration mode** step and drop the JSON file there, or click to choose it.

1. **Connections.** The *source* is the active environment, or any environment you connect with a **connection string**. The *target* is a saved environment, a URL, or a connection string.
2. **Tables.** Add tables; PPSC suggests an order that respects lookups.
3. **Per table:** choose columns, filter (visual builder or FetchXML), lookup rules (match by GUID, name, column or alternate key, and what to do when there is no single match), and identity (preserve IDs, create new, or upsert). Set the order by drag and drop; a second pass relinks circular references.
4. **Preview** shows what would be created, updated or skipped. **Dry run** tests without writing.
5. **Run** with progress, pause, stop and a downloadable log. Failed records can be retried.

| Identity strategy | What happens | Use it when |
|---|---|---|
| Preserve source GUID | Creates with the same ID; existing records are updated, skipped or reported | DEV to TEST configuration data |
| Generate new GUID | Dataverse assigns the ID; optional duplicate-matching columns avoid copies on reruns | IDs do not matter |
| Upsert | Creates or updates by GUID or alternate key | Repeated synchronisation |

**Lookups** are resolved in this order: records already moved in this run, the same GUID, then your rule. A value is set only when exactly one target record matches; otherwise the rule leaves it empty, sets null, skips or fails the record. Users are matched by domain name and teams by name by default, and a missing owner **fails** the record so nothing is silently re-owned.

**Reports:** totals, per-table summary and a record log (CSV/JSON), plus a re-importable file of failed records. **Not moved:** file and image content, activity parties, N:N associations and attachment bodies.

## Power Pages tools

The Power Pages tools have their own section in the sidebar.

### Power Pages Site Transfer
See [Part 4](#power-pages-site-transfer-1).

### Power Pages Code Studio
Edit a Power Pages site's code in a real editor.

**One site, any data model.** Websites are listed once by name. PPSC detects the data model for each component itself:

- **Classic portals (`adx_`)** and the **standard model (`mspp_`)** keep each component in its own table, and a web file's content is an **attachment** on the record.
- The **enhanced model** keeps components in `powerpagecomponent`; a web file's content is in that record's **file column**.

**Site markers, table permissions and web roles.** Pick *Site markers*, *Table permissions* or *Web roles* in the Component list to create, read and update them with a form instead of a code editor: **New** adds one, selecting an item opens its form, **Save** writes it. Nothing is ever deleted from the Code Studio; to delete a record use the Power Pages Management app. A table permission has its name, table (type-ahead of the environment's tables), access type (Global, Contact, Account, Parent, Self, Custom), the privileges Create / Read / Write / Delete / Append / Append To, the contact, account and parent relationships, the parent permission and the **web roles** that get it. A web role has its name, description, the Authenticated / Anonymous Users flags and the **table permissions** it carries. A site marker is a name and a page. Classic and standard sites write their tables and the permission↔role relationship; enhanced sites write the site's components, with the roles of a permission stored inside the permission (as the design studio does).

**Parent page.** When you create a web page, web file or site marker, the page pickers list only the **root** web page of each page (not its localized copies for other languages).

If a site exists in several models, components come from the model that offers them (for example web files from the enhanced model, templates from `mspp_`), and a file that exists in both is listed once.

**Components:** web templates, web pages (copy, CSS, JavaScript), web files, content snippets, basic-form, list and advanced-form-step startup scripts, and site settings.

**Languages.** A content snippet or web page has the same name in every language of the site. Each one is a row of its own with a label for its language, for example *English (en-US)* or *Arabic (ar-SA)*. *No language* marks a snippet without a language, *Root page* the page that the language pages belong to. Every language has its own fixed look on all sites: Arabic is always blue, English always green, and every other language has its own colour and style (soft, solid, outlined or both). Grey labels are not languages. The open record shows the same label. This works for `adx_` and `mspp_` sites.

**Everyday actions**

| Action | Where | Notes |
|---|---|---|
| Search | Box above the left list | Filters while you type: every record whose name, language or other shown detail contains the text |
| Open and edit | Click a record in the left list | `Ctrl+S` saves; conflicts are detected and you choose *Overwrite* or keep editing |
| **New** | Header of the list | Available for web templates, pages, files, snippets and site settings (not for basic-form, list or advanced-form-step startup scripts) |
| **Clone** | Editor toolbar | Web templates, content snippets and site settings: asks for a new name and keeps everything else |
| **Translate** | Editor toolbar (content snippets) | Reads the snippet's language, you pick a target website language and an engine, review, then save as the same-named snippet in that language. Liquid tags and HTML tags are not translated |
| **IntelliSense** | Editor toolbar | See below |

**Web files**

- **Editable and replaceable:** `.css`, `.js`, `.txt`.
- **Shown, not editable, replaceable and downloadable:** images (png, jpg, gif, webp, svg, ico and favicons), video, audio, fonts (a sample is drawn), and PDFs.
- Anything else is listed with its name, type and size.
- **Upload** creates a new web file: drop the file in the green area or click to choose it. **Replace file** and **Download** work on the open one. You can also drop a file on the open web file to replace it; PPSC asks first, because the stored file is overwritten at once. A web file without content shows a drop area.

**IntelliSense** (press `Ctrl+Space` or just type)

- **Liquid:** tags, filters, objects and members (`user.`, `page.`, `request.`) with hover help; real names inside `snippets['…']`, `settings['…']`, `{% include '…' %}`, `weblinks['…']`, `sitemarkers['…']`.
- **FetchXML** inside `{% fetchxml %}`: table names, and column names of the enclosing table (including `link-entity` `from` and `to`).
- **Web API URLs** in JavaScript: after `/_api/` the entity sets; after `?$select=`, `$filter=`, `$orderby=` the table's columns (lookups as `_name_value`).
- **Client API typings:** `webapi.safeAjax`, `shell`, `Page_Validators`, `Page_ClientValidate`, `ValidatorEnable`, and jQuery.
- **Your own typings:** open **IntelliSense**, paste `.d.ts` declarations for your libraries, and optionally switch on JavaScript type-checking.

### Table Permissions by Table
A searchable list on the left shows every table that has permissions (display and logical name, number of permissions and web roles, the scopes used); select one and the right side shows every **table permission** on it and the **web roles** that carry it, with the **scope and logic** of each (Global, Contact, Account, Parent, Self, Custom; the relationship used; the parent permission) and the privileges Create, Read, Write, Delete, Append and Append To. Links between the Power Pages tools (a table, a web role or a contact) open the next tool on the same site; choose the site at the top (classic `adx_`, or Power Pages `mspp_`; standard and enhanced sites are read the same way, and the Authenticated / Anonymous flags are taken from the web role's `mspp_authenticatedusersrole` / `mspp_anonymoususersrole` columns). Click a web role to see everything it may do. Filter, export CSV/JSON.

### Web Role Permissions
Pick a **web role** and see every table permission it carries with table, scope, logic and privileges, or open the **Contacts** tab to see who holds the role. Roles flagged *authenticated users* or *anonymous users* are given automatically to every signed-in or anonymous visitor. Click a table to see all web roles on it, or a contact to open their access.

### Portal User Access Checker
Answers "why can this person (not) see this?" for one site visitor.

1. Choose the site, then search for the **contact**, or switch to **Anonymous visitor**. Their web roles are listed (own, through the account, automatic), with a warning when the contact is inactive or locked out.
2. **Table or record**: enter a table and, if you like, a record ID. For Create, Read, Write, Delete, Append and Append To you see **Yes**, **No**, **Some records** (depends on the record) or **Not certain**. Below, each table permission that applies, the role it comes through, and why it does or does not reach the record (its relationship to the contact or account, or its parent permission).
3. **Page**: load the pages and pick one to see whether the visitor may open it, and which *restrict read* or *grant change* rule on it or on a page above decides.

*Not certain* is shown when Dataverse does not hold the answer, for example a Custom permission's FetchXML filter. The checker reads the configuration; it does not sign in to the site as the visitor.

### Contact Web Roles & Access
- **One contact**: search a contact to see their web roles (assigned to the contact, through the contact's parent account, and every web role whose **Authenticated Users role** flag is on) and the table permissions those roles add up to, with the role each comes through. The tool also lists which roles carry the Authenticated and Anonymous flags, and an **Anonymous visitor** tab shows the permissions of the roles whose **Anonymous Users role** flag is on.
- **All contacts with web roles**: **Load all contacts** reads the contacts of every web role and lists each contact with their roles; filter by name, e-mail or web role and export CSV/JSON.

Power Pages security tools read the site with your own sign-in (never an impersonated user) and change nothing.

## Development tools

### SQL Query
Query and change data with a small SQL dialect. PPSC translates it to FetchXML and Web API calls; nothing runs against the Dataverse database.

```sql
SELECT TOP 50 a.name, c.fullname
FROM account a
LEFT JOIN contact c ON c.contactid = a.primarycontactid
WHERE a.statecode = 0 AND a.name LIKE '%Contoso%'
ORDER BY a.name
```

- **Execute** (`Ctrl/⌘+Enter`) runs it; **Convert to FetchXML** shows the translation without running it. **Format SQL**, **Clear** and copy are next to them. Table and column names are suggested as you type.
- **Supported:** SELECT with WHERE, joins (INNER, LEFT), DISTINCT, TOP, ORDER BY, GROUP BY and COUNT / SUM / AVG / MIN / MAX; INSERT … VALUES (up to 500 rows); UPDATE and DELETE (up to 5,000 records); queries on `metadata.entity`, `metadata.attribute` and `metadata.relationship`.
- **Not supported:** HAVING, OFFSET, UNION, subqueries, CASE, functions, arithmetic, RIGHT / FULL / CROSS joins, DDL and several statements at once. The **Compatibility** tab is the full list.
- **Values:** choices and Yes/No accept the number or the exact label; lookups use GUIDs. For a lookup with several target tables add `<column>type`, for example `parentcustomeridtype`.
- **Tabs:** Execution Results (with **Export CSV**), Generated FetchXML, Web API Operation, Messages, Compatibility. **Max rows** limits how many rows are read, and **Stop** cancels.

**Changing data.** PPSC first finds the matching records, then asks you to confirm the count (more than 50 records, or no WHERE, needs you to type `UPDATE`, `DELETE` or, for an insert, `CREATE`). UPDATE and DELETE without WHERE are refused unless you tick **Allow UPDATE / DELETE without WHERE**. By default records are changed one by one and are **not rolled back** if something fails. Tick **One transaction** (up to 1,000 records) to apply all or nothing. Read-only mode blocks every change.

**Skipping business logic.** Tick **Bypass custom business logic** to stop custom plug-ins and workflows running (needs the *Bypass Custom Business Logic* privilege), and **Suppress Power Automate flows** to stop Dataverse-triggered cloud flows. They are separate: bypass alone does not stop cloud flows. Both apply to INSERT, UPDATE and DELETE and are off every time you open the tool or change environment or impersonation. With either one ticked, the confirmation shows a warning and always needs the typed word; on Production the usual production confirmation applies.

### FetchXML Builder
Build a query visually (columns, filter groups and conditions, ordering, linked tables, aggregates and grouping, `distinct`, `top`, `no-lock`) or edit the XML directly, then validate and run it.

- **Results:** search, open a record's data, copy IDs, page with **Prev / Next** or **Retrieve all** (with a maximum and **Stop**), and export CSV or JSON.
- **Bulk change…** opens [Bulk Update from FetchXML](#bulk-update-from-fetchxml) with this query.
- **Saved queries:** name them, put them in folders, rename, duplicate, delete, import and export. To import, press **Import** or drop a `.xml` or `.txt` file on the query; it takes the place of the query on the screen.

Aggregate queries are not paged (Dataverse's 50,000 limit applies).

1. Choose the table and tick columns (or `all-attributes`).
2. Add conditions and groups (*and* / *or*), ordering, and linked tables with their join type, alias and columns.
3. Switch to **FetchXML** to see or edit the XML, **Format** it and fix any validation message.
4. Run, page through results, and save the query with a name and folder.

### Query Converter
Converts between **SQL**, **FetchXML** and **OData** (Web API), in any direction, using the environment's table and column metadata.

1. Choose **From** and **To** (or swap them), paste the query or press **Sample**, then **Convert** (`Ctrl/⌘+Enter`). **Format** tidies SQL or FetchXML.
2. **Read the notes** under the result. Parts that cannot be converted exactly are listed, or the conversion is refused. For example, an inner join becomes `$expand`, which behaves like an outer join.
3. **Copy** the result (or the full URL for OData), **Test run** it (reads data only), or **Open in SQL Query**.

UPDATE and DELETE statements give the matching-records query or the Web API requests; nothing is sent.

### JavaScript Manager
Browse, edit, diff, preview and publish web resources (JS, HTML, CSS, XML, RESX…).

- **Edit** with a code editor; **Diff** against the server; **Snapshots** are kept automatically before each save; **Preview** runs scripts in a sandbox that never touches your live session; **drafts** are saved locally as you type.
- **Save**, **Publish** and **Save & publish** always ask for confirmation.
- **Read-only code.** **Managed components** and **Microsoft-generated** web resources (names such as `msdyn_`, `mscrm_`, `msft_`, `Microsoft.`, `adx_`, `mspp_`, control bundles) and anything marked not customizable are **strictly read-only**: the editor is locked, a padlock is shown in the list, Save/Publish are hidden, and PPSC itself refuses to write them. You can still read, search, diff and copy.

**Change a script safely**

1. Search and open the web resource; wait for the server version to load.
2. Edit, then **Diff** to review.
3. Optionally **Run preview**: give an entry function and mock field values as JSON. `Xrm` is a stand-in that logs calls and sends nothing.
4. **Save & publish**. A snapshot of the server version is taken first; load it back into the editor from the snapshot list to undo.

**Revert** drops your edits and **Format** tidies the code.

### Modern Theme Designer
Creates a **modern theme** (colours, font, logo, app header) for model-driven apps and applies it. A theme is an XML web resource that an app setting points to; PPSC handles both.

1. Start with **New**, open a theme by name, open the one **in use now**, or drop an XML file on the green line (or click it to choose one).
2. **Theme**: base colour, font, logo and tooltip. Dataverse builds an accessible palette around the base colour; tick **Use exactly this colour** to force it.
3. **App header**: follow the theme or set your own colours; the contrast is checked against 4.5:1. **Palette**: override single shades. **XML**: copy or download.
4. For a new theme, select a **Solution**. The web resource name starts with its publisher prefix, which cannot be edited; the rest can, for example `/themes/custom-theme.xml`. **Save** creates or updates the web resource and publishes it. **Save and apply** also makes it the theme of the **whole environment** or of **one app**.

- The preview is approximate. Try a theme on one app first.
- **Theme applied, but not confirmed** means Dataverse accepted the setting but still returned the old value. Select **Refresh** after a moment and check *In use now*.
- If publishing fails, the theme stays saved. Select **Save** or **Save and apply** again to publish it.
- An app with its own theme ignores the environment's theme.
- For the whole environment, Microsoft's steps end with publishing *all* customizations, which includes other people's unpublished changes. PPSC says so before you confirm; untick the option to skip it.
- The confirmation names the theme in use now, so you can go back to it. Updated themes also keep a snapshot in **JavaScript Manager**.

### Plugin Registration Manager
Registers and maintains plug-ins without the desktop Plug-in Registration Tool. Pick an assembly on the left to see its classes, steps and images. Microsoft's assemblies are hidden until you tick **Show Microsoft assemblies**.

- **Register assembly**: drop the DLL in the green area or click to choose it. PPSC reads its name, version, key and plug-in classes in the browser (the code is not run), you tick the classes to register, and can add everything to a solution. It is registered in the sandbox and stored in the database.
- **Update**: replaces the DLL (drop the new one in the blue area) and keeps the steps. PPSC first checks that it is the same assembly with the same key, lists new classes, and stops if a class that still has steps is missing. By default the current DLL is downloaded first, as `Name_Version_yyyy-MM-dd-HH-mm-ss-ffffff.dll` in your local time. The update may take up to about 5 minutes; keep the console open.
- **Steps**: add, edit, copy, enable, disable or unregister. Set the message, table, stage, mode, order, filtering columns, the user it runs as, and both configurations. To change the message or table of a step, copy it and unregister the old one.
- **What you see per step**: message and table, stage, mode and order, the columns that trigger it (**Runs when changed**), and each image with its alias and columns. A disabled step has a red **Disabled** label.
- **Images**: add, edit or unregister pre- and post-images; only valid combinations can be saved. A new image is named *PreImage* or *PostImage* to match its type; change the name or alias if your code expects another one.
- **Messages** after every change, whether it worked or not, name the assembly, class or step; for an image also the step it belongs to.
- **Unregister** a class or a whole assembly together with its steps, after confirmation (you type the assembly name).

A stored secure configuration is never shown; leave the field empty to keep it. Managed assemblies are read-only, but you can add your own steps to them.

### Plugin Assembly Backup
Downloads the plug-in DLLs registered in an environment. **Download** on a row saves one file; tick several and use **Download ZIP** for one archive with a folder per assembly and a `backup.json` overview. Assemblies from a plug-in package are saved as the package (`.nupkg`) when Dataverse does not return the DLL itself.

- **Include steps and images** adds a `registration.json` per assembly, so you know how it was registered.
- **Include unsecure configuration** is off by default, because it can hold passwords or keys. Secure configuration is never included, only the fact that there is one.
- Anything that could not be saved is listed by name. The tool only reads.

To restore, register or update the DLL in **Plugin Registration Manager** and re-create the steps from `registration.json`; there is no automatic restore.

### Dataverse Constant Generator
Generate **JavaScript** or **C#** constants. Add tables one by one or take a whole **solution**; choose the JavaScript style or C# namespace, a name prefix, and whether to include system columns, choices (with state and status) and relationships. Preview each file, then copy it, download it, or **Download ZIP**.

### Clear Cookies & Cache ⚡
Removes cookies and cached data for chosen Dynamics environments (and optionally reloads the tabs) so form and metadata changes appear immediately. Use it after translation or form changes.

Select the environments and what to clear: cookies, cache storage, IndexedDB, service workers and, optionally, local storage. Clearing cookies signs you out of those environments. The browser's HTTP cache can only be cleared for **all** sites, so it is a separate option. Keep **Reload open tabs** ticked to load the latest version straight away.

## API tools

### Custom Action & Custom API Tester
One tool to try out any **custom API** or **custom process action** in the environment.

1. Pick an operation from the list (search by name or table; filter *APIs only* or *actions only*). Each entry shows whether it is a function (GET) or an action (POST), whether it is global or bound to a table, and its inputs and outputs.
2. Fill in the parameters. Fields are typed: true/false, whole numbers, decimals, dates (with a calendar), GUIDs, comma-separated string arrays, **table:guid** for record references, and JSON for whole records or collections. A parameter marked **\*** is required; leave an optional one empty to omit it.
3. For an operation **bound to a table**, enter the record id it runs on.
4. The **Request preview** shows the exact URL and body as you type, and lists anything that is still invalid. **Copy** puts it on the clipboard.
5. **Run**. Actions that change data, and anything on a PROD environment, ask for confirmation first (typing the environment name for PROD actions). The result shows the HTTP status, time and the response as a tree, or the full error text if the call fails.

Notes: custom API parameters come from the API's definition. For custom actions they are read from the process definition, which does not record which ones are optional, so all are treated as optional. Plug-ins and steps behind the operation run exactly as for any caller, and read-only mode blocks actions.


### Web API Playground ⚡
A request builder for the Dataverse Web API.

- **Request:** GET, POST, PATCH, PUT, DELETE; URL relative to the Web API root; query parameters (always the same in the URL box and on **Params**), an OData builder (`$select`, `$filter`, `$expand`, `$orderby`, `$top`, `$count`), headers and a JSON, raw or file body. You can send one request as yourself while impersonating.
- **Upload a document:** choose **PATCH**, enter the record and the logical name of the file or image column, for example `accounts(<record id>)/new_document`, set the body type to **file (upload)** and drop the file or click to choose it. PPSC adds the headers and sends large files, and files with Arabic names, in parts. The file is not saved with the request. *Upload document* in the examples is a starting point.
- **Response:** status, time, size, identity and how the request travelled; tree, raw text, headers and error details; **Next page** for paged results. A `$metadata` explorer and an example library are included.
- **Collections:** **Save to collection** asks for a name, a collection (or a new one) and a folder; **Save as** stores a copy. **New request** is in the ⋯ menu of a collection or folder. Each request is listed with its URL. There are also folders, request history, and variables such as `{{baseUrl}}` or `{{webapiurl}}`; secret variables are kept in memory only.
- **Postman:** import v2.0 / v2.1 with the upload icon above the collections, then drop the file or choose it (imported requests never run by themselves) and export v2.1.

DELETE always asks for confirmation; other writes do on Production.

## System tools

### Connection Diagnostics ⚡
Tests every way PPSC can reach Dataverse (signed-in tab, content script, direct) with timings and the exact error. Start here when something is slow or failing.

Run it, then compare the rows: if only the content script fails, reload the CRM tab; if the tab is unresponsive, click it to wake it; if the direct request fails but the tab works, your session is fine and PPSC uses the tab. **Copy** the report when asking for help.

### Operation Log
Everything PPSC has sent, with status, duration and identity, plus a tab for **Record Inspector updates**. Export or clear it. Record contents are never stored. Its size (or switching it off) is set in **Settings**.

### Settings
- **General:** theme (dark, light, system), text size, spacing, the rail (on or off, side, tools), what the toolbar button opens, read-only mode, default Web API version, request timeout and retries, default page size, logical names by default, operation log size.
- **Keyboard shortcuts:** change the in-console shortcuts, or open the browser's shortcut page.
- **Configuration import/export:** environments, settings, API collections, saved queries, data-filler templates and code drafts, with *merge* or *replace*. Tokens, secrets and active impersonation are never exported. The installed version is shown here.

---

# 4. Moving data between environments safely

## Power Pages Site Transfer

Moves one website's records from a source to a target environment. It works with both `adx_` and `mspp_` data models and is built for large sites: it pages the data, limits parallel requests, retries when Dataverse throttles, shows progress, and can be **paused or stopped** at any time. The enhanced (`powerpagecomponent`) model is not moved by this tool.

### Step 1: Connect
Choose the **Source** (the current environment, a saved environment, or a connection string) and the **Target**. Source and target must use the same data model.

### Step 2: Choose what to move
The screen has three parts:

1. **Top bar.** Pick the **website**, optionally a **date filter** (*Created on* or *Modified on* with a [date condition](#29-dates-calendars-and-editors), such as *Yesterday*, *Greater than* or *Between*), and press **Fetch records**. A progress bar shows each table as it loads.
2. **Left: tables.** Grouped as Site, Content, Forms and lists, Security. Tick the tables to move. Each shows a count (or `kept/total` after fetching). Click a table to see its records.
3. **Right: records.** The records of the selected table with created and modified dates. Basic form metadata also shows its **basic form**; advanced form metadata its **step** and **advanced form**; steps their form; web links their link set. Every column has a filter (text, or a date condition for *Created* and *Modified*), and the search box looks in all columns. Untick any record you do not want, or use **Keep all / Keep none**; while a filter is on these become **Keep shown / Untick shown** and change only the rows shown.

Notes:

- Fetch always lists records, even with no date set. While a date is missing, **Fetch records** and **Move** wait for it.
- The date filter uses each table's own date columns (for `mspp_`: `mspp_createdon` / `mspp_modifiedon`). If a table lacks the chosen one, the other is used and a warning says so.
- The website record itself is never date-filtered.
- A footer shows *N tables, about M records* and the **Options** menu:
  - update records that already exist (or leave them alone);
  - move web file contents (on `adx_` sites every attachment, with its date, so the newest one stays the newest);
  - re-create links between records (web roles ↔ table permissions ↔ page access rules); links are added, and a role that was removed in the source is not removed in the target;
  - keep inactive records inactive;
  - bypass custom plug-ins and flows (needs the privilege; new web pages of `adx_` sites are always created with the bypass, so Power Pages does not add duplicate language pages);
  - fill empty records left by an earlier import (`mspp_` only, on by default, see below);
  - end temporary connections when finished.

### Step 3: Move and results
Pressing **Move** first checks for problems that can be known in advance: names longer than the target allows, and empty records in the target. A confirmation then shows them with the source, target and size of the move (typing the environment name is required for PROD). Records **keep their IDs**, existing records are updated (or skipped), and **nothing is deleted from the target**, except generated pages you approve in a repair (see below). The results table shows read, created, updated, skipped and failed per table, with a CSV log. Fix the cause of any failure and run again: records that already moved are updated, not duplicated.

**Reading the problems.** Records that did not move are grouped by cause, each with what to do. *Not moved because the record they belong to is not in the target* is only a consequence: fix the parent and these move too. Links between records (for example web role ↔ table permission) and web file contents that failed are listed by name with the reason, and a table that stopped completely shows why. The CSV lists problems first, with the record name, the cause, what to do, and Dataverse's own message.

**Matching is by ID, never by name.** Pages, files, templates, forms, lists, roles and all other portal records find each other by ID, so two sites or several pages called *Home* cannot be mixed up. Web links, form steps and form metadata are moved only when their parent belongs to the chosen site. If a required record is missing in the target, the record that needs it is not moved and the message names the missing ID. If an optional one is missing, the record moves and the empty link is listed. Users, teams and currencies are the exception, because their IDs differ between environments: sign-in name, team name and currency code are used when the ID is not found.

**Web pages** move parents first, each with its parent page and root page. If the target has a different page with the same address, or a second page in the same language, PPSC reports it and leaves it alone.

**Repairing pages from an earlier move (`mspp_`).** Older versions could store a language page of *Home* as if it were the root page, which blocks the real one. PPSC detects this before the move and shows what it will do: restore the link to the root page, and delete the extra page Power Pages had generated under it. The deletion is permanent. It is offered only for pages that are not in the source and that no other page, web file, web link, site marker or page access rule refers to. Without your approval nothing is moved.

**Empty records in the target.** An interrupted or partial site import can leave rows in `powerpagecomponent` with an id but no name, type, website or content. The `mspp_` tables do not show them, yet the id is taken, so the real record cannot be created. PPSC fills such a row with the source record's name, type, content, website and language. It only writes to rows that are completely empty; a row holding anything is reported and left alone. Turn this off in **Options** if you do not want it.

## Connection strings (temporary connections)

**Site Transfer**, **Data Migrator** and **Document Template Manager** (*Copy to environment*) can connect with a connection string instead of your browser session. This is for deploying to an environment where you sign in with a different account, or with an application.

### Formats

**Recommended: user name only.** You sign in with a code, which works with MFA:

```
AuthType=OAuth;Url=https://contoso.crm.dynamics.com;Username=user@contoso.com
```

Source and target can be in different tenants with different accounts: use one string for each, and open each code in its own private window.

Also accepted, but Microsoft may refuse them from a browser extension (AADSTS9002326):

```
AuthType=OAuth;Url=https://contoso.crm.dynamics.com;Username=user@contoso.com;Password=<password>
AuthType=ClientSecret;Url=https://contoso.crm.dynamics.com;ClientId=<app id>;ClientSecret=<secret>
```

Optional parts: `TenantId=<guid or domain>` (otherwise found automatically), `AppId=<guid>` to use your own app registration for user sign-in. Values containing `;` or spaces can be wrapped in quotes. You can also use the **Fields** tab instead of typing a string.

### What happens

| You give | PPSC does |
|---|---|
| Client ID + secret | Signs in as the application (it needs an *application user* with a role that can write the data in the target) |
| User name + password | Tries a direct sign-in. If MFA, conditional access or federation blocks it, or Microsoft refuses a password from an extension, it switches to a **code sign-in** automatically |
| User name only, or **Connect with MFA / code sign-in** | Shows a **code** and a Microsoft address: open it in a **private window**, enter the code, sign in and approve MFA. PPSC continues by itself |

### Isolation and lifetime

- It uses its **own token**. It does not read or change your browser's cookies, so the account you are signed in with in the browser is **not affected**, and impersonation is never applied to it.
- Tokens, passwords and secrets live **in memory only**. They are dropped when you press **Disconnect**, when the move or migration finishes (default in Site Transfer and Data Migrator, can be switched off), when you close the tool tab, and when the extension reloads or the browser restarts.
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
| "The Dynamics 365 page is busy or asleep", or it "did not answer" | Click the tab, let it finish loading, then try again |
| Command Bar Inspector keeps reading the rules | Allow up to 3 minutes the first time; the list is usable meanwhile. Then select **Try again** |
| The side panel shows another record | A tool is still open for the earlier page: select **Use this page**, or **Back** |
| The rail is missing | Refresh the Dynamics tab. Then check **Settings**: *Show the rail* must be on. If only a small label shows, select it |
| The toolbar icon opens a popup instead of the side panel | **Settings → Toolbar button opens → Side panel** |
| "No model-driven form is open" | Open a record form (not a list or dashboard) and press refresh in PPSC |
| A translation saved but is not visible | Check the language pack and the user's display language; then **Clear Cookies & Cache** and reload the app |
| SQL statement rejected | The message gives the reason and position; check the **Compatibility** tab in SQL Query |
| A solution import is missing or looks old | Press **Refresh** and choose **Full history**. If a note says that Solution History could not be read, queued imports are not shown |
| Flow Connection Reference Switcher is locked, with a red box | You need the role *System Administrator* or *System Customizer*. Ask your administrator, then select **Check again** |
| GOD Mode or Logical Names does nothing | Open a record form in a CRM tab of the selected environment, then try again |
| A trace log or audit history is empty | Check that trace logging or auditing is switched on, and your filters |
| A role shows *No match in BU* | Create or import the role in the target's business unit |
| Editors stay blank | Close and reopen the console tab; if it persists, reload the extension |
| Web file shows no preview | Only `.css`, `.js`, `.txt` open in the editor; images, video, audio, fonts and PDFs show a preview; other types show their details only |
| Site Transfer: a table is greyed out | It does not exist in the target, or PPSC cannot tell which website it belongs to; the reason is shown on hover |
| Site Transfer: "The target holds an empty record with the same id" | Turn on **Fill empty records left by an earlier import** in Options and move again |
| Site Transfer: "Not moved because the record they belong to is not in the target" | Fix the parent's problem, or tick its table, and move again |
| Site Transfer: "Another page already takes this place in the target" | The target has its own page with the same address or language. Check it, remove it there if it is not needed, and move again |
| Connection string: "AADSTS9002326: Cross-origin token redemption" | Use the user name only, without password or client secret, and sign in with the code |
| Connection string: "AADSTS50076" or similar | MFA is required: use **Connect with MFA / code sign-in** |
| Connection string: sign-in rejected for the client secret | The app needs an application user in the target environment with a suitable role |
| Shortcut does nothing | Check for conflicts at `edge://extensions/shortcuts` (Chrome: `chrome://extensions/shortcuts`) |
| Errors after an update | Refresh the CRM tabs. If it persists, turn PPSC off and on again in `edge://extensions` (Chrome: `chrome://extensions`) |

## FAQ

**Can I keep PPSC open while I work in a form?**
Yes. The side panel stays open while you change pages and tabs. See [the side panel](#the-side-panel).

**Does PPSC store my password or token?**
No. Normal use relies on your own browser session. For connection strings, credentials are held in memory only and discarded as described in Part 4. PPSC has no server; nothing is sent anywhere except to your Dataverse environment (and, if you choose the MyMemory engine for translation, the label text you are translating).

**Does GOD Mode change my form for other users?**
No. It only changes the form in your browser tab. Reload or **Restore form** brings it back.

**Does PPSC respect my security role?**
Yes. Dataverse checks every request against the account that makes it. See [Security roles and permissions](#23-security-roles-and-permissions).

**Can I use PPSC on a production environment?**
Yes, with care. Writes ask for confirmation and the heaviest ask for the environment name. You can mark an environment **read-only** to make every write impossible.

**Why can't I edit a web resource in JavaScript Manager?**
It is a managed component, Microsoft-generated code, or marked not customizable. These are locked by design. Make an unmanaged copy under your own prefix if you need to change behaviour.

**Why does the same file or site appear only once in Code Studio?**
Sites and web files that exist in more than one Power Pages data model are merged by name. The enhanced-model copy is preferred. Snippets and web pages are never merged: they are listed once per language.

**Can Site Transfer move the enhanced (`powerpagecomponent`) model?**
Not yet. It moves `adx_` and `mspp_` sites. Code Studio can edit all three models' web files.

**Where is the Operation Log?**
System → **Operation Log**. It lists every request PPSC sent, locally on your machine.

**How do I reset my favourites to the default?**
Add and remove favourites in **Customize** until the list matches the [default list](#26-tools-for-the-page-you-are-on-recent-tools-and-favourites).

---

# 6. Appendix

## 6.1 Keyboard shortcuts

| Shortcut | Action | Where |
|---|---|---|
| `Ctrl + Shift + P` | Open the full console | Browser-level (change at `edge://extensions/shortcuts`, Chrome: `chrome://extensions/shortcuts`) |
| `Alt + Shift + C` | Copy the current record ID | Browser-level |
| `Alt + Shift + L` | Toggle logical names | Browser-level |
| `Alt + Shift + A` | Open All Attributes | Browser-level |
| Side panel, GOD Mode, Form Inspector | Unassigned by default | Assign at `edge://extensions/shortcuts` (Chrome: `chrome://extensions/shortcuts`) |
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
| Bypass plug-ins / suppress flows (Record Workbench, SQL Query, JSON, Data Migrator) | Bypass Custom Business Logic |
| Trace logging setting | System Administrator |
| Publishing web resources and metadata | System Customizer or System Administrator |
| Plugin Registration Manager, Solution Component Mover, Table Icon Manager, File & Image Size Manager, Modern Theme Designer, editing options in Option Set Explorer | System Customizer or System Administrator. To change the value of an option, also read and write on every record that has it |
| Flow Connection Reference Switcher | The role System Administrator or System Customizer, checked by name; without it the tool is locked. Also read on Connection Reference, read and write on Process (the flows), and access to the connection behind the new reference. Saving as *The owner of each flow* also needs Act on Behalf of Another User |
| Document Template Manager | Create, write and delete on Document Template (or Personal Document Template), in the target too |
| Security role assignment | Assign role privileges in the target business unit |
| SQL Query data changes, Bulk Update from FetchXML, Audit restore | The normal create, write or delete privilege on the table |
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
