import type { PublicConfigResponse } from '@funnel/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { isTrue } from '../lib/settings';

/** GET /api/config per docs/API_SPEC.md. Public flags only, never secrets. Mounted at /api/config by app.ts. */
export const configRoutes = new Hono<AppEnv>();

configRoutes.get('/', (c) => {
  const pixelId = c.env.META_PIXEL_ID?.trim() ?? '';
  const metaEnabled = isTrue(c.env.META_ENABLED) && pixelId !== '';
  const siteKey = c.env.TURNSTILE_SITE_KEY?.trim() ?? '';
  const body: PublicConfigResponse = {
    ok: true,
    meta: { enabled: metaEnabled, pixel_id: metaEnabled ? pixelId : null },
    turnstile_site_key: siteKey !== '' ? siteKey : null,
  };
  const res = c.json(body, 200);
  res.headers.set('Cache-Control', 'no-store');
  return res;
});
