// Test-only entry: re-exports ONLY the default handler. backend/src/index.ts also exports the constant
// RETENTION_CRON, which workerd rejects ("Incorrect type for map entry 'RETENTION_CRON'"). See RESULTS.md D-1.
import worker from '../../backend/src/index';

export default worker;
