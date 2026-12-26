# Developer setup

## Prerequisites
Node.js 20+ (tested with Node 24.19, npm 11), Chrome 116+.

## Commands
| Command | Purpose |
|---|---|
| `npm install` | Install dependencies (versions are pinned in package.json) |
| `npm run dev` | `vite build --watch` for the pages + worker (rebuild the content script with `npx vite build --config vite.content.config.ts` when it changes) |
| `npm run build` | Icons → `tsc --noEmit` → main Vite build → content-script IIFE build |
| `npm run typecheck` | TypeScript only |
| `npm run lint` | ESLint (typescript-eslint + react-hooks) |
| `npm test` / `npm run test:watch` | Vitest (jsdom) |
| `npm run package` | Build and write `release/ppsc-<version>.zip` |

## Project layout
```
public/                 manifest.json, sandbox.html (JS preview sandbox), icons/ (generated)
popup.html, sidepanel.html, console.html  Vite HTML entries
scripts/                generate-icons.mjs, package.mjs (no external deps)
src/
  background/           MV3 service worker: transport (tab proxy / direct / Entra), page ops, commands, menus, badge
  content/              content script: detection, toasts, clipboard
  injected/             self-contained functions run in the page MAIN world (Xrm Client API)
  shared/
    dataverse/          DataverseClient, transport, errors, impersonationPolicy, executionHeaders
    services/           Environment, Settings, Impersonation, User, Authentication, Metadata, Record, Choice,
                        EnvironmentVariable, Translation, Audit, WebResource, PluginTrace, Clone, Collection,
                        Postman, WebApiPlayground, DataGenerator, FileGenerator, Navigation, Page, Config,
                        Export/Import, OperationLog, recordEditor/*
    storage/            StorageService (chrome.storage.local/session)
    types/, utils/
  ui/
    components/         primitives (shadcn-style), DataTable, JsonViewer, Dialog/Confirmation, editors (Monaco), widgets
    features/           one folder per tool + registry.ts
    layout/             ConsoleShell, CommandPalette
    state/              Zustand store synchronised with chrome.storage
  apps/console, apps/popup, apps/sidepanel   entry points
tests/                  Vitest suites + chrome mock (setup.ts) + helpers (MockTransport)
docs/
```

## Adding a tool
1. Create `src/ui/features/<tool>/<Tool>.tsx` exporting a default component taking `FeatureProps` (`params`, `compact`, `openTool`).
2. Put Dataverse logic in a service under `src/shared/services/` that takes a `DataverseClient`. Never call `fetch` directly.
3. Register it in `src/ui/features/registry.ts` (set `popup: true` for a compact panel in the side panel and popup; tools offered on the rail are listed in `src/shared/railTools.ts`).
4. Add tests with `MockTransport` from `tests/helpers.ts`.

## Rules
- All Dataverse requests go through `DataverseClient` (impersonation, read-only mode, retries, logging are central).
- Page functions in `src/injected` must be self-contained (they are serialised by `chrome.scripting`); `tests/pageFunctions.test.ts` re-creates them from source to enforce this.
- Never store credentials or tokens in `chrome.storage.local`.
