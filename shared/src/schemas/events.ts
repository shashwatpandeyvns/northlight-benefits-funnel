import { z } from 'zod';
import { FUNNEL_ID, FUNNEL_VERSION, VARIANT_KEYS } from '../flow/content';
import { QUESTION_IDS } from '../flow/types';

/**
 * Request body of POST /api/events: first-party funnel analytics.
 * No answer values and no contact data: only which step was seen or completed.
 * `FUNNEL_EVENT_NAMES` must match the CHECK constraint on `funnel_events.name`.
 */

export const FUNNEL_EVENT_NAMES = [
  'funnel_view',
  'step_view',
  'step_complete',
  'email_view',
  'contact_view',
  'submit_attempt',
  'submit_success',
  'submit_error',
  'result_view',
] as const;

export type FunnelEventName = (typeof FUNNEL_EVENT_NAMES)[number];

/** Non-question screens, in addition to the 22 question ids. */
export const SCREEN_KEYS = ['start', 'email', 'contact', 'result'] as const;
export const STEP_KEYS = [...SCREEN_KEYS, ...QUESTION_IDS] as const;
export type StepKey = (typeof STEP_KEYS)[number];

export const MAX_EVENTS_PER_BATCH = 20;

export const funnelEventSchema = z.strictObject({
  name: z.enum(FUNNEL_EVENT_NAMES),
  step_key: z.enum(STEP_KEYS).optional(),
  step_index: z.number().int().min(0).max(40).optional(),
  at: z.iso.datetime(),
});

export const funnelEventsBatchSchema = z.strictObject({
  session_id: z.uuid(),
  funnel_id: z.literal(FUNNEL_ID),
  funnel_version: z.literal(FUNNEL_VERSION),
  variant: z.string().refine((v) => VARIANT_KEYS.includes(v), { message: 'Unknown headline variant' }),
  events: z.array(funnelEventSchema).min(1).max(MAX_EVENTS_PER_BATCH),
});

export type FunnelEvent = z.infer<typeof funnelEventSchema>;
export type FunnelEventsBatch = z.infer<typeof funnelEventsBatchSchema>;
