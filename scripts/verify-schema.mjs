// Loads migrations/*.sql and database/schema.sql into two in-memory SQLite databases
// (node:sqlite), checks they define the same objects, runs a few behavior checks, and
// checks the SQL CHECK lists against the constants in shared/. Exit code 1 on any failure.
//
// This proves the SQL is valid SQLite and internally consistent. It does NOT prove
// behavior on Cloudflare D1 (not run there yet).
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

function load(files) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of files) db.exec(readFileSync(file, 'utf8'));
  return db;
}

function objects(db) {
  const rows = db
    .prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")
    .all();
  const map = new Map();
  for (const r of rows) {
    const sql = String(r.sql ?? '')
      .replace(/--[^\n]*/g, '')
      .replace(/IF NOT EXISTS\s+/gi, '')
      .replace(/\s+/g, ' ')
      .replace(/\s*([(),])\s*/g, '$1')
      .trim();
    map.set(`${r.type}:${r.name}`, sql);
  }
  return map;
}

const migrationDir = `${root}migrations/`;
const migrationFiles = readdirSync(migrationDir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => migrationDir + f);

let migrated;
let snapshot;
try {
  migrated = load(migrationFiles);
  check(true, `migrations load in SQLite (${migrationFiles.length} file)`);
} catch (e) {
  check(false, `migrations load in SQLite: ${e.message}`);
}
try {
  snapshot = load([`${root}database/schema.sql`]);
  check(true, 'database/schema.sql loads in SQLite');
} catch (e) {
  check(false, `database/schema.sql loads in SQLite: ${e.message}`);
}

if (migrated && snapshot) {
  const a = objects(migrated);
  const b = objects(snapshot);
  const names = [...new Set([...a.keys(), ...b.keys()])].sort();
  const diff = names.filter((n) => a.get(n) !== b.get(n));
  check(diff.length === 0, `migrations and schema.sql define identical objects (${names.length} compared)`);
  for (const n of diff) console.log(`      differs: ${n}`);

  const tables = names.filter((n) => n.startsWith('table:')).map((n) => n.slice(6));
  const expectedTables = [
    'attribution',
    'consents',
    'destination_state',
    'execution_logs',
    'funnel_events',
    'lead_answers',
    'leads',
    'outbox',
  ];
  check(JSON.stringify(tables) === JSON.stringify(expectedTables), `tables: ${tables.join(', ')}`);

  // ---- behavior checks on the migrated database ----
  const db = migrated;
  const now = Date.now();
  const insertLead = db.prepare(
    `INSERT INTO leads (id, idempotency_key, request_hash, dedupe_key, funnel_id, funnel_version, variant,
       age_gate_threshold, attorney_represented, first_name, last_name, email, phone_e164, created_at, updated_at, purge_after)
     VALUES (?, ?, 'h', ?, 'ssd-qualification', '1.0.0', 'default', 40, ?, 'Test', 'Person', 't@example.com', '+15550100100', ?, ?, ?)`,
  );
  insertLead.run('lead-1', 'idem-1', 'dk-1', 1, now, now, now + 1000);
  const insertOutbox = db.prepare(
    `INSERT INTO outbox (id, lead_id, destination, event_type, event_id, dedupe_key, next_attempt_at, created_at, updated_at)
     VALUES (?, 'lead-1', ?, 'lead.created', 'lead-idem-1', ?, ?, ?, ?)`,
  );
  const throws = (fn) => {
    try {
      fn();
      return false;
    } catch {
      return true;
    }
  };

  check(
    !throws(() => insertOutbox.run('o-1', 'airtable_sync', 'airtable_sync:lead.created:lead-1', now, now, now)),
    "outbox accepts destination 'airtable_sync'",
  );
  check(
    !throws(() => insertOutbox.run('o-2', 'meta_capi', 'meta_capi:lead.created:lead-1', now, now, now)),
    "outbox accepts destination 'meta_capi'",
  );
  check(
    throws(() => insertOutbox.run('o-3', 'google_sheets', 'x', now, now, now)),
    'outbox rejects an unknown destination',
  );
  check(
    throws(() => insertOutbox.run('o-4', 'airtable_sync', 'airtable_sync:lead.created:lead-1', now, now, now)),
    'outbox dedupe_key is unique (one row per destination + event + lead)',
  );
  check(
    db.prepare("SELECT attorney_represented AS a FROM leads WHERE id = 'lead-1'").get().a === 1,
    'leads stores the attorney flag',
  );
  check(
    throws(() => insertLead.run('lead-x', 'idem-x', 'dk-x', 2, now, now, now)),
    'attorney_represented only accepts 0 or 1',
  );
  check(
    throws(() => insertLead.run('lead-2', 'idem-1', 'dk-2', 0, now, now, now)),
    'idempotency_key is unique',
  );
  check(
    throws(() => insertLead.run('lead-3', 'idem-3', 'dk-1', 0, now, now, now)),
    'dedupe_key is unique per funnel',
  );
  const leadCols = db.prepare('PRAGMA table_info(leads)').all().map((c) => c.name);
  check(!leadCols.includes('postal_code'), 'leads has no postal_code column (the reference does not collect it)');

  const insertAnswer = db.prepare(
    'INSERT INTO lead_answers (lead_id, question_key, answer_value, step_index, created_at) VALUES (?, ?, ?, ?, ?)',
  );
  insertAnswer.run('lead-1', 'start_age_gate', 'yes', 0, now);
  insertAnswer.run('lead-1', 'attorney', 'yes', 7, now);
  check(
    throws(() => insertAnswer.run('lead-1', 'attorney', 'no', 8, now)),
    'one answer per question per lead',
  );
  check(
    throws(() => insertAnswer.run('no-such-lead', 'attorney', 'no', 1, now)),
    'lead_answers enforces the foreign key to leads',
  );

  const insertState = db.prepare(
    `INSERT INTO destination_state (destination, period, calls_used, paused_until, pause_reason, updated_at)
     VALUES (?, '2026-11', 900, ?, ?, ?)`,
  );
  check(
    !throws(() => insertState.run('airtable_sync', now + 1000, 'monthly_quota', now)),
    'destination_state stores an Airtable monthly-quota pause',
  );
  check(
    throws(() => insertState.run('webhook', null, 'because', now)),
    'destination_state rejects an unknown pause reason',
  );

  const insertEvent = db.prepare(
    `INSERT INTO funnel_events (session_id, funnel_id, funnel_version, variant, name, step_key, step_index, occurred_at, created_at)
     VALUES ('s', 'ssd-qualification', '1.0.0', 'default', ?, 'attorney', 10, ?, ?)`,
  );
  check(!throws(() => insertEvent.run('email_view', now, now)), "funnel_events accepts 'email_view'");
  check(throws(() => insertEvent.run('disqualified_view', now, now)), "funnel_events rejects 'disqualified_view'");

  check(
    !throws(() =>
      db
        .prepare("INSERT INTO execution_logs (kind, outcome, destination, created_at) VALUES ('delivery', 'paused', 'airtable_sync', ?)")
        .run(now),
    ),
    "execution_logs accepts outcome 'paused'",
  );

  db.prepare("DELETE FROM leads WHERE id = 'lead-1'").run();
  const left =
    db.prepare("SELECT COUNT(*) AS n FROM lead_answers WHERE lead_id = 'lead-1'").get().n +
    db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE lead_id = 'lead-1'").get().n;
  check(left === 0, 'deleting a lead cascades to its answers and outbox rows');

  // ---- SQL CHECK lists vs shared constants (parsed from source, no TS runtime needed) ----
  const listFromSql = (table, column) => {
    const sql = a.get(`table:${table}`) ?? '';
    const m = new RegExp(`${column} IN\\(([^)]*)\\)`).exec(sql);
    return m ? m[1].split(',').map((s) => s.replace(/'/g, '').trim()).sort() : [];
  };
  const listFromTs = (file, constName) => {
    const src = readFileSync(`${root}${file}`, 'utf8');
    const m = new RegExp(`export const ${constName} = \\[([^\\]]*)\\]`).exec(src);
    return m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort() : [];
  };
  const same = (x, y) => x.length > 0 && JSON.stringify(x) === JSON.stringify(y);
  const dest = listFromTs('shared/src/integrations/destinations.ts', 'OUTBOX_DESTINATIONS');
  check(same(listFromSql('outbox', 'destination'), dest), 'outbox.destination CHECK = shared OUTBOX_DESTINATIONS');
  check(
    same(listFromSql('destination_state', 'destination'), dest),
    'destination_state.destination CHECK = shared OUTBOX_DESTINATIONS',
  );
  check(
    same(listFromSql('outbox', 'status'), listFromTs('shared/src/integrations/destinations.ts', 'OUTBOX_STATUSES')),
    'outbox.status CHECK = shared OUTBOX_STATUSES',
  );
  check(
    same(
      listFromSql('destination_state', 'pause_reason'),
      listFromTs('shared/src/integrations/destinations.ts', 'DESTINATION_PAUSE_REASONS'),
    ),
    'destination_state.pause_reason CHECK = shared DESTINATION_PAUSE_REASONS',
  );
  check(
    same(listFromSql('funnel_events', 'name'), listFromTs('shared/src/schemas/events.ts', 'FUNNEL_EVENT_NAMES')),
    'funnel_events.name CHECK = shared FUNNEL_EVENT_NAMES',
  );
}

console.log(failures.length === 0 ? '\nSchema verification: all checks passed.' : `\nSchema verification: ${failures.length} FAILED.`);
process.exit(failures.length === 0 ? 0 : 1);
