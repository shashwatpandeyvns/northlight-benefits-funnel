// List outbox rows (default: dead). Shows ids, destination, attempts and the last HTTP status; no lead data.
//   ADMIN_BASE_URL=... ADMIN_TOKEN=... node scripts/admin/outbox.mjs [--status dead|pending|cancelled|delivered|processing]
//                                                                    [--destination webhook|meta_capi|airtable_sync] [--limit 50]
// Replay with scripts/admin/replay.mjs.
import { adminRequest, failIfNotOk, parseArgs } from './_client.mjs';

const args = parseArgs(process.argv.slice(2));
const status = typeof args.status === 'string' ? args.status : 'dead';
const parts = [`status=${encodeURIComponent(status)}`];
if (typeof args.destination === 'string') parts.push(`destination=${encodeURIComponent(args.destination)}`);
if (typeof args.limit === 'string') parts.push(`limit=${encodeURIComponent(args.limit)}`);
const res = await adminRequest(`/outbox?${parts.join('&')}`);
await failIfNotOk(res);
const { items, next_cursor: more } = await res.json();
if (items.length === 0) console.log(`No ${status} outbox rows.`);
for (const r of items) {
  const when = new Date(r.updated_at).toISOString();
  console.log(`${r.id}  ${r.destination.padEnd(13)} ${r.status.padEnd(9)} attempts ${r.attempts}/${r.max_attempts}  http ${r.last_status_code ?? '-'}  ${when}  ${String(r.last_error ?? '').slice(0, 80)}`);
}
if (more) console.log('(more rows: raise --limit, max 200)');
