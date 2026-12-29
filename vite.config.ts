import { defineConfig } from 'vite';

// base './' so the built game works from any static host or the local filesystem.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          physics: ['@dimforge/rapier3d-compat'],
        },
      },
    },
  },
  server: { port: 5173, strictPort: true },
  worker: { format: 'es' },
});
