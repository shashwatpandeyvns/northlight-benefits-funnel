// Export leads from the admin API.
//   ADMIN_BASE_URL=http://127.0.0.1:8787 ADMIN_TOKEN=... node scripts/admin/export.mjs \
//     [--format csv|json] [--from ISO] [--to ISO] [--include-answers] [--include-consents] [--out file]
// Output goes to --out, or stdout. The file contains personal data: handle it accordingly.
import { writeFileSync } from 'node:fs';
import { URLSearchParams } from 'node:url';
import { adminRequest, failIfNotOk, parseArgs } from './_client.mjs';

const args = parseArgs(process.argv.slice(2));
const q = new URLSearchParams();
q.set('format', args.format === 'json' ? 'json' : 'csv');
if (typeof args.from === 'string') q.set('from', args.from);
if (typeof args.to === 'string') q.set('to', args.to);
if (args['include-answers']) q.set('include_answers', '1');
if (args['include-consents']) q.set('include_consents', '1');

const res = await adminRequest(`/leads/export?${q}`);
await failIfNotOk(res);
if (res.headers.get('X-Export-Truncated') === 'true') console.error('Warning: export was truncated at the row cap. Narrow --from/--to.');
const text = await res.text();
if (typeof args.out === 'string') {
  writeFileSync(args.out, text, 'utf8');
  console.error(`Wrote ${args.out}`);
} else {
  process.stdout.write(text);
}
