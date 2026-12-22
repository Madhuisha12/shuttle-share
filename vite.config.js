import { defineConfig } from 'vite';

// Relative base so the same build works on GitHub Pages (/<repo>/) and inside the Android app.
export default defineConfig({
  base: './',
  build: { outDir: 'dist', chunkSizeWarningLimit: 1500 },
});
