import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Static SPA. base: './' keeps asset paths relative so it deploys under any
// subpath (GitHub Pages project sites, Netlify, etc.) without config.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'es2020',
    outDir: 'dist',
  },
});
