import type { APICategoryGroupEntity } from '../types';
import type { ActualApiServiceI } from '../types';

const EXPENSE_GROUP_NAME = 'Gastos não Identificados';
const EXPENSE_CATEGORY_NAME = 'Não identificado';
const INCOME_CATEGORY_NAME = 'Receitas não Identificadas';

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
    let group = groups.find((candidate) => candidate.name === EXPENSE_GROUP_NAME);
    if (!group) {
      const groupId = await this.actualApiService.createCategoryGroup(EXPENSE_GROUP_NAME);
      group = { id: groupId, name: EXPENSE_GROUP_NAME, is_income: false, categories: [] };
    }
    return this.getOrCreateCategory(group, EXPENSE_CATEGORY_NAME, false);
  }

  private async getIncomeCategoryId(): Promise<string> {
    const groups = await this.actualApiService.getCategoryGroups();
    const incomeGroup = groups.find((group) => group.is_income === true);
    if (!incomeGroup) {
      throw new Error('Actual Budget income category group was not found');
    }
    return this.getOrCreateCategory(incomeGroup, INCOME_CATEGORY_NAME, true);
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
