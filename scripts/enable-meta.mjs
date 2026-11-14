#!/usr/bin/env node
// One-step Meta activation. Prerequisite: the CAPI token saved in .secrets/meta-token.txt (never printed).
//   node scripts/enable-meta.mjs test   -> META_ENABLED=true, server events tagged with the Test Events code
//   node scripts/enable-meta.mjs live   -> META_ENABLED=true, no test code (real events)
//   node scripts/enable-meta.mjs off    -> META_ENABLED=false
// Pixel ID is read from backend/wrangler.toml. The token is piped to `wrangler secret put` over stdin.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const backend = resolve(root, 'backend');
const toml = resolve(backend, 'wrangler.toml');
const tokenFile = resolve(root, '.secrets/meta-token.txt');
const TEST_CODE = process.env.META_TEST_EVENT_CODE ?? 'TEST15100';
const mode = process.argv[2];

if (!['test', 'live', 'off'].includes(mode)) {
  console.error('usage: node scripts/enable-meta.mjs <test|live|off>');
  process.exit(2);
}

function setVar(src, key, value) {
  const re = new RegExp(`^${key}\\s*=.*$`, 'm');
  const line = `${key} = "${value}"`;
  return re.test(src) ? src.replace(re, line) : src.replace(/^\[vars\]\s*$/m, `[vars]\n${line}`);
}

let src = readFileSync(toml, 'utf8');
const pixel = /^META_PIXEL_ID\s*=\s*"(\d{10,20})"/m.exec(src)?.[1];

if (mode !== 'off') {
  if (!pixel) { console.error('META_PIXEL_ID missing in backend/wrangler.toml'); process.exit(1); }
  if (!existsSync(tokenFile)) { console.error('Missing .secrets/meta-token.txt (CAPI token). Nothing changed.'); process.exit(1); }
  const token = readFileSync(tokenFile, 'utf8').replace(/\s+/g, '');
  if (token.length < 50 || !/^[A-Za-z0-9_-]+$/.test(token)) {
    console.error(`Token file looks wrong (length ${token.length}). Nothing changed.`);
    process.exit(1);
  }
  const put = spawnSync('npx', ['wrangler', 'secret', 'put', 'META_CAPI_TOKEN'], {
    cwd: backend, input: token, encoding: 'utf8', shell: true,
  });
  if (put.status !== 0) { console.error('wrangler secret put failed'); process.exit(1); }
  console.log('META_CAPI_TOKEN secret set.');
}

src = setVar(src, 'META_ENABLED', mode === 'off' ? 'false' : 'true');
src = setVar(src, 'META_TEST_EVENT_CODE', mode === 'test' ? TEST_CODE : '');
writeFileSync(toml, src);

const dep = spawnSync('npx', ['wrangler', 'deploy'], { cwd: backend, stdio: 'inherit', shell: true });
if (dep.status !== 0) process.exit(dep.status ?? 1);
console.log(`Meta mode: ${mode}${mode === 'test' ? ` (test code ${TEST_CODE})` : ''}`);
