import type { TransactionEntity } from '@actual-app/core/src/types/models';
import type { UnifiedResponse } from '../types';
import OperationalDatabase from '../operations/operational-database';
import MerchantNoteExtractor from '../merchant-note-extractor';

const ACTUAL_AI_TAG_PATTERN = /\s+#actual-ai(?:-miss)?\b/giu;

class ClassificationCache {
  private readonly database: OperationalDatabase;

  private readonly merchantNoteExtractor: MerchantNoteExtractor;

  constructor(
    database: OperationalDatabase,
    merchantNoteExtractor = new MerchantNoteExtractor(),
  ) {
    this.database = database;
    this.merchantNoteExtractor = merchantNoteExtractor;
  }

  public get(transaction: TransactionEntity): UnifiedResponse | undefined {
    const fingerprint = this.getFingerprint(transaction);
    if (!fingerprint) return undefined;

    const cached = this.database.getClassification(fingerprint);
    if (!cached) return undefined;
    if (cached.responseType === 'unidentified') return { type: 'unidentified' };
    return cached.categoryId ? { type: 'existing', categoryId: cached.categoryId } : undefined;
  }

  public save(transaction: TransactionEntity, response: UnifiedResponse): void {
    const fingerprint = this.getFingerprint(transaction);
    if (!fingerprint) return;

    if (response.type === 'existing' && response.categoryId) {
      this.database.saveClassification(fingerprint, 'existing', response.categoryId);
    }
  }

  private getFingerprint(transaction: TransactionEntity): string | undefined {
    const notes = (transaction.notes ?? '').replace(ACTUAL_AI_TAG_PATTERN, '').trim();
    const source = this.merchantNoteExtractor.extract(notes)
      || notes
      || transaction.imported_payee
      || transaction.payee
      || '';
    const normalized = this.normalize(source);
    if (!normalized) return undefined;

    const direction = transaction.amount < 0 ? 'expense' : 'income';
    return `${direction}|${normalized}`;
  }

  private normalize(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase('pt-BR')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }
}

export default ClassificationCache;
