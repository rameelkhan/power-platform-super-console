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
   - Data usage: tick the categories in §5.5 and certify the three statements.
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

## 5. Permission justifications and privacy answers

Chrome asks for these on the **Privacy practices** tab. Edge does not ask per permission: paste the block in 5.4 into **Notes for certification**. Each text is under Chrome's 1,000-character limit.

### 5.1 Single purpose
> PPSC helps developers and administrators inspect, test and troubleshoot their own Microsoft Dataverse / Dynamics 365 environments from the browser, using the signed-in user's existing permissions.

### 5.2 Permissions

**storage**
> Saves the user's settings, saved environments, favourites, API request collections, saved queries, templates, code drafts and a local operation log on the device. Session storage holds the active impersonation and temporary sign-in tokens in memory only.

**scripting**
> Runs Dataverse Web API requests inside the user's own signed-in Dynamics 365 tab, so they use the user's session and security roles, and calls the documented Client API (Xrm) on the open form to inspect or fill it when the user asks. Only scripts packaged with the extension are injected.

**tabs**
> Finds open Dynamics 365 tabs for the selected environment, detects which record is open, opens records, lists and the console in tabs or a window, and reloads environment tabs when the user asks (after clearing the cache or changing impersonation).

**activeTab**
> Lets the toolbar popup and keyboard shortcuts act on the Dynamics 365 tab the user is looking at, for example to copy the current record ID or show logical names.

**contextMenus**
> Adds right-click items on Dynamics 365 pages only: copy record ID, table logical name or record URL, toggle logical names, open all attributes, toggle GOD Mode and open Form Inspector.

**clipboardWrite**
> Copy buttons and shortcuts that put record IDs, logical names, queries, JSON and choice tables on the clipboard when the user asks.

**identity**
> Optional Microsoft Entra ID sign-in (OAuth with PKCE) using an app registration the user provides, for users who prefer it to the browser session.

**browsingData**
> Powers the "Clear Cookies & Cache" tool. It removes cookies and cached data only for the Dataverse environments the user selects and confirms, so published customizations load. Clearing the whole browser's HTTP cache is a separate, clearly labelled, unticked option.

**declarativeNetRequestWithHostAccess**
> Used only for impersonation, which an administrator starts explicitly. It adds the Dataverse CallerObjectId (or MSCRMCallerID) header to requests to that one environment's /api/ address, so the user can test what another user sees. The rule is a session rule, is removed when impersonation stops, and never applies to other sites.

**Host permissions** (one box in Chrome)
> https://*.dynamics.com, *.dynamics.cn, *.microsoftdynamics.us and *.appsplatform.us are the Dataverse / Dynamics 365 environments the extension works with: it calls their Web API and runs on their pages. https://login.microsoftonline.com is used only to get tokens when the user chooses Entra sign-in or enters a connection string. The content script also runs on the Power Apps, Power Automate, Power Pages maker and admin center sites, only to show the environment name banner.

### 5.3 Remote code
Answer **No, I am not using remote code**. All JavaScript is in the package, including the Monaco editor. If asked about eval:
> sandbox.html is a manifest-declared sandboxed page with no extension API access. It evaluates the user's own web resource script only when the user clicks "Run preview", against a mock Xrm object.

### 5.4 Edge: notes for certification (includes the permissions)
> PPSC is a developer and admin toolkit for Microsoft Dataverse / Dynamics 365. It needs a Dataverse environment: sign in to one in a tab, open any record, then click the PPSC icon. It has no backend server.
> Permissions: storage (local settings); scripting and tabs/activeTab (run Web API requests and Client API calls in the user's signed-in Dynamics tab, open records); contextMenus and clipboardWrite (copy IDs and names); identity (optional Entra sign-in); browsingData (clear cookies and cache for chosen environments only); declarativeNetRequestWithHostAccess (add the impersonation header for one environment while the user impersonates); Dynamics hosts (the environments); login.microsoftonline.com (tokens); maker and admin sites (environment banner only).
> All code is bundled; sandbox.html runs the user's own script only on "Run preview".

### 5.5 Data usage (both stores)
Tick these, because the extension handles them on the device:

| Category | Why |
|---|---|
| Personally identifiable information | Names and email addresses of Dataverse users and contacts are shown |
| Authentication information | Sign-in tokens, and passwords or client secrets typed into a connection string (memory only) |
| Website content | Dataverse pages, records and metadata are read and displayed |

Certify all three statements: data is not sold, not used for purposes unrelated to the single purpose, and not used for creditworthiness. Edge "Does it access personal information?": **Yes**, and give the privacy policy URL: https://rameelkhan.hashnode.dev/privacy-policy-power-platform-super-console

The privacy policy must agree with these answers. It needs to say that connection-string passwords and secrets are held in memory only and sent only to Microsoft sign-in, and that the optional MyMemory translation engine sends label text to api.mymemory.translated.net after the user agrees.

## 6. Notes for reviewers / certification
> PPSC requires access to a Microsoft Dataverse / Dynamics 365 environment (e.g. a free trial from https://dynamics.microsoft.com). Sign in to the environment in a tab, open any record, then click the PPSC icon. The extension has no backend; all calls go from the browser to the signed-in environment. Without an environment, the popup and console open but show "No environment selected".

If you can, give testers a trial org with a test user (Edge allows credentials in the certification notes; never share production credentials).

## 7. Updating later
Bump the version → `npm run package` → upload the new ZIP to both dashboards → submit. Users update automatically.

## 8. Common rejection reasons to avoid
- Brand impersonation: keep the "not affiliated with Microsoft" line, and don't use Microsoft logos in the icon or screenshots.
- Missing or unclear permission justifications, or an inaccessible privacy policy URL.
- Description promising features that don't work without an environment: the reviewer notes cover this.
- Unused permissions: `optional_host_permissions: https://*/*` was removed for this reason. Add it back only if Code Studio's **Purge cache** is switched on again.
