import type {
  TransactionEntity,
} from '@actual-app/core/src/types/models';
import type {
  ActualApiServiceI,
  TransactionServiceI,
} from './types';
import { isFeatureEnabled } from './config';
import CategorySuggester from './transaction/category-suggester';
import BatchTransactionProcessor from './transaction/batch-transaction-processor';
import TransactionFilterer from './transaction/transaction-filterer';
import { getReviewCategoryIds } from './transaction/review-category-service';
import PayeeProposalService from './payee-proposal-service';
import HistoricalCategoryMatcher from './transaction/historical-category-matcher';

class TransactionService implements TransactionServiceI {
  private readonly actualApiService: ActualApiServiceI;

  private readonly categorySuggester: CategorySuggester;

  private readonly transactionProcessor: BatchTransactionProcessor;

  private readonly transactionFilterer: TransactionFilterer;

  private readonly isDryRun: boolean;

  private readonly payeeProposalService?: PayeeProposalService;

  constructor(
    actualApiClient: ActualApiServiceI,
    categorySuggester: CategorySuggester,
    transactionProcessor: BatchTransactionProcessor,
    transactionFilterer: TransactionFilterer,
    isDryRun: boolean,
    payeeProposalService?: PayeeProposalService,
  ) {
    this.actualApiService = actualApiClient;
    this.categorySuggester = categorySuggester;
    this.transactionProcessor = transactionProcessor;
    this.transactionFilterer = transactionFilterer;
    this.isDryRun = isDryRun;
    this.payeeProposalService = payeeProposalService;
  }

  async processTransactions(): Promise<void> {
    if (this.isDryRun) {
      console.log('=== DRY RUN MODE ===');
      console.log('No changes will be made to transactions or categories');
      console.log('=====================');
    }

    const [categoryGroups, categories, payees, transactions, accounts, rules] = await Promise.all([
      this.actualApiService.getCategoryGroups(),
      this.actualApiService.getCategories(),
      this.actualApiService.getPayees(),
      this.actualApiService.getTransactions(),
      this.actualApiService.getAccounts(),
      this.actualApiService.getRules(),
    ]);
    console.log(`Found ${rules.length} transaction categorization rules`);
    console.log('rerunMissedTransactions', isFeatureEnabled('rerunMissedTransactions'));

    const payeeProposals = this.payeeProposalService?.createExactDuplicateProposals(payees) ?? [];
    if (payeeProposals.length > 0) {
      console.log(`Created ${payeeProposals.length} pending payee normalization proposals`);
    }

    const uncategorizedTransactions = this.transactionFilterer.filterUncategorized(
      transactions,
      accounts,
      getReviewCategoryIds(categoryGroups),
    );

    const historicalCategoryMatcher = new HistoricalCategoryMatcher();
    const reviewCategoryIds = getReviewCategoryIds(categoryGroups);
    const historicalCategoryIds = new Map(uncategorizedTransactions.flatMap((transaction) => {
      const categoryId = historicalCategoryMatcher.findCategoryId(
        transaction,
        transactions,
        reviewCategoryIds,
      );
      return categoryId ? [[transaction.id, categoryId]] : [];
    }));

    if (uncategorizedTransactions.length === 0) {
      console.log('No uncategorized transactions to process');
      return;
    }

    // Track suggested new categories
    const suggestedCategories = new Map<string, {
      name: string;
      groupName: string;
      groupIsNew: boolean;
      groupId?: string;
      transactions: TransactionEntity[];
    }>();

    try {
      await this.transactionProcessor.process(
        uncategorizedTransactions,
        categoryGroups,
        payees,
        rules,
        categories,
        historicalCategoryIds,
        suggestedCategories,
      );
    } finally {
      const stats = this.transactionProcessor.getStats();
      console.log(
        'Classification summary: '
        + `candidates=${uncategorizedTransactions.length}, `
        + `historical=${stats.historicalMatches}, `
        + `cache=${stats.cachedClassifications}, `
        + `missing-identification=${stats.missingIdentification}, `
        + `ai-batches=${stats.aiBatchRequests}/${stats.aiBatchTransactions}, `
        + `ai-individual=${stats.aiIndividualRequests}`,
      );
    }

    // Create new categories if not in dry run mode
    if (isFeatureEnabled('suggestNewCategories') && suggestedCategories.size > 0) {
      await this.categorySuggester.suggest(
        suggestedCategories,
        uncategorizedTransactions,
        categoryGroups,
      );
    }
  }
}

export default TransactionService;
