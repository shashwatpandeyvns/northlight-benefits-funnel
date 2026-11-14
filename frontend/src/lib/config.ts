/** Timing knobs. Mutable only so tests can shorten them. */
export const uiConfig = {
  /** Delay between selecting an option and moving on (WP-A item 2). */
  autoAdvanceMs: 260,
  /** Length of the short "checking your answers" sequence on the result screen (docs/UI_DESIGN.md). */
  resultDelayMs: 3600,
  /** Backoff before each retry of POST /api/leads (3 retries). */
  retryDelaysMs: [500, 1500, 3500] as number[],
  /** Events are flushed after this long or when the batch is full. */
  eventFlushMs: 2000,
};
