# Known limitations

## Validation status
- All automated tests use **mocked** Dataverse and chrome APIs. Nothing has been validated against a live environment yet (see MANUAL_TESTING.md).
- The Entra PKCE sign-in path is untested without a real app registration.

## Authentication
- The browser-session strategy needs an open, signed-in tab of the environment. Without one, the direct fallback may be blocked by third-party cookie policy; open a tab or use Entra sign-in.
- Entra sign-in requires your own public-client app registration (SPA redirect). SPA refresh tokens expire after about 24 hours.

## Impersonation
- Applies only to PPSC Web API requests. Native CRM pages, ribbon actions and Xrm calls made by the page always run as the signed-in user.
- CallerObjectId needs the target's Entra object ID. Users without one require the legacy MSCRMCallerID option.
- Some platform operations ignore or reject caller impersonation. PPSC treats `$metadata` as not applicable and reports Dataverse errors as-is.

## Record Inspector
- Field-level security privileges cannot be fully detected client-side. Secured columns are flagged and the server decides.
- File columns are uploaded after the PATCH, in separate requests that the suppression headers do not cover. Single-request upload is limited to 128 MB.
- Calculated, rollup and other read-only columns are never editable. Activity party lists (`PartyList`) are read-only.
- The Power Automate suppression header's authorisation is decided by Dataverse; PPSC makes no assumption.

## Translations
- Grid/view column headers come from column display names. They are not stored per view, so they cannot be edited separately.
- Labels in managed layers may be overwritten by later solution imports.
- Import/export is CSV (UTF-8 with BOM, opens in Excel). Native .xlsx is not implemented.
- Form labels are edited in `systemform.formxml`. Forms in a managed solution create an unmanaged layer.
- Auto-translate is machine translation: always review the results before saving. The on-device engine needs Chrome 138 or later on desktop; each language model downloads once on first use, and some language pairs may not be supported. The MyMemory fallback sends label text to a third party and allows about 5,000 characters a day without an account, with a 500-byte limit per label.

## Audit
- Historical audit values cannot be modified (no supported API). PPSC offers export, review, analysis and `DeleteRecordChangeHistory` only.
- Table-level history parses `changedata`. Formatted values are only available in record history.
- Date/table/type log deletion must be done in the Power Platform admin center.

## Form Inspector / GOD Mode / form tools
- GOD Mode changes only the current form view. It cannot unlock columns blocked by field-level security, and server-side business rules, plug-ins and required-column checks still run on save.
- Form notifications are not readable through the Client API, so they are not listed.
- Logical-name display uses `setLabel` (fields, tabs, sections, sub-grids). Grid column badges depend on the Power Apps grid's `col-id` attribute and are best-effort for other grid types.
- Form tools work in the top frame of Unified Interface pages. Legacy web client pages are not supported.
- "Current solution context" is not exposed by the Client API. Related solutions are shown per component where available.

## Playground / Postman
- Postman auth, scripts, non-raw bodies (form-data, urlencoded, file, GraphQL), path variables and unsupported methods are preserved and re-exported but not executed. Each one produces a warning.
- `$batch` multipart requests can be sent as raw bodies but are not given special treatment in the UI.

## Access Checker
- `RetrieveAccessOrigin` is not available in every environment or version; when missing, the rights are still shown (from `RetrievePrincipalAccess`) without the explanation.
- App access is derived from app role assignments, so other gates (licences, Conditional Access, app sharing for canvas or custom pages) are not evaluated.

## Clear Cookies & Cache
- Chrome cannot clear the HTTP cache for a single site; that option clears it for the whole browser.

## Auditing Manager, Data Migrator & Polymorphic Lookup Manager
Polymorphic lookups: only *Remove link* / *Restrict* delete behaviour is offered; other cascade settings are created as *No cascade*; labels are written in one language (others are kept through merge labels). For the other tools, see section 6 of [power-platform-super-console.md](../power-platform-super-console.md). In short: no `$batch`/ExecuteMultiple (writes are parallel single requests); no plug-in suppression on new-GUID creates (POST); status set by a separate PATCH (special close requests are not used); file/image content, activity parties and N:N associations are not migrated; users/teams are mapped, not created; the aggregate count is capped at 50,000; large exports are bounded by browser memory; temporary target connections need a signed-in tab (Entra PKCE only for saved environments).

## Other
- Chrome toolbar popups are limited to 800×600 and cannot be drag-resized; PPSC sizes them from the screen resolution and offers a detached, freely resizable window instead.
- The Monaco bundle is about 3.3 MB (lazy-loaded; not used by the popup).
- Chrome limits default shortcuts to 4; GOD Mode and Form Inspector have no default keys.
