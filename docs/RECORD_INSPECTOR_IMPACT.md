# Record Inspector & Editor – implementation impact assessment

The additional requirement (spec lines 1265–2021) extends **Module 14 – All Attributes** into a Dataverse Record Inspector & Editor with business-logic execution control. The requirement arrived while the foundation was being built. Module 14 was therefore implemented directly as the inspector/editor, on top of the services already in place, rather than as a read-only viewer that would be rewritten later.

## Existing implementation reused
| Existing piece | Use in the enhancement |
|---|---|
| `DataverseClient` (central) | Extended with per-request `execution` options and `updateRecord()`. Impersonation, read-only mode, retry, timeout, cancellation and logging are reused unchanged. |
| `impersonationPolicy` | Applied to the same PATCH. Suppression and caller headers coexist (tested). |
| `MetadataService` | Base attributes, lookup targets, string/file/image casts, N:1 relationships, entity sets (cached). |
| `ChoiceService` | Picklist, multi-select, state, status and boolean options with localized labels. |
| `RecordService` | File upload API for file columns. |
| Store / StorageService | Shared state; update history in `ppsc.updateHistory`. |
| UI kit | DataTable patterns, Dialog, Notice, badges, RecordTargetPicker, environment banners. |

## New files
| Kind | File |
|---|---|
| Header builder | `src/shared/dataverse/executionHeaders.ts` (`buildExecutionHeaders`, `defaultExecutionOptions`, `isSuppressionEnabled`) |
| Types + Zod | `src/shared/services/recordEditor/types.ts` (`EditorAttribute`, `ChangeEntry`, `ChangeEntrySchema`, `UpdateHistoryEntry`) |
| Services | `AttributeMetadataResolver.ts`, `AttributeValidationService.ts`, `LookupResolverService.ts`, `RecordEditorService.ts` (load, change set, payload), `DataverseUpdateExecutionService.ts` |
| Components | `editors/AttributeEditorFactory.tsx` (Text, Memo, Number, Currency, Date, Boolean, Choice, MultiSelectChoice, Lookup/Customer/Owner, File, Image, ReadOnly + `AttributeEditor` factory), `UpdateComponents.tsx` (`AdvancedUpdateOptions`, `UpdatePreviewDialog`, `UpdateResultPanel`), `RecordInspector.tsx` |
| Modified | `DataverseClient.ts` (execution headers, `updateRecord`), `errors.ts` (412 and prvBypassCustomBusinessLogic hints), `types/dataverse.ts`, `StorageService.ts` (key), `OperationLog.tsx` (updates tab) |
| Tests | `tests/recordEditor.test.ts`, `tests/executionOptions.test.ts`, `tests/components.test.tsx` |

## API dependencies
- `GET EntityDefinitions(LogicalName='x')/Attributes` plus typed casts (`DateTime`, `Integer`, `Decimal`, `Double`, `Money`, `String`, `Memo`, `Picklist`, `Lookup`, `File`, `Image`, `MultiSelectPicklist`, `State`, `Status`, `Boolean` with `$expand=OptionSet`).
- `GET .../ManyToOneRelationships`: eligible targets and `ReferencingEntityNavigationPropertyName` for `@odata.bind`.
- `GET <set>(<id>)` with `Prefer: odata.include-annotations="*"`: values, formatted values, lookup logical names, `@odata.etag`.
- `PATCH <set>(<id>)` with `If-Match: *` (no upsert) or `If-Match: <etag>`. Optional `MSCRM.BypassBusinessLogicExecution` and `MSCRM.SuppressCallbackRegistrationExpanderJob`.
- `PATCH <set>(<id>)/<filecolumn>` (file upload) and `DELETE` (file removal). `GET .../<imagecolumn>/$value` (preview).

## Dataverse limitations handled
- Calculated (SourceType 1), rollup (2), primary key, system-managed, derived (`AttributeOf`), `IsValidForUpdate=false`, Virtual/EntityName/PartyList columns are read-only with the reason shown.
- Lookups with no single-valued navigation property are read-only. They are never guessed from the attribute name.
- State and Status Reason must change together; status options are filtered by state.
- `ApplicationRequired` is a client-side rule only, so it produces a warning, not an error. `SystemRequired` is an error.
- File columns cannot be part of the PATCH body. They are uploaded separately afterwards, and the suppression headers do not apply to those uploads (the UI says so).
- Field-level security cannot be fully detected client-side. Secured columns are flagged and the server decides.
- `SourceType` is not available on every cast. The resolver retries without it.

## Security considerations
- Suppression is operation-scoped. Options are re-created as all OFF for every preview, frozen per request, never persisted and never inherited (`defaultExecutionOptions()` on open, cancel and after execute).
- Allowed on PATCH only (`ExecutionOptionsError` otherwise). Never added to GET, other methods or other hosts. Header objects are allocated per request, so they cannot leak (tested with sequential and concurrent requests).
- `prvBypassCustomBusinessLogic` is distinct from Delegate. 403 responses get a specific hint. No privilege is assumed for the Power Automate header.
- No automatic retry except 429 throttling with the same headers. After a suppression-related failure the UI offers "Review again with suppression disabled", which needs a new confirmation.
- An acknowledgement checkbox is required when suppression is on; Production additionally requires typing the environment name. Impersonation is shown in the preview and result.
- History stores attribute names and flags only, never values.

## Testing
See [TEST_RESULTS.md](TEST_RESULTS.md): all 8 suppression combinations against a mocked PATCH; header omission; no leakage (sequential and concurrent); refusal on GET/POST; impersonation compatibility; privilege failure without retry; 429 retry with identical headers; 412 with If-Match; editor kind mapping for every listed type; read-only classes; validation; lookup binding (single, polymorphic, Customer, Owner, clearing); multi-select; date behaviours; image/file handling; change tracking and reset; state/status dependency; preview confirmation rules (suppression acknowledgement, Production typed confirmation, validation block).
