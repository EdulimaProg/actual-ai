import BatchPromptGenerator from '../src/batch-prompt-generator';
import TransactionProcessor from '../src/transaction/transaction-processor';
import TagService from '../src/transaction/tag-service';
import {
  ActualApiServiceI, LlmServiceI, ProcessingStrategyI, PromptGeneratorI, UnifiedResponse,
} from '../src/types';
import GivenActualData from './test-doubles/given/given-actual-data';

describe('TransactionProcessor batch classification', () => {
  it('uses one LLM request for multiple unresolved transactions', async () => {
    const askBatch = jest.fn().mockResolvedValue(new Map<string, UnifiedResponse>([
      ['one', { type: 'existing', categoryId: GivenActualData.CATEGORY_GROCERIES }],
      ['two', { type: 'existing', categoryId: GivenActualData.CATEGORY_TRAVEL }],
    ]));
    const llmService: LlmServiceI = {
      ask: jest.fn(),
      askBatch,
    };
    const strategy: ProcessingStrategyI = {
      isSatisfiedBy: (response) => response.type === 'existing',
      process: jest.fn().mockResolvedValue(undefined),
    };
    const actualApiService = {} as ActualApiServiceI;
    const promptGenerator = { generate: jest.fn() } as PromptGeneratorI;
    const sut = new TransactionProcessor(
      actualApiService,
      llmService,
      promptGenerator,
      new TagService('#actual-ai-miss', '#actual-ai'),
      [strategy],
      undefined,
      undefined,
      new BatchPromptGenerator(),
      3,
    );
    const transactions = [
      GivenActualData.createTransaction('one', -100, 'DROGASIL'),
      GivenActualData.createTransaction('two', -200, 'PAGUE MENOS'),
    ];

    await sut.processBatch(
      transactions,
      GivenActualData.createSampleCategoryGroups(),
      GivenActualData.createSamplePayees(),
      GivenActualData.createSampleRules(),
      GivenActualData.createSampleCategories(),
      new Map(),
      new Map(),
    );

    expect(askBatch).toHaveBeenCalledTimes(1);
    expect(llmService.ask).not.toHaveBeenCalled();
    expect(strategy.process).toHaveBeenCalledTimes(2);
    expect(sut.getStats()).toMatchObject({
      aiBatchRequests: 1,
      aiBatchTransactions: 2,
      aiIndividualRequests: 0,
    });
  });

  it('reduces an oversized LLM batch before sending it to the provider', async () => {
    const askBatch = jest.fn().mockResolvedValue(new Map<string, UnifiedResponse>([
      ['one', { type: 'existing', categoryId: GivenActualData.CATEGORY_GROCERIES }],
      ['two', { type: 'existing', categoryId: GivenActualData.CATEGORY_TRAVEL }],
    ]));
    const llmService: LlmServiceI = {
      ask: jest.fn().mockResolvedValue({ type: 'existing', categoryId: GivenActualData.CATEGORY_GROCERIES }),
      askBatch,
    };
    const strategy: ProcessingStrategyI = {
      isSatisfiedBy: (response) => response.type === 'existing',
      process: jest.fn().mockResolvedValue(undefined),
    };
    const batchPromptGenerator = {
      generate: jest.fn((_, transactions: unknown[]) => (
        transactions.length === 3 ? 'x'.repeat(4_000) : 'x'.repeat(1_000)
      )),
      estimateTokens: jest.fn((prompt: string, responseCount: number) => (
        Math.ceil(prompt.length / 4) + (responseCount * 256)
      )),
    } as unknown as BatchPromptGenerator;
    const sut = new TransactionProcessor(
      {} as ActualApiServiceI,
      llmService,
      { generate: jest.fn() } as PromptGeneratorI,
      new TagService('#actual-ai-miss', '#actual-ai'),
      [strategy],
      undefined,
      undefined,
      batchPromptGenerator,
      3,
      1_000,
    );
    const transactions = [
      GivenActualData.createTransaction('one', -100, 'DROGASIL'),
      GivenActualData.createTransaction('two', -200, 'PAGUE MENOS'),
      GivenActualData.createTransaction('three', -300, 'MERCADINHO'),
    ];

    await sut.processBatch(
      transactions,
      GivenActualData.createSampleCategoryGroups(),
      GivenActualData.createSamplePayees(),
      GivenActualData.createSampleRules(),
      GivenActualData.createSampleCategories(),
      new Map(),
      new Map(),
    );

    expect(askBatch).toHaveBeenCalledTimes(1);
    expect(askBatch).toHaveBeenCalledWith('x'.repeat(1_000), new Set(['one', 'two']));
    expect(llmService.ask).toHaveBeenCalledTimes(1);
    expect(sut.getStats()).toMatchObject({
      aiBatchRequests: 1,
      aiBatchTransactions: 2,
      aiIndividualRequests: 1,
    });
  });
});
