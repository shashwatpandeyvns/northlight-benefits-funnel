import type { Repositories } from '../types';
import { createLeadReadRepository, createLeadRepository } from './leads';
import { createOutboxRepository } from './outbox';
import { createDestinationStateRepository, createFunnelEventRepository, createLogRepository } from './state';

export function createD1Repositories(db: D1Database): Repositories {
  return {
    leads: createLeadRepository(db),
    leadReads: createLeadReadRepository(db),
    outbox: createOutboxRepository(db),
    destinationState: createDestinationStateRepository(db),
    logs: createLogRepository(db),
    funnelEvents: createFunnelEventRepository(db),
  };
}
