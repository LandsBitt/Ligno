import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts on purpose: unit tests don't need the
// react/PWA plugins, and importing them would slow every test run.
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['test/unit/**/*.test.ts'],
    setupFiles: ['test/unit/setup.ts'],
  },
});
