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

  constructor(
    actualApiClient: ActualApiServiceI,
    llmService: LlmServiceI,
    promptGenerator: PromptGeneratorI,
    tagService: TagService,
    processingStrategies: ProcessingStrategyI[],
    merchantResearchService?: MerchantResearchService,
    classificationCache?: ClassificationCache,
  ) {
    this.actualApiService = actualApiClient;
    this.llmService = llmService;
    this.promptGenerator = promptGenerator;
    this.tagService = tagService;
    this.processingStrategies = processingStrategies;
    this.merchantResearchService = merchantResearchService;
    this.classificationCache = classificationCache;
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

      const response = resolveRuleReply(await this.llmService.ask(prompt), rules);
      this.classificationCache?.save(transaction, response);

      // Without suggestNewCategories a suggested category is never created, so the
      // transaction would stay as it is and be sent to the model again on every run.
      if (response.type === 'new' && !isFeatureEnabled('suggestNewCategories')) {
        console.log(`Transaction ${transaction.id}: the model suggests a new category, but suggestNewCategories is off`);
        await this.actualApiService.updateTransactionNotes(
          transaction.id,
          this.tagService.addNotGuessedTag(transaction.notes ?? ''),
        );
        return;
      }

      const strategy = this.processingStrategies.find((s) => s.isSatisfiedBy(response));
      if (strategy) {
        await strategy.process(transaction, response, categories, suggestedCategories);
        return;
      }

      console.warn(`Unexpected response format: ${JSON.stringify(response)}`);
      await this.actualApiService.updateTransactionNotes(
        transaction.id,
        this.tagService.addNotGuessedTag(transaction.notes ?? ''),
      );
    } catch (error) {
      if (error instanceof DailyRequestLimitReachedError) {
        throw error;
      }
      console.error(`Error processing transaction ${transaction.id}:`, error);
    }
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
}

export default TransactionProcessor;
