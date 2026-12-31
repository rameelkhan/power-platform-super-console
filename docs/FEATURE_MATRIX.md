# Feature implementation matrix

Status legend
- **Tested (mocked)**: implemented, with automated tests against mocked Dataverse/chrome APIs.
- **Implemented**: code complete and compiles; covered by type checks and UI smoke tests only.
- **Real-env**: validated against a live Dataverse environment. **No feature has been validated against a real environment yet.** No Dataverse dev environment was available during the build; use [MANUAL_TESTING.md](MANUAL_TESTING.md).

| # | Feature | Status | Automated coverage | Real-env |
|---|---|---|---|---|
| F1 | MV3 manifest, service worker, content script, injected functions | Tested (mocked) | pageFunctions.test (self-contained serialisation, proxyFetch) | Pending |
| F2 | Environment detection & management | Tested (mocked) | utils.test (URL parsing, host rules, type guess), storage.test (save/detect/active) | Pending |
| F3 | Authentication: browser session tab proxy | Implemented | proxyFetch unit test; client/transport tests | Pending |
| F4 | Authentication: Entra PKCE (optional) | Implemented | none (needs a real app registration) | Pending |
| F5 | Central DataverseClient (headers, retry, timeout, cancel, paging, errors, log, read-only) | Tested (mocked) | dataverseClient.test (14) | Pending |
| F6 | Shared state popup ⇄ console | Tested (mocked) | impersonation.test (cross-interface), shells.test | Pending |
| B | **Impersonation Manager** (discovery, selection, verification, central injection, switch, stop, history, isolation, errors) | Tested (mocked) | impersonation.test (19), components.test (banner) | Pending |
| 1 | Environment Variable Manager | Tested (mocked) | metadataServices.test | Pending |
| 2 | Translation Manager | Tested (mocked) | metadataServices.test (form XML, CSV import validation, apply per API, publish); translationFile.test (form labels through Export / Import translations, fallback); formLanguages.test (form labels per display language, restore, local/global choices); autoTranslate.test (scopes, dedupe, engines, consent) | Pending |
| 3 | Audit History Renderer | Tested (mocked) | metadataServices.test (diff, changedata, RetrieveRecordChangeHistory) | Pending |
| 4 | Audit Administration (supported ops only) | Tested (mocked) | metadataServices.test (DeleteRecordChangeHistory) | Pending |
| 4a | **Auditing Manager** (table & column auditing, bulk, verify, publish) | Tested (mocked) | auditingManager.test (11), newToolsUi.test | Pending |
| 4c | **Polymorphic Lookup Manager** (create multi-table lookup, add/remove/edit tables, delete column) | Tested (mocked) | polymorphicLookups.test (10) | Pending |
| 4b | **Data Migrator** (direct / JSON export / JSON import, lookup engine, GUID strategies, sequencing, relink pass, reports) | Tested (mocked) | dataMigrator.test (26), newToolsUi.test | Pending |
| 5 | JavaScript Manager (+ sandboxed preview) | Tested (mocked) for the service; preview Implemented | metadataServices.test (content, snapshot, drafts) | Pending |
| 6 | Plugin Trace Log Viewer | Tested (mocked) | metadataServices.test (filters, paging) | Pending |
| 7 | Form Inspector (inspection only; formerly GOD Mode) | Tested (mocked) | pageFunctions.test (snapshot) | Pending |
| 7b | GOD Mode (show all / optional / enable all, restorable, FLS-aware) | Tested (mocked) | godModeAndValues.test | Pending |
| 8 | Logical Name Explorer + context menu | Implemented | pageFunctions.test (form structure) | Pending |
| 9a | Create / Update Record | Tested (mocked) | createRecordAndOrdering.test (create editability, payload, POST) | Pending |
| 9 | Record Cloner | Tested (mocked) | metadataServices.test (classification, payload, nav binding) | Pending |
| 10 | Web API Playground + collections + Postman | Tested (mocked) | utils.test (URL/vars/query/send), postman.test (8), playground.test (URL and parameters, saving to collections, file upload) | Pending |
| 11 | Copy ID | Implemented | shells.test (popup) | Pending |
| 12 | Open List | Implemented | URL builder tests | Pending |
| 13 | Open Record by ID | Implemented | URL builder + GUID tests | Pending |
| 14 | **All Attributes → Record Inspector & Editor** | Tested (mocked) | recordEditor.test (41), executionOptions.test (18), components.test | Pending |
| 15 | Option Set Explorer (copyable choice tables; edit options of global and local choices) | Tested (mocked) | metadataServices.test (choice mapping), createRecordAndOrdering.test (HTML/TSV copy), choiceEditor.test (add, change, order, remove, languages, usage check, auto-translate) | Pending |
| 16 | Form Data Filler + PDF/TXT | Tested (mocked) | generators.test, pageFunctions.test (set/clear, FLS) | Pending |
| 17 | Logical Name Display Mode | Tested (mocked) | pageFunctions.test (toggle + restore) | Pending |
| SQL | **SQL Query** (with bypass / flow suppression) | Tested (mocked) | sqlQuery.test, sqlQueryUi.test | Pending |
| QC | Query Converter (SQL / FetchXML / OData) | Tested (mocked) | queryConverter.test | Pending |
| IS | Solution Import Status | Tested (mocked) | importStatus.test | Pending |
| CSV | CSV export column order | Tested (mocked) | csvExport.test | Pending |
| AC | Access Checker (record privileges, access origin, app access) | Tested (mocked) | accessAndFavorites.test | Pending |
| CC | Clear Cookies & Cache | Implemented (origin validation tested) | accessAndFavorites.test | Pending |
| EP | Email Template Properties (placeholders for one / several / all tables) | Tested (mocked) | powerPagesAndSecurityTools.test | Pending |
| US | User Security Explorer, Users with Table Access (roles direct + via team, merged table access) | Tested (mocked) | powerPagesAndSecurityTools.test | Pending |
| CF | Code Studio forms: site markers, table permissions, web roles (create / read / update, links; no delete) and root-only parent page pickers | Tested (mocked) | portalForms.test, portalFormPane.test | Pending |
| PS | Power Pages security: Table Permissions by Table, Web Role Permissions, Contact Web Roles & Access | Tested (mocked) | powerPagesAndSecurityTools.test | Pending |
| PT | Site Transfer: fills empty target records, check before the move, problems grouped by cause | Tested (mocked) | portalMoveProblems.test | Pending |
| PG | Site Transfer: web pages parents first, matching by id only, repair of wrongly stored Home pages | Tested (mocked); page writes checked on a real environment | portalPageMove.test | Pending |
| PC | Site Transfer, classic (`adx_`) sites: pages parents first without duplicate language pages, attachments in their original order | Tested (mocked); Dataverse behaviour checked on a real environment | portalClassicMove.test | Pending |
| PA | Portal User Access Checker (table, record, page) | Tested (mocked) | portalAccess.test | Pending |
| PR | Plugin Registration Manager (DLL reader, assemblies, classes, steps, images) | Tested (mocked); DLL reader compared with .NET | pluginTools.test | Pending |
| PB | Plugin Assembly Backup (DLL / ZIP with steps) | Tested (mocked) | pluginTools.test | Pending |
| FC | Flow Connection Reference Switcher (replace, save as owner, backup, undo, role lock) | Tested (mocked) | flowConnections.test | Pending |
| SM | Solution Component Mover (copy / move, verified) | Tested (mocked) | solutionMover.test | Pending |
| DT | Document Template Manager (manage, back up, upload several, refresh Word fields, copy with type code repair) | Tested (mocked) | documentTemplates.test | Pending |
| TI | Table Icon Manager (gallery, SVG file, URL, web resource) | Tested (mocked) | tableIcons.test | Pending |
| FS | File & Image Size Manager (maximum size of existing file and image columns) | Tested (mocked) | columnSizes.test | Pending |
| MT | Modern Theme Designer (create, edit, apply to environment or app) | Tested (mocked) | modernTheme.test | Pending |
| RP | Rail and side panel (state, toggles, tool hand-over, page following) | Tested (mocked); loads in headless Edge | railAndPanel.test | Pending |
| QT | Quick Toggles, Debug Switches, recent and context tools | Tested (mocked) | railAndPanel.test | Pending |
| FF | Find on Form (jump, reasons for hidden and locked) | Tested (mocked) | newRecordTools.test, railAndPanel.test | Pending |
| CP | Compare records, users, roles | Tested (mocked) | newRecordTools.test | Pending |
| BF | Bulk Update from FetchXML | Tested (mocked) | newRecordTools.test | Pending |
| AR | Audit restore (preview, If-Match) | Tested (mocked) | newRecordTools.test | Pending |
| FD | Field dependencies (records, forms, views, steps, flows, scripts of form, command bar and view) | Tested (mocked) | fieldDependencies.test, scriptUsage.test | Pending |
| CB | Command Bar Inspector (ribbon, modern, live marks) | Tested (mocked) | columnAndCommandBar.test | Pending |
| CM | Column Metadata | Tested (mocked) | columnAndCommandBar.test | Pending |
| FR | Form reading that does not block the page | Tested (mocked); measured on a simulated slow form in Edge | columnAndCommandBar.test | Pending |
| A11 | Accessibility of shared controls (Field, Tabs, DataTable, Ctrl+K) | Tested (mocked) | railAndPanel.test | Screen reader pending |
| SG | Tool sections: Power Pages section, collapse / expand one or all, remembered | Tested (mocked) | powerPagesAndSecurityTools.test, newAdminToolsUi.test | Pending |
| PF | Popup favourites (star, drag & drop order, never-disabled tiles; alphabetical until customised; All tools always alphabetical) | Tested (mocked) | accessAndFavorites.test | Pending |
| TP | Table picker (search, CRM tab and recent tables, custom / standard, keyboard) | Tested (mocked); checked in headless Chrome or Edge with sample data | tablePicker.test | Pending |
| DC | Date conditions (audit, trace logs, Site Transfer) and calendar | Tested (mocked); checked in headless Chrome or Edge with sample data | dateCondition.test | Pending |
| SF | Sidebar favourites (star, own section on top, tool stays in its section, search covers both) | Tested (mocked) | sidebarFavourites.test | Pending |
| OR | Alphabetical tool order in console sidebar, home page and Ctrl+K | Tested (mocked) | createRecordAndOrdering.test | Pending |
| 5. | Global search (Ctrl+K) | Implemented | shortcut matcher test | Pending |
| 6. | Keyboard shortcuts (chrome.commands + in-app) | Tested (mocked) for the matcher | components.test | Pending |
| 7. | Permissions & safety (read-only, confirmations, PROD banners, log) | Tested (mocked) | dataverseClient, components (PROD/suppression confirmation) | Pending |
| 9. | Storage, config export/import | Tested (mocked) | storage.test | Pending |
| A | Popup (quick actions, impersonation, Open Full Console) | Implemented + smoke | shells.test | Pending |
| A | Full console (sidebar, tabs kept mounted, search, notifications, theme) | Implemented + smoke | shells.test | Pending |

## Acceptance criteria (spec section D)
| Scenario | Status |
|---|---|
| Popup on a record detects the environment and the authenticated user | Tested (mocked): shells.test |
| Search an active user, select, activate | Tested (mocked): impersonation.test |
| Activation confirmed through Dataverse (WhoAmI returns the target) | Tested (mocked), including the mismatch case |
| Web API request uses the impersonation context | Tested (mocked) |
| Console shows the same status; another operation uses the same context | Tested (mocked): shared storage provider, cross-interface sync |
| Stop impersonation → subsequent requests authenticated; both UIs update | Tested (mocked) |
| Native CRM operations not represented as impersonated | By design: header only on PPSC Web API calls; banner text states it; leakage tests |
| **All of the above against a real environment** | **Not yet performed**: follow MANUAL_TESTING.md §2 |

## Record Inspector acceptance criteria (spec §11)
Criteria 1–16 and 18–20 are Tested (mocked); see RECORD_INSPECTOR_IMPACT.md. Criterion 17 (Dataverse permissions respected) relies on server-side authorisation and needs real-environment validation. Criterion 14 (correct headers in the actual PATCH) is verified at the transport boundary with mocks.

## TODO / next steps
1. Run MANUAL_TESTING.md against a dev environment (impersonation and suppression with and without the required privileges).
2. Validate the Entra PKCE flow with a real app registration.
3. Visual check in Chrome (the browser automation connector was unavailable during the build).
4. Optional: native `.xlsx` import/export for translations (CSV with UTF-8 BOM is implemented and opens in Excel).
5. Optional: chunked upload for files larger than 128 MB.
