# Build and packaging

## Production build
```bash
npm run build
```
Steps:
1. `scripts/generate-icons.mjs` writes `public/icons/icon{16,32,48,128}.png` (pure Node PNG encoder).
2. `tsc --noEmit` (strict).
3. `vite build` → `dist/`: `popup.html`, `sidepanel.html`, `console.html`, `background.js` (ES-module service worker), hashed assets, `manifest.json`, `sandbox.html`, icons.
4. `vite build --config vite.content.config.ts` → `dist/content.js` (classic IIFE; content scripts cannot be ES modules).

Monaco and its workers are bundled locally (MV3 forbids remote code). They are lazy-loaded only by tools that need an editor, so the popup stays small.

### No remote code
The Chrome Web Store rejects packages that contain code able to load remote scripts, even if it never runs.
- `@monaco-editor/loader` is replaced by `src/ui/components/editors/monacoLoader.ts` (alias in `vite.config.ts`), removing its CDN URL and script injection.
- `vite.config.ts` removes the `importScripts(customWorkerPath)` call from Monaco's TypeScript worker.
- `scripts/package.mjs` refuses to build the zip if a CDN address, that call or a remote `<script src>` is found in `dist/`.

## ZIP package
```bash
npm run package     # build + zip
npm run zip         # zip an existing dist/
```
Creates `release/ppsc-<manifest version>.zip` with `manifest.json` at the root (Chrome Web Store / enterprise deployment ready). Bump the version in `public/manifest.json` and `package.json` together.

## Store images
```bash
npm run screenshots # after a build: writes docs/store/*.png
```
Opens `dist/` in headless Chrome or Edge with sample data (no Dataverse, no user profile) and stops with an error if a screen or a marked element is missing. Set `CHROME_PATH` if the browser is not found. See [STORE_PUBLISHING.md](STORE_PUBLISHING.md) section 1.

## Verification checklist
- `npm run lint && npm run typecheck && npm test` all pass.
- `dist/manifest.json` present; `background.js` imports only DOM-free chunks.
- Load `dist/` unpacked; no errors on the extension card (service worker "Inspect views").
