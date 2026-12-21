# Installation

## Requirements
- Microsoft Edge 116+ or Google Chrome 116+ (Chromium based).
- Access to a Dataverse / Dynamics 365 environment with a normal user account.

## Install
**Google Chrome:** open the [Power Platform Super Console page on the Chrome Web Store](https://chromewebstore.google.com/detail/power-platform-super-cons/omgompkpojjanknocodmikipbigbldfo), select **Add to Chrome** and then **Add extension**, and pin the icon from the Extensions menu. Updates arrive automatically.

**Microsoft Edge:** open the [Power Platform Super Console page on the Microsoft Edge Add-ons store](https://microsoftedge.microsoft.com/addons/detail/power-platform-super-cons/gfekilnhcilmpcahkennjdnjlnmbpgmn), select **Get** and then **Add extension**, and pin the icon from the Extensions menu. Updates arrive automatically.
## For developers (build and load from source)
This is only for people building the extension themselves; end users do not need it.
```bash
npm install
npm run build
```
Then open `chrome://extensions` (Edge: `edge://extensions`), enable **Developer mode**, choose **Load unpacked** and select `dist/`. After rebuilding, click the reload icon on the extension card.

## First run
1. Open a model-driven app or Dynamics 365 page (e.g. `https://contoso-dev.crm.dynamics.com/main.aspx?...`) and sign in normally.
2. Click the PPSC icon. The environment is detected automatically and the toolbar badge shows its type (DEV/TEST/UAT/PROD/D365).
3. Click **Open Full Console** for the workspace (or press Ctrl+Shift+P).
4. Optional: in **Environments**, rename, change type/colour, set read-only, or configure Entra sign-in.

## Keyboard shortcuts
Configure browser-level shortcuts at `chrome://extensions/shortcuts`. Defaults: Ctrl+Shift+P (open console), Alt+Shift+C (copy record ID), Alt+Shift+L (toggle logical names), Alt+Shift+A (All Attributes); GOD Mode (toggle on the current form) and Form Inspector are unassigned by default. In-console shortcuts (Ctrl+K etc.) are in Settings.

## Permissions requested
`storage`, `scripting`, `activeTab`, `tabs`, `contextMenus`, `clipboardWrite`, `identity`, `browsingData`; host access to `*.dynamics.com`, `*.dynamics.cn`, `*.microsoftdynamics.us`, `*.appsplatform.us` and `login.microsoftonline.com` (only used by the optional Entra sign-in). See [PERMISSIONS.md](PERMISSIONS.md).
