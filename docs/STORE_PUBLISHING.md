# Publishing PPSC to the Chrome Web Store and Microsoft Edge Add-ons

Both stores accept the **same ZIP**: `release/ppsc-<version>.zip`, built by `npm run package`, with `manifest.json` at the root.

## 0. Before every submission
1. Bump the version in **both** `public/manifest.json` and `package.json`. Stores reject a version equal to or lower than the published one.
2. `npm run lint && npm test && npm run package`
3. Load `dist/` unpacked once more and smoke-test the popup and console on a DEV environment.
4. Keep the ZIP; upload the same file to both stores.

## 1. Assets to prepare (once)
| Asset | Chrome | Edge |
|---|---|---|
| Icon 128×128 | from the manifest (`icons/icon128.png`) | 300×300 logo (upscale/redraw the icon) |
| Screenshots | 1–5, **1280×800** or 640×400 PNG/JPG | 1–10, 1280×800 or 640×480 |
| Small promo tile | 440×280 (required) | optional 440×280; large 1400×560 optional |
| Privacy policy URL | required | required |
| Support/website URL | recommended | recommended |

Screenshots to take: console home, Record Inspector with preview dialog, Impersonation Manager (banner visible), Web API Playground, Access Checker, popup with favourites. Use a DEV org with dummy data; never show real customer data.

**Privacy policy**: publish `docs/PRIVACY_POLICY.md` at a public URL (for example GitHub Pages, a GitHub repo file, or your website). Replace the contact placeholder first.

## 2. Chrome Web Store
1. Register at **https://chrome.google.com/webstore/devconsole**. There is a one-time US$5 fee, plus identity/2-step verification.
2. **New item** → upload `release/ppsc-2026.12.20.4.zip`.
3. **Store listing**: paste the texts from §4, choose category *Developer Tools*, language, and upload screenshots and the promo tile.
4. **Privacy practices** tab:
   - Single purpose: see §4.
   - Permission justifications: paste from §5.
   - Remote code: **No**, all code is bundled (Monaco included).
   - Data usage: tick **"Website content"** (it reads Dataverse pages and records you open). Tick nothing else. Certify the three statements: not sold, not used for unrelated purposes, not used for creditworthiness.
   - Privacy policy URL.
5. **Distribution**: *Public*, *Unlisted* (link only — good for a first release), or *Private* (your Google Workspace domain only).
6. **Submit for review**. A typical review takes 1–3 days; it can take longer because of `scripting` + host permissions and `browsingData`.

## 3. Microsoft Edge Add-ons
1. Register in **Partner Center**: https://partner.microsoft.com/dashboard/microsoftedge/overview. Registration is free and uses a Microsoft account; choose an individual or company account.
2. **Create new extension** → upload the same ZIP.
3. **Availability**: public or hidden; markets.
4. **Properties**: category *Developer tools*, privacy policy URL, website/support URL. Answer "Does it access personal information?" **Yes** (it processes Dataverse data in the browser) and link the policy.
5. **Store listings** (per language): description, short description, 300×300 logo, screenshots, and optional promo tiles. Use the texts from §4.
6. **Submission options → Notes for certification**: paste §6 so testers know they need a Dataverse environment.
7. **Publish**. Certification usually takes up to 7 business days.

## 4. Listing texts
**Name:** Power Platform Super Console (PPSC)

**Short description (≤132 chars):**
Developer & admin toolkit for Dataverse / Dynamics 365: impersonation, record inspector, Web API playground and more.

**Single purpose (Chrome):**
PPSC helps developers and administrators inspect, test and troubleshoot their own Microsoft Dataverse / Dynamics 365 environments from the browser, using the signed-in user's existing permissions.

**Detailed description:**
> Power Platform Super Console (PPSC) — Everything Dataverse. One Powerful Console.
>
> A developer and administrator toolkit for Microsoft Dataverse, Dynamics 365 CE and model-driven Power Apps, with a quick popup and a full-page console.
>
> • Record Inspector: view and edit every column with metadata-driven editors, previews and optional business-logic suppression
> • Impersonation Manager (CallerObjectId), verified by Dataverse, clearly indicated
> • Access Checker: record privileges, access origin and model-driven app access for any user
> • Web API Playground with OData builder, collections and Postman import/export
> • Form Inspector, GOD Mode (client-side), logical names, Form Data Filler, Record Cloner
> • Environment variables, plug-in trace logs, audit history, translations, option sets, JavaScript web resources
> • Clear cookies & cache for Dataverse environments
>
> Security first: all requests run inside your own signed-in Dynamics 365 tab with your own permissions. No servers, no telemetry, no stored passwords. Read-only mode, production warnings and confirmations for every change.
>
> PPSC is an independent tool and is not affiliated with, endorsed or sponsored by Microsoft. Microsoft, Dynamics 365, Dataverse and Power Platform are trademarks of the Microsoft group of companies.

## 5. Permission justifications (paste into Chrome "Privacy practices")
| Permission | Justification |
|---|---|
| storage | Saves the user's settings, environments, API collections and drafts locally; session storage keeps active impersonation in memory only. |
| scripting | Runs Dataverse Web API requests inside the user's signed-in Dynamics 365 tab (same origin, user's own session) and reads form context through the documented Client API (Xrm). |
| tabs | Finds open Dynamics 365 tabs for the selected environment, opens records/lists, and focuses the console tab. |
| activeTab | Acts on the Dynamics 365 tab the user invoked the extension on. |
| contextMenus | Adds "Copy record ID / logical name / URL", "Toggle logical names" and "Toggle GOD Mode" on Dynamics 365 pages. |
| clipboardWrite | Copy buttons for IDs, logical names and JSON. |
| identity | Optional Microsoft Entra ID sign-in (OAuth PKCE) with the user's own app registration. |
| declarativeNetRequestWithHostAccess | Impersonation only: while the user impersonates someone, adds the Dataverse CallerObjectId header to requests to that environment's own /api/ address. The rule lasts for the session and is removed on Stop. |
| browsingData | "Clear Cookies & Cache" tool: removes cookies and cached data only for Dataverse environments the user selects and confirms. |
| Host permissions (*.dynamics.com, *.dynamics.cn, *.microsoftdynamics.us, *.appsplatform.us) | Dataverse / Dynamics 365 environments the extension works with. |
| Host permission login.microsoftonline.com | Token exchange for the optional Entra sign-in only. |
| Sandbox page (`sandbox.html`) | Isolated JavaScript preview: user-edited web-resource code runs only on explicit request in a sandboxed page with no extension or network access (eval is used only inside this sandbox). |

## 6. Notes for reviewers / certification
> PPSC requires access to a Microsoft Dataverse / Dynamics 365 environment (e.g. a free trial from https://dynamics.microsoft.com). Sign in to the environment in a tab, open any record, then click the PPSC icon. The extension has no backend; all calls go from the browser to the signed-in environment. Without an environment, the popup and console open but show "No environment selected".

If you can, give testers a trial org with a test user (Edge allows credentials in the certification notes; never share production credentials).

## 7. Updating later
Bump the version → `npm run package` → upload the new ZIP to both dashboards → submit. Users update automatically.

## 8. Common rejection reasons to avoid
- Brand impersonation: keep the "not affiliated with Microsoft" line, and don't use Microsoft logos in the icon or screenshots.
- Missing or unclear permission justifications, or an inaccessible privacy policy URL.
- Description promising features that don't work without an environment: the reviewer notes cover this.
- Unused permissions: `optional_host_permissions: https://*/*` was removed for this reason.
