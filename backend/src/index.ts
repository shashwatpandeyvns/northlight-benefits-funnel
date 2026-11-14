import { createApp } from './app';
import type { Env } from './env';
import { runRetention } from './jobs/retention';
import { processOutbox } from './outbox';

const app = createApp();

/** Must match the second entry of `crons` in wrangler.toml. */
const RETENTION_CRON = '17 3 * * *';

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (controller.cron === RETENTION_CRON) {
      ctx.waitUntil(runRetention(env, { dryRun: false, trigger: 'cron' }));
      return;
    }
    ctx.waitUntil(processOutbox(env, { trigger: 'cron' }));
  },
} satisfies ExportedHandler<Env>;
