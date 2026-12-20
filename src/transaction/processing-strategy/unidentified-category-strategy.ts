import type { TransactionEntity } from '@actual-app/core/src/types/models';
import type { ActualApiServiceI, ProcessingStrategyI, UnifiedResponse } from '../../types';
import ReviewCategoryService from '../review-category-service';
import TagService from '../tag-service';

class UnidentifiedCategoryStrategy implements ProcessingStrategyI {
  private readonly actualApiService: ActualApiServiceI;

  private readonly reviewCategoryService: ReviewCategoryService;

  private readonly tagService: TagService;

  constructor(
    actualApiService: ActualApiServiceI,
    reviewCategoryService: ReviewCategoryService,
    tagService: TagService,
  ) {
    this.actualApiService = actualApiService;
    this.reviewCategoryService = reviewCategoryService;
    this.tagService = tagService;
  }

  public isSatisfiedBy(response: UnifiedResponse): boolean {
    return response.type === 'unidentified';
  }

  public async process(transaction: TransactionEntity): Promise<void> {
    const categoryId = await this.reviewCategoryService.getCategoryIdForAmount(transaction.amount);
    await this.actualApiService.updateTransactionNotesAndCategory(
      transaction.id,
      this.tagService.addNotGuessedTag(transaction.notes ?? ''),
      categoryId,
    );
  }
}

export default UnidentifiedCategoryStrategy;
