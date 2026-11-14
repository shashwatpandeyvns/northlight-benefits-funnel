import { createFakeRepositories } from '../../src/db/fake';
import { repositorySuite } from './repository.suite';

repositorySuite('in-memory fake', async () => {
  const repos = createFakeRepositories();
  return { repos, counts: async () => ({ ...repos.counts() }) };
});
