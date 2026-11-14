import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';

// Two projects:
//  - "node":    everything except test/db and test/api (health, outbox, admin, integrations, unit tests).
//  - "workers": test/db and test/api run inside workerd (@cloudflare/vitest-pool-workers) against a real
//               local D1 with migrations/0001_init.sql applied (see test/setup-d1.ts).
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
          exclude: ['test/db/**', 'test/api/**', '**/node_modules/**'],
        },
      },
      {
        plugins: [
          cloudflareTest(async () => {
            const migrations = await readD1Migrations(path.resolve(import.meta.dirname, '../migrations'));
            return {
              miniflare: {
                // wrangler.toml says 2026-11-01 but the installed workerd only supports up to 2026-08-22.
                compatibilityDate: '2026-08-22',
                d1Databases: ['DB'],
                bindings: { TEST_MIGRATIONS: migrations },
              },
            };
          }),
        ],
        test: {
          name: 'workers',
          include: ['test/db/**/*.test.ts', 'test/api/**/*.test.ts'],
          setupFiles: ['./test/setup-d1.ts'],
        },
      },
    ],
  },
});
