/** HTTP contract types shared by frontend and backend. See docs/API_SPEC.md. */

export const API_ROUTES = {
  health: '/api/health',
  leads: '/api/leads',
  events: '/api/events',
  config: '/api/config',
} as const;

export const IDEMPOTENCY_HEADER = 'Idempotency-Key' as const;
export const REQUEST_ID_HEADER = 'X-Request-Id' as const;

export const ERROR_CODES = {
  INVALID_JSON: 400,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  UNAUTHORIZED: 401,
  BOT_CHECK_FAILED: 403,
  NOT_FOUND: 404,
  IDEMPOTENCY_CONFLICT: 409,
  INVALID_STATE: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  VALIDATION_FAILED: 422,
  CONSENT_REQUIRED: 422,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  UPSTREAM_FAILED: 502,
  STORAGE_UNAVAILABLE: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

/** Codes for which the client should retry the same request with the same Idempotency-Key. */
export const RETRYABLE_ERROR_CODES: readonly ErrorCode[] = ['INTERNAL', 'STORAGE_UNAVAILABLE', 'RATE_LIMITED'];

export interface ApiErrorResponse {
  readonly ok: false;
  readonly error: {
    readonly code: ErrorCode;
    readonly message: string;
    /** Field path -> message, e.g. { "contact.phone": "Enter a valid phone number" }. */
    readonly fields?: Record<string, string>;
  };
  readonly request_id: string;
}

/** Identical for a new lead, an idempotent replay and a duplicate contact (DECISIONS D-008). */
export interface LeadAcceptedResponse {
  readonly ok: true;
  readonly result: 'accepted';
  readonly event_id: string;
  readonly request_id: string;
}

export interface HealthResponse {
  readonly ok: true;
  readonly version: string;
  readonly time: string;
}

/** GET /api/config: public runtime flags for the SPA. Never contains secrets. */
export interface PublicConfigResponse {
  readonly ok: true;
  readonly meta: {
    /** False unless META_ENABLED=true and a Pixel ID is configured. Ships false. */
    readonly enabled: boolean;
    readonly pixel_id: string | null;
  };
  readonly turnstile_site_key: string | null;
}

export const MAX_PUBLIC_BODY_BYTES = 16 * 1024;
