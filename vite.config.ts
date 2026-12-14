import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// base './' so the build works on GitHub Pages sub-paths and Cloudflare Pages alike.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 800,
    rollupOptions: { input: { main: resolve(__dirname, 'index.html'), sound: resolve(__dirname, 'sound.html') } },
  },
});
