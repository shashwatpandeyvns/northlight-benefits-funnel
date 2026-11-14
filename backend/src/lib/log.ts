/**
 * The only logging helper for WP-B code. It accepts a short event name, the request id and an error CODE or
 * error class name. It never takes a request body, answer, contact value or error message, because messages
 * from drivers can echo bound values.
 */
export function logEvent(event: string, requestId: string, detail?: string): void {
  console.error(JSON.stringify({ event, request_id: requestId, detail: detail ?? null }));
}

export function errorName(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}
