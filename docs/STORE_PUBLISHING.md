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

**The images are ready in [`docs/store/`](store/)** (PNG in the exact sizes above; everything except the logo is 24-bit without transparency):

| File | Use |
|---|---|
| `01-console.png` … `18-compare-records.png` | Screenshots, 1280×800. There are 18: Edge takes up to ten, Chrome takes five (suggested 01, 02, 03, 04 and 05). The file names say which tool each one shows. 01–13 keep their order (13 shows the side panel, which looks like the popup); 14–18 are the rail, Find on Form, Command Bar Inspector, Column Metadata and Compare |
| `promo-small-440x280.png` | Small promo tile (both stores) |
| `promo-large-1400x560.png` | Chrome marquee tile, Edge large promo tile |
| `logo-300x300.png` | Edge logo |

They show the real extension with made-up Contoso data. After a visible change, run `npm run build` and then `npm run screenshots` to make them again, or `npm run screenshots -- 09 12` for only the images whose names start with those numbers, `01 promo` for the promo tiles and the logo (needs Node 22+ and Chrome or Edge; captions are in `scripts/store-screenshots.mjs`), and look at every image before uploading. Never use real customer data.

**Privacy policy**: publish `docs/PRIVACY_POLICY.md` at a public URL (for example GitHub Pages, a GitHub repo file, or your website). Replace the contact placeholder first.

## 2. Chrome Web Store
1. Register at **https://chrome.google.com/webstore/devconsole**. There is a one-time US$5 fee, plus identity/2-step verification.
2. **New item** → upload `release/ppsc-<version>.zip`.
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
> Power Platform Super Console (PPSC) — Everything Power Platform. Built for everyone. Right inside your browser.
>
> A developer and administrator toolkit for Microsoft Dataverse, Dynamics 365 CE and model-driven Power Apps, with a rail and side panel next to your form and a full-page console.
>
> • Record Inspector: view and edit every column with metadata-driven editors, previews and optional business-logic suppression
> • Impersonation Manager (CallerObjectId), verified by Dataverse, clearly indicated
> • Access Checker: record privileges, access origin and model-driven app access for any user
> • Web API Playground with OData builder, collections and Postman import/export
> • Form Inspector, GOD Mode (client-side), logical names, Form Data Filler, Record Cloner
> • Environment variables, plug-in trace logs, audit history, translations, option sets, JavaScript web resources
> • Flow Connection Reference Switcher: replace connection references in many cloud flows at once, with backup and undo
> • Document Template Manager: copy Word and Excel templates between environments
> • Table icons for custom tables, and a Modern Theme Designer for model-driven apps
> • Add, change and remove the options of global and local choices, in every enabled language
> • Change the maximum size of existing file and image columns
> • Quick toggles, Find on Form and Debug Switches for the open form
> • Explain why a command bar button is hidden; full column metadata
> • Compare records, users and security roles; bulk update from FetchXML; restore old values from the audit history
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
> PPSC uses chrome.storage to keep the user's own settings on their device: (1) preferences, saved environments, favourite and recent tools, API request collections, saved queries, test-data templates, unsaved code drafts and a local log of the operations PPSC performed (method, path and status, never record contents), and (2) in session storage only, the active impersonation and temporary sign-in tokens, which are cleared when the browser closes. This data is not sent to the developer or any server; PPSC has no backend.

**scripting**
> PPSC works on Microsoft Dataverse / Dynamics 365 pages the user has open. chrome.scripting is used to (1) run the user's Dataverse Web API requests inside their own signed-in Dynamics 365 tab, so requests use the user's existing session and permissions and go only to that same organization, and (2) read and temporarily adjust the open form through Microsoft's documented Client API (Xrm): reading the record ID and fields, showing logical names, filling test data, or making hidden fields visible on the user's own screen. Scripts are only injected into the user's Dynamics 365 tabs, and only when the user uses a feature. No remote code is loaded; all injected functions are bundled with the extension.

**tabs**
> PPSC needs chrome.tabs to work with the Dynamics 365 environments the user has open: (1) find the open tab that belongs to the selected environment, so requests run in the right organization, (2) detect which environment, table and record the user is viewing, (3) open records, table lists, admin pages and the PPSC console in a new tab or window when the user clicks, and (4) reload that environment's tabs after the user clears its cache or starts or stops impersonation, so the change takes effect. PPSC does not collect or send browsing history.

**activeTab**
> PPSC uses activeTab so its side panel, toolbar popup and keyboard shortcuts act on the page the user is looking at when they invoke the extension. For example: copying the current record ID (Alt+Shift+C), showing logical names on the open form (Alt+Shift+L), or opening all attributes of the current record. It is used only after a user action such as clicking the icon, pressing a shortcut or choosing a menu item.

**sidePanel**
> PPSC uses chrome.sidePanel to show its tools next to the Dynamics 365 page the user is working on, so they can check or change a record without leaving the form. The panel opens only when the user clicks the toolbar button, the PPSC rail on a Dynamics 365 page or the right-click menu, or presses a shortcut. The user can choose the toolbar popup instead in Settings. It shows only pages included in the extension.

**contextMenus**
> PPSC adds a "Power Platform Super Console" right-click menu, shown only on Dynamics 365 pages, so developers and administrators can reach common actions without opening the side panel or popup: open the side panel, copy the record ID, table logical name or record URL, show or hide logical names, open all attributes of the record, unlock the form (GOD Mode, a temporary on-screen change) and open the Form Inspector. An action runs only when the user clicks it.

**clipboardWrite**
> PPSC copies technical values to the clipboard when the user asks, through copy buttons, the right-click menu or a keyboard shortcut: record and user IDs, table and column logical names, record URLs, FetchXML, SQL and Web API queries, JSON results and tables of choice values that paste into Excel or Word. PPSC only writes to the clipboard; it does not use this permission to read it.

**identity**
> PPSC normally uses the user's existing browser session. chrome.identity is used only if the user chooses the optional Microsoft Entra ID sign-in for an environment: it opens Microsoft's own sign-in window (OAuth authorization code with PKCE) using an app registration the user provides, and receives the result at the extension's redirect URL. PPSC never sees the password typed into Microsoft's window. Tokens are held in memory only and can be removed with Sign out.

**browsingData**
> This powers the "Clear Cookies & Cache" tool. After publishing customizations, Dynamics 365 often keeps serving cached files. The user selects which Dataverse environments to clear and what to clear (cookies, cache storage, IndexedDB, service workers and optionally local storage) and confirms. Removal is limited to the selected environment addresses. Clearing the browser's whole HTTP cache cannot be limited by site, so it is a separate, clearly labelled option that is off unless the user ticks it. Nothing is cleared automatically.

**declarativeNetRequestWithHostAccess**
> Used only for impersonation, a standard Dataverse feature for administrators that requires the "Act on Behalf of Another User" privilege. When the user explicitly starts it, PPSC adds a temporary session rule that sets the Dataverse caller header (CallerObjectId or MSCRMCallerID) on requests to that one environment's /api/ address, so they can test what another user sees. This also applies to the Dynamics page's own API requests, which the user can switch off. The rule is removed when impersonation stops or the browser closes. No requests are blocked or redirected, and no other site is affected.

**Host permissions** (one box in Chrome)
> (1) https://*.dynamics.com, *.dynamics.cn, *.microsoftdynamics.us and *.appsplatform.us are the addresses of Microsoft Dataverse / Dynamics 365 environments. PPSC calls their Web API with the user's session and runs on their pages to detect the record and show the environment banner. (2) https://login.microsoftonline.com is used only to obtain tokens when the user chooses Entra sign-in or enters a connection string. (3) On the Power Apps, Power Automate, Power Pages maker and admin center sites, the content script only shows the environment name banner. (4) Optional https://*/*: not granted at install. When the user enters an SVG icon's URL and that site blocks the download, a click asks for that one site only; access is removed after the download. PPSC has no server.

### 5.3 Remote code
Answer **No, I am not using remote code**.
> All JavaScript is included in the extension package, including the code editor; nothing is downloaded and executed. sandbox.html is a manifest-declared sandboxed page with no extension API access: it runs the user's own web resource script only when they click "Run preview", against a mock Xrm object, to test it before publishing.

### 5.4 Edge: notes for certification (includes the permissions)
> PPSC is a developer and admin toolkit for Microsoft Dataverse / Dynamics 365. It needs a Dataverse environment: sign in to one in a tab, open any record, then click the PPSC icon. It has no backend server.
> Permissions: storage (local settings); scripting and tabs/activeTab (run Web API requests and Client API calls in the user's signed-in Dynamics tab, open records); sidePanel (shows PPSC next to the page); contextMenus and clipboardWrite (copy IDs and names); identity (optional Entra sign-in); browsingData (clear cookies and cache for chosen environments only); declarativeNetRequestWithHostAccess (add the impersonation header for one environment while the user impersonates); Dynamics hosts (the environments); login.microsoftonline.com (tokens); maker and admin sites (environment banner only); optional https://*/* (never granted at install: requested for one site when the user downloads an SVG icon from a URL, then removed).
> All code is bundled; sandbox.html runs the user's own script only on "Run preview".

### 5.5 Data usage (both stores)
Tick these, because the extension handles them on the device:

| Category | Why |
|---|---|
| Personally identifiable information | Names and email addresses of Dataverse users and contacts are shown |
| Authentication information | Sign-in tokens, and passwords or client secrets typed into a connection string (memory only) |
| Website content | Dataverse pages, records and metadata are read and displayed |

Certify all three statements: data is not sold, not used for purposes unrelated to the single purpose, and not used for creditworthiness. Edge "Does it access personal information?": **Yes**, and give the privacy policy URL: https://rameelkhan.hashnode.dev/privacy-policy-power-platform-super-console

The privacy policy must agree with these answers. It needs to say that connection-string passwords and secrets are held in memory only and sent only to Microsoft sign-in, and that the optional MyMemory translation engine sends label text to api.mymemory.translated.net after the user agrees, and that an icon can be downloaded from an address the user enters.

## 6. Notes for reviewers / certification
> PPSC requires access to a Microsoft Dataverse / Dynamics 365 environment (e.g. a free trial from https://dynamics.microsoft.com). Sign in to the environment in a tab, open any record, then click the PPSC icon. The extension has no backend; all calls go from the browser to the signed-in environment. Without an environment, the side panel and console open but show "No environment selected".

If you can, give testers a trial org with a test user (Edge allows credentials in the certification notes; never share production credentials).

## 7. Updating later
Bump the version → `npm run package` → upload the new ZIP to both dashboards → submit. Users update automatically.

## 8. Common rejection reasons to avoid
- Brand impersonation: keep the "not affiliated with Microsoft" line, and don't use Microsoft logos in the icon or screenshots.
- Missing or unclear permission justifications, or an inaccessible privacy policy URL.
- Description promising features that don't work without an environment: the reviewer notes cover this.
- Unused permissions: `optional_host_permissions: https://*/*` was removed for this reason. Add it back only if Code Studio's **Purge cache** is switched on again.
