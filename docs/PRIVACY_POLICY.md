# Privacy Policy — Power Platform Super Console (PPSC)

_Last updated: 2 December 2026_

Power Platform Super Console ("PPSC", "the extension") is a browser extension for Microsoft Dataverse / Dynamics 365 developers and administrators. This policy explains what data the extension handles.

## Summary
- PPSC has **no servers**. It does not collect, sell, share or transmit your data to the developer or any third party.
- All Dataverse requests go **directly from your browser to your own Dataverse environment**, using your existing signed-in session and your own permissions.
- Settings are stored **locally in your browser** (`chrome.storage`).

## Data the extension processes
| Data | Purpose | Where it goes |
|---|---|---|
| Dataverse records, metadata and audit/trace data you choose to view or edit | Display and edit in the extension | Only between your browser and your Dataverse environment |
| Page context of open Dynamics 365 tabs (URL, table, record ID, user name/ID from the page) | Detect the environment and current record | Stays in your browser |
| Settings, saved environments, API collections, templates, code drafts, operation log (method, redacted path, status — no record contents) | Your preferences and history | `chrome.storage.local` on your device |
| Active impersonation, secret collection variables, optional Microsoft Entra access tokens | Current session only | `chrome.storage.session` (memory, cleared when the browser closes) |

## What PPSC does not do
- No analytics, telemetry, advertising or tracking.
- No passwords are requested or stored. Optional Entra sign-in uses Microsoft's standard OAuth flow; tokens never leave the extension's service worker memory.
- No data is sold or transferred to third parties, and none is used for purposes unrelated to the extension's single purpose.
- No remote code is loaded.

## Clear Cookies & Cache
This tool removes cookies and cached site data **only for the Dataverse environments you select**, and only after you confirm. The optional "HTTP cache (whole browser)" choice is clearly labelled because Chrome cannot limit it to one site.

## Your control
You can export or delete your PPSC configuration in Settings, clear the operation log, or remove the extension to delete all locally stored data.

## Contact
Questions: `khanrameel32@gmail.com`



_PPSC is an independent tool and is not affiliated with, endorsed or sponsored by Microsoft. Microsoft, Dynamics 365, Dataverse and Power Platform are trademarks of the Microsoft group of companies._
