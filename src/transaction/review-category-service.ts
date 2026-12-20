import type { APICategoryGroupEntity } from '../types';
import type { ActualApiServiceI } from '../types';

export const REVIEW_EXPENSE_GROUP_NAME = 'Gastos não Identificados';
export const REVIEW_EXPENSE_CATEGORY_NAME = 'Não identificado';
export const REVIEW_INCOME_CATEGORY_NAME = 'Receitas não Identificadas';

export function getReviewCategoryIds(groups: APICategoryGroupEntity[]): string[] {
  return groups.flatMap((group) => group.categories?.filter((category) => (
    (group.name === REVIEW_EXPENSE_GROUP_NAME && category.name === REVIEW_EXPENSE_CATEGORY_NAME)
    || (group.is_income === true && category.name === REVIEW_INCOME_CATEGORY_NAME)
  )).map((category) => category.id) ?? []);
}

class ReviewCategoryService {
  private readonly actualApiService: ActualApiServiceI;

  constructor(actualApiService: ActualApiServiceI) {
    this.actualApiService = actualApiService;
  }

  public async getCategoryIdForAmount(amount: number): Promise<string> {
    return amount > 0 ? this.getIncomeCategoryId() : this.getExpenseCategoryId();
  }

  private async getExpenseCategoryId(): Promise<string> {
    const groups = await this.actualApiService.getCategoryGroups();
    let group = groups.find((candidate) => candidate.name === REVIEW_EXPENSE_GROUP_NAME);
    if (!group) {
      const groupId = await this.actualApiService.createCategoryGroup(REVIEW_EXPENSE_GROUP_NAME);
      group = { id: groupId, name: REVIEW_EXPENSE_GROUP_NAME, is_income: false, categories: [] };
    }
    return this.getOrCreateCategory(group, REVIEW_EXPENSE_CATEGORY_NAME, false);
  }

  private async getIncomeCategoryId(): Promise<string> {
    const groups = await this.actualApiService.getCategoryGroups();
    const incomeGroup = groups.find((group) => group.is_income === true);
    if (!incomeGroup) {
      throw new Error('Actual Budget income category group was not found');
    }
    return this.getOrCreateCategory(incomeGroup, REVIEW_INCOME_CATEGORY_NAME, true);
  }

  private async getOrCreateCategory(
    group: APICategoryGroupEntity,
    name: string,
    isIncome: boolean,
  ): Promise<string> {
    const existing = group.categories?.find((category) => category.name === name);
    if (existing) {
      return existing.id;
    }
    return this.actualApiService.createCategory(name, group.id, isIncome);
  }
}

export default ReviewCategoryService;
