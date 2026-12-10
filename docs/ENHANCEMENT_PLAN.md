# Workbench enhancement plan

Scope: evolve PPSC (the Chrome MV3 extension, "Dataverse Browser") into a Developer & Administration Workbench. This file is the Phase 1 deliverable: assessment, inventory, change list, sequence, limits. Status is updated as increments land.

## 1. Architecture assessment (as found)

- **Stack**: TypeScript, React 18, Zustand, Tailwind, Vite (two builds), Vitest + Testing Library, Monaco (lazy), zod. No other runtime dependencies. MV3 service worker, content script, injected MAIN-world page functions.
- **Single path to Dataverse**: `DataverseClient` (origin lock, read-only mode, impersonation, retry/429, timeout/abort, error normalisation, local log). Auth is the browser-session tab proxy, with optional Entra PKCE. Every service takes a `DataverseClient`.
- **Tool registration**: one array in `src/ui/features/registry.ts` (lazy components, categories, popup flag). Sidebar, home, Ctrl+K and popup all derive from it. Tool ids are persisted in favourites and workspace tabs, so **ids must never change**.
- **Metadata**: `MetadataService` (10-minute promise cache per environment, `clearCache`), `ChoiceService`, `AttributeMetadataResolver` (editor-ready attributes).
- **Records**: `RecordEditorService` (load, change set, payload, create), `DataverseUpdateExecutionService` (PATCH + history), `AttributeEditorFactory` (typed editors, lookup search).
- **Tests**: 22 files / 262 tests, all against mocked Dataverse (`tests/fakeDataverse.ts`). Baseline before this work: typecheck clean, 262 passing.

## 2. Inventory and how each requirement maps

| Requirement | Exists today | Decision |
|---|---|---|
| F1 God Mode | `godMode/GodMode.tsx`: client-side form unlock (show/optional/enable). Popup tile uses `useGodMode`. | **Conflict**: same name, different meaning. Keep id `god-mode` and the form-unlock panel; add an **Operations hub** (registry of one-click operations) as the main view, with form-unlock registered as one operation. No rename of ids. |
| F2 Translations | `TranslationService` + `TranslationManager` + auto-translate | Fix root causes (section 3), add form display name, verification, per-form publish. |
| F3 Logical names | `LogicalNameExplorer`, `LogicalNameDisplayMode`, `FormInspector` | Shared `LogicalName` copy chip; used by Form Inspector, Workbench, Automation Explorer, Constant Generator. |
| F4 Bypass | `executionHeaders.ts` (PATCH only), `AdvancedUpdateOptions` in Record Inspector. **Create/Update tool sends no bypass headers.** | Extend into `BusinessLogicControlService`; support POST/PATCH(upsert)/DELETE; capability matrix drives the UI; use it from Create/Update and the Workbench. |
| F5 Workbench | `FormDataFiller` (live form via Xrm page functions) and `RecordInspector` (Web API, all attributes). Different data sources. | New tool `record-workbench`. Old ids `form-filler` and `all-attributes` become **aliases** that open the Workbench in the matching view. Engines (resolver, validation, change set, update execution) are already shared and stay as they are. |
| F6 Automation Explorer | `PluginTraceService`, `DependencyService` (migration only) | New `AutomationDiscoveryService` + `DependencyIntelligenceService`, new UI. |
| F7 FetchXML | `FetchXmlService` (migration, builds queries and pages) | New `FetchXmlBuilder` tool; reuse paging code. |
| F8 Constants | `OptionSetExplorer`, `ChoiceService`, `MetadataService` | New `CodeGenerationService` (pure, testable) + `SolutionMetadataService` + UI. |

## 3. Translation root-cause analysis (code review; to be confirmed live)

Found in `TranslationService`:
1. **Stale base**: the form is read with a normal GET (published layer) and written back as a whole. Any unpublished edit made earlier (including by a previous PPSC save that is still unpublished or by the maker portal) is silently overwritten. The read must use `RetrieveUnpublished` semantics.
2. **No coverage for the form display name** (stored as a localized name, not in `formxml`), and cells without a `<labels>` block are skipped silently, so those controls never appear.
3. **Publish scope**: `PublishXml` is sent only for the table, after all groups finish, and success is reported without checking the result. Failures in publish are not tied to the form.
4. **No verification**: nothing re-reads the published form, so "saved" can mean "unpublished".
5. **Stale caches**: the Unified Interface caches form definitions in the browser; labels look old until the cache is cleared. PPSC already has Clear Cookies & Cache; the success panel should point to it with the exact reason.

## 4. Sequence and dependencies

1. Shared infrastructure first: `BusinessLogicControlService`, `LogicalName` chip, `DataverseExecutionLog` (wraps existing operation log), `PublishingService` (publish + verify).
2. F2 translations (uses PublishingService).
3. F4 bypass in Create/Update (uses BusinessLogicControlService).
4. F8 constants (pure generators first; no dependency on others).
5. F7 FetchXML (independent).
6. F6 automation explorer (uses MetadataService, SolutionMetadataService, LogicalName chip).
7. F5 workbench (uses F3 chip, F4 service).
8. F1 God Mode hub last (its operations call the other services).

## 5. Technical limits to document in the UI

- Power Automate: Dataverse has no header that suppresses every flow. `MSCRM.SuppressCallbackRegistrationExpanderJob` is shown as a separate, clearly labelled option. Flow discovery reads `workflow` rows (category 5, modern flows) and `clientdata` from the Dataverse side, so only solution-aware flows are found. Tenant-wide flow discovery needs the Flow admin API and is not claimed.
- Dependency intelligence: `RetrieveDependenciesForDelete`/`RetrieveRequiredComponents` and `solutioncomponent` give confirmed links. Text/`clientdata` matches are labelled **inferred**.
- Secure plug-in configuration is never read.
- No feature has been validated against a live environment (see KNOWN_LIMITATIONS); new features follow the same rule and are tested against mocks only.

## 6. Status

| Increment | Status |
|---|---|
| Plan (this file) | Done |
| F4 Shared `BusinessLogicControlService` (create / update / upsert, presets, coverage table, privilege hints) + Create/Update Record integration | Done (mocked tests) |
| F2 Translation fixes: unpublished working copy as edit base, form display name (`RetrieveLocLabels`/`SetLocLabels`), publish failure surfaced, post-publish verification against the published form | Done (mocked tests). Needs a live check of `RetrieveUnpublished` on forms and of `SetLocLabels` |
| F8 Constant Generator: pure generators (JS object / ES6 / CommonJS, C# plug-in, C# workflow-activity), naming, collisions, ZIP, solution membership, UI | Done (mocked tests) |
| F3 Logical names: `LogicalNameBadge` (copyable) used in Form Inspector controls (unbound controls say "no column (type)"), Workbench, Explorer, Constant Generator | Done |
| F7 FetchXML Builder: model/parse/validate/format, visual builder, XML editor, paging with cookie, retrieve-all, grid, JSON/CSV, saved queries | Done (mocked tests) |
| F6 Table Automation Explorer: steps (+images), processes, flows (trigger / action / inferred), form events, Custom APIs, relationships, dependency tree and JSON/CSV export | Done (mocked tests). Flow `clientdata` parsing and the `RetrieveDependentComponents` call need a live check |
| F5 Record Workbench: Form view + All attributes + Test data share one change set and one update engine (id `all-attributes`; `form-filler` stays as a hidden alias) | Done (mocked tests) |
| F1 God Mode hub: operation registry with stable ids, renamable labels, favourites, one-click / quick / advanced modes, confirmation for writes, local log; form unlock kept as a tab and as the popup tile | Done (mocked tests) |

### Decisions taken
- Bypass headers are now allowed on POST, PATCH (including upsert) and DELETE, because the Dataverse docs show them on create; GET and PUT are still refused. `MSCRM.BypassCustomPluginExecution` is offered only as an advanced legacy option and is described as synchronous-only (per docs).
- "Bypass custom workflows" cannot be workflow-only: real-time workflows fall under `CustomSync` and classic ones under `CustomAsync`, so the preset sets both and says it also skips custom plug-ins.
- Solution table membership uses `solutioncomponent.rootcomponentbehavior`: 2 (shell) tables are shown as "referenced only" and unchecked by default.
- Not done yet: `MSCRM.BypassBusinessLogicExecutionStepIds` (bypass chosen plug-in steps; default limit of 3 steps), which fits naturally in the Automation Explorer once it lists steps.
- Record Workbench keeps the existing tool id `all-attributes` (renamed in the UI) so favourites and tabs are unaffected. The Form view lays out the *published* main form; hidden and read-only controls are flagged but stay editable.
- God Mode's destructive set is deliberately small (delete record, audit on/off, form unlock). Writes are refused by the service itself unless a confirmation flag is passed.
