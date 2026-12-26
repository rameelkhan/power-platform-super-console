# SQL Query (SQL4CDS-Lite)

**Console → Development → SQL Query.** A small SQL dialect for developers and administrators. SQL is only the input language: PPSC parses it and calls **FetchXML** and the **Dataverse Web API** as the signed-in (or impersonated) user. Nothing connects to the Dataverse SQL database, and no SQL text is sent to Dataverse.

It is not SQL Server and not a full [SQL4CDS](https://github.com/MarkMpn/Sql4Cds) replacement.

## Feasibility assessment

| Question | Answer |
|---|---|
| Native, without SQL4CDS? | Yes. The subset maps directly onto FetchXML and record writes. |
| A parser library without the SQL4CDS engine? | Possible (for example `node-sql-parser`), but not needed: the subset is small. |
| SQL → FetchXML / Web API? | Yes for the matrix below. |
| FetchXML / Web API limits | No HAVING, OFFSET, set operators, subqueries or computed columns; inner and left outer joins only; 15 link-entities; 500 conditions; 5,000 rows per page; 50,000 aggregated rows; 32 KB GET URL. |
| What is realistic without much complexity? | SELECT with joins and aggregates, single-table INSERT / UPDATE / DELETE, basic metadata. |
| Would SQL4CDS add problems? | Yes, see C. |

| | A. Fully native (chosen) | B. Parser library + own translator | C. SQL4CDS engine |
|---|---|---|---|
| Development | Parser and translator to write | Translator to write, plus mapping a generic AST | Lowest for SQL coverage, highest to host |
| Maintainability | All behaviour in this repository; unsupported SQL gets tailored messages | Depends on the library's dialect coverage and error messages | Depends on an external project |
| Performance | Small, lazy-loaded chunk | Larger bundle | Needs a .NET runtime |
| Dependencies | None | One npm package | .NET and Microsoft SDK assemblies |
| Extensibility | Add grammar and translation together | Limited by the parser | Already broad |
| Deployment | No change | No change | A .NET engine (C#) cannot run inside this Manifest V3 extension without a hosted service or a WebAssembly runtime |
| Fit with PPSC | Uses `DataverseClient` directly | Same | Would need its own connection and authentication |

SQL4CDS is **not** used: no code, package or binary from it.

## Architecture

`src/shared/services/sql/`

| File | Responsibility |
|---|---|
| `lexer.ts`, `parser.ts` | SQL text → AST. Unsupported constructs are rejected here with a reason and an alternative. |
| `schema.ts`, `values.ts` | Table / column validation and type-aware values, built on `MetadataService` and `AttributeMetadataResolver`. |
| `translator.ts` | AST → plan: FetchXML model (`FetchXmlModel`) or Web API bodies (the record editor's `buildUpdatePayload`). |
| `batch.ts` | `$batch` change set body and response parsing. |
| `engine.ts` | Execution through `DataverseClient`, paging through `FetchXmlQueryService`, DML preview and run, metadata queries, Web API view (`fetchXmlToOData`). |
| `format.ts`, `completion.ts`, `compatibility.ts` | Formatter, suggestions, matrix. |

UI: `src/ui/features/sql/SqlQuery.tsx`; suggestions are registered in `components/editors/sqlIntellisense.ts`.

Values never reach the query as text: they are validated against the column type and XML-escaped, and table and column names must exist in metadata.

## Compatibility matrix

| Feature | Status | Translated to |
|---|---|---|
| SELECT columns, `*`, aliases | Supported | FetchXML |
| WHERE, AND / OR / NOT, parentheses | Supported | FetchXML |
| `= <> != < > <= >=` | Supported | FetchXML |
| IS [NOT] NULL, [NOT] IN, BETWEEN, LIKE | Supported | FetchXML |
| `FETCH_OP(column, 'operator', values…)` (PPSC extension; cannot be negated) | Supported | FetchXML operator |
| ORDER BY ASC / DESC | Partially supported (choices and lookups sort by label) | FetchXML |
| TOP / LIMIT, DISTINCT | Supported | FetchXML |
| INNER JOIN, LEFT JOIN | Partially supported (one equality per ON, plus filters on the joined table; max 15) | FetchXML |
| COUNT, SUM, AVG, MIN, MAX | Partially supported (50,000 rows; MIN / MAX on numbers and dates) | FetchXML |
| GROUP BY; YEAR, QUARTER, MONTH, WEEK, DAY | Partially supported | FetchXML |
| INSERT … VALUES (≤ 500 rows) | Supported | Web API `POST` |
| UPDATE … SET literals (≤ 5,000 records) | Supported | Web API `PATCH` |
| DELETE FROM (≤ 5,000 records) | Supported | Web API `DELETE` |
| `metadata.entity`, `metadata.attribute`, `metadata.relationship` | Partially supported (WHERE, ORDER BY, TOP) | Metadata API |
| Column-to-column comparison in WHERE | Planned | FetchXML `valueof` (usable in FetchXML Builder today) |
| Bypass custom business logic / suppress Power Automate flows | Supported (checkboxes) | Web API headers |
| INSERT / UPDATE / DELETE as one transaction | Partially supported (one statement, ≤ 1,000 records; no BEGIN / COMMIT) | Web API `$batch` change set |
| HAVING, OFFSET, UNION / EXCEPT / INTERSECT | Not supported | — |
| Subqueries, EXISTS, CTEs, CASE, functions, arithmetic | Not supported | — |
| RIGHT / FULL / CROSS JOIN | Not supported | — |
| UPDATE / DELETE with FROM or JOIN, INSERT … SELECT | Not supported | — |
| DDL, scripting, multiple statements | Not supported | — |

## Behaviour worth knowing

- FetchXML operators without a SQL word are written `FETCH_OP(createdon, 'last-x-days', 7)` or `FETCH_OP(ownerid, 'eq-userid')`.

- `<>`, `NOT IN`, `NOT LIKE`, `NOT BETWEEN` exclude NULLs, as in SQL (a `not-null` condition is added).
- A date without a time in `=` / `<>` means the whole day (`on`), in your Dataverse time zone.
- Choice and Yes/No columns accept the value or the exact label.
- Lookups are compared and assigned by GUID. For polymorphic lookups add `<column>type`: `INSERT INTO contact (lastname, parentcustomerid, parentcustomeridtype) VALUES ('Li', '…', 'account')`.
- A datetime written without a time zone is stored as UTC (the tool warns).
- String comparison is case-insensitive (Dataverse).

## Query Converter

**Console → Development → Query Converter** (formerly FetchXML ⇄ OData Converter) converts any of SQL, FetchXML and OData into any other. FetchXML is the common form (`services/sql/convert.ts`); `fetchToSql.ts` writes the SQL.

| From → to | Notes |
|---|---|
| SQL → FetchXML / OData | Same translator as SQL Query. UPDATE / DELETE give the matching-records query or the Web API requests; nothing is sent. |
| FetchXML / OData → SQL | Refused, not approximated, for `exists` / `any` / `all` link types, `valueof`, filters containing link-entity, row aggregates, retained / deleted data sources and fiscal date grouping. |
| FetchXML ⇄ OData | As before; unconvertible parts are listed as notes. |

SQL `<>`, `NOT IN` and `NOT LIKE` skip empty values; when the FetchXML did not say so, the converter adds a note.

## Result values

| Column type | Shown | CSV columns |
|---|---|---|
| Choice, state, status reason, Yes/No | `Label (value)` | `col`, `col__value` |
| Multi-select choice | `Red (1); Blue (3)` | `col`, `col__value` |
| Lookup, customer, owner, regarding | name, then `table · GUID` | `col`, `col__id`, `col__table` |
| Date and time | formatted, then the stored ISO value | `col`, `col__value` |
| Money and other formatted numbers | `formatted (stored)`; plain numbers once | `col`, `col__value` |
| Image | `(image)` | `col` |

Also applies to joined columns and grouped columns. Activity party columns (To, From, CC) are not returned by these queries.

## Data change safety

Prefer FetchXML? **Bulk Update from FetchXML** runs an UPDATE or DELETE on what a FetchXML query selects, through the same preview and execution code (`previewDml`, `runDml`).

1. The statement is translated and the request shown.
2. UPDATE / DELETE first **query the matching record ids**; nothing is written.
3. A confirmation shows the environment and the record count. More than 50 records or no WHERE needs you to type `UPDATE`, `DELETE` or `CREATE`; Production follows the app's typed-confirmation rule for destructive actions.
4. Exactly the previewed ids are changed, one request each, with `If-Match: *` on updates (never an accidental create).

- WHERE is required unless "Allow UPDATE / DELETE without WHERE" is ticked.
- More than 5,000 matching records: nothing is changed.
- **By default not transactional.** The result lists succeeded, failed and not-attempted counts. A request with no HTTP answer is reported as "outcome unknown".
- Stop, or closing the tool, stops between records.
- Read-only mode blocks all data changes.

### Skipping business logic

Two checkboxes, both off by default and switched off again when the environment or impersonated user changes. They apply to INSERT, UPDATE and DELETE, including every request inside a transaction.

| Checkbox | Header sent | Effect |
|---|---|---|
| Bypass custom business logic | `MSCRM.BypassBusinessLogicExecution: CustomSync,CustomAsync` | Custom plug-ins and workflows do not run. Needs `prvBypassCustomBusinessLogic`. Cloud flows still run. |
| Suppress Power Automate flows | `MSCRM.SuppressCallbackRegistrationExpanderJob: true` | Dataverse-triggered cloud flows are not queued. |

With either one ticked, the confirmation warns about it and always needs a typed confirmation. Microsoft's own logic, security and validation still apply.

### One transaction

Tick **One transaction (all or nothing)** to send the previewed changes as a single `$batch` request with one change set.

- All records commit, or none do. A failure reports the error and "rolled back".
- At most 1,000 records; larger statements are refused, never split.
- The impersonation header is added to every request inside the batch as well as to the batch itself, because outer headers do not apply to items.
- If no answer arrives (timeout, network, 5xx), the outcome is shown as unknown: all or nothing was applied. Check before running again.
- Dataverse limits how long one request may run, so large transactions with heavy plug-ins can fail (and roll back).
- "Stop on first error" does not apply; Stop cannot interrupt a transaction already sent.

Reference: [batch operations](https://learn.microsoft.com/power-apps/developer/data-platform/webapi/execute-batch-operations-using-web-api).

## Dataverse operations used

`EntityDefinitions` and attribute / relationship metadata; `GET <set>?fetchXml=` with paging cookies; `POST <set>`; `PATCH <set>(id)`; `DELETE <set>(id)`; `POST $batch`. Throttling (429, Retry-After) is handled by `DataverseClient`.

## Testing

`tests/sqlQuery.test.ts` (mocked Dataverse): translation, joins, aggregates, NULL / IN / LIKE, escaping, rejected constructs, unknown names, INSERT / UPDATE / DELETE, paging, limits, partial failure, transactions (commit, rollback, no answer, impersonation, limit), read-only, metadata, formatter and suggestions. `tests/solutionTransfer.test.tsx` includes a screen test. **Not yet run against a live environment.**
