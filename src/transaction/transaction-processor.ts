import {
  RuleEntity,
  TransactionEntity,
} from '@actual-app/core/src/types/models';
import { APIPayeeEntity } from '@actual-app/core/src/server/api-models';
import {
  ActualApiServiceI, APICategoryEntity, APICategoryGroupEntity,
  LlmServiceI, ProcessingStrategyI,
  PromptGeneratorI, UnifiedResponse,
} from '../types';
import { isFeatureEnabled } from '../config';
import { transformRulesToDescriptions } from '../utils/rule-utils';
import TagService from './tag-service';
import MerchantResearchService from './merchant-research-service';
import { DailyRequestLimitReachedError } from '../utils/rate-limiter';
import ClassificationCache from './classification-cache';
import BatchPromptGenerator from '../batch-prompt-generator';

export interface ClassificationProcessingStats {
  historicalMatches: number;
  cachedClassifications: number;
  missingIdentification: number;
  aiIndividualRequests: number;
  aiBatchRequests: number;
  aiBatchTransactions: number;
}

/**
 * A rule reply counts only when it names a rule from the prompt, and then that
 * rule's own category is used. A reply naming any other rule is handled as an
 * ordinary category guess.
 */
function resolveRuleReply(response: UnifiedResponse, rules: RuleEntity[]): UnifiedResponse {
  if (response.type !== 'rule') {
    return response;
  }

  // Same list and labels as the prompt; category names are not needed here.
  const rule = transformRulesToDescriptions(rules, [])
    .find((r) => r.ruleName === response.ruleName);
  if (!rule) {
    console.warn(`The reply names a rule that was not in the prompt: ${response.ruleName}`);
    return { type: 'existing', categoryId: response.categoryId };
  }

  return { ...response, categoryId: rule.categoryId || undefined };
}

class TransactionProcessor {
  private readonly actualApiService: ActualApiServiceI;

  private readonly llmService: LlmServiceI;

  private readonly promptGenerator: PromptGeneratorI;

  private readonly tagService: TagService;

  private readonly processingStrategies: ProcessingStrategyI[];

  private readonly merchantResearchService?: MerchantResearchService;

  private readonly classificationCache?: ClassificationCache;

  private readonly batchPromptGenerator?: BatchPromptGenerator;

  private readonly llmBatchSize: number;

  private readonly llmBatchMaxPromptTokens: number;

  private stats: ClassificationProcessingStats = this.createEmptyStats();

  constructor(
    actualApiClient: ActualApiServiceI,
    llmService: LlmServiceI,
    promptGenerator: PromptGeneratorI,
    tagService: TagService,
    processingStrategies: ProcessingStrategyI[],
    merchantResearchService?: MerchantResearchService,
    classificationCache?: ClassificationCache,
    batchPromptGenerator?: BatchPromptGenerator,
    llmBatchSize = 3,
    llmBatchMaxPromptTokens = 3_500,
  ) {
    this.actualApiService = actualApiClient;
    this.llmService = llmService;
    this.promptGenerator = promptGenerator;
    this.tagService = tagService;
    this.processingStrategies = processingStrategies;
    this.merchantResearchService = merchantResearchService;
    this.classificationCache = classificationCache;
    this.batchPromptGenerator = batchPromptGenerator;
    this.llmBatchSize = llmBatchSize;
    this.llmBatchMaxPromptTokens = llmBatchMaxPromptTokens;
  }

  public resetStats(): void {
    this.stats = this.createEmptyStats();
  }

  public getStats(): ClassificationProcessingStats {
    return { ...this.stats };
  }

  public async process(
    transaction: TransactionEntity,
    categoryGroups: APICategoryGroupEntity[],
    payees: APIPayeeEntity[],
    rules: RuleEntity[],
    categories: (APICategoryEntity | APICategoryGroupEntity)[],
    suggestedCategories: Map<string, {
        name: string;
        groupName: string;
        groupIsNew: boolean;
        groupId?: string;
        transactions: TransactionEntity[];
      }>,
    historicalCategoryId?: string,
  ): Promise<void> {
    try {
      if (historicalCategoryId) {
        this.stats.historicalMatches += 1;
        console.log(`Using consistent historical category: ${historicalCategoryId}`);
        const response: UnifiedResponse = { type: 'existing', categoryId: historicalCategoryId };
        const strategy = this.processingStrategies.find((candidate) => (
          candidate.isSatisfiedBy(response)
        ));
        if (!strategy) {
          throw new Error('No strategy is configured for existing categories');
        }
        await strategy.process(transaction, response, categories, suggestedCategories);
        return;
      }

      if (!this.hasIdentificationData(transaction)) {
        this.stats.missingIdentification += 1;
        const unidentifiedResponse: UnifiedResponse = { type: 'unidentified' };
        const strategy = this.processingStrategies.find(
          (candidate) => candidate.isSatisfiedBy(unidentifiedResponse),
        );
        if (!strategy) {
          throw new Error('No strategy is configured for unidentified transactions');
        }
        await strategy.process(transaction, unidentifiedResponse, categories, suggestedCategories);
        return;
      }

      const cachedResponse = this.classificationCache?.get(transaction);
      if (cachedResponse && this.isUsableCachedResponse(cachedResponse, categories)) {
        this.stats.cachedClassifications += 1;
        console.log(`Using cached classification for transaction ${transaction.id}`);
        const strategy = this.processingStrategies.find((candidate) => (
          candidate.isSatisfiedBy(cachedResponse)
        ));
        if (!strategy) {
          throw new Error(`No strategy is configured for cached response ${cachedResponse.type}`);
        }
        await strategy.process(transaction, cachedResponse, categories, suggestedCategories);
        return;
      }

      const merchantResearch = await this.merchantResearchService?.getResearch(transaction);
      const prompt = this.promptGenerator.generate(
        categoryGroups,
        transaction,
        payees,
        rules,
        merchantResearch,
      );

      this.stats.aiIndividualRequests += 1;
      await this.applyResponse(
        transaction,
        resolveRuleReply(await this.llmService.ask(prompt), rules),
        categories,
        suggestedCategories,
      );
    } catch (error) {
      if (error instanceof DailyRequestLimitReachedError) {
        throw error;
      }
      console.error(`Error processing transaction ${transaction.id}:`, error);
    }
  }

  public async processBatch(
    transactions: TransactionEntity[],
    categoryGroups: APICategoryGroupEntity[],
    payees: APIPayeeEntity[],
    rules: RuleEntity[],
    categories: (APICategoryEntity | APICategoryGroupEntity)[],
    historicalCategoryIds: Map<string, string>,
    suggestedCategories: Map<string, {
      name: string;
      groupName: string;
      groupIsNew: boolean;
      groupId?: string;
      transactions: TransactionEntity[];
    }>,
  ): Promise<void> {
    if (!this.llmService.askBatch || !this.batchPromptGenerator || this.merchantResearchService) {
      await this.processSequentially(
        transactions,
        categoryGroups,
        payees,
        rules,
        categories,
        historicalCategoryIds,
        suggestedCategories,
      );
      return;
    }

    const candidates: TransactionEntity[] = [];
    for (const transaction of transactions) {
      const historicalCategoryId = historicalCategoryIds.get(transaction.id);
      const cachedResponse = this.classificationCache?.get(transaction);
      const canUseCache = cachedResponse && this.isUsableCachedResponse(cachedResponse, categories);
      if (historicalCategoryId || !this.hasIdentificationData(transaction) || canUseCache) {
        await this.process(
          transaction,
          categoryGroups,
          payees,
          rules,
          categories,
          suggestedCategories,
          historicalCategoryId,
        );
      } else {
        candidates.push(transaction);
      }
    }

    if (candidates.length < 2) {
      await this.processSequentially(
        candidates,
        categoryGroups,
        payees,
        rules,
        categories,
        historicalCategoryIds,
        suggestedCategories,
      );
      return;
    }

    for (let start = 0; start < candidates.length;) {
      let chunk = candidates.slice(start, start + this.llmBatchSize);
      let prompt = this.batchPromptGenerator.generate(categoryGroups, chunk, payees, rules);

      while (
        chunk.length > 1
        && this.batchPromptGenerator.estimateTokens(prompt, chunk.length) > this.llmBatchMaxPromptTokens
      ) {
        chunk = chunk.slice(0, -1);
        prompt = this.batchPromptGenerator.generate(categoryGroups, chunk, payees, rules);
      }

      if (chunk.length === 1) {
        await this.processSequentially(
          chunk,
          categoryGroups,
          payees,
          rules,
          categories,
          historicalCategoryIds,
          suggestedCategories,
        );
        start += chunk.length;
        continue;
      }

      console.log(`Making one LLM batch request for ${chunk.length} transactions`);
      this.stats.aiBatchRequests += 1;
      this.stats.aiBatchTransactions += chunk.length;
      const responses = await this.llmService.askBatch(
        prompt,
        new Set(chunk.map((transaction) => transaction.id)),
      );

      for (const transaction of chunk) {
        const response = responses.get(transaction.id);
        if (response) {
          await this.applyResponse(
            transaction,
            resolveRuleReply(response, rules),
            categories,
            suggestedCategories,
          );
        } else {
          console.warn(`Batch response missing transaction ${transaction.id}; using individual request`);
          await this.process(
            transaction,
            categoryGroups,
            payees,
            rules,
            categories,
            suggestedCategories,
            historicalCategoryIds.get(transaction.id),
          );
        }
      }
      start += chunk.length;
    }
  }

  private async processSequentially(
    transactions: TransactionEntity[],
    categoryGroups: APICategoryGroupEntity[],
    payees: APIPayeeEntity[],
    rules: RuleEntity[],
    categories: (APICategoryEntity | APICategoryGroupEntity)[],
    historicalCategoryIds: Map<string, string>,
    suggestedCategories: Map<string, {
      name: string;
      groupName: string;
      groupIsNew: boolean;
      groupId?: string;
      transactions: TransactionEntity[];
    }>,
  ): Promise<void> {
    for (const transaction of transactions) {
      await this.process(
        transaction,
        categoryGroups,
        payees,
        rules,
        categories,
        suggestedCategories,
        historicalCategoryIds.get(transaction.id),
      );
    }
  }

  private async applyResponse(
    transaction: TransactionEntity,
    response: UnifiedResponse,
    categories: (APICategoryEntity | APICategoryGroupEntity)[],
    suggestedCategories: Map<string, {
      name: string;
      groupName: string;
      groupIsNew: boolean;
      groupId?: string;
      transactions: TransactionEntity[];
    }>,
  ): Promise<void> {
    this.classificationCache?.save(transaction, response);
    if (response.type === 'new' && !isFeatureEnabled('suggestNewCategories')) {
      console.log(`Transaction ${transaction.id}: the model suggests a new category, but suggestNewCategories is off`);
      await this.actualApiService.updateTransactionNotes(
        transaction.id,
        this.tagService.addNotGuessedTag(transaction.notes ?? ''),
      );
      return;
    }

    const strategy = this.processingStrategies.find((candidate) => candidate.isSatisfiedBy(response));
    if (strategy) {
      await strategy.process(transaction, response, categories, suggestedCategories);
      return;
    }

    console.warn(`Unexpected response format: ${JSON.stringify(response)}`);
    await this.actualApiService.updateTransactionNotes(
      transaction.id,
      this.tagService.addNotGuessedTag(transaction.notes ?? ''),
    );
  }

  private hasIdentificationData(transaction: TransactionEntity): boolean {
    return [transaction.imported_payee, transaction.payee, transaction.notes]
      .some((value) => typeof value === 'string' && value.trim().length > 0);
  }

  private isUsableCachedResponse(
    response: UnifiedResponse,
    categories: (APICategoryEntity | APICategoryGroupEntity)[],
  ): boolean {
    return response.type === 'unidentified'
      || (response.type === 'existing'
        && response.categoryId !== undefined
        && categories.some((category) => category.id === response.categoryId));
  }

  private createEmptyStats(): ClassificationProcessingStats {
    return {
      historicalMatches: 0,
      cachedClassifications: 0,
      missingIdentification: 0,
      aiIndividualRequests: 0,
      aiBatchRequests: 0,
      aiBatchTransactions: 0,
    };
  }
}

export default TransactionProcessor;
