import { describe, expect, it } from 'vitest';
import type { NewLeadBundle, OutboxRow, Repositories } from '../../src/db/types';

export interface SuiteHarness {
  repos: Repositories;
  /** Counts rows in every table that holds lead data. */
  counts(): Promise<Record<string, number>>;
}

const T0 = Date.UTC(2026, 10, 14, 12, 0, 0);
const DAY = 86_400_000;

let seq = 0;
export function makeBundle(over: Partial<NewLeadBundle['lead']> = {}, destinations: string[] = ['webhook']): NewLeadBundle {
  seq += 1;
  const id = `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
  return {
    lead: {
      id,
      idempotency_key: `key-${id}`,
      request_hash: `hash-${id}`,
      dedupe_key: `dedupe-${id}`,
      funnel_id: 'ssd-qualification',
      funnel_version: '1.0.0',
      variant: 'default',
      age_gate_threshold: 40,
      qualification_status: 'unknown',
      attorney_represented: 0,
      first_name: 'Ada',
      last_name: 'Example',
      email: `ada${seq}@example.com`,
      phone_e164: `+1555010${String(seq).padStart(4, '0')}`,
      spam_check: 'disabled',
      ip_hash: 'iphash-1',
      created_at: T0,
      purge_after: T0 + 90 * DAY,
      ...over,
    },
    answers: [
      { question_key: 'start_age_gate', answer_value: 'yes', step_index: 0 },
      { question_key: 'receiving_ben', answer_value: 'none', step_index: 1 },
    ],
    consents: [
      {
        id: `consent-${id}`,
        consent_type: 'contact_tcpa',
        granted: 1,
        text_version: 'v1',
        consent_text: 'synthetic consent text',
        text_sha256: 'abc',
        page_url: 'https://example.com/contact',
        ip_address: '203.0.113.7',
        user_agent: 'vitest',
        granted_at: T0,
      },
    ],
    attribution: {
      utm_source: 'facebook',
      utm_medium: null,
      utm_campaign: null,
      utm_content: null,
      utm_term: null,
      fbclid: null,
      gclid: null,
      fbp: 'fb.1.1.2',
      fbc: null,
      landing_url: null,
      referrer: null,
      user_agent: 'vitest',
    },
    outbox: destinations.map((d, i) => ({
      id: `ob-${id}-${i}`,
      destination: d as 'webhook',
      event_type: 'lead.created',
      event_id: `lead-${id}`,
      dedupe_key: `${d}:lead.created:${id}`,
      next_attempt_at: T0,
      max_attempts: 5,
    })),
  };
}

/** Behavioral suite shared by the D1 repositories and the in-memory fake. */
export function repositorySuite(name: string, setup: () => Promise<SuiteHarness>): void {
  describe(`repositories: ${name}`, () => {
    it('inserts a full bundle atomically', async () => {
      const { repos, counts } = await setup();
      const b = makeBundle({}, ['webhook', 'airtable_sync']);
      expect(await repos.leads.insertLeadBundle(b)).toEqual({ kind: 'inserted', leadId: b.lead.id });
      const c = await counts();
      expect(c.leads).toBe(1);
      expect(c.lead_answers).toBe(2);
      expect(c.consents).toBe(1);
      expect(c.attribution).toBe(1);
      expect(c.outbox).toBe(2);
      const detail = await repos.leadReads.getLeadDetail(b.lead.id);
      expect(detail?.answers.map((a) => a.step_index)).toEqual([0, 1]);
      expect(detail?.lead.duplicate_count).toBe(0);
    });

    it('rolls everything back when any statement in the batch fails', async () => {
      const { repos, counts } = await setup();
      const b = makeBundle({}, ['webhook']);
      const broken: NewLeadBundle = { ...b, outbox: [b.outbox[0]!, { ...b.outbox[0]!, id: 'ob-other' }] };
      await expect(repos.leads.insertLeadBundle(broken)).rejects.toThrow();
      const c = await counts();
      expect(Object.values(c).every((n) => n === 0)).toBe(true);
    });

    it('reports an idempotency hit with the stored request hash', async () => {
      const { repos, counts } = await setup();
      const b = makeBundle();
      await repos.leads.insertLeadBundle(b);
      const again = makeBundle({ idempotency_key: b.lead.idempotency_key, request_hash: 'other', dedupe_key: 'other-dedupe' });
      expect(await repos.leads.insertLeadBundle(again)).toEqual({
        kind: 'idempotency_hit',
        leadId: b.lead.id,
        requestHash: b.lead.request_hash,
      });
      expect((await counts()).leads).toBe(1);
      expect((await counts()).outbox).toBe(1);
    });

    it('counts a duplicate contact under a new key without creating rows', async () => {
      const { repos, counts } = await setup();
      const b = makeBundle();
      await repos.leads.insertLeadBundle(b);
      const dupe = makeBundle({ dedupe_key: b.lead.dedupe_key });
      expect(await repos.leads.insertLeadBundle(dupe)).toEqual({ kind: 'duplicate_contact', leadId: b.lead.id });
      const c = await counts();
      expect(c.leads).toBe(1);
      expect(c.outbox).toBe(1);
      expect(c.lead_answers).toBe(2);
      const detail = await repos.leadReads.getLeadDetail(b.lead.id);
      expect(detail?.lead.duplicate_count).toBe(1);
      expect(detail?.lead.last_duplicate_at).not.toBeNull();
    });

    it('counts leads per ip hash since a time', async () => {
      const { repos } = await setup();
      await repos.leads.insertLeadBundle(makeBundle({ created_at: T0 }));
      await repos.leads.insertLeadBundle(makeBundle({ created_at: T0 - 5 * DAY }));
      await repos.leads.insertLeadBundle(makeBundle({ ip_hash: 'iphash-2' }));
      expect(await repos.leads.countLeadsByIpHashSince('iphash-1', T0 - DAY)).toBe(1);
      expect(await repos.leads.countLeadsByIpHashSince('iphash-1', T0 - 10 * DAY)).toBe(2);
      expect(await repos.leads.countLeadsByIpHashSince('nobody', 0)).toBe(0);
    });

    it('keeps answers out of the Airtable and Meta views', async () => {
      const { repos } = await setup();
      const b = makeBundle();
      await repos.leads.insertLeadBundle(b);
      const [air] = await repos.leadReads.getAirtableViews([b.lead.id, 'missing']);
      expect(Object.keys(air!)).not.toContain('answers');
      expect(JSON.stringify(air)).not.toContain('receiving_ben');
      expect(air?.consent_version).toBe('v1');
      expect((await repos.leadReads.getAirtableViews(['missing'])).length).toBe(0);
      const noIp = await repos.leadReads.getMetaView(b.lead.id, { includeIp: false });
      expect(noIp?.ip_address).toBeNull();
      const withIp = await repos.leadReads.getMetaView(b.lead.id, { includeIp: true });
      expect(withIp?.ip_address).toBe('203.0.113.7');
      expect(withIp?.fbp).toBe('fb.1.1.2');
      expect(await repos.leadReads.getMetaView('missing', { includeIp: false })).toBeNull();
    });

    it('lists leads with a keyset cursor and deletes with cascade', async () => {
      const { repos, counts } = await setup();
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        const b = makeBundle({ created_at: T0 + i });
        ids.push(b.lead.id);
        await repos.leads.insertLeadBundle(b);
      }
      const p1 = await repos.leadReads.listLeads({ limit: 2 });
      expect(p1.items).toHaveLength(2);
      expect(p1.next_cursor).not.toBeNull();
      const p2 = await repos.leadReads.listLeads({ limit: 2, cursor: p1.next_cursor });
      const p3 = await repos.leadReads.listLeads({ limit: 2, cursor: p2.next_cursor });
      const all = [...p1.items, ...p2.items, ...p3.items].map((l) => l.id);
      expect(new Set(all).size).toBe(5);
      expect(p3.next_cursor).toBeNull();

      expect(await repos.leadReads.deleteLead(ids[0]!)).toBe(true);
      expect(await repos.leadReads.deleteLead(ids[0]!)).toBe(false);
      const c = await counts();
      expect(c.leads).toBe(4);
      expect(c.outbox).toBe(4);
      expect(c.lead_answers).toBe(8);
    });

    it('purges expired leads (anonymize) and supports dry run', async () => {
      const { repos, counts } = await setup();
      const old = makeBundle({ purge_after: T0 - 1 });
      const fresh = makeBundle({ purge_after: T0 + DAY });
      await repos.leads.insertLeadBundle(old);
      await repos.leads.insertLeadBundle(fresh);
      expect(await repos.leadReads.purgeExpired({ now: T0, dryRun: true, limit: 100 })).toEqual({ leads: 1 });
      expect((await counts()).lead_answers).toBe(4);
      expect(await repos.leadReads.purgeExpired({ now: T0, dryRun: false, limit: 100 })).toEqual({ leads: 1 });
      const detail = await repos.leadReads.getLeadDetail(old.lead.id);
      expect(detail?.lead.email).toBeNull();
      expect(detail?.lead.phone_e164).toBeNull();
      expect(detail?.lead.first_name).toBeNull();
      expect(detail?.lead.anonymized_at).not.toBeNull();
      expect(detail?.answers).toHaveLength(0);
      expect(detail?.consents).toHaveLength(0);
      expect((await counts()).lead_answers).toBe(2);
      // second run does not count it again
      expect(await repos.leadReads.purgeExpired({ now: T0, dryRun: false, limit: 100 })).toEqual({ leads: 0 });
    });

    it('prunes old logs and events', async () => {
      const { repos } = await setup();
      await repos.logs.append({ kind: 'admin', outcome: 'success', created_at: T0 - 10 * DAY });
      await repos.logs.append({ kind: 'admin', outcome: 'success', created_at: T0 });
      await repos.funnelEvents.insertMany([
        { session_id: 's1', funnel_id: 'f', funnel_version: '1', variant: null, name: 'step_view', step_key: 'a', step_index: 1, occurred_at: T0 - 10 * DAY, created_at: T0 - 10 * DAY },
        { session_id: 's1', funnel_id: 'f', funnel_version: '1', variant: null, name: 'step_view', step_key: 'a', step_index: 1, occurred_at: T0, created_at: T0 },
      ]);
      expect(await repos.leadReads.pruneLogsAndEvents({ olderThan: T0 - DAY, dryRun: true })).toEqual({ logs: 1, events: 1, outbox: 0 });
      expect(await repos.leadReads.pruneLogsAndEvents({ olderThan: T0 - DAY, dryRun: false })).toEqual({ logs: 1, events: 1, outbox: 0 });
      expect(await repos.logs.listRecent({ limit: 10 })).toHaveLength(1);
      const counts = await repos.funnelEvents.countsByStep({});
      expect(counts.reduce((s, r) => s + r.n, 0)).toBe(1);
    });

    it('prunes only DELIVERED outbox rows older than the cutoff (dead and pending are kept)', async () => {
      const { repos } = await setup();
      for (let i = 0; i < 4; i++) await repos.leads.insertLeadBundle(makeBundle({ created_at: T0 - 20 * DAY + i }, ['webhook']));
      const rows = (await repos.outbox.list({ limit: 10 })).items;
      expect(rows).toHaveLength(4);
      const [oldDelivered, newDelivered, dead, pending] = rows;
      await repos.outbox.claimDue({ now: T0 - 20 * DAY, limit: 10, leaseMs: 60_000, destinations: ['webhook'] });
      await repos.outbox.markDelivered(oldDelivered!.id, { now: T0 - 15 * DAY, statusCode: 200, externalRef: null });
      await repos.outbox.markDelivered(newDelivered!.id, { now: T0, statusCode: 200, externalRef: null });
      await repos.outbox.markDead(dead!.id, { now: T0 - 15 * DAY, statusCode: 400, error: 'x' });
      await repos.outbox.markRetry(pending!.id, { now: T0 - 15 * DAY, nextAttemptAt: T0, statusCode: 500, error: 'x' });
      expect(await repos.leadReads.pruneLogsAndEvents({ olderThan: T0 - DAY, dryRun: true })).toMatchObject({ outbox: 1 });
      expect((await repos.outbox.list({ limit: 10 })).items).toHaveLength(4);
      expect(await repos.leadReads.pruneLogsAndEvents({ olderThan: T0 - DAY, dryRun: false })).toMatchObject({ outbox: 1 });
      const left = (await repos.outbox.list({ limit: 10 })).items.map((r) => r.id).sort();
      expect(left).toEqual([newDelivered!.id, dead!.id, pending!.id].sort());
    });

    describe('outbox', () => {
      async function seedOutbox(repos: Repositories, n = 1, dest = 'webhook'): Promise<OutboxRow[]> {
        for (let i = 0; i < n; i++) await repos.leads.insertLeadBundle(makeBundle({ created_at: T0 + i }, [dest]));
        return (await repos.outbox.list({ limit: 100 })).items;
      }
      const claim = { now: T0, limit: 10, leaseMs: 60_000, destinations: ['webhook'] as const };

      it('claims due rows, takes an attempt and sets a lease', async () => {
        const { repos } = await setup();
        await seedOutbox(repos, 2);
        const rows = await repos.outbox.claimDue(claim);
        expect(rows).toHaveLength(2);
        expect(rows[0]!.created_at).toBeLessThanOrEqual(rows[1]!.created_at);
        for (const r of rows) {
          expect(r.status).toBe('processing');
          expect(r.attempts).toBe(1);
          expect(r.locked_until).toBe(T0 + 60_000);
        }
        expect(await repos.outbox.claimDue(claim)).toHaveLength(0);
      });

      it('does not claim rows for other destinations, future rows, or other leads', async () => {
        const { repos } = await setup();
        const b = makeBundle({}, ['webhook']);
        await repos.leads.insertLeadBundle(b);
        await repos.leads.insertLeadBundle(makeBundle({}, ['webhook']));
        expect(await repos.outbox.claimDue({ ...claim, destinations: ['meta_capi'] })).toHaveLength(0);
        expect(await repos.outbox.claimDue({ ...claim, now: T0 - 1 })).toHaveLength(0);
        const one = await repos.outbox.claimDue({ ...claim, leadId: b.lead.id });
        expect(one).toHaveLength(1);
        expect(one[0]!.lead_id).toBe(b.lead.id);
      });

      it('reclaims a row whose lease expired and counts the attempt', async () => {
        const { repos } = await setup();
        await seedOutbox(repos, 1);
        await repos.outbox.claimDue(claim);
        expect(await repos.outbox.claimDue({ ...claim, now: T0 + 59_999 })).toHaveLength(0);
        const again = await repos.outbox.claimDue({ ...claim, now: T0 + 60_001 });
        expect(again).toHaveLength(1);
        expect(again[0]!.attempts).toBe(2);
      });

      it('never hands the same row to two concurrent claimers', async () => {
        const { repos } = await setup();
        await seedOutbox(repos, 6);
        const results = await Promise.all([1, 2, 3, 4].map(() => repos.outbox.claimDue({ ...claim, limit: 3 })));
        const ids = results.flat().map((r) => r.id);
        expect(ids.length).toBe(6);
        expect(new Set(ids).size).toBe(6);
      });

      it('markRetry, markDelivered, markDead and markCancelled set the expected state', async () => {
        const { repos } = await setup();
        await seedOutbox(repos, 4);
        const rows = await repos.outbox.claimDue(claim);
        const [a, b, c, d] = rows as [OutboxRow, OutboxRow, OutboxRow, OutboxRow];
        await repos.outbox.markRetry(a.id, { now: T0, nextAttemptAt: T0 + 5000, statusCode: 500, error: 'boom' });
        await repos.outbox.markDelivered(b.id, { now: T0, statusCode: 200, externalRef: 'ref1' });
        await repos.outbox.markDead(c.id, { now: T0, statusCode: 400, error: 'bad' });
        await repos.outbox.markCancelled(d.id, { now: T0, reason: 'disabled' });
        const byId = new Map((await repos.outbox.list({ limit: 10 })).items.map((r) => [r.id, r]));
        expect(byId.get(a.id)).toMatchObject({ status: 'pending', next_attempt_at: T0 + 5000, last_status_code: 500, locked_until: null });
        expect(byId.get(b.id)).toMatchObject({ status: 'delivered', external_ref: 'ref1' });
        expect(byId.get(b.id)!.delivered_at).not.toBeNull();
        expect(byId.get(c.id)).toMatchObject({ status: 'dead', last_error: 'bad' });
        expect(byId.get(d.id)!.status).toBe('cancelled');
        const counts = await repos.outbox.countByStatus();
        expect(counts.reduce((s, r) => s + r.n, 0)).toBe(4);
        expect(typeof (await repos.outbox.oldestPendingAt())).toBe('number');
      });

      it('defer gives the attempt back and only touches processing rows', async () => {
        const { repos } = await setup();
        await seedOutbox(repos, 2);
        const [a, b] = await repos.outbox.claimDue({ ...claim, limit: 1 }).then(async (x) => [x[0]!, (await repos.outbox.list({ limit: 10 })).items.find((r) => r.status === 'pending')!] as const);
        expect(a.attempts).toBe(1);
        await repos.outbox.defer([a.id, b.id], { now: T0, nextAttemptAt: T0 + 9000 });
        const rows = new Map((await repos.outbox.list({ limit: 10 })).items.map((r) => [r.id, r]));
        expect(rows.get(a.id)).toMatchObject({ status: 'pending', attempts: 0, next_attempt_at: T0 + 9000, locked_until: null });
        expect(rows.get(b.id)).toMatchObject({ status: 'pending', attempts: 0, next_attempt_at: T0 });
      });

      it('replay follows the state rules', async () => {
        const { repos } = await setup();
        await seedOutbox(repos, 3);
        const [a, b, c] = await repos.outbox.claimDue(claim);
        await repos.outbox.markDead(a!.id, { now: T0, statusCode: 500, error: 'x' });
        await repos.outbox.markDelivered(b!.id, { now: T0, statusCode: 200 });
        expect(await repos.outbox.replay('missing', { now: T0, force: false })).toBe('not_found');
        expect(await repos.outbox.replay(c!.id, { now: T0, force: true })).toBe('invalid_state'); // processing
        expect(await repos.outbox.replay(b!.id, { now: T0, force: false })).toBe('invalid_state');
        expect(await repos.outbox.replay(a!.id, { now: T0 + 1, force: false })).toBe('replayed');
        expect(await repos.outbox.replay(b!.id, { now: T0 + 1, force: true })).toBe('replayed');
        const rows = new Map((await repos.outbox.list({ limit: 10 })).items.map((r) => [r.id, r]));
        expect(rows.get(a!.id)).toMatchObject({ status: 'pending', attempts: 0, replay_count: 1, next_attempt_at: T0 + 1 });
        expect(rows.get(b!.id)!.status).toBe('pending');
      });

      it('replayMany replays dead and cancelled rows by default', async () => {
        const { repos } = await setup();
        await seedOutbox(repos, 3);
        const [a, b] = await repos.outbox.claimDue({ ...claim, limit: 2 });
        await repos.outbox.markDead(a!.id, { now: T0, statusCode: 500, error: 'x' });
        await repos.outbox.markCancelled(b!.id, { now: T0, reason: 'x' });
        expect(await repos.outbox.replayMany({ limit: 100 }, T0 + 1)).toBe(2);
        expect((await repos.outbox.list({ limit: 10, status: 'pending' })).items).toHaveLength(3);
      });

      it('lists with filters and a cursor', async () => {
        const { repos } = await setup();
        await seedOutbox(repos, 5);
        const p1 = await repos.outbox.list({ limit: 2, destination: 'webhook' });
        const p2 = await repos.outbox.list({ limit: 2, destination: 'webhook', cursor: p1.next_cursor });
        const p3 = await repos.outbox.list({ limit: 2, destination: 'webhook', cursor: p2.next_cursor });
        expect(new Set([...p1.items, ...p2.items, ...p3.items].map((r) => r.id)).size).toBe(5);
        expect(p3.next_cursor).toBeNull();
        expect((await repos.outbox.list({ limit: 5, destination: 'airtable_sync' })).items).toHaveLength(0);
      });
    });

    describe('destination state', () => {
      it('creates the row, counts calls and results', async () => {
        const { repos } = await setup();
        const s0 = await repos.destinationState.get('airtable_sync', T0);
        expect(s0).toMatchObject({ period: '2026-11', calls_used: 0, records_synced: 0, paused_until: null });
        const s1 = await repos.destinationState.recordCallStarted('airtable_sync', T0);
        expect(s1.calls_used).toBe(1);
        const s2 = await repos.destinationState.recordCallResult('airtable_sync', { now: T0, got429: true, recordsCreated: 0 });
        expect(s2.consecutive_429).toBe(1);
        const s3 = await repos.destinationState.recordCallResult('airtable_sync', { now: T0, got429: false, recordsCreated: 7 });
        expect(s3).toMatchObject({ consecutive_429: 0, records_synced: 7 });
      });

      it('rolls the month over and clears a monthly_quota pause, keeping records_synced', async () => {
        const { repos } = await setup();
        await repos.destinationState.recordCallStarted('airtable_sync', T0);
        await repos.destinationState.recordCallResult('airtable_sync', { now: T0, got429: true, recordsCreated: 3 });
        const nextMonth = Date.UTC(2026, 11, 1);
        await repos.destinationState.pause('airtable_sync', { now: T0, until: nextMonth, reason: 'monthly_quota' });
        expect((await repos.destinationState.get('airtable_sync', T0)).pause_reason).toBe('monthly_quota');
        const rolled = await repos.destinationState.get('airtable_sync', nextMonth + 1000);
        expect(rolled).toMatchObject({ period: '2026-12', calls_used: 0, consecutive_429: 0, paused_until: null, pause_reason: null, records_synced: 3 });
      });

      it('keeps a non-quota pause across a rollover and resume clears it', async () => {
        const { repos } = await setup();
        await repos.destinationState.get('meta_capi', T0);
        await repos.destinationState.pause('meta_capi', { now: T0, until: T0 + 100 * DAY, reason: 'manual' });
        const later = await repos.destinationState.get('meta_capi', T0 + 40 * DAY);
        expect(later.pause_reason).toBe('manual');
        await repos.destinationState.resume('meta_capi', T0 + 40 * DAY);
        expect(await repos.destinationState.get('meta_capi', T0 + 40 * DAY)).toMatchObject({ paused_until: null, pause_reason: null });
      });
    });

    it('stores and lists logs with filters, and keeps meta as an object', async () => {
      const { repos } = await setup();
      await repos.logs.append({ kind: 'delivery', outcome: 'success', outbox_id: 'o1', meta: { n: 2 }, created_at: T0 });
      await repos.logs.append({ kind: 'cron_run', outcome: 'success', created_at: T0 + 1 });
      const all = await repos.logs.listRecent({ limit: 10 });
      expect(all).toHaveLength(2);
      expect(all[0]!.kind).toBe('cron_run');
      const one = await repos.logs.listRecent({ kind: 'delivery', limit: 10 });
      expect(one[0]!.meta).toEqual({ n: 2 });
      expect(await repos.logs.listRecent({ outbox_id: 'nope', limit: 10 })).toHaveLength(0);
    });
  });
}
