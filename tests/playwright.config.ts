import { defineConfig, devices } from '@playwright/test';

/**
 * E2E against `wrangler dev` (Worker + built SPA + fresh local D1). Nothing here touches the network beyond
 * 127.0.0.1: the Airtable and Meta endpoints are local mocks (tests/mocks).
 *
 * Servers (started in this order by Playwright):
 *   8789  airtable-mock
 *   8788  meta-mock
 *   8787  Worker, Meta DISABLED, Airtable enabled -> mock   (builds the frontend, fresh D1)
 *   8790  Worker, Meta ENABLED  -> mock, Airtable disabled   (fresh D1)
 *
 * Set E2E_BASE_URL to run against an already running stack instead (then no servers are started).
 */
const PORTS = { primary: 8787, meta: 8790, airtableMock: 8789, metaMock: 8788 } as const;

const external = process.env.E2E_BASE_URL !== undefined;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  retries: 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: './test-results',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORTS.primary}`,
    trace: 'retain-on-failure',
  },
  webServer: external
    ? undefined
    : [
        {
          command: `node mocks/airtable-mock.ts --port ${PORTS.airtableMock}`,
          url: `http://127.0.0.1:${PORTS.airtableMock}/__requests`,
          reuseExistingServer: !process.env.CI,
          timeout: 30_000,
        },
        {
          command: `node mocks/meta-mock.ts --port ${PORTS.metaMock}`,
          url: `http://127.0.0.1:${PORTS.metaMock}/__requests`,
          reuseExistingServer: !process.env.CI,
          timeout: 30_000,
        },
        {
          command: 'node mocks/start-worker.ts --mode primary',
          url: `http://127.0.0.1:${PORTS.primary}/api/health`,
          // Always fresh: a reused server would carry rows from an earlier run.
          reuseExistingServer: false,
          timeout: 240_000,
          stdout: 'pipe',
          stderr: 'pipe',
        },
        {
          command: 'node mocks/start-worker.ts --mode meta',
          url: `http://127.0.0.1:${PORTS.meta}/api/health`,
          reuseExistingServer: false,
          timeout: 240_000,
          stdout: 'pipe',
          stderr: 'pipe',
        },
      ],
  projects: [
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: ['**/*.meta-enabled.spec.ts'],
    },
    {
      name: 'mobile-chromium',
      use: { ...devices['Pixel 7'] },
      testIgnore: ['**/*.meta-enabled.spec.ts'],
    },
    {
      name: 'meta-enabled',
      use: { ...devices['Desktop Chrome'], baseURL: external ? process.env.E2E_BASE_URL : `http://127.0.0.1:${PORTS.meta}` },
      testMatch: ['**/*.meta-enabled.spec.ts'],
      // Shares one mock and one database: tests inside a file run in order (see test.describe.configure).
      fullyParallel: false,
    },
  ],
});
