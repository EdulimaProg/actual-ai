import ReviewCategoryService from '../src/transaction/review-category-service';
import InMemoryActualApiService from './test-doubles/in-memory-actual-api-service';
import GivenActualData from './test-doubles/given/given-actual-data';

describe('ReviewCategoryService', () => {
  it('creates the expense review group and category only once', async () => {
    const actualApi = new InMemoryActualApiService();
    actualApi.setCategoryGroups([
      GivenActualData.createCategoryGroup('income-group', 'Income', []),
    ]);
    const service = new ReviewCategoryService(actualApi);

    const firstId = await service.getCategoryIdForAmount(-1000);
    const secondId = await service.getCategoryIdForAmount(-1000);
    const groups = await actualApi.getCategoryGroups();
    const expenseGroup = groups.find((group) => group.name === 'Gastos não Identificados');

    expect(firstId).toBe(secondId);
    expect(expenseGroup?.categories).toEqual([
      expect.objectContaining({ name: 'Não identificado', is_income: false }),
    ]);
  });

  it('creates the income review category in the native income group', async () => {
    const actualApi = new InMemoryActualApiService();
    actualApi.setCategoryGroups([
      {
        id: 'income-group', name: 'Income', is_income: true, categories: [],
      },
    ]);
    const service = new ReviewCategoryService(actualApi);

    await service.getCategoryIdForAmount(1000);

    const [incomeGroup] = await actualApi.getCategoryGroups();
    expect(incomeGroup.categories).toEqual([
      expect.objectContaining({ name: 'Receitas não Identificadas', is_income: true }),
    ]);
  });
});
