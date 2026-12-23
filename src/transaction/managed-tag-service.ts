import type { ActualApiServiceI, ActualTag } from '../types';

const MANAGED_TAGS: Omit<ActualTag, 'id'>[] = [
  {
    tag: 'actual-ai',
    color: '#2563eb',
    description: 'Transaction processed by Actual AI.',
  },
  {
    tag: 'actual-ai-miss',
    color: '#dc2626',
    description: 'Transaction requiring manual review by Actual AI.',
  },
];

class ManagedTagService {
  private readonly actualApiService: ActualApiServiceI;

  constructor(actualApiService: ActualApiServiceI) {
    this.actualApiService = actualApiService;
  }

  public async ensureActualAiTags(): Promise<void> {
    const tags = await this.actualApiService.getTags();
    await Promise.all(MANAGED_TAGS.filter((tag) => !tags.some((existing) => (
      existing.tag === tag.tag
    ))).map((tag) => this.actualApiService.createTag(tag)));
  }
}

export default ManagedTagService;
