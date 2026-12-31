# Power Platform Super Console (PPSC)

**Everything Power Platform. Built for everyone. Right inside your browser.**

PPSC is a Manifest V3 extension for Chromium browsers (Google Chrome, Microsoft Edge, Brave, Opera, Vivaldi) for Microsoft Power Platform, Dataverse and Dynamics 365 CE developers and administrators. It provides a **rail** and **side panel** next to the open form (or a toolbar popup) and a full-page **console** (the primary workspace) that share one service layer and one persistent state.

| | |
|---|---|
| Stack | TypeScript · React 18 · Vite 5 · Tailwind 3 · shadcn-style components (Radix) · Lucide · Zustand · Monaco · Zod · Vitest + RTL |
| Package | `release/ppsc-2026.12.31.7.zip` · unpacked build in `dist/` |
| Tests | 640 automated tests (mocked Dataverse) — see [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md) |

## Tools

| Area | Tools |
|---|---|
| Environment & identity | Environments (auto-detect, colours, DEV/TEST/UAT/PROD), **Impersonation Manager** (CallerObjectId, verified via WhoAmI) |
| Record & form | Copy ID, Open Record by ID, Open List, **All Attributes – Record Inspector & Editor** (metadata-driven editors, change set, preview, business-logic suppression), Form Inspector (read-only inspection), GOD Mode (show/unlock all fields, client-side), Logical Name Display Mode, Form Data Filler (+ PDF/TXT), **Create / Update Record**, Record Cloner |
| Metadata | Logical Name Explorer, Option Set Explorer (copyable choice tables; add, change, reorder and remove options of global and local choices in every enabled language, with free auto-translate), Translation Manager (with free auto-translate), **Polymorphic Lookup Manager** (create multi-table lookups; add/remove/edit referenced tables), **Table Icon Manager** (assign SVG icons to custom tables), **File & Image Size Manager** (change the maximum size of existing file and image columns), **Email Template Properties** (`{!table:column;}` placeholders for one, several or all tables) |
| Administration | Access Checker, Environment Variables, Plugin Trace Logs, Audit History, Audit Administration, **Auditing Manager** (enable/disable table & column auditing), **Security Role Assignment** (assign / clone roles to users and teams), **Table Permissions by Role**, **Role Tables**, **User Security Explorer** (roles of every user, directly and through teams, and their table permissions), **Users with Table Access** |
| Cloud flows | **Flow Connection Reference Switcher** (replace connection references in many flows at once, with backup and undo) |
| Solutions | **Solution Component Mover** (copy or move components between solutions), **Solution Import Status** (import jobs and Solution History in one list) |
| Templates & branding | **Document Template Manager** (Word and Excel templates; copy to another environment), **Modern Theme Designer** (create and apply themes for model-driven apps) |
| Plug-ins | **Plugin Registration Manager** (assemblies, classes, steps, images), **Plugin Assembly Backup** (download DLLs, single or ZIP) |
| Data | **Data Migrator** (environment-to-environment and JSON export/import, lookup mapping, GUID strategies, sequencing), **Create / Update from JSON** (optional record id; create / update / upsert) |
| Development | **SQL Query** (SQL subset translated to FetchXML / Web API), **Query Converter** (SQL ⇄ FetchXML ⇄ OData), Clear Cookies & Cache, JavaScript Manager (Monaco, diff, drafts, snapshots, sandboxed preview, publish) |
| Power Pages | **Power Pages Code Studio** (adx_ and mspp_ portals, purge cache), **Power Pages Site Transfer**, **Table Permissions by Table**, **Web Role Permissions**, **Portal User Access Checker** (table, record and page access, with the reason), **Contact Web Roles & Access** (web roles, table permissions, scope and logic) |
| API | Web API Playground (OData builder, collections, variables, Postman v2.0/v2.1 import & v2.1 export, history) |
| System | Operation Log, Settings (theme, read-only mode, shortcuts, config export/import) |

Global search: **Ctrl/⌘+K**. Browser shortcuts: Ctrl+Shift+P (console), Alt+Shift+C (copy record ID), Alt+Shift+L (logical names), Alt+Shift+A (All Attributes).

## Quick start

```bash
npm install
npm run build        # icons + typecheck + vite builds → dist/
npm test             # 702 tests
npm run package      # build + release/ppsc-2026.12.31.7.zip
npm run screenshots  # store images from the build → docs/store/
```

Install (end users): [Chrome Web Store](https://chromewebstore.google.com/detail/power-platform-super-cons/omgompkpojjanknocodmikipbigbldfo) or [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/power-platform-super-cons/gfekilnhcilmpcahkennjdnjlnmbpgmn). For development builds only: load `dist/` unpacked from `chrome://extensions` / `edge://extensions`. Then open any Dynamics 365 / model-driven app page and click the PPSC icon. Details: [docs/INSTALLATION.md](docs/INSTALLATION.md).

## Security model (summary)

- All Dataverse calls go through one `DataverseClient`, executed inside a signed-in CRM tab of the same origin → **your own session and permissions**. No passwords, tokens or secrets are stored on disk; optional Entra PKCE tokens live only in service-worker memory.
- Impersonation and business-logic suppression headers are added **centrally, per request**, only to the active environment's `/api/data/vX.Y/` endpoints, never to identity endpoints, navigation or other hosts.
- Read-only mode, Production banners, typed confirmations for destructive / production / suppression operations, and a local operation log without record contents.

## Documentation

- [Installation](docs/INSTALLATION.md) · [Developer setup](docs/DEVELOPER_SETUP.md) · [Build & packaging](docs/BUILD_AND_PACKAGING.md)
- [Architecture](docs/ARCHITECTURE.md) · [Features](docs/FEATURES.md) · [Feature implementation matrix](docs/FEATURE_MATRIX.md)
- [Authentication](docs/AUTHENTICATION.md) · [Permissions & safety](docs/PERMISSIONS.md)
- [Record Inspector impact assessment](docs/RECORD_INSPECTOR_IMPACT.md)
- [SQL Query](docs/SQL_QUERY.md)
- [Auditing Manager, Data Migrator & Polymorphic Lookup Manager](power-platform-super-console.md)
- [Known limitations](docs/KNOWN_LIMITATIONS.md) · [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Store publishing (Chrome & Edge)](docs/STORE_PUBLISHING.md) · [Privacy policy](docs/PRIVACY_POLICY.md)
- [Manual testing guide (real Dataverse dev environment)](docs/MANUAL_TESTING.md) · [Test results](docs/TEST_RESULTS.md)

## Help
User guide: https://rameelkhan.hashnode.dev/ppsc-user-guide (also in [docs/USER_GUIDE.md](docs/USER_GUIDE.md)). The **?** button in the popup and console headers opens it.
