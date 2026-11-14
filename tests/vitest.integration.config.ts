import { defineConfig } from 'vitest/config';

// Real Worker (wrangler dev --local) + local D1 + local mocks. Slower than unit tests, so NOT part of `npm test`.
// Run with: npm run test:integration -w tests
export default defineConfig({
  test: {
    environment: 'node',
    include: ['integration/**/*.test.ts'],
    testTimeout: 90_000,
    hookTimeout: 180_000,
    fileParallelism: false,
    pool: 'forks',
  },
});
