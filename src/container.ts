import * as actualApiClient from '@actual-app/api';
import fs from 'fs';
import path from 'path';
import ActualApiService from './actual-api-service';
import TransactionService from './transaction-service';
import LlmModelFactory from './llm-model-factory';
import {
  anthropicApiKey,
  anthropicBaseURL,
  anthropicModel,
  budgetId,
  dataDir,
  e2ePassword,
  fallbackLlmProvider,
  getEnabledTools,
  googleApiKey,
  googleBaseURL,
  googleModel,
  groqApiKey,
  groqBaseURL,
  groqModel,
  guessedTag,
  isFeatureEnabled,
  llmProvider,
  llmTimeoutMs,
  llmTemperature,
  llmBatchSize,
  llmBatchMaxPromptTokens,
  notGuessedTag,
  ollamaBaseURL,
  ollamaModel,
  openaiApiKey,
  openaiBaseURL,
  openaiModel,
  openrouterApiKey,
  openrouterBaseURL,
  openrouterEnableToolCalling,
  openrouterModel,
  openrouterReferrer,
  openrouterTitle,
  operationalDbPath,
  password,
  promptTemplate,
  requestsPerMinuteOverride,
  requestyApiKey,
  requestyBaseURL,
  requestyEnableToolCalling,
  requestyModel,
  requestyReferrer,
  requestyTitle,
  serverURL,
  sessionToken,
  tokensPerMinuteOverride,
  uberllmApiKey,
  uberllmBaseURL,
  uberllmEnableToolCalling,
  uberllmModel,
  uberllmReferrer,
  uberllmTitle,
  valueSerpApiKey,
} from './config';
import ActualAiService from './actual-ai';
import PromptGenerator from './prompt-generator';
import LlmService from './llm-service';
import ToolService from './utils/tool-service';
import SimilarityCalculator from './similarity-calculator';
import CategorySuggestionOptimizer from './category-suggestion-optimizer';
import TagService from './transaction/tag-service';
import RuleMatchStrategy from './transaction/processing-strategy/rule-match-strategy';
import ExistingCategoryStrategy from './transaction/processing-strategy/existing-category-strategy';
import NewCategoryStrategy from './transaction/processing-strategy/new-category-strategy';
import CategorySuggester from './transaction/category-suggester';
import BatchTransactionProcessor from './transaction/batch-transaction-processor';
import TransactionProcessor from './transaction/transaction-processor';
import TransactionFilterer from './transaction/transaction-filterer';
import RateLimiter from './utils/rate-limiter';
import OperationalDatabase from './operations/operational-database';
import ReviewCategoryService from './transaction/review-category-service';
import UnidentifiedCategoryStrategy from './transaction/processing-strategy/unidentified-category-strategy';
import PayeeNormalizer from './payee-normalizer';
import PayeeProposalService from './payee-proposal-service';
import ManagedTagService from './transaction/managed-tag-service';
import MerchantResearchService from './transaction/merchant-research-service';
import ClassificationCache from './transaction/classification-cache';
import BatchPromptGenerator from './batch-prompt-generator';
import FallbackLlmService from './fallback-llm-service';

export function createOperationalDatabase(): OperationalDatabase | undefined {
  if (!operationalDbPath) {
    return undefined;
  }

  fs.mkdirSync(path.dirname(operationalDbPath), { recursive: true });
  const database = new OperationalDatabase(operationalDbPath);
  database.migrate();
  return database;
}

export const operationalDatabase = createOperationalDatabase();

// Create tool service if API key is available and tools are enabled
export function createToolService(): ToolService | undefined {
  return getEnabledTools().length > 0 ? new ToolService(valueSerpApiKey) : undefined;
}

export function shouldCreateMerchantResearchService(): boolean {
  return getEnabledTools().includes('webSearch');
}

const toolService = createToolService();

const isDryRun = isFeatureEnabled('dryRun');

function createLlmModelFactory(provider: string): LlmModelFactory {
  return new LlmModelFactory(
    provider,
  openaiApiKey,
  openaiModel,
  openaiBaseURL,
  openrouterApiKey,
  openrouterModel,
  openrouterBaseURL,
  openrouterReferrer,
  openrouterTitle,
  requestyApiKey,
  requestyModel,
  requestyBaseURL,
  requestyReferrer,
  requestyTitle,
  uberllmApiKey,
  uberllmModel,
  uberllmBaseURL,
  uberllmReferrer,
  uberllmTitle,
  anthropicBaseURL,
  anthropicApiKey,
  anthropicModel,
  googleModel,
  googleBaseURL,
  googleApiKey,
  ollamaModel,
  ollamaBaseURL,
  groqApiKey,
  groqModel,
    groqBaseURL,
  );
}

const llmModelFactory = createLlmModelFactory(llmProvider);

const actualApiService = new ActualApiService(
  actualApiClient,
  fs,
  dataDir,
  serverURL,
  password,
  sessionToken,
  budgetId,
  e2ePassword,
  isDryRun,
);

const promptGenerator = new PromptGenerator(
  promptTemplate,
);

const primaryLlmService = new LlmService(
  llmModelFactory,
  new RateLimiter(true, operationalDatabase),
  isFeatureEnabled('disableRateLimiter'),
  toolService,
  {
    timeoutMs: llmTimeoutMs,
    openrouterEnableToolCalling,
    requestyEnableToolCalling,
    uberllmEnableToolCalling,
    temperature: llmTemperature,
    requestsPerMinuteOverride,
    tokensPerMinuteOverride,
  },
);
const fallbackLlmService = fallbackLlmProvider && fallbackLlmProvider !== llmProvider
  ? new LlmService(
    createLlmModelFactory(fallbackLlmProvider),
    new RateLimiter(true, operationalDatabase),
    isFeatureEnabled('disableRateLimiter'),
    toolService,
    {
      timeoutMs: llmTimeoutMs,
      openrouterEnableToolCalling,
      requestyEnableToolCalling,
      uberllmEnableToolCalling,
      temperature: llmTemperature,
      requestsPerMinuteOverride,
      tokensPerMinuteOverride,
    },
  )
  : undefined;
const llmService = fallbackLlmService
  ? new FallbackLlmService(primaryLlmService, fallbackLlmService, fallbackLlmProvider as string)
  : primaryLlmService;

const tagService = new TagService(notGuessedTag, guessedTag);

const ruleMatchStrategy = new RuleMatchStrategy(actualApiService, tagService);
const existingCategoryStrategy = new ExistingCategoryStrategy(
  actualApiService,
  tagService,
);

const categorySuggester = new CategorySuggester(
  actualApiService,
  new CategorySuggestionOptimizer(new SimilarityCalculator()),
  tagService,
);

const newCategoryStrategy = new NewCategoryStrategy();
const unidentifiedCategoryStrategy = new UnidentifiedCategoryStrategy(
  actualApiService,
  new ReviewCategoryService(actualApiService),
  tagService,
);
const merchantResearchService = operationalDatabase && shouldCreateMerchantResearchService()
  ? new MerchantResearchService(operationalDatabase, llmService)
  : undefined;
const classificationCache = operationalDatabase
  ? new ClassificationCache(operationalDatabase)
  : undefined;

const transactionProcessor = new TransactionProcessor(
  actualApiService,
  llmService,
  promptGenerator,
  tagService,
  [ruleMatchStrategy, existingCategoryStrategy, newCategoryStrategy, unidentifiedCategoryStrategy],
  merchantResearchService,
  classificationCache,
  new BatchPromptGenerator(),
  llmBatchSize,
  llmBatchMaxPromptTokens,
);

const batchTransactionProcessor = new BatchTransactionProcessor(
  transactionProcessor,
  20,
);

const transactionFilterer = new TransactionFilterer(tagService);

const transactionService = new TransactionService(
  actualApiService,
  categorySuggester,
  batchTransactionProcessor,
  transactionFilterer,
  isDryRun,
  operationalDatabase
    ? new PayeeProposalService(operationalDatabase, new PayeeNormalizer())
    : undefined,
);

const actualAi = new ActualAiService(
  transactionService,
  actualApiService,
  new ManagedTagService(actualApiService),
);

export default actualAi;
