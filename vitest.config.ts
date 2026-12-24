import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts'],
    // Those that run validators or a browser take up to 6 s, and longer when all run at once.
    testTimeout: 30_000,
  },
});
