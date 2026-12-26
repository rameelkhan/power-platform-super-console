/// <reference types="vitest" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

/**
 * The Chrome Web Store rejects remotely hosted code in MV3. Monaco's TypeScript worker can
 * importScripts() a custom worker from a URL; PPSC never sets one, so the call is removed.
 */
const noRemoteWorker: Plugin = {
  name: 'ppsc-no-remote-worker',
  transform(code, id) {
    if (!id.includes('language/typescript/ts.worker')) return null;
    const call = 'self.importScripts(createData.customWorkerPath);';
    if (!code.includes(call)) return null;
    return { code: code.replace(call, 'throw new Error("customWorkerPath is not supported");'), map: null };
  },
};

/**
 * Main PPSC build: popup, full-page console, sandbox (JS preview) and the
 * MV3 background service worker (ES module). The content script is built
 * separately as a classic IIFE bundle (see vite.content.config.ts) because
 * Chrome content scripts cannot be ES modules.
 */
export default defineConfig({
  plugins: [react()],
  base: '',
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@monaco-editor/loader': resolve(__dirname, 'src/ui/components/editors/monacoLoader.ts'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 6000,
    rollupOptions: {
      input: {
        popup: resolve(__dirname, 'popup.html'),
        sidepanel: resolve(__dirname, 'sidepanel.html'),
        console: resolve(__dirname, 'console.html'),
        background: resolve(__dirname, 'src/background/index.ts'),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js'),
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  worker: {
    format: 'es',
    plugins: () => [noRemoteWorker],
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    css: false,
  },
});
