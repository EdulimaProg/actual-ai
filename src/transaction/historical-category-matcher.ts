import type { TransactionEntity } from '@actual-app/core/src/types/models';
import MerchantNoteExtractor from '../merchant-note-extractor';

const ACTUAL_AI_TAG_PATTERN = /\s+#actual-ai(?:-miss)?\b/giu;
const TRANSFER_NOTE_PATTERN = /^\s*transfer[êe]ncia\s+(?:enviada|recebida)\b/iu;

class HistoricalCategoryMatcher {
  private readonly merchantNoteExtractor: MerchantNoteExtractor;

  constructor(merchantNoteExtractor = new MerchantNoteExtractor()) {
    this.merchantNoteExtractor = merchantNoteExtractor;
  }

  public findCategoryId(
    transaction: TransactionEntity,
    historicalTransactions: TransactionEntity[],
    excludedCategoryIds: string[],
  ): string | undefined {
    const targetKey = this.getComparisonKey(transaction);
    if (!targetKey || this.isTransfer(transaction)) {
      return undefined;
    }

    const categoryIds = new Set(historicalTransactions.filter((candidate) => (
      candidate.id !== transaction.id
      && candidate.category !== undefined
      && !excludedCategoryIds.includes(candidate.category)
      && !this.isTransfer(candidate)
      && this.getComparisonKey(candidate) === targetKey
    )).map((candidate) => candidate.category));

    return categoryIds.size === 1 ? categoryIds.values().next().value : undefined;
  }

  private getComparisonKey(transaction: TransactionEntity): string | undefined {
    const cleanNotes = (transaction.notes ?? '').replace(ACTUAL_AI_TAG_PATTERN, '').trim();
    const source = this.merchantNoteExtractor.extract(cleanNotes) ?? cleanNotes;
    if (!source) {
      return undefined;
    }
    return source
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase('pt-BR')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  private isTransfer(transaction: TransactionEntity): boolean {
    return transaction.transfer_id !== null
      && transaction.transfer_id !== undefined
      || TRANSFER_NOTE_PATTERN.test(transaction.notes ?? '');
  }
}

export default HistoricalCategoryMatcher;
