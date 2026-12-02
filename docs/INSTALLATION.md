# Installation

## Requirements
- Google Chrome 116+ (or Microsoft Edge 116+, Chromium based).
- Access to a Dataverse / Dynamics 365 environment with a normal user account.

## Install from the ZIP
1. Extract `release/ppsc-1.0.0.zip` to a permanent folder (Chrome loads it from there).
2. Open `chrome://extensions` (Edge: `edge://extensions`).
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the extracted folder (the one containing `manifest.json`).
5. Pin **Power Platform Super Console** from the extensions menu.

## Install from source
```bash
npm install
npm run build
```
Then **Load unpacked** → `dist/`. After rebuilding, click the reload icon on the PPSC card in `chrome://extensions`.

## First run
1. Open a model-driven app or Dynamics 365 page (e.g. `https://contoso-dev.crm.dynamics.com/main.aspx?...`) and sign in normally.
2. Click the PPSC icon. The environment is detected automatically and the toolbar badge shows its type (DEV/TEST/UAT/PROD/D365).
3. Click **Open Full Console** for the workspace (or press Ctrl+Shift+P).
4. Optional: in **Environments**, rename, change type/colour, set read-only, or configure Entra sign-in.

## Keyboard shortcuts
Configure browser-level shortcuts at `chrome://extensions/shortcuts`. Defaults: Ctrl+Shift+P (open console), Alt+Shift+C (copy record ID), Alt+Shift+L (toggle logical names), Alt+Shift+A (All Attributes); GOD Mode (toggle on the current form) and Form Inspector are unassigned by default. In-console shortcuts (Ctrl+K etc.) are in Settings.

## Permissions requested
`storage`, `scripting`, `activeTab`, `tabs`, `contextMenus`, `clipboardWrite`, `identity`, `browsingData`; host access to `*.dynamics.com`, `*.dynamics.cn`, `*.microsoftdynamics.us`, `*.appsplatform.us` and `login.microsoftonline.com` (only used by the optional Entra sign-in). See [PERMISSIONS.md](PERMISSIONS.md).
