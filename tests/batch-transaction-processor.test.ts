import BatchTransactionProcessor from '../src/transaction/batch-transaction-processor';
import TransactionProcessor from '../src/transaction/transaction-processor';
import GivenActualData from './test-doubles/given/given-actual-data';

describe('BatchTransactionProcessor', () => {
  it('delegates a displayed batch to transaction-level batch processing', async () => {
    const processBatch = jest.fn().mockResolvedValue(undefined);
    const processor = {
      processBatch,
      resetStats: jest.fn(),
      getStats: jest.fn().mockReturnValue({}),
    } as unknown as TransactionProcessor;
    const sut = new BatchTransactionProcessor(processor, 20);
    const transaction = GivenActualData.createTransaction('one', -100, 'DROGASIL');

    await sut.process(
      [transaction],
      GivenActualData.createSampleCategoryGroups(),
      GivenActualData.createSamplePayees(),
      GivenActualData.createSampleRules(),
      GivenActualData.createSampleCategories(),
      new Map(),
      new Map(),
    );

    expect(processBatch).toHaveBeenCalledTimes(1);
    expect(processBatch).toHaveBeenCalledWith(
      [transaction],
      expect.any(Array),
      expect.any(Array),
      expect.any(Array),
      expect.any(Array),
      expect.any(Map),
      expect.any(Map),
    );
    expect(processor.resetStats).toHaveBeenCalledTimes(1);
  });
});
