# Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Requests slow / WhoAmI never returns | Open **Connection Diagnostics** (stethoscope icon in the popup, or System → Connection Diagnostics). It tests the content-script, injected and direct paths separately with timings. Typical fixes: reload the CRM tab once after installing/updating PPSC; click a frozen background tab (or exclude `*.dynamics.com` from Chrome Memory Saver); sign in again on a 401. Timeouts are no longer retried, and each attempt has its own time limit. |
| Every tool is slow at times | The browser may have put the CRM tab to sleep (Memory Saver / Energy Saver). PPSC then sends its requests without that tab and tries it again after a minute, or as soon as you open it; the first request can still take about 4 seconds per sleeping tab. Click the CRM tab once, or exclude `*.dynamics.com` in chrome://settings/performance. A solution import or publish can also make Dataverse itself slow for a while. |
| The toolbar button still opens the old popup, or the rail is missing | Reload the Dynamics 365 tab after an update. Check **Settings**: *Toolbar button opens* and *Rail*. The rail only shows on Dynamics 365 pages of a saved environment. |
| "The Dynamics 365 page is busy or asleep" | The page did not answer for 6 seconds, so PPSC did not add more work to it. Click the tab, let it finish loading, and try again. |
| Find on Form says it stopped before it had read every field | The form is very slow. Try Debug Switches → *Form scripts* in a new tab: scripts that react to every read are a common cause. |
| The side panel shows another record | It follows the active tab except while a tool is open. Select **Use this page**, or the refresh button. |
| Values are blurred and stay blurred | *Blur field values* is on for this tab. Rail → Quick toggles → **Turn all off**. |
| Debug Switches seem to have no effect | They work when the page loads: use **Reload this page**. If the form still has the problem, that part is not the cause. |
| Audit restore: "Someone changed the record" | The record was saved after you opened the window. Select **Read it again** and check the values. |
| Popup too small / want to resize | Popup size follows your screen resolution (Chrome caps popups at 800×600). Use the **Pop out** button for a freely resizable window (size and position remembered), or Settings → Popup size → *Custom* / *Resizable window*. |
| "No environment selected" | Open a Dynamics 365 / model-driven app tab (it is detected automatically), or add the org in **Environments**. |
| Field dependencies does not list a script that uses the column | Open **Scripts searched** under the list. If the script is not there, no form, view or button of this table uses it and no such script lists it as a dependency. If it is there, the code does not contain the column name in a form that a text search can find. |
| Field dependencies does not list a command bar button | The command bar is read on request: select **Read command bar** above the list and allow up to 3 minutes the first time. If it fails, select **Try again**. |
| Command Bar Inspector keeps "Reading the classic buttons and their rules" | Dataverse prepares them for the whole table; allow up to 3 minutes. The buttons of the open page are usable meanwhile, and the answer is kept for an hour. If it ends without an answer, select **Try again**. |
| HTTP 401 / "session expired" | Refresh the CRM tab and sign in again. For Entra environments, sign in again in Environments. |
| Network error with no tab open | The direct fallback was blocked by cookie policy. Open a signed-in tab of the environment. |
| HTTP 403 on normal operations | Your security role lacks the privilege; PPSC never bypasses security. Check roles and field security profiles. |
| Impersonation 403 "prvActOnBehalfOfAnotherUser" | Assign the **Delegate** role (or the privilege) to the *authenticated* user. |
| "has no Microsoft Entra object ID" | Choose another user or enable the legacy MSCRMCallerID header in Settings → Impersonation. |
| Impersonation "verify mismatch" | Dataverse ran WhoAmI as someone else (the header was ignored or blocked). PPSC did not activate impersonation. Check tenant policies and the user's licence and roles. |
| Record Inspector 403 with suppression | The calling identity (the impersonated user, if active) lacks **prvBypassCustomBusinessLogic**. Use "Review again with suppression disabled" or ask an admin. |
| 412 Precondition Failed | Optimistic concurrency was on and the record changed. Refresh, re-apply your changes, submit again. |
| 429 Too Many Requests | Service protection limits. PPSC retries using Retry-After; reduce volume or wait. |
| Form tools say the page "did not finish within N s" | The page answered but the form was still initialising. Wait until the form has finished loading and retry. Page scripts run immediately (they no longer wait for the page to be idle), read-only form operations retry once, and form operations may take up to 25 s. |
| Form tools say the CRM tab "did not respond" | The tab is frozen (Chrome Memory/Energy Saver) or blocked. Click the tab once and retry, or exclude `*.dynamics.com` in chrome://settings/performance. |
| Form tools say "No model-driven form is open" | Open a record form (not a list or dashboard) in the active tab, then refresh the context (↻). |
| Power Pages security tools say "No Power Pages site found" | The environment has no website table (`adx_`, `mspp_`) or `powerpagecomponent` / `powerpagesite`. Check the environment in the selector. |
| Web roles show no table permissions | The links are read from each permission's content (`adx_entitypermission_webrole`), then from the `mspp_entitypermission_webrole` relationship. Neither could be read. Reload the tool and check your privilege to read the `mspp_` (or `adx_`) web role and table permission tables. |
| User Security Explorer / Users with Table Access load slowly | They read every user, team and role association once. Leave *Include disabled users* off, and wait for the progress message. |
| "Resource not found for the segment 'teammembershipscollection'" (or teamroles / systemuserroles) | The association tables are exposed under different names in different environments. PPSC now asks the metadata for the name and tries the known spellings; if every one fails, report the environment type. |
| Site Transfer: "already exists in the target, but … does not show it", or "The given key was not present in the dictionary" in an older log | The target's `powerpagecomponent` table holds empty rows with the same ids (left by an interrupted import), and child records fail with their parent. Run the move again with **Fill empty records left by an earlier import** on, all tables ticked and no date filter. |
| Site Transfer: "Value of Partial URL field of the Home Page of your website can only be /", "Web page with same partial url and parent page already exists", or "More than one mspp_webpage matches mspp_name eq 'Home'" | An older version sent pages without their parent and root page, and matched by name. Update PPSC, run the move again with *Web pages* ticked, and approve the page repair if it is shown. |
| Site Transfer: "New web pages need the right to bypass custom logic" (classic `adx_` sites) | New pages are created with custom logic bypassed so that Power Pages does not add duplicate language pages. Run the move as a System Administrator of the target, or give the user `prvBypassCustomBusinessLogic`. |
| Site Transfer: "The target may show another version of these web files" (classic `adx_` sites) | The web file has several attachments, and the newest one in the target is not the newest one in the source: an older version of PPSC copied them in the opposite order, or someone uploaded a file in the target. Compare the attachments of the web file in the target and remove those that are not needed. |
| Site Transfer: "Another page already takes this place in the target" | The target has a different page (other id) with the same address, or a second page in the same language. PPSC never overwrites it. Check it in the Portal Management app, remove it if it is not needed, and move again. |
| Site Transfer: "Moved, but a link to another record is missing in the target" | The record is there, but something it refers to (a form, list or web link set, for example) is not. Tick that table and move again. |
| Connection string: "AADSTS9002326: Cross-origin token redemption is permitted only for the 'Single-Page Application' client-type" | Microsoft refused a password or client secret sent from the extension. Use `AuthType=OAuth;Url=…;Username=…` without a password and sign in with the code. The password option now switches to the code by itself. |
| Site Transfer: a web link, form step or form metadata of another site is listed or fails (for example "No mspp_publishingstate with id …") | The source has two sites, and older versions could pick up child records of the other one. Update PPSC and run the move again. |
| Site Transfer: "Web file contents: 0 copied" on an `mspp_` site | Older versions looked for the contents in attachments only. Update PPSC and run the move again with *Web files* and *move web file contents* on. |
| Site Transfer: "Text is longer than the target allows" | Shorten the name in the source; `mspp_name` usually allows 100 characters. |
| Site Transfer: visitors have no access or lists are empty after a move of an `mspp_` site, and only a few links between records were created | Older versions missed the web roles of table permissions and page access rules, which are kept in the content of each permission. Update PPSC and run the move again with *Web roles*, *Table permissions* and *Page access rules* ticked. |
| Site Transfer: "Links between records could not be created" | A web role may lack a table permission or page access rule in the target. Open *Show records* for the names and reason, fix it and move again. |
| Solution Import Status says "Solution History could not be read" | Your role cannot read `msdyn_solutionhistory`; import jobs are still shown, without versions and queued imports. |
| Plugin Registration Manager: "This file is not a .NET assembly" | The file is not a .NET DLL or is incomplete. Choose the DLL from the build output, not the `.nupkg` |
| Plugin Registration Manager: "the result is not known" | Dataverse did not answer within about 5 minutes and may still be working on it. Wait a few minutes, refresh the list and check the version and date before you try again. Opening a CRM tab of the environment helps when the tabs are asleep |
| Plugin Registration Manager: Update is blocked | The dialog says why: another assembly or key, managed, part of a package, or a class with steps is missing from the new DLL |
| Plugin Assembly Backup: "Dataverse returned no content" | Dataverse does not give out the DLL of some managed assemblies. Get it from the vendor or the solution file |
| "Flow Connection Reference Switcher is locked" (red box) | The user, or the impersonated user, needs the role *System Administrator* or *System Customizer* by exactly that name, directly or through a team. Assign it, then select *Check again*. If the box says the roles could not be read, the user needs read access to security roles and teams |
| Flow Connection Reference Switcher: "does not accept the change while this flow is off" | Turn the flow on in Power Automate, then switch it again |
| Flow Connection Reference Switcher: "needs access to the connection behind the new reference" | Share that connection with the user who saves the flow, or choose the other option under *Who saves the flows?* |
| Flow Connection Reference Switcher: "did not run the test request as …" or "Saving as … was refused" | You need *Act on Behalf of Another User* (Delegate role), and the owner must be an enabled user. Otherwise choose *Me* under *Who saves the flows?* |
| Flow Connection Reference Switcher: "Switched, please check" | The flow was saved, but its status changed or it could not be read back. Open it in Power Automate and check its connections |
| Solution Component Mover: "Copied, still in the source" | The target has the component but it was not removed from the source; the reason is in Details. Nothing is lost |
| Document Template Manager: "uses a table that does not exist in the environment" | Import the solution with that table into the target first, then copy again |
| Document Template Manager: an Excel template gives a broken or empty file after its file was replaced | Version 2026.12.30.2 and earlier removed the template's data range when replacing the file. Copy the template again from an environment where it works (with *Replace*), or create it again in Dynamics |
| Document Template Manager: "was already damaged" / "is not usable" | The file stored in Dataverse is damaged; the download did not cause it. Replace it with a good file under *Edit* |
| A new column is missing in Word's XML Mapping pane | Tick the template and use *Word fields* |
| Document Template Manager: "several templates with this name" | The target has duplicates, so PPSC does not guess. Rename or delete the extra ones |
| A copied template is not offered in the app | Check that it is *Activated*, that it belongs to the right table, and that your role may use document templates |
| Table Icon Manager: icon not visible in the app | Reload the app without cache (**Clear Cookies & Cache**). An icon set in the app's site map wins over the table icon |
| Table Icon Manager: "does not let other sites read its files" or "is a web page, not an SVG file" | Choose **Allow and get icon**, or use the direct address of the file (on GitHub: **Raw**). Otherwise download it and use **Upload SVG** |
| Table Icon Manager: "The SVG refers to another file" or "contains <script>" | Export the icon again as a plain, self-contained SVG |
| Polymorphic Lookup Manager or Modern Theme Designer: the create button is disabled and the prefix shows `…_` | Choose a solution. Its publisher prefix starts the name and cannot be typed |
| Modern Theme Designer: no "Custom theme definition" setting | The environment does not have the setting yet, or your role cannot read setting definitions |
| Modern Theme Designer: "applied, but not confirmed" | The setting was accepted but Dataverse still returned the old value. Select **Refresh** after a moment; apply again if *In use now* has not changed |
| Modern Theme Designer: theme applied but not visible | Reload the app; make sure it uses the new look; an app with its own theme ignores the environment's; publish all customizations |
| A section disappeared from the sidebar | It is collapsed: click its title or **Expand all** (the arrow icons above the tool list). |
| Logical names stay after closing PPSC | Toggle again (Alt+Shift+L) or reload the page. Labels are never saved. |
| Keyboard shortcut does nothing | Check for conflicts at `chrome://extensions/shortcuts`. |
| Translation save failed for some rows | See the per-row result. Managed or non-customisable components cannot be changed; the base-language label cannot be empty. |
| "Cannot access directly the option set … because the option set is not Global" | Dataverse reported a column's own choice as a global one. PPSC now updates the choice through its column; load the labels again and save |
| Tab and section labels are empty in the other languages | Read the message above the table: it says which solution the labels came from, or why they could not be read. The table must be in an unmanaged solution; add it to a small one, tick **Switch my display language if needed**, and load again |
| Playground upload: "Dataverse did not start an upload in parts" | The URL must end with the logical name of a file column, for example `accounts(<id>)/new_document` |
| Playground upload: error 0x80044a02 | The file is larger than the maximum size set on the column. Raise it in **File & Image Size Manager** |
| Option Set Explorer: **Edit options** is grey | Point at it for the reason: read-only mode, a choice locked by its publisher, or the enabled languages could not be read |
| Option Set Explorer: "changed by someone else since you opened it" | Close the editor and open it again, then repeat your changes |
| Option Set Explorer: "Dataverse accepted … but reports …" | The change was not kept. Open the editor again to see the current state; check that you are a System Customizer or System Administrator |
| Option Set Explorer: "The new option … exists and the old option … was kept" | Some records could not be changed; the message gives the first reason. Fix it, move the rest with **Bulk Update from FetchXML**, then remove the old option |
| Table picker: "The tables could not be read" | PPSC could not read the metadata; run **Connection Diagnostics**. You can still type the full logical name |
| Table picker: a new table is missing | The list is read once; reload PPSC |
| A new option or label does not show in the app | Reload the app without cache (**Clear Cookies & Cache**). For another language, the user's display language must be that language |
| File & Image Size Manager: a larger file is still refused in the app | Reload the app without cache (**Clear Cookies & Cache**). Forms and apps do not handle files above 128 MB |
| File & Image Size Manager: "Dataverse accepted the change but still reports …" | The new size was not kept. Refresh, check that you are a System Customizer or System Administrator, and try again |
| Table Icon Manager: "already exists with other content" | The name is taken by another picture. The table is still selected: choose the icon again and type a **suffix** or select **Random** |
| Your display language stayed on another language after Translation Manager | Open Translation Manager again after five minutes, or set the language in **User Settings** |
| Web resource preview shows "Entry function not found" | Use the fully qualified name (e.g. `Contoso.Account.onLoad`) defined by the script. |
| Extension errors after an update | Reload PPSC in `chrome://extensions` and refresh CRM tabs (content scripts are re-injected on reload). |

| SQL statement rejected | The message gives the reason and position; see the Compatibility tab in SQL Query. |
| SQL Query 403 with bypass ticked | The calling identity lacks **prvBypassCustomBusinessLogic**. Untick it or ask an admin. |
| Solution import missing from the list | Press **Reload list**. An import with no import job yet is not listed. |
| Store rejects the package for remote code | Run `npm run package`; it names any file with a remote reference. See BUILD_AND_PACKAGING.md. |

## Diagnostics
- Service worker console: `chrome://extensions` → PPSC → *Inspect views: service worker*.
- **Operation Log** shows every PPSC request with status and identity.
- The Playground response bar shows the transport (`tab-proxy`, `direct`, `entra-token`) and whether impersonation was applied.
