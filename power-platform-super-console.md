# Power Platform Super Console — Auditing Manager, Data Migrator & Polymorphic Lookup Manager

This document covers three PPSC tools: the **Auditing Manager**, the **Data Migrator** and the **Polymorphic Lookup Manager**. All three run inside the existing console. They use the same `DataverseClient`, authentication, metadata cache, confirmation dialogs, export helpers and design system as the other tools.

| Tool | Registry id | Console category | Source |
|---|---|---|---|
| Auditing Manager | `auditing-manager` | Administration | `src/ui/features/auditing/AuditingManager.tsx` · `src/shared/services/AuditingManagerService.ts` |
| Data Migrator | `data-migrator` | Data (new category) | `src/ui/features/migrator/*` · `src/shared/services/migration/*` |
| Polymorphic Lookup Manager | `polymorphic-lookups` | Metadata | `src/ui/features/polymorphicLookups/PolymorphicLookupManager.tsx` · `src/shared/services/PolymorphicLookupService.ts` |

All three tools are listed in the sidebar, in the workspace tabs and in Ctrl+K search. None is a popup quick action: they are console-only, like Audit Administration.

---

## 1. Architecture

### 1.1 What is reused

| Existing building block | Used for |
|---|---|
| `DataverseClient` (`shared/dataverse`) | Every request in both tools. It covers read-only mode, the same-origin guard, impersonation policy, 429 / Retry-After / exponential backoff, timeouts, cancellation, error normalisation and the local operation log (no bodies). |
| `createClient(env)` (`clientFactory`) | Builds independent source and target clients. A client is bound to one environment; requests for another origin are refused. |
| Service worker transport (`dv.fetch`) | Authentication. Requests run in a signed-in tab of the target origin (browser session), or with an Entra PKCE token for saved `entra-pkce` environments. Tokens never leave the service worker. |
| `MetadataService` | Cached entity, attribute, N:1 relationship and publish calls. `IsManaged`, `IsCustomizable` and `SourceType` were added to the shared `$select`. |
| `CloneService.resolveNavigation` | Navigation property for lookup `@odata.bind`, including polymorphic targets. |
| `executionHeaders` | Optional plug-in / flow suppression, still PATCH-only as the existing policy requires. |
| UI primitives, `DataTable`, `useConfirm`, `Notice`, `PanelHeader`, `ExportService`, `ImportService`, `StorageService` | All UI, confirmations, downloads, file upload and the draft plan. |

### 1.2 New services

| Logical responsibility | File |
|---|---|
| AuditingService | `services/AuditingManagerService.ts` |
| Polymorphic lookup metadata | `services/PolymorphicLookupService.ts` |
| DataverseMetadataService (migration view) | `services/migration/MigrationMetadata.ts` (attribute classification, alternate keys) |
| EnvironmentConnectionService | `services/migration/TargetConnectionService.ts` |
| DataRetrievalService | `services/migration/FetchXmlService.ts` (builder, validation, projection, paging cookie, count) |
| Record normalisation | `services/migration/RecordMapper.ts` |
| LookupResolutionService | `services/migration/LookupResolutionService.ts` (`LookupResolver`, `IdMap`) |
| RelationshipDependencyService | `services/migration/DependencyService.ts` |
| MigrationExecutionService / DataMigrationService / MigrationLoggingService | `services/migration/MigrationEngine.ts` (`MigrationEngine`, `RunController`) |
| MigrationConfigurationService, JsonExportService, JsonImportService, reports | `services/migration/MigrationPlanService.ts` |
| JSON schema & validation | `services/migration/MigrationSchema.ts` (Zod) |
| Types | `services/migration/types.ts` |

Business logic lives only in services. The React components hold UI state only.

### 1.3 Changes to existing code (backward compatible)

- `MetadataService`: three extra properties in the entity and attribute `$select` lists. They are additive and existing callers are unaffected.
- `types/dataverse.ts`: a `ManagedBoolean` type (`Value`, `CanBeChanged`, `ManagedPropertyLogicalName`) and optional `SourceType`, `IsManaged` and `IsCustomizable` fields.
- `StorageKeys.migrationDraft`: a new key for the Data Migrator draft plan.
- `features/types.ts`: new `'Data'` category. `registry.ts`: two new entries.
- Audit Administration's configuration tab now points to the Auditing Manager for changes. Its own behaviour is unchanged.

---

## 2. Auditing Manager

### 2.1 Workflow

1. **Environment.** The tool uses the active environment and shows its type badge, name and URL. It also shows organization auditing status and retention. If organization auditing is off, an **Enable organization auditing** button appears (with confirmation; PROD requires typing the environment name). **Refresh metadata** clears the metadata cache.
2. **Table selection.** A searchable list of every table, with display name, logical name and an On/Off badge. You can filter by *Auditing enabled*, *Auditing disabled*, *Custom* or *Standard*.
3. **Table auditing.** The current status is shown, with Enable/Disable buttons. If the publisher locked the setting (`IsAuditEnabled.CanBeChanged = false`), the buttons are disabled and a reason is shown.
4. **Attribute grid.** Columns: Display Name, Logical Name, Data Type, Is Primary (key / name), Auditing Enabled, Action. You can search, filter by status (enabled / disabled / changeable / locked) and by data type, and use Select All / Deselect All. Locked columns cannot be selected and show their restriction.
5. **Bulk actions.** *Enable selected* / *Disable selected*. Columns already in the requested state are left out of the change set and counted in the dialog title.
6. **Confirmation.** The dialog shows the number of tables, table-level changes and column changes; ENABLE/DISABLE counts; the full list; the method; whether a publish follows; and a warning if organization auditing is off. PROD requires typing the environment name.
7. **Results.** One row per table or column, showing the operation, the value re-read from the server, and either "Updated and verified" or the Dataverse error code and message. **Retry failed** re-runs only the failures. **Export** writes the result as JSON. The metadata is then refreshed automatically.

Options: **Solution unique name** (sent as `MSCRM.SolutionUniqueName`) and **Publish after changes** (on by default).

### 2.2 Metadata operations (supported pattern)

```
GET  EntityDefinitions(LogicalName='t')/Attributes(LogicalName='c')                 → @odata.type
GET  EntityDefinitions(LogicalName='t')/Attributes(LogicalName='c')/<derived type>  → full definition
PUT  EntityDefinitions(LogicalName='t')/Attributes(LogicalName='c')
     MSCRM.MergeLabels: true   [MSCRM.SolutionUniqueName: <solution>]
     body = full definition, only IsAuditEnabled.Value changed (CanBeChanged / ManagedPropertyLogicalName kept)
GET  …/Attributes(LogicalName='c')?$select=IsAuditEnabled                             → verification
POST PublishXml (tables that actually changed)
```

Table updates follow the same pattern on `EntityDefinitions(LogicalName='t')`.

- **The two levels are independent.** A column change never sends the table definition, and a table change never sends a column.
- **Nothing unrelated is overwritten.** The PUT carries the complete current definition (including derived properties such as `Targets`, `MaxLength` and `Format`). Annotations other than `@odata.type` are stripped. `MergeLabels: true` keeps the labels in other languages.
- **No PUT when nothing changes.** If the value is already as requested, it is reported as *Already set*.
- **Success means verified.** A result counts as success only after the platform accepts the PUT **and** a fresh read returns the requested value. A mismatch is reported as a failure.
- **Sequential execution.** Metadata writes take a customization lock, so they run one at a time. One failure does not stop the rest.
- **Read-only mode** (global or per environment) blocks the PUT before it is sent.

### 2.3 Attribute type coverage

Columns are **never excluded by `AttributeType`**. Two kinds of column are left out of the grid:

- Companion / derived columns (those with `AttributeOf`, for example `primarycontactidname` and `owneridtype`). They are not independently auditable.
- Nothing else. Every other column is listed. If its audit flag is locked or unavailable, it is shown as *not changeable*, with the reason.

So Text, Whole Number, Decimal, Float, Currency, Date and Time, Two Options, Choice, **Multi-Select Choice** (`AttributeType = Virtual`, `AttributeTypeName = MultiSelectPicklistType`), **Lookup**, **Customer**, **Owner**, Memo, Image/File and Unique Identifier all appear. The typed cast in the GET means each one is PUT with its correct derived type.

---

## 3. Data Migrator

### 3.1 Wizard

Steps on the left can be opened in any order. Configuration is kept when you move between steps, and the **draft plan is saved automatically** to `chrome.storage.local`. The draft holds configuration only: no records and no tokens.

1. Source & target
2. Migration mode
3. Tables
4. Attributes *(per table)*
5. Filters / FetchXML *(per table)*
6. Lookup mapping *(per table)*
7. GUID strategy *(per table)*
8. Sequence
9. Preview & validation
10. Execution
11. Results & reports

Steps 4–7 have a table switcher. Every table keeps its **own** columns, filter, lookup rules, identity strategy and operation settings. Nothing is global except the plan options (fail-fast, staged lookups, auto-defer).

### 3.2 Connections

- **Source.** The currently connected (active) environment. It is checked with WhoAmI, organization and RetrieveVersion, and shows the organization name, URL, signed-in user, version and status. **Validate** refreshes it.
- **Target.** Choose one of two options:
  - a **saved environment**, which uses its configured authentication (browser session or Entra PKCE); or
  - a **temporary connection by URL**, held in memory only. Nothing is written to the environment list. **Open & sign in** opens the org in a tab so the browser session exists, and **Connect** validates it.
- **Disconnect** discards the target. The source and target clients are completely independent objects. Each one sends requests only to its own origin, which the `DataverseClient` origin guard enforces.
- If the target is the same as the source in direct mode, a warning is shown.

### 3.3 Modes

| Mode | Needs | Result |
|---|---|---|
| **Direct migration** | source + target | Records are read from the source and written to the target. |
| **Export to JSON** | source | A versioned data file, or a configuration-only plan template. |
| **Import from JSON** | target + data file | Records from the file are written to the target. The original source is never contacted. |

*Load JSON* accepts both data files and plan templates. A template loads the configuration so you can run it as a direct migration against any source.

### 3.4 Tables and attributes

- Tables are loaded from metadata, with search by display or logical name and an All / Custom / Standard filter. Use multi-select to add them, and remove them from the plan list.
- Each column is classified (`MigrationMetadata.attributeCategory`):

| Category | Examples | Migration behaviour |
|---|---|---|
| writable | most business columns, lookups, multi-select | Written when valid for create/update **in the target** |
| special | `statecode`, `statuscode`, `createdon` | Status is set in a separate PATCH after the write ("Apply status"). `createdon` → `overriddencreatedon` on create ("Preserve Created On"). |
| system | `createdby`, `modifiedon`, `owninguser`, `versionnumber`, … | Exported only, never written |
| calculated / rollup | `SourceType` 1 / 2 | Exported only, never written |
| virtual | `AttributeOf` companions, other virtual columns | Not selectable |
| unsupported | File/Image, PartyList, EntityName | Not selectable (reason shown) |
| primary-key | `<table>id` | Always read; written according to the GUID strategy |

- The **default selection** is every readable, writable, non-system column. Required columns and the primary name are flagged.
- Before each write, the payload is checked again against **target** metadata. Columns that are missing or not writable in the target are dropped and reported in Preview.

### 3.5 GUID strategies (per table)

| Strategy | Write | Existing record |
|---|---|---|
| **Preserve source GUID** | `PATCH set(id)` + `If-None-Match: *` (create only, keeps the id) | Detected beforehand with one `In()` query per page. Choose **Update** (`PATCH` + `If-Match: *`), **Skip** or **Report conflict**. A record created by someone else in the meantime returns HTTP 412, reported as *Conflict*. |
| **Generate new GUID** | `POST set` (Dataverse assigns the id) | Optional **duplicate-matching columns** (all must match). One match → update/skip/conflict. Several matches → failed (*DuplicateMatch*). A source→target **GUID map** is kept for the run. |
| **Upsert** | `PATCH set(id)` (by GUID) or `PATCH set(key=value,…)` (by target **alternate key**, selectable from the table's keys) | Creates or updates. With the GUID key, the existing-record check classifies the result as created or updated. |

Some system tables do not accept client-supplied ids. That is not assumed in advance: the Dataverse error is reported per record.

Writes use PATCH wherever possible, so the existing PATCH-only plug-in / flow suppression options (*Bypass custom plug-ins*, *Suppress Power Automate*) can be applied. New-GUID creates use POST, and the UI states that suppression does not apply to them.

### 3.6 Lookup mapping engine

There is one rule per **(lookup column × referenced table)**. Owner gets a systemuser rule and a team rule, Customer gets account and contact rules, and every polymorphic target gets its own rule. The table actually referenced comes from the record's `lookuplogicalname` annotation, so an owner is never assumed to be a user.

For each reference, resolution is tried in this order:

1. **Run map.** Records migrated in this run (source → target GUID) always win.
2. **Same GUID** in the target (strategy *GUID*, or *GUID first* ticked).
3. **Strategy:**
   - *Primary name*: target primary name = source formatted name.
   - *Column*: any column, e.g. `accountnumber`, `domainname`, `internalemailaddress`, `isocurrencycode`.
   - *Alternate key*: all key columns.

The value is set only when **exactly one** target record matches. If none or several match, the rule's behaviour applies:

| Behaviour | Unresolved | Multiple |
|---|---|---|
| Leave empty (`omit`) | ✓ (default) | — |
| Set null | ✓ | ✓ |
| Skip record | ✓ | ✓ |
| Fail record | ✓ | ✓ (default) |

Defaults by referenced table:

| Referenced table | Default rule |
|---|---|
| `systemuser` | match on `domainname` (switch to `internalemailaddress` or another column) |
| `team` | match on team name |
| `transactioncurrency` | match on `isocurrencycode` |
| other tables | match on primary name, trying the same GUID first |

`ownerid` defaults to **Fail** when the owner is not found, so records are never silently re-owned by the importing user. A warning appears if you change it to *Leave empty*.

**Owner teams.** Team matching for `ownerid` is restricted to owner teams (`teamtype` 0) and Entra security-group teams (2), because access teams cannot own records.

**Source values for column and key strategies.** For *Column* and *Alternate key* rules, the needed values of the referenced records are read from the **source** in `In()` batches of 50 (`LookupResolver.enrich`) and stored in the JSON reference (`match`). That is why imports work without the source.

**Reporting.** Every unresolved or ambiguous reference is logged per record, with the reason (`missing` / `multiple` / `error`), detail and applied behaviour. The Preview dry run shows the same lookup resolution report before anything is written.

### 3.7 Filtering

- **Filter builder (per table).** AND/OR groups of conditions with these operators: equals / not equals, contains / does not contain, begins / ends with (and their negations), like, `>` `>=` `<` `<=`, null / not null, date (*on*, *on or after*, *on or before*, *last/next X days*, *today*, *yesterday*, *this/last month*, *this year*) and `in`.
- **Related-table conditions** use an *outer* `link-entity` with an alias and `entityname` on the condition, so they work in OR groups too.
- **Raw FetchXML** (per table). *Edit as FetchXML* copies the generated query.
  - Structural validation checks the XML, the `<fetch>` root, that the entity name matches the table, and rejects aggregates.
  - *Validate* also runs the query against Dataverse.
  - The `<attribute>` list (root and link-entities) and `<all-attributes/>` are replaced by the table's selected columns. `top` becomes the record limit. Paging attributes are managed by PPSC.
- **Record count.** Uses an aggregate count query, capped at 50,000 by the platform; a capped count is shown as "50,000+".
- **Sample.** *Preview 10 records* shows a sample.
- **Paging.** FetchXML paging with the Web API paging cookie (`@Microsoft.Dynamics.CRM.fetchxmlpagingcookie`, double-URL-decoded). The page size is configurable from 1 to 5000. Only one page per table is held in memory.

### 3.8 Sequence, dependencies and circular relationships

- **Ordering.** Drag and drop, or use the up/down buttons. Each table has a **Skip** option and **Run only this table**.
- **Dependency analysis.** Selected lookups whose targets are in the plan form the edges.
  - **Order warnings** appear when a referenced table runs after the table that references it.
  - **Cycles** are detected with Tarjan's strongly connected components algorithm, and **self-references** are flagged.
  - A **recommended order** (topological, tie-broken by your order) is offered. It is applied only when you click **Apply recommended order**; your plan is never reordered silently. Warnings do not block execution.
- **Staged migration** (plan options):
  - *Staged lookups* runs a **relink pass** after all tables.
  - *Auto-defer* moves lookups that point to the same table or to a later table into that pass.
  - You can also defer any individual rule.
  - Pass 1 creates the records without deferred lookups. Pass 2 resolves them, using the run map, and PATCHes them (one request per record).

  This handles parent/child loops such as account ↔ contact and self-hierarchies such as account.parentaccountid.

### 3.9 JSON format (schema 1.0)

```json
{
  "format": "ppsc.datamigration",
  "schemaVersion": "1.0",
  "migrationName": "DEV to UAT Migration",
  "exportedOn": "2026-12-03T10:00:00.000Z",
  "tool": { "name": "Power Platform Super Console", "version": "1.0.0" },
  "sourceEnvironment": { "name": "DEV", "url": "https://contoso-dev.crm.dynamics.com", "organizationId": "…" },
  "options": { "failFast": false, "stagedLookups": true, "autoDeferForwardReferences": true },
  "tables": [
    {
      "logicalName": "account", "displayName": "Account", "sequence": 1, "skip": false,
      "primaryIdAttribute": "accountid", "primaryNameAttribute": "name",
      "attributes": ["name", "accountnumber", "ownerid"],
      "attributeInfo": [{ "logicalName": "ownerid", "attributeType": "Owner", "targets": ["systemuser", "team"], "category": "writable" }],
      "filter": { "mode": "builder", "builder": { "type": "and", "conditions": [] }, "fetchXml": "" },
      "lookupRules": [
        { "attribute": "ownerid", "targetEntity": "systemuser", "strategy": "attribute", "matchAttribute": "domainname", "tryGuidFirst": true, "onUnresolved": "fail", "onMultiple": "fail" },
        { "attribute": "ownerid", "targetEntity": "team", "strategy": "name", "tryGuidFirst": true, "onUnresolved": "fail", "onMultiple": "fail" }
      ],
      "operation": { "identity": "preserve", "onExisting": "update", "matchAttributes": [], "upsertKey": "guid", "applyState": false, "preserveCreatedOn": false, "pageSize": 250, "parallelism": 4, "maxRecords": 0, "bypassCustomLogic": false, "suppressFlows": false },
      "records": [
        {
          "id": "8f1c…",
          "values": { "name": "Contoso", "accountnumber": "A-1" },
          "lookups": { "ownerid": { "id": "11aa…", "entity": "systemuser", "name": "Sam", "match": { "domainname": "sam@contoso.com" } } },
          "state": { "statecode": 0, "statuscode": 1 }
        }
      ],
      "recordCount": 1
    }
  ]
}
```

- **Plan template.** The same document without `records`. It is reusable across environments.
- **Versioning.** The file uses `MAJOR.MINOR`. The same major version is accepted, with missing optional fields defaulted and a warning when the minor version differs. A newer major version is rejected with a clear message.
- **Validation report.** Shown in the Migration-mode step. It reports:
  - JSON and format errors;
  - Zod schema errors with their paths;
  - duplicate tables and duplicate record ids;
  - rules for unselected columns;
  - missing `matchAttribute` or `alternateKey`;
  - values for unselected columns.
- **Security.** No tokens or credentials are written. A file containing credential-like properties (`access_token`, `password`, `client_secret`, …) is rejected. Environment URLs are informational only, because the target is always chosen at import time.
- **Memory.** The export is assembled from per-page string chunks into a `Blob`, so record objects are released page by page.

### 3.10 Execution engine

`MigrationEngine` processes each table in sequence order, page by page:

1. Read a source page (FetchXML), or a chunk of the file.
2. Normalise it to `MigrationRecord`.
3. Capture lookup match values.
4. Check the target for existing records: one `In()` query per page, or duplicate matching.
5. Build the payload. Lookups are resolved into `nav@odata.bind`; source-null lookups are cleared on update.
6. Write with bounded parallelism (1–16, default 4).
7. Apply status if configured.
8. Log the result.

Reliability:

- **Throttling.** 429, Retry-After and exponential backoff are handled centrally by `DataverseClient`, using its retry setting.
- **Failure isolation.** A failure affects only its own record, unless **fail-fast** is on (or a table-level error occurs with fail-fast).
- **Pause / resume / cancel.** Pause and resume act at record boundaries. Cancel aborts in-flight requests.
- **Memory.** Only the current page, the GUID map, deferred link ids and failed records are kept. The success log is capped at 20,000 entries; all failures are always kept and the counters are always exact.
- **Retry.** Re-runs only the failed records, from the captured record data, reusing the previous GUID map.
- **Dry run.** Used in Preview, with no writes and a limit of N records per table. It returns *would create / update / skip*, the lookup resolution report and the records that would fail. Records of earlier tables in the same plan are treated as "planned", so their lookups resolve.

### 3.11 Preview & validation

- **Summary.** Source and target (PROD is flagged), sequence and options.
- **Validate plan.** For each table it returns the estimated record count, FetchXML errors and warnings, and the selected columns, lookup rules and filter (expand a row to see them). It checks for:
  - columns missing or not writable in the target;
  - **required target columns** not selected;
  - a missing or inactive alternate key, or key columns not selected;
  - incomplete lookup rules;
  - the table missing from the target.

  Problems are classed as **blocking errors** or warnings. Dependency warnings are listed too.
- **Dry run.** Shows existing target records (*would update / skip*), missing or ambiguous lookups and expected failures.
- **Final confirmation.** Before anything is written, the dialog lists the source and target with URLs and every table with its strategy. A PROD target requires typing its name.

### 3.12 Reports

- **Overall.** Tables, processed, created, updated, skipped, failed, unresolved lookups, duration and relink-pass statistics.
- **Table summary.** Retrieved, created, updated, skipped, failed, unresolved lookups, status and table error.
- **Record log.** Searchable and filterable by status. Each entry has the timestamp, table, source GUID, target GUID, operation (`create` / `update` / `upsert` / `skip` / `state` / `relink`), status, error code and message, and expandable lookup issues.
- **Exports:**
  - report JSON (without record payloads);
  - record log CSV;
  - table summary CSV;
  - **failed records as a re-importable migration file**.

### 3.13 Security

- Tokens are never visible to the page, the logs, the draft or the JSON files.
- Temporary connections are in memory only.
- Read-only mode (global or per target environment) blocks every write before it is sent.
- Writes go only to the target origin (origin guard).
- Explicit confirmation is required, with typed confirmation for a PROD target.
- Business logic runs normally unless the user explicitly enables suppression, which requires `prvBypassCustomBusinessLogic`.
- Impersonation configured for the target environment applies, as it does for every PPSC request.
- Dataverse security is always enforced server-side.

---

## 4. Polymorphic Lookup Manager

Use it to create **multi-table (polymorphic) lookup columns**, add or remove the tables an existing lookup references, edit the lookup's properties, and delete it. The maker portal has no UI for this; Microsoft documents it as Web API / SDK only.

### 4.1 Workflow

1. **Toolbar.** Choose the **table** that holds (or will hold) the lookup. To create a lookup or add a table, choose a **solution**: new components are added to it, and its publisher **prefix** starts every schema name. The prefix cannot be edited. Editing, removing and deleting work without a solution. **Publish after changes** is on by default.
2. **Lookup list.** Every Lookup, Customer and Owner column on the table, with search and an *Only multi-table lookups* filter. Each entry shows its referenced tables, a "N tables" badge for multi-table lookups, and *read-only* when it cannot be changed.
3. **Details.**
   - Type, custom/system, managed and required-level badges.
   - The referenced tables, with relationship schema name, navigation property, delete behaviour and managed flag. Each table has a **Remove** action.
   - **Add a table**: the picker lists only tables that are valid targets (`GetValidReferencedEntities`) and not already referenced. A relationship schema name is suggested (`<prefix>_<table>_<target>_<lookup>`, made unique); everything after the prefix can be edited. Delete behaviour is *Remove link* (default) or *Restrict*. Adding a second table to a single-table lookup turns it into a multi-table lookup; the UI says so.
   - **Edit**: display name, description and required level.
   - **Delete column**: typed confirmation of the column's logical name.
4. **New multi-table lookup.** Enter the display name; the schema name is derived from it, and everything after the fixed prefix can be edited. Add the description, required level and referenced tables. Each table gets its own relationship schema name and delete behaviour. The form is validated before anything is sent.

Every change shows a confirmation with the exact operation; a PROD environment requires typing its name. Removing a table requires typing the table's logical name.

### 4.2 Web API operations

| Action | Request |
|---|---|
| Valid target tables | `GET GetValidReferencedEntities(ReferencingEntityName='t')` |
| Eligibility (before create / add) | `POST CanBeReferencing` (holding table), `POST CanBeReferenced` (each target) |
| List | `Attributes?$filter=AttributeType eq …'Lookup' or 'Customer' or 'Owner'` + `ManyToOneRelationships` (MetadataId, schema name, referenced table, navigation property, managed, cascade) |
| Create | `POST CreatePolymorphicLookupAttribute` with `OneToManyRelationships[]` (schema name, referenced/referencing table, cascade configuration) and `Lookup` (`ComplexLookupAttributeMetadata`: schema name, display name, description, required level). Optional `SolutionUniqueName`. |
| Add a table | `POST RelationshipDefinitions` with a `OneToManyRelationshipMetadata` whose `Lookup.SchemaName` is the **existing** lookup's schema name (`MSCRM.SolutionUniqueName` header when a solution is selected) |
| Remove a table | `DELETE RelationshipDefinitions(<relationship MetadataId>)` |
| Edit | `GET …/Attributes(LogicalName='c')/Microsoft.Dynamics.CRM.LookupAttributeMetadata` → change only the edited properties → `PUT` with `MSCRM.MergeLabels: true` |
| Delete column | `DELETE RelationshipDefinitions(<id>)` for each relationship (Dataverse drops the column with the last one); if the column still exists afterwards, `DELETE …/Attributes(LogicalName='c')` |
| Publish | `PublishXml` for the holding table and the affected referenced tables |

### 4.3 Safety rules

- **Read-only lookups.** Customer and Owner lookups (fixed table sets), system lookups and managed columns are shown with the reason and cannot be changed. Managed relationships cannot be removed, and a column with managed relationships cannot be deleted.
- **Last table.** The last remaining table of a lookup cannot be removed; delete the column instead.
- **Validation before sending.**
  - The schema name must use the publisher prefix and must not clash with an existing column.
  - Relationship names must use the prefix and be unique, both within the definition and in the environment (checked against `RelationshipDefinitions`).
  - A table may not be listed twice.
  - At least one table is required.
  - *Cascade (parental)* delete is rejected for multi-table lookups.
- **Verified results.** After adding or removing a table, the relationships are re-read; the change is reported only when the re-read confirms it. Dataverse dependency errors (a relationship used by a form, a view and so on) are shown as returned.
- **Read-only mode.** It blocks every change before it is sent. Eligibility checks are marked as non-write, so they still run.
- **Consistency.** Metadata requests use `Consistency: Strong`. Creates and relationship changes have a 5-minute timeout and are not retried automatically.

### 4.4 Impact of changes

- **Removing a table.** Values that point to rows of that table are lost. Forms, views, business rules, flows and code using the removed navigation property (`<Lookup>_<table>`) stop working.
- **Navigation properties after the change.** Once a lookup has more than one table, values must be set through the table-specific navigation property, e.g. `new_MediaRef_new_book@odata.bind`. The Data Migrator already handles this through relationship metadata.

---

## 5. Tests

All automated tests use **mocked** Dataverse and `chrome.*`. `tests/fakeDataverse.ts` is an in-memory Web API covering metadata, FetchXML paging with cookies, `$filter` eq / `In()`, GET by id, POST, and PATCH create / update / upsert / alternate key, with two independent environments. The suite has 241 tests in 20 files, all passing; 50 of them are new.

| File | Tests | Covers |
|---|---:|---|
| `tests/auditingManager.test.ts` | 11 | Eligibility of lookup / customer / owner / multi-select columns; companion exclusion; locked and non-customizable columns; typed GET + full PUT + MergeLabels + solution header; multi-select PUT type; no PUT when locked; verification mismatch is not success; managed-metadata API error surfaced; table-level independence and no-op; sequential bulk apply with continue-on-error and publish of changed tables; read-only mode |
| `tests/dataMigrator.test.ts` | 26 | FetchXML builder (AND/OR, link-entity, escaping, in, null); validation; projection; paging; cookie decoding; count; attribute classification; record mapping (polymorphic owner/customer, multi-select, status); per-table defaults and rules; dependency order / cycles / self / recommended order / deferral; lookup resolution (GUID, name, column, missing, multiple, run map, user by domain name via source, owner-team restriction); engine (preserve GUID across pages, update existing, owner mapping, inter-table lookups, skip, conflict, new GUID + map + duplicate-matching rerun, alternate-key upsert, unresolved behaviour, continue after failure, retry, fail-fast, never re-owning silently, relink pass for self and circular references, dry run without writes, pause/cancel, status + overriddencreatedon, read-only target); JSON export → validate → import without source; plan template round-trip; schema rejection (invalid, newer major, credentials, duplicates); preview checks |
| `tests/polymorphicLookups.test.tsx` | 10 | Listing with targets and read-only reasons; add a table (relationship body, `Lookup.SchemaName`, solution header, verification); remove a table (by MetadataId, refuse last / managed, dependency error surfaced); create via `CreatePolymorphicLookupAttribute`; edit with full PUT + merge labels; delete the column; definition validation; relationship name suggestion; UI renders lookups, details and the create form |
| `tests/newToolsUi.test.tsx` | 3 | Registry entries; Auditing Manager renders tables, filters and lookup / multi-select columns; Data Migrator wizard renders, connects the source and navigates |

### 5.1 Acceptance criteria → coverage

| Requirement | Automated (mocked) |
|---|---|
| Auditing 1–2: enable / disable a custom table | ✓ |
| Auditing 3–4: lookup column; multi-select column | ✓ |
| Auditing 5–6: bulk enable / disable | ✓ (`apply`) |
| Auditing 7–8: unsupported / managed metadata | ✓ |
| Auditing 9: verify the final configuration | ✓ |
| Auditing 10: API failures and retry | ✓ (continue-on-error; retry re-runs failures) |
| Migrator 1: separate source and target environments | ✓ |
| Migrator 2–3: single table; multiple tables in a custom order | ✓ |
| Migrator 4–5: preserved GUIDs; new GUIDs | ✓ |
| Migrator 6–7: update existing; skip existing | ✓ |
| Migrator 8–9: lookups by GUID; lookups by name | ✓ |
| Migrator 10–13: system user, team, owner (user and team), customer / polymorphic lookups | ✓ |
| Migrator 14–15: missing lookup records; duplicate lookup matches | ✓ |
| Migrator 16–17: FetchXML filters; different columns per table | ✓ |
| Migrator 18–21: export one or more tables; import; import without the source | ✓ |
| Migrator 22: retry | ✓ |
| Migrator 23: throttling | ✓ (existing `dataverseClient.test` covers 429 / Retry-After) |
| Migrator 24: large datasets | paging and streaming ✓; volume not load-tested |
| Migrator 25–26: dependencies; circular relationships | ✓ |
| Migrator 27: reports | ✓ (CSV, failed-records file) |

**Real-environment testing has not been done.** No live Dataverse environment was available. Use `docs/MANUAL_TESTING.md` and the acceptance lists above against a DEV/UAT pair before relying on these tools for PROD.

---

## 6. Known limitations

- **Batching.** Writes are parallel single requests, not `$batch` / ExecuteMultiple. This keeps per-record error isolation and the PATCH-only suppression policy. Throughput is governed by *Parallel writes* and service-protection limits.
- **Bypass on new-GUID creates.** These use POST, so plug-in / flow suppression is not applied to them; it does apply to updates, relink and status writes.
- **Status changes.** Status is a separate PATCH. Tables that need special close requests (opportunity, case, quote, …) return the platform error for that record; the record itself is kept and the status failure is logged.
- **Not migrated.** File and image content, activity parties (PartyList), N:N associations, and attachments / notes bodies (except as ordinary columns of their own tables).
- **System users and teams.** These are mapped, not created. Users missing from the target follow the rule's unresolved behaviour.
- **Lookups in alternate keys.** Alternate keys and duplicate-matching columns must be plain (non-lookup) columns.
- **Record count.** The aggregate count is capped at 50,000 (shown as "50,000+"). Very long FetchXML is sent as a GET query string, so the URL length limit (~32 KB) applies.
- **Export size.** The export file is built in memory as a Blob. Very large exports (hundreds of thousands of rows with many columns) are bounded by browser memory; use *Max records* / filters to split them.
- **Memory held during a run.** The record log keeps up to 20,000 success entries plus every failure. Deferred links (ids only) are kept until the relink pass.
- **Temporary target connections.** These need a signed-in browser tab of that org, or fall back to a direct request. Entra PKCE is available only for saved environments.
- **Polymorphic Lookup Manager, cascade options.** Only *Remove link* and *Restrict* delete behaviour are offered. Other cascade settings (assign, share, reparent, merge) are created as *No cascade* and are not editable here.
- **Polymorphic Lookup Manager, relationship eligibility.** Records already referencing a removed table are not counted beforehand; Dataverse decides whether the delete is allowed.
- **Polymorphic Lookup Manager, labels.** Labels are written in the user's base language (1033 by default); other languages are kept through merge labels.
- **Auditing Manager.** It changes the organization audit flag (`isauditenabled`) but not retention or user-access / read auditing; use the Power Platform admin center for those. Changes are published per affected table; if the publish fails, the result panel says so.
