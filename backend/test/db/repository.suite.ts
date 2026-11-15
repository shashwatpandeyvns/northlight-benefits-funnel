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
      const claimed = await repos.outbox.claimDue({ now: T0, limit: 10, leaseMs: 60_000, destinations: ['webhook'] });
      expect(claimed).toHaveLength(4);
      const claimOf = (r: OutboxRow | undefined) => claimed.find((x) => x.id === r!.id)!;
      await repos.outbox.markDelivered(oldDelivered!.id, { now: T0 - 15 * DAY, statusCode: 200, externalRef: null, claim: claimOf(oldDelivered) });
      await repos.outbox.markDelivered(newDelivered!.id, { now: T0, statusCode: 200, externalRef: null, claim: claimOf(newDelivered) });
      await repos.outbox.markDead(dead!.id, { now: T0 - 15 * DAY, statusCode: 400, error: 'x', claim: claimOf(dead) });
      await repos.outbox.markRetry(pending!.id, { now: T0 - 15 * DAY, nextAttemptAt: T0, statusCode: 500, error: 'x', claim: claimOf(pending) });
      expect(await repos.leadReads.pruneLogsAndEvents({ olderThan: T0 - DAY, dryRun: true })).toMatchObject({ outbox: 1 });
      expect((await repos.outbox.list({ limit: 10 })).items).toHaveLength(4);
      expect(await repos.leadReads.pruneLogsAndEvents({ olderThan: T0 - DAY, dryRun: false })).toMatchObject({ outbox: 1 });
      const left = (await repos.outbox.list({ limit: 10 })).items.map((r) => r.id).sort();
      expect(left).toEqual([newDelivered!.id, dead!.id, pending!.id].sort());
    });

    it('never prunes airtable_sync rows (erasure needs their record id) while the lead exists', async () => {
      const { repos } = await setup();
      const b = makeBundle({ created_at: T0 - 60 * DAY }, ['airtable_sync', 'webhook']);
      await repos.leads.insertLeadBundle(b);
      const claimed = await repos.outbox.claimDue({ now: T0, limit: 10, leaseMs: 60_000, destinations: ['airtable_sync', 'webhook'] });
      expect(claimed).toHaveLength(2);
      for (const r of claimed) {
        const ref = r.destination === 'airtable_sync' ? 'recOLD0001' : null;
        expect(await repos.outbox.markDelivered(r.id, { now: T0 - 59 * DAY, statusCode: 200, externalRef: ref, claim: r })).toBe(true);
      }
      expect(await repos.leadReads.pruneLogsAndEvents({ olderThan: T0 - DAY, dryRun: true })).toMatchObject({ outbox: 1 });
      expect(await repos.leadReads.pruneLogsAndEvents({ olderThan: T0 - DAY, dryRun: false })).toMatchObject({ outbox: 1 });
      // retention anonymizes the lead; the sync row and its record id stay
      await repos.leadReads.purgeExpired({ now: T0 + 100 * DAY, dryRun: false, limit: 10 });
      const left = (await repos.outbox.list({ limit: 10 })).items;
      expect(left).toHaveLength(1);
      expect(left[0]).toMatchObject({ destination: 'airtable_sync', external_ref: 'recOLD0001' });
      // deleting the lead removes it
      await repos.leadReads.deleteLead(b.lead.id);
      expect((await repos.outbox.list({ limit: 10 })).items).toHaveLength(0);
    });

    it('listExpired returns expired leads with their airtable_sync rows, in keyset order', async () => {
      const { repos } = await setup();
      const a = makeBundle({ purge_after: T0 - 2 }, ['airtable_sync', 'webhook']);
      const b = makeBundle({ purge_after: T0 - 1 }, ['webhook']);
      const fresh = makeBundle({ purge_after: T0 + DAY }, ['airtable_sync']);
      for (const x of [a, b, fresh]) await repos.leads.insertLeadBundle(x);
      const [sync] = await repos.outbox.claimDue({ now: T0, limit: 10, leaseMs: 60_000, destinations: ['airtable_sync'], leadId: a.lead.id });
      await repos.outbox.markDelivered(sync!.id, { now: T0, statusCode: 200, externalRef: 'recA', claim: sync! });
      const all = await repos.leadReads.listExpired({ now: T0, limit: 10 });
      expect(all.map((l) => l.id)).toEqual([a.lead.id, b.lead.id]);
      expect(all[0]!.airtable).toEqual([{ id: sync!.id, status: 'delivered', external_ref: 'recA' }]);
      expect(all[1]!.airtable).toEqual([]);
      const next = await repos.leadReads.listExpired({ now: T0, limit: 10, after: { purge_after: all[0]!.purge_after, id: all[0]!.id } });
      expect(next.map((l) => l.id)).toEqual([b.lead.id]);
    });

    it('purgeExpired with leadIds anonymizes only those leads and removes their airtable_sync rows', async () => {
      const { repos } = await setup();
      const a = makeBundle({ purge_after: T0 - 2 }, ['airtable_sync', 'webhook']);
      const b = makeBundle({ purge_after: T0 - 1 }, ['airtable_sync']);
      const fresh = makeBundle({ purge_after: T0 + DAY }, ['airtable_sync']);
      for (const x of [a, b, fresh]) await repos.leads.insertLeadBundle(x);
      expect(await repos.leadReads.purgeExpired({ now: T0, dryRun: false, limit: 10, leadIds: [a.lead.id, fresh.lead.id] })).toEqual({ leads: 1 });
      expect((await repos.leadReads.getLeadDetail(a.lead.id))!.lead.email).toBeNull();
      expect((await repos.leadReads.getLeadDetail(b.lead.id))!.lead.email).not.toBeNull();
      expect((await repos.leadReads.getLeadDetail(fresh.lead.id))!.lead.email).not.toBeNull();
      const left = (await repos.outbox.list({ limit: 10 })).items.map((r) => `${r.lead_id}:${r.destination}`).sort();
      expect(left).toEqual([`${a.lead.id}:webhook`, `${b.lead.id}:airtable_sync`, `${fresh.lead.id}:airtable_sync`].sort());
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
        expect(await repos.outbox.markRetry(a.id, { now: T0, nextAttemptAt: T0 + 5000, statusCode: 500, error: 'boom', claim: a })).toBe(true);
        expect(await repos.outbox.markDelivered(b.id, { now: T0, statusCode: 200, externalRef: 'ref1', claim: b })).toBe(true);
        expect(await repos.outbox.markDead(c.id, { now: T0, statusCode: 400, error: 'bad', claim: c })).toBe(true);
        expect(await repos.outbox.markCancelled(d.id, { now: T0, reason: 'disabled', claim: d })).toBe(true);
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

      it('a stale writer (lease expired, row re-claimed) cannot overwrite the newer state', async () => {
        const { repos } = await setup();
        await seedOutbox(repos, 1);
        const [stale] = await repos.outbox.claimDue(claim);
        // first run is slow: its lease expires and a second run re-claims and delivers the row
        const [fresh] = await repos.outbox.claimDue({ ...claim, now: T0 + 60_001 });
        expect(fresh!.attempts).toBe(2);
        expect(await repos.outbox.markDelivered(fresh!.id, { now: T0 + 61_000, statusCode: 200, externalRef: 'recNEW', claim: fresh! })).toBe(true);
        // the first run's late writes all change nothing
        const old = { now: T0 + 62_000, claim: stale! };
        expect(await repos.outbox.markRetry(stale!.id, { ...old, nextAttemptAt: T0 + 90_000, statusCode: 500, error: 'late' })).toBe(false);
        expect(await repos.outbox.markDead(stale!.id, { ...old, statusCode: 400, error: 'late' })).toBe(false);
        expect(await repos.outbox.markCancelled(stale!.id, { ...old, reason: 'late' })).toBe(false);
        expect(await repos.outbox.markDelivered(stale!.id, { ...old, statusCode: 202, externalRef: 'recSTALE' })).toBe(false);
        const row = (await repos.outbox.list({ limit: 10 })).items[0]!;
        expect(row).toMatchObject({ status: 'delivered', external_ref: 'recNEW', last_status_code: 200, last_error: null, attempts: 2 });
        // and a re-claimed row still processing is not touched by the old claim either
        await seedOutbox(repos, 1);
        const [s2] = await repos.outbox.claimDue({ ...claim, now: T0 + 200_000 });
        const [f2] = await repos.outbox.claimDue({ ...claim, now: T0 + 260_001 });
        expect(await repos.outbox.markDead(s2!.id, { now: T0 + 260_002, statusCode: 400, error: 'late', claim: s2! })).toBe(false);
        expect((await repos.outbox.list({ limit: 10 })).items.find((r) => r.id === f2!.id)!.status).toBe('processing');
      });

      it('defer gives the attempt back and only touches processing rows', async () => {
        const { repos } = await setup();
        await seedOutbox(repos, 2);
        const [a, b] = await repos.outbox.claimDue({ ...claim, limit: 1 }).then(async (x) => [x[0]!, (await repos.outbox.list({ limit: 10 })).items.find((r) => r.status === 'pending')!] as const);
        expect(a.attempts).toBe(1);
        expect(await repos.outbox.defer([a, b], { now: T0, nextAttemptAt: T0 + 9000 })).toBe(1);
        const rows = new Map((await repos.outbox.list({ limit: 10 })).items.map((r) => [r.id, r]));
        expect(rows.get(a.id)).toMatchObject({ status: 'pending', attempts: 0, next_attempt_at: T0 + 9000, locked_until: null });
        expect(rows.get(b.id)).toMatchObject({ status: 'pending', attempts: 0, next_attempt_at: T0 });
      });

      it('a stale defer (lease expired, row re-claimed) cannot reset the re-claimed row', async () => {
        const { repos } = await setup();
        await seedOutbox(repos, 1);
        const [stale] = await repos.outbox.claimDue(claim);
        const [fresh] = await repos.outbox.claimDue({ ...claim, now: T0 + 60_001 });
        expect(fresh!.attempts).toBe(2);
        // the first run got a 429 late and tries to hand its rows back
        expect(await repos.outbox.defer([stale!], { now: T0 + 60_500, nextAttemptAt: T0 + 120_000 })).toBe(0);
        let row = (await repos.outbox.list({ limit: 10 })).items[0]!;
        expect(row).toMatchObject({ status: 'processing', attempts: 2, locked_until: fresh!.locked_until });
        // the run that holds the claim can still defer it
        expect(await repos.outbox.defer([fresh!], { now: T0 + 61_000, nextAttemptAt: T0 + 120_000 })).toBe(1);
        row = (await repos.outbox.list({ limit: 10 })).items[0]!;
        expect(row).toMatchObject({ status: 'pending', attempts: 1, next_attempt_at: T0 + 120_000, locked_until: null });
        // and once it is pending the stale claim still changes nothing
        expect(await repos.outbox.defer([stale!], { now: T0 + 62_000, nextAttemptAt: T0 + 999_000 })).toBe(0);
        expect((await repos.outbox.list({ limit: 10 })).items[0]).toMatchObject({ attempts: 1, next_attempt_at: T0 + 120_000 });
      });

      it('replay follows the state rules', async () => {
        const { repos } = await setup();
        await seedOutbox(repos, 3);
        const [a, b, c] = await repos.outbox.claimDue(claim);
        await repos.outbox.markDead(a!.id, { now: T0, statusCode: 500, error: 'x', claim: a! });
        await repos.outbox.markDelivered(b!.id, { now: T0, statusCode: 200, claim: b! });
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
        await repos.outbox.markDead(a!.id, { now: T0, statusCode: 500, error: 'x', claim: a! });
        await repos.outbox.markCancelled(b!.id, { now: T0, reason: 'x', claim: b! });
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

      it('resume makes rows deferred by a pause due again (defect D-2)', async () => {
        const { repos } = await setup();
        await repos.leads.insertLeadBundle(makeBundle({}, ['airtable_sync']));
        const sync = { now: T0, limit: 10, leaseMs: 60_000, destinations: ['airtable_sync'] as const };
        const [row] = await repos.outbox.claimDue(sync);
        const nextMonth = Date.UTC(2026, 11, 1);
        await repos.destinationState.pause('airtable_sync', { now: T0, until: nextMonth, reason: 'monthly_quota' });
        expect(await repos.outbox.defer([row!], { now: T0, nextAttemptAt: nextMonth })).toBe(1);
        expect(await repos.outbox.claimDue({ ...sync, now: T0 + 1000 })).toHaveLength(0);
        await repos.destinationState.resume('airtable_sync', T0 + 2000);
        expect(await repos.outbox.claimDue({ ...sync, now: T0 + 2000 })).toHaveLength(1);
      });

      it('recordsDeleted decrements records_synced and never goes below 0', async () => {
        const { repos } = await setup();
        await repos.destinationState.recordCallResult('airtable_sync', { now: T0, got429: false, recordsCreated: 2 });
        const s1 = await repos.destinationState.recordCallResult('airtable_sync', { now: T0, got429: false, recordsCreated: 0, recordsDeleted: 1 });
        expect(s1.records_synced).toBe(1);
        const s2 = await repos.destinationState.recordCallResult('airtable_sync', { now: T0, got429: false, recordsCreated: 0, recordsDeleted: 5 });
        expect(s2.records_synced).toBe(0);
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

      it('clears a timed pause once it has elapsed, keeps an open-ended one', async () => {
        const { repos } = await setup();
        await repos.destinationState.pause('airtable_sync', { now: T0, until: T0 + 60_000, reason: 'rate_limit' });
        expect(await repos.destinationState.get('airtable_sync', T0 + 59_999)).toMatchObject({ pause_reason: 'rate_limit', paused_until: T0 + 60_000 });
        expect(await repos.destinationState.get('airtable_sync', T0 + 60_000)).toMatchObject({ pause_reason: null, paused_until: null });
        await repos.destinationState.pause('airtable_sync', { now: T0, until: null, reason: 'record_cap' });
        expect((await repos.destinationState.get('airtable_sync', T0 + 100 * DAY)).pause_reason).toBe('record_cap');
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
