import { defineConfig } from 'vite';

// base './' so the build works on GitHub Pages sub-paths and Cloudflare Pages alike.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 800 },
});
