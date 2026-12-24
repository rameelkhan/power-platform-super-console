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

## Not covered by automated tests
- The Entra PKCE flow (needs a real tenant).
- The sandbox iframe preview execution (requires the extension sandbox origin).
- Visual browser validation: the Claude-in-Chrome connector was not available during this build, so only jsdom rendering was verified.
