import { createD1Repositories } from './d1';
import type { Repositories } from './types';

/**
 * Returns the D1-backed implementation of every repository in ./types (implementation: ./d1).
 * Signature is part of the frozen contract: do not change it.
 */
export function createRepositories(db: D1Database): Repositories {
  return createD1Repositories(db);
}
