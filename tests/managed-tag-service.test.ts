import ManagedTagService from '../src/transaction/managed-tag-service';
import InMemoryActualApiService from './test-doubles/in-memory-actual-api-service';

describe('ManagedTagService', () => {
  it('creates the managed Actual tags only when missing', async () => {
    const actualApi = new InMemoryActualApiService();
    const service = new ManagedTagService(actualApi);

    await service.ensureActualAiTags();
    await service.ensureActualAiTags();

    expect(await actualApi.getTags()).toEqual([
      expect.objectContaining({ tag: 'actual-ai' }),
      expect.objectContaining({ tag: 'actual-ai-miss' }),
    ]);
  });

  it('does not create managed tags in dry run mode', async () => {
    const actualApi = new InMemoryActualApiService(true);
    const service = new ManagedTagService(actualApi);

    await service.ensureActualAiTags();

    expect(await actualApi.getTags()).toEqual([]);
  });
});
