import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Static SPA. base: './' keeps asset paths relative so it deploys under any
// subpath (GitHub Pages project sites, Netlify, etc.) without config.
export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Ligno — Leitor de EPUB',
        short_name: 'Ligno',
        description: 'Leitor de EPUB: biblioteca pessoal, leitura offline, tipografia ajustável e temas.',
        lang: 'pt-BR',
        display: 'standalone',
        orientation: 'any',
        background_color: '#F3E9D2',
        theme_color: '#B67E3C',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Precache the whole shell INCLUDING every self-hosted font, so the
        // app is 100% functional offline from the first visit.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
      },
    }),
  ],
  build: {
    target: 'es2020',
    outDir: 'dist',
  },
});
