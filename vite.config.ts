import { defineConfig } from 'vite';

export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  worker: { format: 'es' },
  // Keep viewer images as files: inlined they would be 200 kB of blocking CSS.
  build: { assetsInlineLimit: 0, target: 'es2022', chunkSizeWarningLimit: 900 },
});
