import { AIRTABLE_DEFAULTS, OUTBOX_DESTINATIONS, type OutboxDestination } from '@funnel/shared';
import { createRepositories } from '../db';
import type { OutboxRow, Repositories } from '../db/types';
import type { Env } from '../env';
import {
  AIRTABLE_BATCH_MAX,
  isAirtableConfigured,
  sendAirtableBatch,
} from '../integrations/airtable';
import { alertConfigured, deadAlertText, pausedAlertText, sendSlackAlert } from '../integrations/alert';
import { REQUEST_TIMEOUT_MS, scrub, type SendResult } from '../integrations/common';
import { buildMetaLeadEvent, isMetaConfigured, sendMetaEvent } from '../integrations/meta';
import { buildWebhookBody, sendWebhook, webhookConfigured } from '../integrations/webhook';
import { computeBackoffMs, nextUtcMonthStart } from './backoff';

/** Frozen contract (v1) between WP-B (inline trigger), WP-C (implementation) and WP-E (manual trigger). */
export interface ProcessOutboxOptions {
  trigger: 'inline' | 'cron' | 'manual';
  /** Inline runs handle one lead and never call Airtable (it is batched by cron only). */
  leadId?: string;
  limit?: number;
  destinations?: readonly OutboxDestination[];
}

export interface ProcessOutboxResult {
  run_id: string;
  claimed: number;
  delivered: number;
  retried: number;
  dead: number;
  cancelled: number;
  /** Rows put back without using an attempt because their destination is paused. */
  deferred: number;
}

/** Injected in tests. Production defaults: D1 repositories, global fetch, Date.now. */
export interface OutboxDeps {
  repos: Repositories;
  fetch: typeof fetch;
  now: () => number;
  /** Jitter source for backoff. Defaults to Math.random. */
  random?: () => number;
}

const LEASE_MS = 120_000;
const DEFAULT_BATCH = 10;
const RATE_LIMIT_PAUSE_MS = 60_000;
/** Budget per Meta/webhook row on top of the HTTP timeout (lead read, signing, outcome write, log write). */
const ROW_OVERHEAD_MS = 2_000;
/**
 * Meta and webhook rows are sent one after another, so one claim never takes more rows than can finish inside the
 * lease (10 with the defaults). Larger batches are claimed in several chunks, each with a fresh lease.
 */
export const CLAIM_CHUNK = Math.max(1, Math.floor(LEASE_MS / (REQUEST_TIMEOUT_MS + ROW_OVERHEAD_MS)));

function intVar(v: string | undefined, fallback: number): number {
  const n = v === undefined ? NaN : Number.parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Claims due rows, dispatches by destination, records outcomes and execution logs.
 * Never throws: every failure ends up in the outbox row and execution_logs.
 */
export async function processOutbox(
  env: Env,
  options: ProcessOutboxOptions,
  deps?: Partial<OutboxDeps>,
): Promise<ProcessOutboxResult> {
  const result: ProcessOutboxResult = {
    run_id: crypto.randomUUID(),
    claimed: 0,
    delivered: 0,
    retried: 0,
    dead: 0,
    cancelled: 0,
    deferred: 0,
  };
  let repos: Repositories | undefined;
  try {
    repos = deps?.repos ?? createRepositories(env.DB);
    const ctx: Ctx = {
      env,
      options,
      repos,
      fetch: deps?.fetch ?? ((input, init) => fetch(input, init)),
      now: deps?.now ?? Date.now,
      random: deps?.random ?? Math.random,
      result,
      alerts: [],
      dead: new Map(),
    };
    try {
      await run(ctx);
    } finally {
      await flushAlerts(ctx);
    }
  } catch (e) {
    // Last resort: record the failure without any message content beyond the error class.
    if (repos) {
      await safeLog(repos, {
        kind: 'cron_run',
        run_id: result.run_id,
        trigger_source: options.trigger,
        outcome: 'error',
        error_code: 'processor_failed',
        message: e instanceof Error ? e.name : 'unknown',
        created_at: (deps?.now ?? Date.now)(),
      });
    }
  }
  return result;
}

interface Ctx {
  env: Env;
  options: ProcessOutboxOptions;
  repos: Repositories;
  fetch: typeof fetch;
  now: () => number;
  random: () => number;
  result: ProcessOutboxResult;
  /** Alert lines collected during the run; sent once at the end (aggregated, no PII). */
  alerts: string[];
  /** Rows that went dead this run, by destination and error code. */
  dead: Map<string, number>;
}

function noteDead(ctx: Ctx, destination: string, count: number, errorCode: string): void {
  if (count > 0) ctx.dead.set(`${destination}|${errorCode}`, (ctx.dead.get(`${destination}|${errorCode}`) ?? 0) + count);
}

async function flushAlerts(ctx: Ctx): Promise<void> {
  if (!alertConfigured(ctx.env)) return;
  const lines = [...ctx.dead].map(([key, count]) => {
    const [destination = '', errorCode = ''] = key.split('|');
    return deadAlertText(destination, count, errorCode);
  });
  lines.push(...ctx.alerts);
  if (lines.length > 0) await sendSlackAlert(ctx.env, lines.join('\n'), ctx.fetch);
}

type LogEntry = Parameters<Repositories['logs']['append']>[0];

async function safeLog(repos: Repositories, entry: LogEntry): Promise<void> {
  try {
    await repos.logs.append(entry);
  } catch {
    // Logging must never break delivery.
  }
}

async function run(ctx: Ctx): Promise<void> {
  const { options, result } = ctx;
  const started = ctx.now();
  const requested = options.destinations ?? OUTBOX_DESTINATIONS;
  const inline = options.trigger === 'inline';
  // Inline runs (right after a submit) also send that one lead to Airtable so it shows up within seconds (D-032).
  const wantAirtable = requested.includes('airtable_sync');
  const others = requested.filter((d) => d !== 'airtable_sync');
  const batch = options.limit ?? intVar(ctx.env.OUTBOX_BATCH_SIZE, DEFAULT_BATCH);

  let remaining = others.length > 0 ? batch : 0;
  while (remaining > 0) {
    const want = Math.min(remaining, CLAIM_CHUNK);
    let rows: OutboxRow[];
    try {
      rows = await ctx.repos.outbox.claimDue({
        now: ctx.now(),
        limit: want,
        leaseMs: LEASE_MS,
        destinations: others,
        ...(options.leadId ? { leadId: options.leadId } : {}),
      });
    } catch {
      await safeLog(ctx.repos, {
        kind: 'cron_run',
        run_id: result.run_id,
        trigger_source: options.trigger,
        outcome: 'error',
        error_code: 'claim_failed',
        created_at: ctx.now(),
      });
      break;
    }
    result.claimed += rows.length;
    remaining -= rows.length;
    for (const row of rows) await processRow(ctx, row);
    if (rows.length < want) break;
  }

  if (wantAirtable) await runAirtable(ctx, batch);

  if (!inline || result.claimed > 0) {
    await safeLog(ctx.repos, {
      kind: 'cron_run',
      run_id: result.run_id,
      trigger_source: options.trigger,
      outcome: 'success',
      duration_ms: ctx.now() - started,
      meta: { ...result },
      created_at: ctx.now(),
    });
  }
}

// ---------------------------------------------------------------------------
// Outcome recording
// ---------------------------------------------------------------------------

async function finishRow(ctx: Ctx, row: OutboxRow, sent: SendResult, startedAt: number): Promise<void> {
  const now = ctx.now();
  const base = {
    kind: 'delivery' as const,
    run_id: ctx.result.run_id,
    trigger_source: ctx.options.trigger,
    outbox_id: row.id,
    lead_id: row.lead_id,
    destination: row.destination,
    action: row.event_type,
    attempt: row.attempts,
    duration_ms: now - startedAt,
    created_at: now,
  };
  const claim = row;
  // The claim was lost (lease expired and the row was re-claimed or finished elsewhere): record nothing on the row.
  const stale = () => safeLog(ctx.repos, { ...base, outcome: 'skipped', http_status: sent.status, error_code: 'stale_claim' });
  try {
    if (sent.kind === 'ok') {
      if (!(await ctx.repos.outbox.markDelivered(row.id, { now, statusCode: sent.status, externalRef: sent.externalRef ?? null, claim }))) return stale();
      ctx.result.delivered++;
      await safeLog(ctx.repos, { ...base, outcome: 'success', http_status: sent.status });
    } else if (sent.kind === 'retry' || sent.kind === 'rate_limited') {
      const error = sent.error;
      if (row.attempts >= row.max_attempts) {
        if (!(await ctx.repos.outbox.markDead(row.id, { now, statusCode: sent.status, error, claim }))) return stale();
        ctx.result.dead++;
        noteDead(ctx, row.destination, 1, 'max_attempts');
        await safeLog(ctx.repos, { ...base, outcome: 'dead', http_status: sent.status, error_code: 'max_attempts', message: error });
      } else {
        const next = now + computeBackoffMs(row.attempts, ctx.random);
        if (!(await ctx.repos.outbox.markRetry(row.id, { now, nextAttemptAt: next, statusCode: sent.status, error, claim }))) return stale();
        ctx.result.retried++;
        await safeLog(ctx.repos, { ...base, outcome: 'retry', http_status: sent.status, message: error, meta: { next_attempt_at: next } });
      }
    } else {
      if (!(await ctx.repos.outbox.markDead(row.id, { now, statusCode: sent.status, error: sent.error, claim }))) return stale();
      ctx.result.dead++;
      noteDead(ctx, row.destination, 1, sent.status === null ? 'permanent' : `http_${sent.status}`);
      await safeLog(ctx.repos, { ...base, outcome: 'dead', http_status: sent.status, error_code: 'permanent', message: sent.error });
    }
  } catch {
    await safeLog(ctx.repos, { ...base, outcome: 'error', error_code: 'record_failed' });
  }
}

async function cancelRow(ctx: Ctx, row: OutboxRow, reason: string): Promise<void> {
  const now = ctx.now();
  let applied = true;
  try {
    applied = await ctx.repos.outbox.markCancelled(row.id, { now, reason, claim: row });
    if (applied) ctx.result.cancelled++;
  } catch {
    // Row stays 'processing' until the lease expires and is retried.
  }
  await safeLog(ctx.repos, {
    kind: 'delivery',
    run_id: ctx.result.run_id,
    trigger_source: ctx.options.trigger,
    outbox_id: row.id,
    lead_id: row.lead_id,
    destination: row.destination,
    action: row.event_type,
    attempt: row.attempts,
    outcome: 'skipped',
    error_code: applied ? reason : 'stale_claim',
    created_at: now,
  });
}

// ---------------------------------------------------------------------------
// Meta and webhook (one request per row)
// ---------------------------------------------------------------------------

async function processRow(ctx: Ctx, row: OutboxRow): Promise<void> {
  const startedAt = ctx.now();
  try {
    if (row.destination === 'meta_capi') return await processMeta(ctx, row, startedAt);
    if (row.destination === 'webhook') return await processWebhook(ctx, row, startedAt);
    // airtable_sync rows are only ever handled by runAirtable.
    await cancelRow(ctx, row, 'unexpected_destination');
  } catch (e) {
    await finishRow(ctx, row, { kind: 'retry', status: null, error: `internal_error:${e instanceof Error ? e.name : 'unknown'}` }, startedAt);
  }
}

async function processMeta(ctx: Ctx, row: OutboxRow, startedAt: number): Promise<void> {
  const { env } = ctx;
  if (!isMetaConfigured(env)) return cancelRow(ctx, row, 'destination_not_configured');
  // Loads the narrow Meta view only: no contact fields, no answers.
  const view = await ctx.repos.leadReads.getMetaView(row.lead_id, { includeIp: env.META_SEND_IP === 'true' });
  if (!view) return cancelRow(ctx, row, 'lead_erased');
  // Origin of the public site. PUBLIC_ORIGIN is not in the frozen Env yet (see hand-off note).
  const origin = (env as Env & { PUBLIC_ORIGIN?: string }).PUBLIC_ORIGIN;
  if (!origin) {
    return finishRow(ctx, row, { kind: 'dead', status: null, error: 'misconfigured:PUBLIC_ORIGIN' }, startedAt);
  }
  const payload = buildMetaLeadEvent(
    {
      eventId: row.event_id,
      eventTimeSec: Math.floor(view.created_at / 1000),
      origin,
      userAgent: view.user_agent ?? '',
      fbp: view.fbp,
      fbc: view.fbc,
      ip: env.META_SEND_IP === 'true' ? view.ip_address : null,
    },
    env.META_TEST_EVENT_CODE,
  );
  await finishRow(ctx, row, await sendMetaEvent(env, payload, ctx.fetch), startedAt);
}

async function processWebhook(ctx: Ctx, row: OutboxRow, startedAt: number): Promise<void> {
  const { env } = ctx;
  if (!webhookConfigured(env)) return cancelRow(ctx, row, 'destination_not_configured');
  const detail = await ctx.repos.leadReads.getLeadDetail(row.lead_id);
  if (!detail) return cancelRow(ctx, row, 'lead_erased');
  const body = buildWebhookBody(row.event_id, detail);
  const sent = await sendWebhook(env, { eventId: row.event_id, attempt: row.attempts, nowMs: ctx.now(), body }, ctx.fetch);
  await finishRow(ctx, row, sent, startedAt);
}

// ---------------------------------------------------------------------------
// Airtable mirror (cron / manual only; at most one request per run)
// ---------------------------------------------------------------------------

async function runAirtable(ctx: Ctx, batchLimit: number): Promise<void> {
  const dest: OutboxDestination = 'airtable_sync';
  const { env, repos, result } = ctx;
  const runLog = { run_id: result.run_id, trigger_source: ctx.options.trigger, destination: dest } as const;

  if (!isAirtableConfigured(env)) {
    // Skipped at processing time: cancel whatever is due.
    const rows = await repos.outbox.claimDue({ now: ctx.now(), limit: batchLimit, leaseMs: LEASE_MS, destinations: [dest] });
    result.claimed += rows.length;
    for (const row of rows) await cancelRow(ctx, row, 'destination_not_configured');
    return;
  }

  const budget = intVar(env.AIRTABLE_MONTHLY_CALL_BUDGET, AIRTABLE_DEFAULTS.monthlyCallBudget);
  const maxRecords = intVar(env.AIRTABLE_MAX_RECORDS, AIRTABLE_DEFAULTS.maxRecords);
  const now = ctx.now();
  const state = await repos.destinationState.get(dest, now);

  // Decide whether this run may send anything.
  let pausedWhy: string | null = null;
  if (state.pause_reason !== null && (state.paused_until === null || state.paused_until > now)) {
    pausedWhy = state.pause_reason; // already paused: keep it
  } else if (state.calls_used >= budget) {
    await repos.destinationState.pause(dest, { now, until: nextUtcMonthStart(now), reason: 'monthly_quota' });
    pausedWhy = 'monthly_quota';
    ctx.alerts.push(pausedAlertText(dest, 'monthly_quota'));
  } else if (state.records_synced >= maxRecords) {
    await repos.destinationState.pause(dest, { now, until: null, reason: 'record_cap' });
    pausedWhy = 'record_cap';
    ctx.alerts.push(pausedAlertText(dest, 'record_cap'));
  }
  if (pausedWhy) {
    const waiting = (await repos.outbox.countByStatus())
      .filter((c) => c.destination === dest && c.status === 'pending')
      .reduce((a, c) => a + c.n, 0);
    result.deferred += waiting;
    await safeLog(repos, { ...runLog, kind: 'delivery', action: 'sync_batch', outcome: 'paused', error_code: pausedWhy, created_at: now, meta: { waiting } });
    return;
  }

  const limit = Math.min(AIRTABLE_BATCH_MAX, batchLimit, Math.max(0, maxRecords - state.records_synced));
  if (limit <= 0) return;
  const rows = await repos.outbox.claimDue({
    now,
    limit,
    leaseMs: LEASE_MS,
    destinations: [dest],
    ...(ctx.options.leadId ? { leadId: ctx.options.leadId } : {}),
  });
  result.claimed += rows.length;
  if (rows.length === 0) return;

  const views = await repos.leadReads.getAirtableViews(rows.map((r) => r.lead_id));
  const byLead = new Map(views.map((v) => [v.lead_id, v]));
  const live: OutboxRow[] = [];
  for (const row of rows) {
    if (byLead.has(row.lead_id)) live.push(row);
    else await cancelRow(ctx, row, 'lead_erased');
  }
  if (live.length === 0) return;

  const startedAt = ctx.now();
  await repos.destinationState.recordCallStarted(dest, startedAt);
  const sent = await sendAirtableBatch(
    env,
    live.map((r) => byLead.get(r.lead_id)!),
    ctx.fetch,
  );
  const done = ctx.now();
  const rowLog = (row: OutboxRow) => ({
    ...runLog,
    kind: 'delivery' as const,
    outbox_id: row.id,
    lead_id: row.lead_id,
    action: row.event_type,
    attempt: row.attempts,
    duration_ms: done - startedAt,
    created_at: done,
  });

  if (sent.kind === 'ok') {
    await repos.destinationState.recordCallResult(dest, { now: done, got429: false, recordsCreated: sent.createdCount });
    for (const row of live) {
      const ok = await repos.outbox.markDelivered(row.id, { now: done, statusCode: sent.status, externalRef: sent.refs.get(row.lead_id) ?? null, claim: row });
      if (!ok) {
        await safeLog(repos, { ...rowLog(row), outcome: 'skipped', http_status: sent.status, error_code: 'stale_claim' });
        continue;
      }
      result.delivered++;
      await safeLog(repos, { ...rowLog(row), outcome: 'success', http_status: sent.status });
    }
    return;
  }

  if (sent.kind === 'rate_limited') {
    const after = await repos.destinationState.recordCallResult(dest, { now: done, got429: true, recordsCreated: 0 });
    const monthly = sent.monthly || after.consecutive_429 >= 3;
    const until = monthly ? nextUtcMonthStart(done) : done + RATE_LIMIT_PAUSE_MS;
    await repos.destinationState.pause(dest, { now: done, until, reason: monthly ? 'monthly_quota' : 'rate_limit' });
    const deferred = await repos.outbox.defer(live, { now: done, nextAttemptAt: until });
    // Only the long pause is worth a human's attention; a 60 s rate-limit pause clears itself.
    if (monthly) ctx.alerts.push(pausedAlertText(dest, 'monthly_quota'));
    result.deferred += deferred;
    for (const row of live) {
      await safeLog(repos, { ...rowLog(row), outcome: 'paused', http_status: 429, error_code: monthly ? 'monthly_quota' : 'rate_limit' });
    }
    return;
  }

  await repos.destinationState.recordCallResult(dest, { now: done, got429: false, recordsCreated: 0 });
  if (sent.kind === 'dead') {
    // 401/403/404/422 and other 4xx: misconfiguration. One error log for the whole batch.
    let killed = 0;
    for (const row of live) {
      if (await repos.outbox.markDead(row.id, { now: done, statusCode: sent.status, error: sent.error, claim: row })) killed++;
    }
    result.dead += killed;
    noteDead(ctx, dest, killed, `http_${sent.status ?? 0}`);
    await safeLog(repos, {
      ...runLog,
      kind: 'delivery',
      action: 'sync_batch',
      outcome: 'error',
      http_status: sent.status,
      error_code: 'misconfigured',
      message: scrub(sent.error),
      duration_ms: done - startedAt,
      created_at: done,
      meta: { rows: live.length },
    });
    return;
  }

  // retry: 5xx, network, timeout
  for (const row of live) await finishRow(ctx, row, sent, startedAt);
}
