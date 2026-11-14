// Print /api/admin/stats and /api/admin/destinations as JSON.
//   ADMIN_BASE_URL=... ADMIN_TOKEN=... node scripts/admin/stats.mjs [--days 30]
import { adminRequest, failIfNotOk, parseArgs } from './_client.mjs';

const args = parseArgs(process.argv.slice(2));
const days = typeof args.days === 'string' ? `?days=${encodeURIComponent(args.days)}` : '';
const stats = await adminRequest(`/stats${days}`);
await failIfNotOk(stats);
const destinations = await adminRequest('/destinations');
await failIfNotOk(destinations);
console.log(JSON.stringify({ stats: await stats.json(), destinations: (await destinations.json()).items }, null, 2));
