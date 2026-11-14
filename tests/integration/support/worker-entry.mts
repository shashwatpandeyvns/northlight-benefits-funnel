// Re-exports only the default handler (workerd rejects extra non-handler exports). Same trick as tests/mocks.
import worker from '../../../backend/src/index';

export default worker;
