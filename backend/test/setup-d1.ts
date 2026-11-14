import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';

// Applies migrations/0001_init.sql to the local test D1 before every test file.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
