import { defineConfig } from 'vitest/config';

// Runs only the mock-server tests. Playwright specs under e2e/ are NOT picked up here.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['mocks/**/*.test.ts'],
    testTimeout: 15_000,
  },
});
