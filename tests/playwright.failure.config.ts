import { defineConfig } from '@playwright/test';

/**
 * Failure-injection suite (WP-D part 2). Own Worker (8791), own Airtable mock (8797), own Meta mock (8798), and a
 * dead webhook port (8799: nothing listens). Run: `npx playwright test -c playwright.failure.config.ts` from tests/.
 * Do not run at the same time as `npm run e2e` (both rebuild frontend/dist).
 */
export default defineConfig({
  testDir: './failure',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  outputDir: './test-results-failure',
  use: { baseURL: 'http://127.0.0.1:8791' },
  webServer: [
    { command: 'node mocks/airtable-mock.ts --port 8797', url: 'http://127.0.0.1:8797/__requests', reuseExistingServer: false, timeout: 30_000 },
    { command: 'node mocks/meta-mock.ts --port 8798', url: 'http://127.0.0.1:8798/__requests', reuseExistingServer: false, timeout: 30_000 },
    {
      command: 'node mocks/start-worker.ts --mode failure',
      url: 'http://127.0.0.1:8791/api/health',
      reuseExistingServer: false,
      timeout: 240_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
  projects: [{ name: 'failure-injection' }],
});
