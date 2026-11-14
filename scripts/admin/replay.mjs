// Replay outbox rows through the admin API.
//   node scripts/admin/replay.mjs --id <outbox id> [--force]
//   node scripts/admin/replay.mjs --bulk [--status dead] [--destination meta_capi] [--from ISO] [--to ISO] [--limit 100]
//   add --process to run the outbox processor once afterwards
import { adminRequest, failIfNotOk, parseArgs } from './_client.mjs';

const args = parseArgs(process.argv.slice(2));

if (typeof args.id === 'string') {
  const res = await adminRequest(`/outbox/${encodeURIComponent(args.id)}/replay`, {
    method: 'POST',
    body: JSON.stringify({ force: args.force === true }),
  });
  await failIfNotOk(res);
  console.log(JSON.stringify(await res.json()));
} else if (args.bulk) {
  const body = { status: typeof args.status === 'string' ? args.status : 'dead' };
  if (typeof args.destination === 'string') body.destination = args.destination;
  if (typeof args.from === 'string') body.from = args.from;
  if (typeof args.to === 'string') body.to = args.to;
  if (typeof args.limit === 'string') body.limit = Number(args.limit);
  const res = await adminRequest('/outbox/replay', { method: 'POST', body: JSON.stringify(body) });
  await failIfNotOk(res);
  console.log(JSON.stringify(await res.json()));
} else {
  console.error('Usage: replay.mjs --id <outbox id> [--force] | --bulk [--status dead] [--destination d] [--from ISO] [--to ISO] [--limit n]  [--process]');
  process.exit(2);
}

if (args.process) {
  const res = await adminRequest('/outbox/process', { method: 'POST', body: JSON.stringify({ limit: 20 }) });
  await failIfNotOk(res);
  console.log(JSON.stringify(await res.json()));
}
