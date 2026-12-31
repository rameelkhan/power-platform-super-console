# Privacy Policy: Power Platform Super Console (PPSC)

_Last updated: 31 December 2026_

Power Platform Super Console ("PPSC", "the extension") is a browser extension for people who develop and administer Microsoft Dataverse, Dynamics 365 and Power Platform. This policy explains what data the extension handles, where it goes and how you control it.

## Summary

- PPSC has **no server of its own**. The developer does not receive, collect or sell your data.
- Your data goes to **your own Dataverse environments** and, when you sign in through PPSC, to **Microsoft's sign-in service**.
- One optional exception: if you choose the **MyMemory** translation engine and agree to it, the label text being translated is sent to that service.
- If you enter the web address of an icon in Table Icon Manager, PPSC downloads the file from that address.
- There is **no analytics, telemetry, advertising or tracking**.
- Data PPSC keeps is stored **on your device, in your browser**.

## Data the extension handles

| Data | Why |
|---|---|
| Dataverse records, metadata, audit history, plug-in traces and code you open | To show, edit, export or move them at your request |
| Plug-in files (DLL) you choose or download, and the settings of their steps | To register, update or back up plug-ins. A file you choose is read in your browser and sent only to the environment you selected |
| Definitions of your cloud flows, and the names and owners of flows and connection references (not the credentials of connections) | To list and replace connection references in Flow Connection Reference Switcher at your request. Before a change, a backup file with the flow definitions is saved to your computer; PPSC does not keep or send a copy |
| Word and Excel document templates, icons and theme files you choose, download or copy | To manage them at your request. A file you choose is read in your browser and sent only to the environment you selected; a copied template goes only to the target environment you choose |
| Personal information inside that data, such as user names, email addresses, business units and security roles | To run tools such as Impersonation, Access Checker and Security Role Assignment, and to check whether your roles allow a tool that is limited to administrators and customizers |
| Details of open Dynamics 365 and Power Platform tabs: address, environment, table, record ID, signed-in user, and the names and labels (not the values) of fields you have not saved yet | To detect the environment and record you are working on and to show the environment banner, the on-page rail and the side panel |
| Sign-in information: your existing browser session, Microsoft Entra tokens, and any user name, password or client secret you enter in a connection string | To send requests to your environment under your identity or the one you connect with |

## Where data goes

| Destination | What is sent | When |
|---|---|---|
| Your Dataverse / Dynamics 365 environments | The requests needed for the tool you use. When you move data or copy document templates, they go from the source environment to the target you choose | Whenever you use a tool |
| Microsoft sign-in (login.microsoftonline.com, or the matching government or China cloud address) | Your sign-in details: the app registration and, for a connection string, the user name, password or client secret you entered | Only if you choose Entra sign-in or a connection string |
| MyMemory (api.mymemory.translated.net), a third-party service | The label text to translate and the language pair | Only if you pick this engine in Translation Manager, Option Set Explorer or Code Studio and give consent |
| The website whose address you enter for an icon | A plain download request for that file, without cookies, referrer or environment details. As with any download, the site sees your IP address | Only when you choose *From URL* in Table Icon Manager. If the site needs it, your browser first asks you to allow access to that one site; the access is removed after the download |

Chrome's on-device translator, the other translation engine, processes text on your computer.

## What is stored on your device

In your browser's local extension storage:

- settings, favourites, saved environments and the names of the tools you used last;
- API request collections, request history and saved queries (for a file upload only the file's name, never the file);
- test-data templates, unsaved code drafts, earlier versions of web resources you saved, and your own code typings;
- a log of the operations PPSC performed (method, path, status and identity) and a history of record updates (column names and options, not values);
- impersonation history and the last user you impersonated (name and ID);
- a draft Data Migrator plan (configuration only, no records or passwords);
- while Translation Manager reads or saves form labels: your user ID and original display language, so it can be set back;
- in the Dynamics 365 tab itself, a marker that "Blur field values" is on, removed when you turn it off or close the tab;
- which tool sections you collapsed in the sidebar and on the Home page (a display preference, saved in the extension page's local browser storage).

Collections, queries and drafts contain whatever you type into them.

In memory only, cleared when the browser closes: sign-in tokens, passwords and client secrets from connection strings, secret collection variables, the active impersonation, and the command bar definitions (button names and rules, no records) that Command Bar Inspector or Table Dependency Explorer read in the last hour. If you turn off "session only" for impersonation in Settings, the active impersonation is saved on your device until you stop it.

Passwords and client secrets are never written to disk or to the operation log.

Files you export (CSV, JSON, ZIP, DLL, NUPKG, DOCX, XLSX, XML) are saved where you choose and are then under your control.

## Actions that change your browser or environment

- **Clear Cookies & Cache** removes cookies and cached data only for the environments you select, after you confirm. The optional whole-browser HTTP cache choice is clearly labelled.
- **Impersonation** adds a Dataverse header to requests to the environment you chose, until you stop it. Flow Connection Reference Switcher adds it only to the requests that save a flow as its owner, when you choose that.
- **Translation Manager** exports and imports the translations of a solution in your environment to read and save form labels. Where that is not enough, it briefly changes the display language in your own Dataverse user settings and sets it back.
- **Copy** actions write to the clipboard. PPSC does not read your clipboard with them.

## Sharing and use

Your data is not sold, not shared with the developer or advertisers, not used for any purpose other than the extension's single purpose, and not used to decide creditworthiness or for lending.

The use of information received by PPSC adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements.

## Security

Requests use HTTPS. They run under your own Dataverse permissions, or under the identity you connect with, so Dataverse security applies. All program code is included in the extension package; no remote code is loaded.

## Your choices

- Use a browser session only, without entering any password in PPSC.
- Disconnect temporary connections and stop impersonation at any time.
- Clear the operation log, delete saved items, or export your configuration in Settings.
- Remove the extension to delete all data it stored on your device.

## Changes

This page is updated when the extension's handling of data changes. The date at the top shows the latest revision.

## Contact

Questions: rameelkay@gmail.com

_PPSC is an independent tool. It is not affiliated with, endorsed or sponsored by Microsoft. Microsoft, Dynamics 365, Dataverse and Power Platform are trademarks of the Microsoft group of companies._
