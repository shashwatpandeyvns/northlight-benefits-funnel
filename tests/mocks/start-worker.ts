/**
 * Playwright webServer entry: builds the SPA (primary only), applies the migration to a FRESH local D1,
 * then runs `wrangler dev` with test-only vars pointing at the local mocks.
 *
 *   node mocks/start-worker.ts --mode primary   (port 8787, Meta disabled, Airtable enabled -> mock)
 *   node mocks/start-worker.ts --mode meta      (port 8790, Meta enabled -> mock, Airtable disabled)
 *
 * Vars are passed with `wrangler dev --var` instead of a backend/.dev.vars file so this package never writes
 * outside tests/**. Everything is local: no login, no remote D1, no deploy. All values here are fake.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const stateRoot = resolve(here, '..', process.argv.includes('failure') ? '.e2e-state-failure' : '.e2e-state');
const wranglerConfig = join(here, 'wrangler.e2e.toml');
const wranglerBin = join(repoRoot, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

const args = process.argv.slice(2);
const modeIdx = args.indexOf('--mode');
const mode = modeIdx >= 0 ? args[modeIdx + 1] : 'primary';
if (mode !== 'primary' && mode !== 'meta' && mode !== 'failure') {
  console.error(`unknown --mode "${String(mode)}"`);
  process.exit(2);
}

const ports = { primary: 8787, meta: 8790, airtableMock: 8789, metaMock: 8788 };
// failure mode (playwright.failure.config.ts) has its own worker and its own mocks so it never races the main suite.
const failurePorts = { worker: 8791, airtableMock: 8797, metaMock: 8798, deadWebhook: 8799 };
const port = mode === 'primary' ? ports.primary : mode === 'meta' ? ports.meta : failurePorts.worker;
const persist = join(stateRoot, mode);
const buildMarker = join(stateRoot, 'build.done');
const isFailure = mode === 'failure';

/** Fake values only. */
const E2E_ADMIN_TOKEN = 'e2e-admin-token-not-a-secret';

function run(cmd: string, cmdArgs: string[], cwd: string, shell = false): void {
  const r = spawnSync(cmd, cmdArgs, { cwd, stdio: 'inherit', shell });
  if (r.status !== 0) {
    console.error(`command failed (${r.status}): ${cmd} ${cmdArgs.join(' ')}`);
    process.exit(r.status ?? 1);
  }
}

async function waitFor(path: string, ms: number): Promise<void> {
  const deadline = Date.now() + ms;
  while (!existsSync(path)) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${path}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function main(): Promise<void> {
  if (mode === 'primary' || mode === 'failure') {
    rmSync(stateRoot, { recursive: true, force: true });
    mkdirSync(stateRoot, { recursive: true });
    console.warn('[harness] building frontend');
    run('npm', ['run', 'build', '-w', 'frontend'], repoRoot, true);
    writeFileSync(buildMarker, new Date().toISOString());
  } else {
    await waitFor(buildMarker, 180_000);
    rmSync(persist, { recursive: true, force: true });
  }
  mkdirSync(persist, { recursive: true });

  console.warn(`[harness] applying migration to a fresh local D1 (${mode})`);
  run(process.execPath, [wranglerBin, 'd1', 'migrations', 'apply', 'DB', '--local', '--config', wranglerConfig, '--persist-to', persist], join(repoRoot, 'backend'));

  const vars: Record<string, string> = {
    APP_VERSION: `e2e-${mode}`,
    ADMIN_TOKEN: E2E_ADMIN_TOKEN,
    DEDUPE_PEPPER: 'e2e-pepper-not-a-secret',
    AIRTABLE_TABLE: 'Leads',
    AIRTABLE_BASE_ID: 'appE2ETEST000001',
    AIRTABLE_TOKEN: 'patE2ETESTtoken0001',
    AIRTABLE_API_BASE: `http://127.0.0.1:${isFailure ? failurePorts.airtableMock : ports.airtableMock}`,
    AIRTABLE_ENABLED: mode === 'meta' ? 'false' : 'true',
    META_API_BASE: `http://127.0.0.1:${isFailure ? failurePorts.metaMock : ports.metaMock}`,
    META_ENABLED: mode === 'primary' ? 'false' : 'true',
    META_PIXEL_ID: mode === 'primary' ? '' : '1234567890',
    META_CAPI_TOKEN: mode === 'primary' ? '' : 'EAAE2ETESTtoken',
    LEAD_WEBHOOK_URL: '',
    ...(isFailure
      ? {
          // webhook points at a port nothing listens on = "webhook down"; small Airtable budget to prove the cap.
          LEAD_WEBHOOK_URL: `http://127.0.0.1:${failurePorts.deadWebhook}/hook`,
          LEAD_WEBHOOK_SECRET: 'e2e-webhook-secret-not-real',
          AIRTABLE_MONTHLY_CALL_BUDGET: '6',
        }
      : {}),
    RATE_LIMIT_MAX: '100000',
    PUBLIC_ORIGIN: `http://127.0.0.1:${port}`,
  };
  const varArgs = Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`]);

  console.warn(`[harness] starting wrangler dev on ${port}`);
  const child = spawn(
    process.execPath,
    [wranglerBin, 'dev', '--config', wranglerConfig, '--local', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', persist, ...varArgs],
    { cwd: join(repoRoot, 'backend'), stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } },
  );
  const stop = (): void => {
    child.kill();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  child.on('exit', (code) => process.exit(code ?? 0));
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
