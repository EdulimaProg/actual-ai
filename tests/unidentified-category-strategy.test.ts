import UnidentifiedCategoryStrategy from '../src/transaction/processing-strategy/unidentified-category-strategy';
import TagService from '../src/transaction/tag-service';
import InMemoryActualApiService from './test-doubles/in-memory-actual-api-service';
import GivenActualData from './test-doubles/given/given-actual-data';
import ReviewCategoryService from '../src/transaction/review-category-service';

describe('UnidentifiedCategoryStrategy', () => {
  it('assigns the review expense category and miss tag for a valid unidentified reply', async () => {
    const actualApi = new InMemoryActualApiService();
    actualApi.setCategoryGroups([
      {
        id: 'income', name: 'Income', is_income: true, categories: [],
      },
    ]);
    const transaction = GivenActualData.createTransaction('transaction-1', -1000, 'Unknown Store');
    actualApi.setTransactions([transaction]);
    const strategy = new UnidentifiedCategoryStrategy(
      actualApi,
      new ReviewCategoryService(actualApi),
      new TagService('#actual-ai-miss', '#actual-ai'),
    );

    await strategy.process(transaction);

    const [updatedTransaction] = await actualApi.getTransactions();
    expect(typeof updatedTransaction.category).toBe('string');
    expect(updatedTransaction.notes).toBe('#actual-ai-miss');
  });
});
