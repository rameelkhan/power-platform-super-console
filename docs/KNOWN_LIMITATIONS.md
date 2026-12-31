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
- Tab, section and field labels of all languages come from Dataverse's `ExportTranslation`, which works on an unmanaged solution that contains the table or the form. PPSC uses the smallest such solution and the Default Solution only as a last resort, because a large export can take minutes. Saving imports that same file with your changes (`ImportTranslation`), so a label of that solution that someone else changes during those minutes can be set back.
- Labels that are not in the export are read and saved by switching `usersettings.uilanguageid` of the signed-in user for about two seconds per language and setting it back; an app opened or reloaded in that moment shows the other language. The switch is not available during impersonation, in read-only mode, or without the right to change your own user settings. Base-language names and cleared labels are always saved this way.
- Auto-translate is machine translation: always review the results before saving. The on-device engine needs Chrome 138 or later on desktop; each language model downloads once on first use, and some language pairs may not be supported. The MyMemory fallback sends label text to a third party and allows about 5,000 characters a day without an account, with a 500-byte limit per label. This applies to Translation Manager and Option Set Explorer alike.

- Saving form labels now bases the edit on the unpublished working copy, writes the form display name through `SetLocLabels`, and re-reads the published form to confirm each label. A label that is saved but not confirmed is listed as such. Open apps still cache form definitions in the browser, so use Clear Cookies & Cache after publishing.

## Business logic bypass (Create / Update Record)
- Headers are sent per request and reset after each write. Bypass needs `prvBypassCustomBusinessLogic` (or `prvBypassCustomPlugins` for the legacy switch); a 403 is explained, never retried with other settings.
- No header stops every Power Automate flow. The separate *Suppress Power Automate callbacks* option asks Dataverse not to queue Dataverse-trigger flows; verify in flow run history.
- System and Microsoft plug-ins, business rules, security and required-field validation always run.

## Dataverse Constant Generator
- Constants come from live metadata at generation time and contain no GUIDs. Column display names are used only in comments.
- Attributes that are derived (`AttributeOf`) or logical are skipped. Names are split into words using the schema name; custom naming may need a prefix to avoid collisions, which are reported as warnings and renamed with a numeric suffix.
- The ZIP uses the store method (no compression) so no dependency is needed.

## Table Dependency Explorer
- Cloud flows come from the Dataverse `workflow` table (solution-aware flows). Flows outside solutions, or other environments, are invisible; this is not a tenant inventory. Trigger and action tables are parsed from `clientdata`; text-only matches are labelled *inferred*.
- Form events come from the published form XML. JavaScript of the command bar and of views is read by **Field dependencies** only (the command bar on request); the other tabs do not list it.
- Secure plug-in configuration is never retrieved; only its presence is shown.
- Related-table flows are resolved from the already-loaded flow list; plug-ins and processes of related tables are not expanded.

- Every component has an **Open in** column with the places it can be opened: the CRM record, the classic editor (workflows, business rules, actions, form editor), make.powerapps.com (table), make.powerautomate.com (flow, run history) and the admin center. make.powerapps.com / make.powerautomate.com / admin links need the Power Platform environment ID (detected from the organization, or set in Environments); without it only CRM / classic links are shown. Plug-in steps, types and assemblies have no maker page, so they open as CRM records.

## Security role tools
- Role assignment works on roles assigned **directly** to a user or team; roles a user inherits through teams are not copied. Teams that can hold roles are owner teams and Entra security / Microsoft 365 group teams (access teams cannot).
- A role is only assigned from the target's own business unit. If that business unit has no copy of the role the item is reported as *No match in BU* and never assigned.
- Table privileges are recognised from privilege names (`prv<Verb><table>`); privileges that do not belong to a table are listed under *Other privileges*. If the role-privilege table cannot be queried directly, *Table Permissions by Role* scans roles one by one (slower).

## User security and Power Pages security tools
- *User Security Explorer* and *Users with Table Access* read users, roles, teams and their associations once (up to 50,000 users); very large environments take a while. Access is computed from role privileges and team membership only: record sharing, hierarchy security, field security and the access check done by Dataverse at run time are not included. Use the Access Checker for a definitive answer for one record.
- Members of Entra group teams appear in Dataverse team membership only after they have signed in.
- The Power Pages tools never delete records (no Delete in Code Studio forms); delete in the Power Pages Management app. Code Studio forms for site markers, table permissions and web roles: on enhanced sites the permission↔role links are written to the permission's content (where the design studio keeps them), not to the `powerpagecomponent_powerpagecomponent` relationship, and the *Custom* access type's FetchXML filter is not editable. Changes reach the live site after the portal's cache refreshes. The parent page list shows only root pages; a localized page can't be chosen as a parent.
- Power Pages security tools show the permissions as configured. The *Parent* scope chain is shown by name; the effective result for a record also depends on relationships and data. A contact's roles through a parent account are shown, but roles of a *parent account's parent* are not. Standard and enhanced sites are read the same way, from `mspp_webrole` and `mspp_entitypermission` (the Authenticated and Anonymous flags come from `mspp_authenticatedusersrole` and `mspp_anonymoususersrole`; classic portals use the `adx_` columns). Microsoft documents the `mspp_` tables of Power Pages sites as virtual tables over `powerpagecomponent`, whose relationships can't always be navigated. On a real site the table permission → web role links are not kept in the `mspp_entitypermission_webrole` relationship at all: they are stored in each permission's content (`adx_entitypermission_webrole`), and that is what the tool reads first. Inactive web roles (for example an old duplicate "Anonymous Users") are skipped. When a role's permissions or a contact's roles can't be read through `mspp_`, the tool reads the same links through `powerpagecomponent` (`powerpagecomponent_powerpagecomponent`, `powerpagecomponent_mspp_webrole_contact`, `powerpagecomponent_mspp_webrole_account`); if the tables can't be read at all it falls back to the `powerpagecomponent` rows. The *Custom* access type (FetchXML filter) is listed but its filter isn't evaluated.
- *Email Template Properties* follows the documented placeholder syntax. Dataverse does not accept placeholders inside hyperlinks, and related-record (parent lookup) fields are not generated.

## Query Converter (SQL / FetchXML / OData)
- Some FetchXML constructs have no SQL form and are refused; see [SQL_QUERY.md](SQL_QUERY.md#query-converter).
- Inner joins become `$expand`, which behaves like an outer join; N:N links, conditions on joined tables, `distinct`, `page` and `$skip` have no direct equivalent and are reported as notes. Filtering through a navigation path (`parentaccountid/name eq 'x'`) is not converted to FetchXML.

## Power Pages Site Transfer and connection strings
- Source and target must use the same data model (adx_ or mspp_). Moving between models is not supported.
- Only the tables listed in the tool are moved (not blogs, forums, ideas or polls). Many-to-many links are re-created only between moved tables.
- Password sign-in uses the public Microsoft client id unless `AppId=` is given; the tenant must allow it. Accounts with MFA use the code sign-in (open the page in a private window). Sovereign clouds other than Dynamics US/China hosts are untested.
- Microsoft can refuse a password or client secret sent from a browser extension (AADSTS9002326). User name only, with the code sign-in, is the recommended way; a client secret has no such alternative.
- Client id + secret needs an application user in the target environment with a security role that can write the portal tables.
- A temporary connection cannot be reused after the tool tab is closed or the extension reloads: connect again.
- Empty target records are filled only for the records being moved: with a date filter or unticked tables, the others stay empty. The website must have the same id in both environments. Filling needs write access to `powerpagecomponent` and has been tested with mocked responses only.
- Links between records are only added: a web role taken off a table permission in the source stays on it in the target, so check permissions after a repeated move.
- A site that was created separately in the target has other ids and is not treated as the same site; its pages are reported as conflicts, not merged.
- Web pages of `mspp_` sites are written to `powerpagecomponent`, so the user needs create, write and (for the page repair) delete access to that table. Creating, linking and deleting pages this way was checked on a real environment; the repair of a wrongly stored Home page has been tested with mocked responses only.
- New web pages of classic (`adx_`) sites are created with custom logic bypassed, because Power Pages otherwise adds a duplicate language page to every root page. The user needs the *Bypass Custom Business Logic* privilege in the target, and your own plug-ins and workflows do not run when these pages are created. Pages that already exist are updated without the bypass. How Dataverse reacts was checked on a real classic environment; a full classic site has not been moved yet.
- Duplicate language pages that are already on a classic site in the target are reported, not repaired. Language pages without a root page in the source are not moved.
- A classic web file can have several attachments. New ones keep their created-on date, which needs the *Override Created on or Created by for Records* privilege. The date of attachments that are already in the target cannot be corrected; the move reports the web files whose newest attachment differs from the source.
- The mover handles the `adx_` and `mspp_` models; the enhanced (`powerpagecomponent`) model is not moved yet.
- The enhanced model is supported in the code studio for web files only (list, edit css/js/txt, upload, replace, download). Creating an enhanced web file writes `partialurl`, parent page and publishing state into the component content; check the result in the design studio.
- File column uploads use a single request, so a file larger than the column's maximum size fails and is reported.

## Power Pages Code Studio
- The list is read when you choose a component (up to 20,000 records) and then searched on the screen. The search covers what the list shows, not the content of the records. To see records that somebody else added meanwhile, choose another component and come back.
- Content lives in Dataverse; the portal caches it. Changes appear after the portal refreshes its cache, which *Purge cache* triggers. Purge needs a portal administrator signed in to the same browser profile and the browser's permission to contact the portal site (requested on first use). If the portal's about page differs from the supported layout, PPSC says so and offers to open it.
- Only `.css`, `.js` and `.txt` web files are shown in the editor; every other file type is listed (with replace / download) but never rendered. Web page content is edited per language record (each language page is its own row).

## FetchXML Builder
- Paging attributes are managed by the tester (page/count/paging-cookie in the XML are replaced). Aggregate queries are not paged (50,000 record Dataverse limit). The visual builder pauses when the XML has parts it cannot represent, so nothing is dropped.
- Linked tables nest only one level in the visual builder; deeper nesting is preserved and edited in the XML tab.

## Record Workbench
- Form view uses the published main form XML. Quick view, subgrid and other non-column controls are listed but not editable. The Test data view still works on the form open in a CRM tab.

## God Mode
- Operations run against the selected table/record. The log stores operation, target and result text only, never record values.

## Rail, side panel and quick toggles
- The side panel needs Chrome or Edge 116 or later; other browsers get the popup. The browser decides which side it opens on.
- The rail refreshes after clicks, typing and navigation, so a field changed only by a script can appear a moment later.
- *Blur* covers the values PPSC recognises on forms, lists and timelines. Custom controls, the browser tab title and notifications are not covered, and values can show briefly while a page loads. It is an aid for demos, not a protection.
- *Collapse the form*: the current Unified Interface shows one tab at a time, so PPSC folds its sections. This depends on Microsoft's page markup.

## Find on Form, Debug Switches and Compare
- Find on Form reads the form definition, metadata and live state. It tells that a script or business rule changed a field, not which one; for a form customised by role or by an unpublished change the answer can be off.
- Debug Switches use Microsoft's URL parameters; Microsoft can change them.
- Compare: records of the same table only; files and images are not compared; records shared with a user are not part of a user comparison.

## Long lists
- Lists are drawn in parts: use **Show more** for the next part. Search, sorting and export use everything. The browser's own Ctrl+F finds only what is drawn.
- JSON longer than 200,000 characters is shown without colours in the automation tools.

## Command Bar Inspector and Column Metadata
- The classic buttons and rules come from `RetrieveEntityRibbon`, which Dataverse answers slowly for large tables. PPSC waits up to 3 minutes and keeps the answer in memory for an hour, so a ribbon change published meanwhile shows only after **Check again**.
- JavaScript enable rules, Power Fx visibility and classic rules attached to modern commands are named, not evaluated. Microsoft's Command Checker (Debug Switches) evaluates them.
- "Shown" is read from the page's markup, for which Microsoft has no public interface; it can stop matching after an update. Buttons inside a closed menu count as *not seen*.
- Privilege checks use the signed-in user, also while you impersonate someone.
- Application-wide ribbon buttons (global header, dashboards) are not listed.

## Bulk Update from FetchXML
- Up to 5,000 records per run, no aggregates, one value for all records, no file or image columns. Not transactional; use SQL Query with *One transaction* for up to 1,000 records.

## Audit
- Historical audit values cannot be modified (no supported API). PPSC offers export, review, analysis, restoring old values through a normal update, and `DeleteRecordChangeHistory`.
- Restore works from record history, for updates only. Long texts are cut by Dataverse in the audit log (about 5,000 characters) and are blocked; a value deleted with its record cannot be restored.
- Table-level history parses `changedata`. Formatted values are only available in record history.
- Date/table/type log deletion must be done in the Power Platform admin center.

## Form Inspector / GOD Mode / form tools
- GOD Mode changes only the current form view. It cannot unlock columns blocked by field-level security, and server-side business rules, plug-ins and required-column checks still run on save.
- Form notifications are not readable through the Client API, so they are not listed.
- Logical-name display uses `setLabel` (fields, tabs, sections, sub-grids). Grid column badges depend on the Power Apps grid's `col-id` attribute and are best-effort for other grid types.
- Form tools work in the top frame of Unified Interface pages. Legacy web client pages are not supported.
- "Current solution context" is not exposed by the Client API. Related solutions are shown per component where available.

## Playground / Postman
- Postman auth, scripts, form-data, urlencoded and GraphQL bodies, path variables and unsupported methods are preserved and re-exported but not executed. Each one produces a warning.
- File upload: the file is chosen again each time a saved request is opened, because files are never stored. Files over 16 MB, and names with non-English letters, go in parts, which needs PATCH on a file column; image columns take files up to 16 MB with an English name. The column's own maximum size applies.
- `$batch` multipart requests can be sent as raw bodies but are not given special treatment in the UI.

## Access Checker
- `RetrieveAccessOrigin` is not available in every environment or version; when missing, the rights are still shown (from `RetrievePrincipalAccess`) without the explanation.
- App access is derived from app role assignments, so other gates (licences, Conditional Access, app sharing for canvas or custom pages) are not evaluated.

## Clear Cookies & Cache
- Chrome cannot clear the HTTP cache for a single site; that option clears it for the whole browser.

## Auditing Manager, Data Migrator & Polymorphic Lookup Manager
Polymorphic lookups: creating a lookup or adding a table needs an unmanaged solution, which gives the names their prefix; only *Remove link* / *Restrict* delete behaviour is offered; other cascade settings are created as *No cascade*; labels are written in one language (others are kept through merge labels). For the other tools, see section 6 of [power-platform-super-console.md](../power-platform-super-console.md). In short: no `$batch`/ExecuteMultiple (writes are parallel single requests); no plug-in suppression on new-GUID creates (POST); status set by a separate PATCH (special close requests are not used); file/image content, activity parties and N:N associations are not migrated; users/teams are mapped, not created; the aggregate count is capped at 50,000; large exports are bounded by browser memory; temporary target connections need a signed-in tab (Entra PKCE only for saved environments).

## Other
- Chrome toolbar popups are limited to 800×600 and cannot be drag-resized; PPSC sizes them from the screen resolution and offers a detached, freely resizable window instead.
- The Monaco bundle is about 3.3 MB (lazy-loaded; not used by the popup).
- Chrome limits default shortcuts to 4; the side panel, GOD Mode and Form Inspector have no default keys.


## Second round (search, banner, field dependencies, graph)
- **Browsers**: PPSC is a Manifest V3 extension using the `chrome.*` APIs implemented by all Chromium browsers (Chrome, Edge, Brave, Opera, Vivaldi). Firefox and Safari are not supported (different background and script-injection model). Wording and internal URLs (`edge://extensions/shortcuts` …) follow the detected browser. The on-device auto-translate engine is Chrome-only and is feature-detected; the free online engine works everywhere.
- **Bypass headers**: only `MSCRM.BypassBusinessLogicExecution` (CustomSync / CustomAsync) and `MSCRM.SuppressCallbackRegistrationExpanderJob` are offered. The older `MSCRM.BypassCustomPluginExecution` was removed.
- **Constant Generator**: exactly one file per table and language (`accountConstant.js`, `accountConstant.cs`; plug-ins and workflow activities share the C# file), always English (LCID 1033, falling back to the user's label when no English label exists). Global choices are inlined in each table's file like local choices (named after the column).
- **Environment banner**: runs on `*.crm*.dynamics.com` (and the sovereign-cloud hosts in the manifest), top frame only. It cannot be dismissed on the page (switch it off in Environments). On the Power Platform portals (make.powerapps.com, make.powerautomate.com, make.powerpages.microsoft.com, admin.powerplatform.microsoft.com, the two preview hosts and the two gov maker hosts) the environment is recognised by the GUID in the URL, which must match the environment's *Power Platform environment ID*; PPSC reads it from `RetrieveCurrentOrganization` (`Detail.EnvironmentId`) when the environment reports it, otherwise paste it in the environment's edit dialog. Unknown environments get no banner. These hosts were added to the content-script matches, so the install prompt lists them.
- **Field dependencies**: confirmed from Dataverse dependency records, form/view definitions, plug-in step filters/images, flow trigger filters and lookup relationships; flow text matches are labelled *inferred*. The JavaScript used by the table's forms, views and command bar is searched as text: a column name that is put together while the script runs, a library that a script loads by itself, and a constant that is first copied to another variable are not found, and the same column name on another table also counts. Everyday words such as `name` or `description` count only in `getAttribute` / `getControl`, queries and as a complete text. Microsoft's own scripts, code components (PCF), plug-in assemblies and Power Fx are not searched. A ribbon change can take an hour to show, as in Command Bar Inspector. Plug-in steps without filtering attributes are counted but not listed per column.
- **Graph**: a layered SVG view of the same data as the Dependencies tree (no new library); very large graphs are capped per column — use the type filter.
- Everything above is covered by mocked tests only; validate against a live environment (see MANUAL_TESTING.md).

## SQL Query and Solution Import Status
- SQL is a subset translated to FetchXML / Web API; data changes are transactional only with "One transaction" (≤ 1,000 records). See [SQL_QUERY.md](SQL_QUERY.md).
- Solution Import Status reads at most 2,000 import jobs and 2,000 history entries. The two are joined by a shared id, else by solution name and a start within 10 minutes of each other; an import that cannot be joined appears once per source. Import logs are read automatically (50 at a time) only when history has no result, so *Completed* may become *Completed with warnings* after the row is opened.

## Plugin Registration Manager and Plugin Assembly Backup
- Plug-in packages (`.nupkg`) cannot be registered or updated; use the pac CLI or Visual Studio. Their steps can be managed and the package can be downloaded.
- Service endpoints, webhooks, custom APIs, data providers and the plug-in profiler are not included.
- Only public, top-level classes are offered. A class whose base class is in another DLL is listed but not ticked, because the DLL alone does not show whether it is a plug-in.
- The message and table of an existing step cannot be changed; copy the step instead.
- An update that changes the major or minor version is allowed with a warning; Dataverse may refuse it.
- A backup cannot be restored automatically. Assemblies stored on disk or in the GAC cannot be downloaded.

## Flow Connection Reference Switcher
- The role check compares names only: *System Administrator* and *System Customizer*, in any upper or lower case. A renamed or copied role, or the translated names in an organization whose base language is not English, keeps the tool locked. A custom role with one of these names opens it.
- The lock is a convenience in PPSC, not a security boundary. Dataverse still decides what a user may change, here and in every other client.
- If the roles cannot be read, the tool stays locked.
- Only cloud flows in a solution are listed; Dataverse does not hold the others. A flow that uses a connection directly, without a connection reference, is not listed under any reference.
- Dataverse can refuse to change a flow that is off or suspended. Turn it on first.
- PPSC shows whether a connection is chosen for a reference, not whether that connection still works, and cannot check beforehand who may use it. Dataverse decides that when the flow is saved.
- Canvas apps, Copilot Studio agents and other components that use the replaced reference are not changed. The replaced reference is not deleted.
- The new reference is not added to the solution of the flow. Add it there before you export the solution.
- Changing a managed flow creates an unmanaged layer on it.
- An owner who is disabled or has no Microsoft Entra object ID cannot be used to save. Choose *Me* under *Who saves the flows?*.
- Not run against a live environment yet.

## Solution Component Mover
- Works inside one environment and does not create solutions.
- A table included as *shell only* is added without its subcomponents, because Dataverse offers no way to ask for a shell.
- A component whose name cannot be read is shown with its ID.
- These three tools have not been run against a live environment yet.

## Document Template Manager
- Only Word files are adapted to the target. Excel templates are copied unchanged; if one was built on a view or column that the target does not have, create it again there.
- PPSC checks that the tables exist in the target, not every column or relationship the Word file uses.
- Personal templates become the property of the user connected in the target; owner and sharing are not copied. Which security roles may see a template is copied as it is stored, with the role IDs of the source; check it when the roles in the target have other IDs.
- Templates whose file was replaced with *Edit* in version 2026.12.30.2 or earlier lost their extra data (`clientdata`: data range and columns of Excel templates, and visibility). PPSC cannot restore it; copy the template again from an environment where it still works, with *Replace*, or create it again in Dynamics.
- The damage check reads the parts of the file; it does not check that Word or Excel can show the content.
- A template with a language that is not installed in the target can be refused by Dataverse.

## Table Icon Manager
- Custom tables only: Dataverse does not support own icons for standard tables. Tables whose publisher forbids changes are locked.
- Only SVG is offered, because the current look of model-driven apps ignores PNG table icons. Older PNG icon settings are left alone.
- Names of new icons are fixed, apart from the optional suffix. PPSC does not check names in advance: if a name is taken by another picture, that table is reported as not changed and stays selected, so you can assign again with a suffix. Existing web resources are never changed or deleted. Two selected tables whose names differ only in their prefix share one web resource; assign them separately, with a suffix, to keep them apart.
- *From URL* reads public `https://` files up to 1 MB. Files behind a sign-in cannot be read; download them and use *Upload SVG*.
- A new icon always needs an unmanaged solution, because its name uses the solution's publisher prefix.
- An icon set for a table inside an app's site map takes precedence over the table icon.

## Option Set Explorer: editing options
- Changing a value replaces the option: records are updated one by one (their *Modified on* and *Modified by* change) and this cannot be undone. Records the current user cannot see keep the old number and lose its label, so use an account that can read and write all of them. Views, business rules, flows, workflows, scripts, option dependencies and the default value of a column keep the old number.
- Values can move up, down or be exchanged between options in one save. Records the current user cannot see, and views, rules, flows and scripts that keep such a number, then mean the other option. The value of an option that is removed can only be used again in a later save.
- Dataverse can refuse status reason changes, for example because of status transitions. The old option is then kept.
- Yes/No and Status columns cannot get or lose options, and Dataverse can refuse to remove some options of its own tables.
- The check before a removal counts records, up to 5,000 per column, and only those the current (or impersonated) user can read. Views, business rules, flows, workflows and scripts are not checked.
- Status labels cannot be added to a chosen solution; Dataverse's action for them has no solution setting.
- Clearing a colour depends on Dataverse; PPSC reports it when the old colour stays.
- Publishing includes other unpublished changes of the same choice or table.

## Date conditions
- Ranges use the clock and time zone of the computer, and weeks start on Monday, whatever Dataverse is set to. Site Transfer sends whole days when it fetches, and Dataverse places them in the time zone of the user's settings; if that differs from the computer, records close to midnight can fall on the other day.
- FetchXML Builder and Data Migrator have their own condition lists, where dates are typed.

## File & Image Size Manager
- Limits set by Dataverse: file columns 10 GB, image columns 30 MB. Forms and apps handle files up to 128 MB, whatever the column allows; larger files must be sent in parts through the API.
- Columns whose publisher forbids changes are locked.
- The size of notes and e-mail attachments is an environment setting, not a column setting, and is not changed here.
- *Also store full images* affects images uploaded afterwards; images stored as a thumbnail only do not get their original back. PPSC does not offer to turn it off.

## Modern Theme Designer
- A new theme needs an unmanaged solution, because its name uses the solution's publisher prefix. Changing an existing theme does not.
- The preview is approximate; the app calculates the palette with Microsoft's own algorithm.
- Microsoft documents only the display name of the *Custom theme definition* setting, so PPSC finds the setting by name in each environment. Without it a theme can be saved but not applied.
- Going back to *no* theme is done in the maker portal (delete the setting's environment or app value). Going back to an earlier theme: open it and apply it.
- The separate *Override app header color* setting is not managed; Dataverse ignores it when a custom theme is set. Classic themes are not supported.
- Attributes that PPSC does not know are dropped when an existing theme is saved.
- These three tools have not been run against a live environment yet.

## Portal User Access Checker
- Custom permissions (FetchXML filter) are not evaluated and are shown as *Not certain*. Column permissions, Web API site settings and custom code (Liquid, plug-ins) are not considered.
- A child permission without web roles of its own is taken to use those of its parent permission.
- When a page and a page above it both restrict reading and only the nearer rule lets the visitor in, the answer is *Not certain*: test it on the site.
- Neither has been run against a live environment yet.

## Third round
- **Table Dependency Explorer** reads only table metadata on *Explore*; each component type is read when its tab is opened (or from the loaded-sources bar), with Retry on failure, so one slow query no longer blocks the rest. *All components*, *Graph*, *Dependencies* and *Field dependencies* show what has been loaded so far and say which sources are missing.
- **Access Checker** can check one, several or all model-driven apps, with or without a record. "All" uses one request for apps and their roles and falls back to per-app reads.
