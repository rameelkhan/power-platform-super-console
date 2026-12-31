# Test results

Run: `npm test` (Vitest 2.1.9, jsdom). Date: 2026-12-03. Node 24.19.

**All tests use mocked Dataverse responses and a mocked `chrome.*` API (`tests/setup.ts`, `tests/helpers.ts → MockTransport`). They do not prove behaviour against a real environment.** Real-environment validation: see MANUAL_TESTING.md (pending).

```
 ✓ tests/postman.test.ts            (8 tests)
 ✓ tests/pageFunctions.test.ts      (7 tests)
 ✓ tests/generators.test.ts         (6 tests)
 ✓ tests/dataverseClient.test.ts    (14 tests)
 ✓ tests/storage.test.ts            (8 tests)
 ✓ tests/utils.test.ts              (10 tests)
 ✓ tests/executionOptions.test.ts   (18 tests)
 ✓ tests/recordEditor.test.ts       (41 tests)
 ✓ tests/impersonation.test.ts      (19 tests)
 ✓ tests/metadataServices.test.ts   (24 tests)
 ✓ tests/components.test.tsx        (8 tests)
 ✓ tests/shells.test.tsx            (3 tests)
 ✓ tests/popupAndTransport.test.ts  (6 tests)
 ✓ tests/accessAndFavorites.test.tsx (8 tests)
 ✓ tests/godModeAndValues.test.tsx  (7 tests)
 ✓ tests/formFillerBulk.test.tsx    (4 tests)
 ✓ tests/auditingManager.test.ts    (11 tests)
 ✓ tests/dataMigrator.test.ts       (26 tests)
 ✓ tests/newToolsUi.test.tsx        (3 tests)
 ✓ tests/polymorphicLookups.test.tsx (10 tests)

 Test Files  20 passed (20)
      Tests  241 passed (241)
```

Static checks: `npm run typecheck` (strict tsc) passes; `npm run lint` passes with 0 errors (1 hook-dependency warning in PortalCodeEditor.tsx). `npm run build` and `npm run package` succeed (`release/ppsc-2026.12.20.4.zip`, 209 files, zip integrity verified).

## Added: SQL Query, Query Converter and Solution Import Status (2026-12-20)

`sqlQuery.test.ts`, `sqlQueryUi.test.tsx`, `queryConverter.test.ts` and `importStatus.test.tsx`. Vitest reports unhandled errors from importing Monaco workers under jsdom (`monacoSetup.ts`), as it did before these changes. Not run against a live environment.

## Update 2026-12-22 (release 2026.12.22.1)
`npm test`: 44 files, 535 tests passed (mocked). New suite `tests/powerPagesAndSecurityTools.test.tsx` (11 tests) covers email-template placeholder syntax and filtering, Power Pages scope / permission mapping for the three data models, permissions by table and by role, user role index (direct and through teams), merged table access, users-with-table-access, the Power Pages section and collapse / expand of one or all sections (state remembered). `npm run build` (typecheck, icons, both bundles) succeeded. Real-environment validation is still pending (see MANUAL_TESTING.md section 4).

## Update 2026-12-22 (second round)
Added tests for placeholder type and sample results, the fallback between association entity-set names (the `teammembershipscollection` 404), the Power Pages table summary and the sidebar search (`tests/powerPagesAndSecurityTools.test.tsx`, now 15 tests). `npm run build` succeeded. Real-environment validation is still pending.

## Update 2026-12-22 (release 2026.12.22.2: Code Studio forms and root parent pages)
New tests `portalForms` and `portalFormPane` cover: root-page filtering (classic, standard, enhanced), content mapping of table permissions, create / update of table permissions, web roles and site markers on enhanced (component) and standard / classic (table) sites, role↔permission links in both directions, and the form pane (open, edit, save, and that no delete is offered). All with mocked Dataverse responses; not yet run against a live site.

## Update 2026-12-24 (Site Transfer: empty target records and readable problems)
New suite `tests/portalMoveProblems.test.tsx` (7 tests): failed links, files and stopped tables are listed by cause; an empty target record is filled and its children move; a record holding anything is never written; nothing is written when the option is off and children are reported as a consequence; too-long names are stopped before sending. Mocked responses only; the cause was confirmed with read-only queries on real environments, the repair itself has not been run against one.

## Update 2026-12-24 (import status, portal access checker, Site Transfer grid)
`importStatus.test` was rewritten for the joined list (matching, status, one source missing, failed refresh). New `portalAccess.test` covers scopes, parent permissions, inherited roles, page rules, parent names and column filters. Mocked responses only; not yet run against a live environment.

## Update 2026-12-24 (release 2026.12.24.1: plug-in registration, assembly backup, solution component mover)
New suites `pluginTools.test` (16 tests) and `solutionMover.test` (9 tests). The DLL reader was also compared with .NET's own answer on 325 files (324 from the .NET Framework folder, 63 of them not .NET, and one sample plug-in): every normal DLL matched in name, version, culture and key; the 4 differences were 3 precompiled native images and 1 module, which cannot be registered. Everything that talks to Dataverse was tested with mocked responses only.

## Update 2026-12-24 (release 2026.12.24.2: Document Template Manager, Table Icon Manager, Modern Theme Designer)
`npm test`: 53 files, 640 tests passed. New suites `documentTemplates.test` (9 tests), `tableIcons.test` (13 tests) and `modernTheme.test` (11 tests). The Word file repair is tested on compressed files built in the test and read back with Node's own zlib, not on a file from a real environment. Everything that talks to Dataverse was tested with mocked responses only. The built extension was also opened in headless Chrome with sample data: all 55 tools opened without errors.

## Update 2026-12-26 (release 2026.12.26.1: rail and side panel, quick toggles, find on form, compare, bulk FetchXML, audit restore, accessibility)
`npm test`: 56 files, 702 tests passed (the 24 "Errors" Vitest also lists are the known Monaco import in jsdom, unchanged). New suites `railAndPanel.test`, `newRecordTools.test` and `columnAndCommandBar.test`.

**Freeze when a tool opened from the rail**: reproduced with the real extension in headless Edge on a simulated form of 300 fields where every Client API call takes 1.5 ms. Before: page blocked for 10.3 s in one piece, fields shown after 11.1 s, and still blocked for 10 s after the panel was closed. After: no block over 50 ms, fields shown after 6.1 s, no calls after closing. Record Workbench: 4,500 form calls before, none after.

The other operations on the same form, longest block before and after: GOD Mode on 3.6 s and off 2.3 s, Logical Names on 2.7 s and off 0.9 s, fill fields 1.4 s, clear fields 0.9 s, the rail's unsaved check 0.5 s; now none over 50 ms. Form Inspector and Form Data Filler reads: about 0.1 s.

Console: all 63 tools opened, and searched where they have a search box, with collections of 1,500 items: longest block 0.1 s (Option Set Explorer was 0.6 s). Tools whose sample answer is empty were only opened. A FetchXML result of 5,000 rows is now drawn 200 rows at a time.
 The built `dist/` was also loaded as a real extension in headless Edge: the worker, side panel, popup and console start without errors and the toolbar button setting switches between panel and popup. The new screens were rendered in headless Chrome with sample data. **Not yet tried on a real Dynamics 365 form, nor with a screen reader.**

## Coverage by spec area
| Spec test area | Suite(s) |
|---|---|
| Authentication & environment detection | utils, storage, shells |
| Dataverse API client, request generation, pagination | dataverseClient, utils |
| Metadata retrieval | metadataServices |
| Translation handling | metadataServices |
| Environment variable updates | metadataServices |
| Record cloning | metadataServices |
| Audit rendering | metadataServices |
| Web resource updates | metadataServices |
| Postman import/export | postman |
| Data / file generation | generators |
| Storage operations | storage |
| Impersonation: discovery, selection, header injection, CallerObjectId, MSCRMCallerID, activation, deactivation, switching, cross-interface sync, environment isolation, permission errors, expired auth, unsupported operations, explicit authenticated requests, no leakage | impersonation, components |
| Record Inspector editors (text, memo, integer/decimal/double, currency, boolean, local/global choice, multi-select, single/polymorphic/Customer/Owner lookups, date-only, date-time, read-only, calculated/rollup, file/image) | recordEditor |
| Updates: single, multiple, lookup binding, nulls, validation failures, discard/reset, concurrency, API errors | recordEditor, executionOptions |
| Suppression: all 8 combinations, omission, no leakage, none on GET, impersonation compatibility, privilege failure, explicit retry, Production confirmation, concurrent updates | executionOptions, components |
| UI shells (popup quick actions, shared state, console navigation) | shells |

**Command Bar Inspector: slow ribbon** (release 2026.12.26.4). `npm test`: 56 files, 709 tests passed (same 24 known Monaco "Errors"). The built extension was also run in Edge against a local stand-in server that sent the ribbon after 45 seconds: the page button showed after 0.3 s, the rules after 45 s, and a second open took 0.3 s without a new request. Not yet confirmed on a real environment.

## Not covered by automated tests
- The Entra PKCE flow (needs a real tenant).
- The sandbox iframe preview execution (requires the extension sandbox origin).
- Visual browser validation: the Claude-in-Chrome connector was not available during this build, so only jsdom rendering was verified.

## Update 2026-12-28 (Site Transfer: web pages and matching by id)
New suite `portalPageMove.test` (20 tests): parents and root pages first; the wrongly stored Home page repaired, also when Dataverse refuses the real one at first; undone when it stays refused; nothing changed without approval; generated pages in use are kept; a separate Home page is left alone; no duplicates on a second run; no file attached to another page called Home. Mocked responses. Creating a root page and its language page through `mspp_webpage` and through `powerpagecomponent` was compared on a real environment with test pages that were removed again; on 2026-12-28 a real site was then moved with it: pages and web files arrived, two web links were reported that turned out to belong to another site of the source; child records are now checked against their parent's site by id (1 more test, mocked). Copying web file contents from the component's file column (3 more tests) was added after that run and was then confirmed on the real site (83 files); a comparison with the source showed that the web roles of table permissions were missing, because they are kept in the content of each permission. Copying them (4 more tests) was confirmed on the same site for one web role: all 62 of its permissions match the source by id. Mocked tests only for the switch from a refused password to the code sign-in.

## Update 2026-12-28 (Site Transfer: classic `adx_` sites)
New suite `portalClassicMove.test` (7 tests): parents first with their links in the create, ids kept, no generated language pages, existing pages updated without the bypass, no duplicates on a second run, conflicts and pages without a root reported; attachments oldest first with id and date. Mocked responses, modelled on small test records in a real classic environment: a page without a parent was refused, a root page got a generated language page, a second one in the same language was accepted without an error, and with custom logic bypassed nothing was generated. Created-on dates of attachments were kept. No full classic site has been moved yet, and which of several attachments the site serves was not checked. Full run: 737 tests pass; the 24 editor loading errors of `newAdminToolsUi.test` remain. The code for `mspp_` sites is unchanged and its tests pass unmodified.

## Update 2026-12-28 (release 2026.12.28.1)
All 58 test files, 737 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run package` built `release/ppsc-2026.12.28.1.zip` (264 files), and its content was compared with `dist/`. The built extension opened in a headless browser with sample data: console and Power Pages Site Transfer. Permissions and hosts are the same as in 2026.12.26.4.

## Update 2026-12-29 (Playground collections and URLs, form labels per language, icons from a URL)
All 60 test files, 753 tests passed (same 24 known Monaco "Errors"); lint without errors. New suites `formLanguages.test` and `playground.test`, and three more tests in `tableIcons.test`. Mocked responses: the form in the test returns and stores labels only in the user's display language, as Dataverse was reported to do. **Not yet run against a live environment**: switching the display language, saving a label of a column's own choice, and the browser's question for access to one site.

## Update 2026-12-29, second round (form labels through Export / Import translations, file upload in the Playground, fixed icon names)
All 61 test files, 766 tests passed (same 24 known Monaco "Errors"); lint without errors. New suite `translationFile.test`: reading labels of all languages from the translations file, saving through the import, confirming from a new export, and the fallback into the form. More tests in `playground.test` (upload in one request and in parts, Arabic file names) and `tableIcons.test` (names, one web resource per table, optional suffix, a name that is taken). Mocked responses, built from Microsoft's documentation. **Not yet run against a live environment**: the exact content of an exported translations file for form labels, the import, and an upload to a file column.

## Update 2026-12-29, third round (publisher prefix only from the solution in Polymorphic Lookup Manager and Modern Theme Designer)
All 61 test files, 768 tests passed (same 24 known Monaco "Errors"); lint without errors. `polymorphicLookups.test` and `modernTheme.test` now check that nothing can be created without a solution, that the prefix is fixed text, and that edited names follow a change of solution. On a busy computer a few screen tests can time out; run the parts with fewer workers (`--maxWorkers`). Mocked responses; **not yet run against a live environment**.

## Update 2026-12-29 (release 2026.12.29.1)
All 61 test files, 768 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run package` built `release/ppsc-2026.12.29.1.zip` (264 files; archive and manifest version checked). New in the manifest since 2026.12.28.1: the optional host permission `https://*/*`, not granted at installation (see [PERMISSIONS.md](PERMISSIONS.md)). Mocked responses only; not run against a live environment.

## Update 2026-12-29 (File & Image Size Manager)
All 62 test files, 777 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. New suite `columnSizes.test` (9 tests): limits per type, the full definition sent back with only the size changed, one publish per table, full images only when asked, sizes that did not stick, failed publish, cancel, and the table picker. Mocked responses, built from Microsoft's documentation. **Not yet run against a live environment.**

## Update 2026-12-29 (favourites in the console sidebar)
All 63 test files, 780 tests passed (same known Monaco "Errors"); lint without errors; `npm run build` completed. New suite `sidebarFavourites.test` (3 tests): a starred tool is listed under Favourites and in its own section, is saved apart from the side panel's favourites, quick clicks are all kept, and the search covers both places, also when sections are collapsed.

## Update 2026-12-29 (release 2026.12.29.2)
All 63 test files, 780 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run package` built `release/ppsc-2026.12.29.2.zip` (264 files; archive and manifest version checked). Permissions and hosts are the same as in 2026.12.29.1. Mocked responses only; not run against a live environment.

## Update 2026-12-30 (Option Set Explorer: editing options)
All 64 test files, 807 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. New suite `choiceEditor.test` (27 tests): add, change, order and remove for global and local choices, labels in every enabled language, cleared texts, status reasons and statuses, suggested values, the record count before a removal, value changes with the records moved (multi-select, status reasons, shifted and exchanged values, blocked records, cancel), partial failures, failed publish, changes by someone else, and read-only mode. Mocked responses, built from Microsoft's documentation. **Not yet run against a live environment.**

## Update 2026-12-30 (table picker)
All 65 test files, 817 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. New suite `tablePicker.test` (10 tests): order of the matches, search by display name, keyboard, Escape and leaving, CRM tab and recent tables, custom filter, clearing, tables that cannot be read, a list given by a tool, dialogs, suggestions, and the disabled and required states. The built extension was also opened in a headless browser with sample data, in the dark and the light theme. **Not yet run against a live environment.**

## Update 2026-12-30 (date conditions)
All 66 test files, 827 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. New suite `dateCondition.test` (10 tests, also run in the New York and Riyadh time zones): relative and fixed conditions as whole days and as minutes, week and year boundaries, missing or reversed dates, the queries sent, the boxes shown per condition, optional times, Yesterday / Tomorrow, `Esc` in a dialog, and how the Record Cloner stores each kind of date. Audit History, Plugin Trace Logs and Site Transfer were also opened in a headless browser with sample data. The full suite can time out when the computer is busy; `npx vitest run --maxWorkers=4 --minWorkers=1` avoids that. **Not yet run against a live environment.**

## Update 2026-12-30 (Document Template Manager buttons)
All 66 test files, 828 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. One new test in `documentTemplates.test`: *Upload New*, *Edit* before *Download*, and editing by clicking the name. The screen was also viewed in a headless browser with sample data.

## Update 2026-12-30 (Option Set Explorer: auto-translate)
All 66 test files, 831 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. Three new tests in `choiceEditor.test`: filling untranslated labels and descriptions with the *auto* mark and saving them, ticked and new options without removed ones, and consent for the web service / one language only. The screen was also viewed in a headless browser with sample data and a stand-in translator; no real translator was called. **Not yet run against a live environment.**

## Update 2026-12-30 (Document Template Manager: Upload New)
All 66 test files, 831 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. The test of the template buttons now also drops files in the upload and edit windows, including files of the wrong type. The button and the window were viewed in a headless browser with sample data.

## Update 2026-12-30 (Drop areas in nine tools)
All 67 test files, 836 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. New `fileDrop.test` (5 tests): file types, disabled state, dropping on an editor, the import window and an unusable migration file; the web file test now also refuses a dropped replacement after *Cancel*. The screens were viewed in a headless browser with sample data. **Not yet run against a live environment.**

## Update 2026-12-30 (Power Pages Code Studio: faster loading)
All 68 test files, 837 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. The columns of all portal tables are now read at the same time, with one request per table instead of five. In a headless browser with sample data and 300 ms per request, the first list appeared after about 1.6 s (13 requests); the version of 2026-12-29 needed about 3.4 s (41 requests). New `portalLoad.test`. **Not yet timed against a live environment.**

## Update 2026-12-30 (release 2026.12.30.1)
All 68 test files, 837 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run package` built `release/ppsc-2026.12.30.1.zip` (266 files; archive and manifest version checked). **Not yet run against a live environment.**

## Update 2026-12-30 (sleeping CRM tabs, plug-in classes)
All 69 test files, 841 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. New `sleepingTabs.test` (4 tests) runs the background worker against a fake browser: a sleeping tab is waited for once instead of at every request, a tab the browser reports as frozen is skipped at once, it is used again when opened, and a write is never repeated after a network error. The steps and images of an assembly are read up to six requests at a time. **Not yet run with a really frozen tab or against a live environment.**

## Update 2026-12-30 (lists read in parallel)
All 70 test files, 847 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. Table Automation Explorer, User Security Explorer, Table Permissions by Role, Solution Component Mover, Audit Administration (record review), column dependencies, the usage count of Option Set Explorer, Table Icon Manager, Form Data Filler and the site list of the Power Pages security tools no longer read one group after another, but a few at a time (at most 6 per list, 10 for solution components, 4 for audit histories). New `parallel.test` (6 tests): order, limit, errors, and the results of four of these tools. Saving, moving and deleting still happen one by one. **Not yet run against a live environment.**

## Update 2026-12-30 (scripts in Field dependencies)
All 71 test files, 858 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. New `scriptUsage.test` (11 tests) covers the kinds of use, columns with a similar name, comments, everyday words, minified code, constants across files, HTML pages, forms, view icons, classic and modern commands, library dependencies, and a command bar that cannot be read. The screen was checked with sample data. **Not yet run against a live environment.**

## Update 2026-12-30 (slow assembly updates, dated DLL copy)
All 71 test files, 862 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. New tests: an assembly update gets 280 seconds, an update that finished without an answer is accepted, an unknown result is reported without touching the classes, the background worker stays awake while it waits, and the name of the saved DLL. **Not yet run against a live environment.**

## Update 2026-12-30 (names in plug-in messages)
All 71 test files, 863 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. A new test saves and refuses an assembly, a step and an image, and checks that each message has the names. **Not yet run against a live environment.**

## Update 2026-12-30 (column picker, command bar on request, notifications)
All 72 test files, 866 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. New `fieldDependenciesView.test` (3 tests): one column picker that starts only for a chosen column, the command bar is read only when asked for, and a notification stays open while it is read. The screens were checked with sample data. **Not yet run against a live environment.**

## Update 2026-12-30 (release 2026.12.30.2)
All 72 test files, 866 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run package` built `release/ppsc-2026.12.30.2.zip` (267 files; archive and manifest version checked). **Not yet run against a live environment.**

## Update 2026-12-31 (Document Template Manager: damaged templates, Word fields, several files)
All 72 test files, 871 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run build` completed. New tests in `documentTemplates.test`: replacing or copying a file keeps `clientdata` (data range, columns, visibility), damaged files are refused or reported, several files are matched by name and type, and *Word fields* refreshes columns and relationships without touching the document. Three real Word templates were given another type code and a refreshed field list with the PPSC code and opened in Microsoft Word (automated, with its messages switched off): they opened without an error, and every content control was still mapped. **Not yet run against a live environment**, in particular generating a document from a replaced Excel template.

## Update 2026-12-31 (release 2026.12.31.1)
All 72 test files, 871 tests passed (same 24 known Monaco "Errors"); lint without errors; `npm run package` built `release/ppsc-2026.12.31.1.zip` (267 files; archive and manifest version checked). **Not yet run against a live environment.**

## Update 2026-12-31 (Power Pages Code Studio: languages, search while typing)
All 72 test files, 873 tests passed (36 known Monaco "Errors": 12 more than before, from two new tests that open the Code Studio); lint without errors; `npm run build` completed. The new test runs for `adx_` and `mspp_`: a snippet with the same name is listed once per language with its label, the list is filtered by name and language while typing without a request to Dataverse, and the *Go* button is gone. **Not yet run against a live environment.**

## Update 2026-12-31 (Power Pages Code Studio: language colours)
All 73 test files, 876 tests passed (same 36 known Monaco "Errors"); lint without errors; `npm run build` completed. New `languageBadge.test` (3 tests): Arabic always blue and English always green by code or name, a look of its own for each of 45 other languages without blue or green, and regional variants. The labels were viewed in a browser in the dark and the light theme. **Not yet run against a live environment.**

## Update 2026-12-31 (release 2026.12.31.2)
All 73 test files, 876 tests passed (same 36 known Monaco "Errors"); lint without errors; `npm run package` built `release/ppsc-2026.12.31.2.zip` (267 files; archive and manifest version checked). **Not yet run against a live environment.**

## Update 2026-12-31 (new tool: Flow Connection Switcher)
All 74 test files, 888 tests passed (same 36 known Monaco "Errors"); lint without errors; `npm run build` completed. New `flowConnections.test` (12 tests): only the reference changes and every other character of the flow stays, similar names are not touched, missing references are found, flows are saved as their owner (in the tab or through the background worker) and not at all when Dataverse does not run the test as the owner, a refusal does not stop the others, newer edits are not overwritten, the flow is read back after a timeout, cancel, read-only mode, backup, undo and undo from file. The screen was viewed with sample data in both themes and in a narrow window. **Not yet run against a live environment.**

## Update 2026-12-31 (release 2026.12.31.4)
All 74 test files, 888 tests passed (same 36 known Monaco "Errors"); lint without errors; `npm run package` built `release/ppsc-2026.12.31.4.zip` (269 files; archive and manifest version checked). **Not yet run against a live environment.**

## Update 2026-12-31 (release 2026.12.31.5)
Flow Connection Switcher is locked without the role System Administrator or System Customizer. All 74 test files, 894 tests passed (same 36 known Monaco "Errors"); lint without errors; `npm run package` built `release/ppsc-2026.12.31.5.zip` (270 files; archive and manifest version checked). Six new tests: locked with another role, with no role and when the roles cannot be read (only *Check again* is usable, no flows or references are read); open with either role, in any case or through a team; *Check again*; the impersonated user's roles count. The locked and open screens were viewed with sample data, the locked one in both themes and in a narrow window. **Not yet run against a live environment.**

## Update 2026-12-31 (Flow Connection Reference Switcher in four steps, two tools renamed)
*Flow Connection Switcher* is now *Flow Connection Reference Switcher*, and *Table Automation Explorer* is now *Table Dependency Explorer*; earlier entries keep the old names. All 74 test files, 894 tests passed (same 36 known Monaco "Errors"); lint without errors; `npm run build` completed. The screen test now follows the steps: one question at a time, *Next* only after an answer, going back keeps the answers, review, confirmation, result, undo and start again. All steps were viewed with sample data, the review in both themes and in a narrow window. **Not yet run against a live environment.**

## Update 2026-12-31 (release 2026.12.31.7)
All 74 test files, 894 tests passed (same 36 known Monaco "Errors"); lint without errors; `npm run package` built `release/ppsc-2026.12.31.7.zip` (270 files; archive and manifest version checked). All links inside the user guide were checked. **Not yet run against a live environment.**
