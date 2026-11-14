// One-screen health summary: outbox pending/dead, paused destinations, last cron run, Airtable budget.
//   ADMIN_BASE_URL=... ADMIN_TOKEN=... node scripts/admin/health.mjs [--json]
// Exit code 0 = healthy, 1 = request failed, 3 = needs attention (dead rows, paused destination, or no cron yet).
import { adminRequest, failIfNotOk, parseArgs } from './_client.mjs';

const args = parseArgs(process.argv.slice(2));
const res = await adminRequest('/health');
await failIfNotOk(res);
const h = await res.json();

if (args.json) {
  console.log(JSON.stringify(h, null, 2));
} else {
  const age = (ms) => {
    if (ms === null || ms === undefined) return '-';
    const m = Math.round(ms / 60000);
    return m < 60 ? `${m} min` : `${(m / 60).toFixed(1)} h`;
  };
  const paused = h.destinations.filter((d) => d.paused);
  const lines = [
    `Funnel health at ${h.now}`,
    '',
    `Outbox   pending ${h.outbox.pending}   dead ${h.outbox.dead}   oldest pending ${age(h.outbox.oldest_pending_age_ms)}`,
    `         by status: ${Object.entries(h.outbox.by_status).map(([k, v]) => `${k}=${v}`).join(' ') || '(empty)'}`,
    `Paused   ${paused.length === 0 ? 'none' : paused.map((d) => `${d.destination} (${d.pause_reason}${d.paused_until ? ` until ${d.paused_until}` : ', until resumed'})`).join('; ')}`,
    `Airtable ${h.airtable.period}: calls ${h.airtable.calls_used}/${h.airtable.call_budget}   records ${h.airtable.records_synced}/${h.airtable.record_cap}`,
    `Cron     last run ${h.last_cron_run ? `${h.last_cron_run.at} (${h.last_cron_run.outcome}${h.last_cron_run.error_code ? `, ${h.last_cron_run.error_code}` : ''})` : 'never'}`,
    `Retention last run ${h.last_retention_run ? `${h.last_retention_run.at} (${h.last_retention_run.outcome})` : 'never'}`,
    `Alerts   ${h.alerts_configured ? 'Slack webhook configured' : 'not configured (SLACK_WEBHOOK_URL unset)'}`,
  ];
  console.log(lines.join('\n'));
  if (h.outbox.dead > 0) console.log('\nDead rows: node scripts/admin/outbox.mjs --status dead   then   node scripts/admin/replay.mjs --bulk --process');
}

const attention = h.outbox.dead > 0 || h.destinations.some((d) => d.paused) || h.last_cron_run === null;
process.exit(attention ? 3 : 0);
