import { funnelEventsBatchSchema } from '@funnel/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { createRepositories } from '../db';
import type { NewFunnelEvent, Repositories } from '../db/types';
import type { Env } from '../env';
import { errorResponse, readJsonBody, zodIssuesToFields } from '../lib/http';
import { errorName, logEvent } from '../lib/log';
import { checkEventsRateLimit } from '../lib/ratelimit';
import { funnelEventsEnabled } from '../lib/settings';

export interface EventsRouteDeps {
  repos?: (env: Env) => Repositories;
  now?: () => number;
}

/** POST /api/events per docs/API_SPEC.md. Best effort first-party analytics. Mounted at /api/events by app.ts. */
export function createEventsRoutes(deps: EventsRouteDeps = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const getRepos = deps.repos ?? ((env: Env) => createRepositories(env.DB));
  const now = deps.now ?? Date.now;

  app.post('/', async (c) => {
    const requestId = c.get('requestId');
    try {
      const limited = checkEventsRateLimit(c, now());
      if (limited) return limited;
      const bodyResult = await readJsonBody(c);
      if (!bodyResult.ok) return bodyResult.response;

      const parsed = funnelEventsBatchSchema.safeParse(bodyResult.value);
      if (!parsed.success) {
        return errorResponse(c, 'VALIDATION_FAILED', 'Some fields are invalid', zodIssuesToFields(parsed.error.issues));
      }

      if (funnelEventsEnabled(c.env)) {
        const batch = parsed.data;
        const createdAt = now();
        const rows: NewFunnelEvent[] = batch.events.map((e) => ({
          session_id: batch.session_id,
          funnel_id: batch.funnel_id,
          funnel_version: batch.funnel_version,
          variant: batch.variant,
          name: e.name,
          step_key: e.step_key ?? null,
          step_index: e.step_index ?? null,
          occurred_at: Date.parse(e.at),
          created_at: createdAt,
        }));
        try {
          await getRepos(c.env).funnelEvents.insertMany(rows);
        } catch (err) {
          logEvent('events_insert_failed', requestId, errorName(err));
          return errorResponse(c, 'STORAGE_UNAVAILABLE', 'Could not store events');
        }
      }

      const res = c.json({ ok: true }, 202);
      res.headers.set('Cache-Control', 'no-store');
      return res;
    } catch (err) {
      logEvent('events_unhandled_error', requestId, errorName(err));
      return errorResponse(c, 'INTERNAL', 'Unexpected error');
    }
  });

  return app;
}

export const eventsRoutes = createEventsRoutes();
