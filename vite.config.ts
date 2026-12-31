import { defineConfig } from 'vite';

export default defineConfig({
  // Relative URLs, so dist/ works both at a domain root and under /ks-mappainter/ on GitHub Pages.
  base: './',
  build: { outDir: 'dist', sourcemap: true },
});
