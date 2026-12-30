# Manual testing guide (development Dataverse environment)

Use a **non-production** environment. Record results in the "Real-env" column of FEATURE_MATRIX.md.

## 0. Preparation
- User A (you): System Customizer or System Administrator, **plus the Delegate role** (prvActOnBehalfOfAnotherUser).
- User B: enabled, licensed, with an Entra object ID and a *restricted* role (e.g. Salesperson) so the difference is visible.
- Optional user C without Delegate, to test failures.
- Turn on plug-in trace logging (All) and auditing for Account.
- Create an Account with a primary contact, a choice, a currency value, an image and (optionally) a custom file column.
- Load `dist/` unpacked; keep the service-worker console open.

## 0a. Rail, side panel and accessibility
1. Reload the extension, then an account record. The rail shows the environment colour and your initials. Change a field: the unsaved count appears; select the field in the list and check the form jumps to it.
2. Click the toolbar button: the side panel opens. Go to another record: the context follows. Open Find on Form, go to a third record: the panel offers **Use this page**.
3. From the rail open a tool with the panel closed, then with it open. Set *Toolbar button opens* to a popup and back.
4. **Quick toggles**: blur on a form, a list and the timeline; reload (still blurred); highlight; collapse; **Turn all off**.
5. **Find on Form**: compare the reasons with a field hidden in the form design, one hidden by a business rule, a calculated column and a column with column security.
6. **Debug Switches**: change a field, choose *Reload this page* (warning), then switch each part off in a new tab. Check Live monitor and Command Checker appear.
7. **Audit restore**: change a text, a lookup and the status, restore them one by one; repeat while another user saves the record (refused).
8. **Compare**: two accounts, two users with a team role, two roles; check a few values by hand.
9. **Bulk Update from FetchXML** on test records: update a choice and a lookup, untick one record, then delete. Try a query with a 1:N join and with `top`.
10. **Large form** (hundreds of fields, scripts): open Find on Form and Record Workbench from the rail; scroll and type in the form meanwhile; close the panel while it still reads. The page must stay usable and no "page unresponsive" message may appear.
11. **Command Bar Inspector**: the page's buttons must show within seconds, also while the rules are still being read. Reopen it in the console: no second wait. Compare *Shown* with the real bar on a form and a list; check a button hidden by a value rule, a script and a missing privilege.
12. **Column Metadata**: a text, a lookup, a choice, a formula and a secured column. With *Logical columns only* on, `createdby` is listed and `createdbyname` is not, also in the CSV; off, both are. Copy one section, the choices of a choice and a multi-select column, and *Copy all*; paste into Excel, Word and Notepad.
13. Rail title: the environment type when open, the environment name (also a long one) when hidden, left and right. *Filter tools* with the keyboard only.
14. Without the mouse: rail, panel, Ctrl+K, a table with clickable rows, tabs. Repeat with Narrator or NVDA, with Windows high contrast, with extra large text and with reduced motion.

## 1. Detection & popup
1. Open the Account record → click PPSC. Expect: environment auto-added, type badge, authenticated user = User A, context `account · <id>`.
2. Copy Record ID / Copy Logical Name → paste somewhere and compare.
3. Toggle Logical Names → field labels show ⟨logicalname⟩; toggle again → restored; reload the page → restored.
4. Open Record by ID with a bad GUID → validation error; with a non-existent GUID → "No account record…" message.

## 2. Impersonation acceptance scenario (spec §D)
1. Popup → Impersonation Manager → search User B → inspect roles → **Activate**.
   Expect: success toast stating that WhoAmI returned User B; banner "IMPERSONATION ACTIVE / Authenticated as A / Acting on behalf of B".
2. Popup → Web API Quick Request `WhoAmI` → `UserId` = User B; the response bar shows "as User B (CallerObjectId)".
3. Open Full Console → the banner is still shown. Playground `accounts?$top=5`: results limited to what User B can read.
4. Record Inspector: update a field → Operation Log shows identity "as User B"; Audit History of the record shows *changed by B (via A)* where calling user is audited.
5. Playground: tick "Send as authenticated user" → WhoAmI = User A.
6. Native CRM UI: with **Also impersonate the CRM page** off, edit a field and save → the audit shows User A. With it on, the audit shows the change made on behalf of User B.
7. Stop Impersonation in the console → popup banner disappears immediately; WhoAmI = User A.
8. Switch environment → no impersonation applied there (environment isolation).
9. Sign in as user C (without Delegate) → activation fails with 403 and the failure panel (target, authenticated user, status, message, troubleshooting).
10. Close and reopen the browser → impersonation is not active (session-only); the last target is pre-selected but not active.

## 3. Record Inspector & suppression
1. All Attributes on the account → the count is larger than the form fields ("On form" badges).
2. Inline-edit text, number, currency, choice, multi-select, boolean, date, lookup (search, page, select), Customer (switch account/contact), Owner (team) → Review & submit → the preview lists original/proposed values and "Normal execution".
3. Execute → HTTP 204 result; values reloaded from the server.
4. Register a custom sync plug-in on Account Update (or use an existing one) → edit → enable **CustomSync** → acknowledge → execute.
   - As a user **with** prvBypassCustomBusinessLogic: no plug-in trace for that update.
   - As a user **without** it: 403 with the privilege hint; no automatic retry; "Review again with suppression disabled" opens a fresh preview with all options OFF.
5. **CustomAsync** → async plug-in/workflow not queued. **Power Automate suppression** → a Dataverse-triggered flow on Account modify does not run.
6. Check with DevTools (service worker → Network is not visible for tab-proxied requests; use the CRM tab's DevTools Network panel) that the PATCH carries exactly the selected headers, and that the next requests carry none.
7. Concurrency: enable If-Match, change the record in another tab, submit → 412 with guidance.
8. Production environment (or mark the DEV env as PROD temporarily): the preview requires typing the environment name.

## 4. Other modules
- **GOD Mode**: on a form with hidden fields/tabs, required fields and locked fields, enable it. Everything should be visible, optional and editable, except columns blocked by field-level security, which are listed. Save a change: Dataverse should still enforce server-side rules. Click Restore form: the original layout comes back. Reload the page: the original layout comes back.
- **Form Inspector**: same checks as the former GOD Mode inspection tabs.
- **All Attributes values**: `createdby` shows a GUID and `createdbyname` shows the user name; `industrycode` shows the number and `industrycodename` shows the label.
- **Playground**: a request with a very long `$select`/`$expand` keeps the layout inside the window (the URL preview wraps and scrolls). **Save to collection** with a new collection and into a folder; **Save as**; **New request** from the ⋯ menu. An imported GET request shows its query in the URL box. Upload a small PDF, a file over 16 MB and a file with an Arabic name with **PATCH** and body type **file** to a file column, then download each and compare.
- **Env Vars**: edit a current value, create one where missing, delete one, edit a JSON default with invalid JSON (blocked); check related solutions.
- **Translations** (provision a second language): load Account with the main form, edit a column label and a tab label for language 2, preview, save & publish, then switch the user language and verify. Check that tab and section labels of language 2 are shown after loading, that the message above the table names the solution they came from, that a changed section name of language 2 is confirmed after saving and visible in the app, that your own display language is unchanged afterwards, and that a label of a column's own choice and of a global choice are both saved. Export CSV, edit, import, check validation messages.
- **Audit History / Admin**: record history matches the CRM audit view; analysis counts; DeleteRecordChangeHistory on a test record (typed confirmation).
- **Plugin traces**: filter by correlation ID from a failing trace; expand the stack; export.
- **JavaScript Manager**: open a form library, edit, check that the draft persists after reopening, diff, run a preview with the entry function, save (snapshot created), publish, and confirm the form uses the new version.
- **Cloner**: clone the account with an overridden name and a child relationship; open the new record.
- **Form Filler**: generate, fill, verify the form is dirty and not saved; generate a PDF, select two or more file columns, upload in bulk (check the per-column results and the file names), open the files. Open Form Data Filler from the popup: it should stay in the popup.
- **Playground**: import a Postman collection containing scripts/auth → warnings shown and nothing executed; export and re-import; paging with `Prefer: odata.maxpagesize=2` and Next page; `$metadata` explorer.
- **Read-only mode**: enable it → every write is blocked before sending (no network request visible).

- **Code Studio loading**: open it in a freshly loaded console on a slow environment; the component list and the first records appear within a few seconds, and every component still lists its records (classic `adx_` and `mspp_`).
- **Code Studio forms**: pick *Table permissions*; create one (Contact scope, Read, a role), save, reopen it and check the role is ticked; edit and save; check there is no Delete button. Do the same for a web role (tick a permission) and a site marker. Check *Table Permissions by Table* shows the change after Reload. On a site with several languages, check the *Parent page* list shows each page once.
- **Sections**: collapse one sidebar section, then **Collapse all** and **Expand all**; reload the console and check the state is remembered; the Home page keeps its own state; the *Power Pages* section holds Code Studio, Site Transfer and the three security tools.
- **Site Transfer problems** (non-production target with empty `powerpagecomponent` rows): the confirmation shows how many empty records will be filled; after the move a filled form opens in the Power Pages Management app with its metadata; switch the option off and check nothing is written to those rows and the causes are grouped; a name over 100 characters is listed before the move.
- **Plugin Registration Manager** (on a DEV environment): register a signed DLL into a solution, add an Update step with filtering columns and a pre-image, check that it fires, disable it (a red **Disabled** label shows), update the DLL with a new class, then unregister the assembly. Compare with the Plug-in Registration Tool.
- **Plugin Assembly Backup**: download one DLL and a ZIP; compare the DLL's hash with the original file; include an assembly from a plug-in package.
- **Solution Component Mover** (two test solutions): copy a web resource, move a table that has selected columns, and check both solutions in the maker portal; confirm the components still exist.
- **Document Template Manager** (two test environments): copy a Word template of a custom table whose type code differs, generate a document from it in the target and check the values and header/footer fields; repeat with *Replace*; copy an Excel template and a personal template; upload the same .docx with *Upload New*, once by choosing it and once by dropping it in the window; open *Edit* with the blue button and by clicking the name, and replace the file by dropping one; drop a file of another type and one next to the area (nothing happens to the page); check the copied status and ID.
- **Table Icon Manager** (DEV): assign a gallery icon, an uploaded SVG, one from a URL (a site that allows it, and one that needs **Allow and get icon**; check that the site access is gone afterwards) and an existing web resource; the name is `<prefix>_/images/entity/<table without prefix>.svg` and cannot be edited; two tables get two web resources; assigning another picture to the same table without a suffix is refused and the table stays selected; it works with a typed suffix and with **Random**, and the first web resource is unchanged; reload an app and check the navigation, light on dark; check the table's other settings and translated labels are unchanged; remove an icon and check the default returns.
- **Option Set Explorer, editing** (DEV with at least two languages): on a global choice and on a local one, add an option with a label in every language, change one language only and check that the others stay, clear one label, set and clear a colour, change the order, and remove an option that a record uses (the warning shows the count, also for a multi-select column). Check the app in each language and that the choice is in the chosen solution. Add a status reason to each status; change Yes/No and Status labels. Change the value of an option that records use, on a local, a multi-select and a global choice: the records get the new value, the label stays, the old option is gone; repeat with a record that a plug-in blocks and with **Cancel** (both options stay), and with the bypass and flow options. Change 0 → 1 and 1 → 2 in one save, and exchange two values, with records on both options: every record keeps its label. Edit the same choice in two windows: the second save is refused. Repeat in read-only mode (button off) and on a locked managed choice. **Auto-translate**: with Chrome's translator and with MyMemory (off until consent), fill untranslated labels, then ticked options only; check the *auto* marks, edit one, save, and compare the labels in each language.
- **File & Image Size Manager** (DEV): pick a table and check that only its columns are listed; raise a file column to 128 MB in a solution, then upload a file above the old limit in the app; raise an image column to 30 MB with and without **Also store full images**; lower a size again; check that labels in other languages and the required level are unchanged, that the column is in the solution, and that a locked managed column cannot be selected.
- **Polymorphic Lookup Manager** and **Modern Theme Designer**, prefix: without a solution nothing can be created; with one, its prefix is shown as fixed text in every new name and changes when you switch to a solution of another publisher, also after you edited the rest of the name.
- **Modern Theme Designer** (DEV): create a theme with a logo and own header colours, apply it to one app, reload and compare; apply it to the environment with and without *Publish all*; open the theme in use, change it, save; check the previous theme can be applied again.
- **Portal User Access Checker**: for a test contact, compare a record they can and one they cannot see on the site (Contact, Account and Parent scope), a page restricted to a web role, and the anonymous visitor.
- **Site Transfer pages** (`mspp_`, non-production): move a site with child pages and more than one language into an empty target; check the page tree, that each page has one language page per language, and that files sit under Home. On a target with a wrongly stored Home page, cancel the repair and check nothing was written, then approve it and check the extra page is gone. Run the move a second time and check there are no duplicates.
- **Site Transfer, classic site** (`adx_`, non-production target): move a site with child pages and two languages; check that each page has one language page per language with the ids of the source, and that a web file with several attachments shows the same version as the source. Run it again and check there are no duplicates.
- **Site Transfer grid**: advanced form metadata shows step and form, basic form metadata its form; filter each column and use *Untick shown*.
- **Table picker** (console and side panel, light and dark): with a record open, its table is on top; search by display name, by logical name and by two words; choose with mouse and keyboard; `Esc` and clicking elsewhere keep the earlier table; clear it; near the bottom of the window the list opens upwards; choose a table in one tool and find it under *Recent* in another; scroll through *All* in an environment with hundreds of tables. Check it in the dialogs too (plug-in step, template upload): the list is not cut off and `Esc` closes only the list. Also Plugin Trace Logs, Document Template Manager, Polymorphic Lookup Manager, Portal User Access Checker, a table field of a Power Pages form, and the target table when searching a lookup.
- **Drop areas** (light and dark): drop a file from Explorer in Plugin Registration (register and update), Code Studio (new web file, a web file without content, on an open web file: asks first, *Cancel* changes nothing), Table Icon Manager, Data Migrator, Playground (file body and Postman import), Modern Theme Designer, Translation Manager and on the query in FetchXML Builder (Builder and FetchXML tab: the file is opened, not pasted into the editor). In each: choose by click, drop a wrong type (refused), and drop next to the area (the page stays). Text can still be dragged inside the editors.
- **Date conditions**: in Audit History (both modes), Audit Administration → Analysis and Plugin Trace Logs try *Today*, *Yesterday*, *Last X days*, *On*, *Greater than* with and without a time, and *Between*; compare the entries with the range shown. In Site Transfer fetch with *Last week* and *On* for an `adx_` and an `mspp_` site, choose *On* without a date (*Fetch records* and *Move* are off), and use the date filters in the *Created* and *Modified* columns. Near the right and bottom edge, and in dialogs, the calendar is not cut off and `Esc` closes only the calendar. In Record Cloner override a date-only and a date-time column and check the stored values; run a custom API with a date parameter.
- **Sidebar favourites**: star two tools; they appear under *Favourites* and stay in their own section; search for one and see it in both; collapse the section, reload the console and check stars and state are kept; remove one from each place; check the icon-only sidebar, and that the side panel's favourites did not change.
- **Sidebar**: section titles look different from tool names; type "web role" in *Find a tool* and only Power Pages remains; clear it.
- **Email Template Properties**: generate for `contact`; check each row shows a placeholder type and a sample result; copy `{!contact:parentcustomerid/@name;}` into an email template body and send a test email from a contact (value appears); check a date column offers `/@date` and `/@time`; run *All custom tables* and export CSV.
- **User Security Explorer**: pick a user with a direct role and a team role; both appear (team badge named); compare the table matrix with Access Checker for one table. In *All users*, filter by one role and confirm the user list against Security → Roles.
- **Users with Table Access**: pick `account`; check a user who only has the role through a team is listed with the team in *Through*.
- **Power Pages security** (a site with web roles and table permissions; repeat on each data model you have): *Table Permissions by Table* for a table shows the same web roles as the Power Pages Management app; *Web Role Permissions* lists the same permissions as the role's Table Permissions subgrid, and its Contacts tab matches the role's contacts; *Contact Web Roles & Access* for a contact whose account holds a role shows the role as "account".

## 5. SQL Query, Query Converter and Solution Import Status
- **SQL Query**: run a SELECT with a join; INSERT, UPDATE and DELETE on test records; check the confirmation word; repeat with **One transaction** and force one failure (nothing changes).
- **Skipping business logic**: on a table with a plug-in and a flow, tick each option in turn and confirm in plug-in traces and flow run history that only the selected logic is skipped, including inside a transaction.
- **Query Converter**: convert the sample query between all three formats and Test run each.
- **Solution Import Status**: compare the list with Solution History in the maker portal (each import once, same result); start an import and watch it go from pending to completed without pressing Refresh; open a failed import and check its error; switch to *All operations*.
- **CSV exports**: export a SQL result with empty lookups and choices; label, value or ID, and table columns stay together.
