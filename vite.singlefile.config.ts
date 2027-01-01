import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Single-file offline build: EVERYTHING (JS, CSS, WASM via rapier-compat's
// base64 embedding) is inlined into one index.html so the game runs by
// double-clicking the file — no server, no CORS, no extraction.
// ES modules cannot be <script src> from file:// (browser CORS policy),
// but an inline <script type="module"> executes fine.
export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  build: {
    target: 'es2022',
    assetsInlineLimit: 100000000,
    chunkSizeWarningLimit: 100000000,
    cssCodeSplit: false,
    rollupOptions: {
      // one chunk — the singlefile plugin inlines it into index.html
      output: { inlineDynamicImports: true },
    },
  },
});
