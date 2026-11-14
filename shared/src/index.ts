/**
 * @funnel/shared - the interface contract between frontend and backend.
 * FROZEN at contract v1 (docs/IMPLEMENTATION_WAVES.md). Implementation agents
 * import from here and do not edit this package; change requests go to the lead.
 */
export const CONTRACT_VERSION = 1 as const;

export * from './flow/types';
export * from './flow/questions';
export * from './flow/engine';
export * from './flow/content';
export * from './validation/phone';
export * from './validation/email';
export * from './validation/name';
export * from './schemas/lead';
export * from './schemas/events';
export * from './api';
export * from './integrations/destinations';
