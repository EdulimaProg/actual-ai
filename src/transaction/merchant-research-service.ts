import type { TransactionEntity } from '@actual-app/core/src/types/models';
import type { LlmServiceI } from '../types';
import OperationalDatabase from '../operations/operational-database';
import MerchantNoteExtractor from '../merchant-note-extractor';

const MAX_RESEARCH_CHARACTERS = 1_200;
const ACTUAL_AI_TAG_PATTERN = /\s+#actual-ai(?:-miss)?\b/giu;

class MerchantResearchService {
  private readonly database: OperationalDatabase;

  private readonly llmService: LlmServiceI;

  private readonly merchantNoteExtractor: MerchantNoteExtractor;

  constructor(
    database: OperationalDatabase,
    llmService: LlmServiceI,
    merchantNoteExtractor = new MerchantNoteExtractor(),
  ) {
    this.database = database;
    this.llmService = llmService;
    this.merchantNoteExtractor = merchantNoteExtractor;
  }

  public async getResearch(transaction: TransactionEntity): Promise<string | undefined> {
    const descriptor = this.getDescriptor(transaction);
    if (!descriptor || !this.llmService.searchWeb) {
      return undefined;
    }
    const merchantKey = this.normalize(descriptor);
    const cached = this.database.getMerchantResearch(merchantKey);
    if (cached) {
      return cached.research;
    }

    const research = await this.llmService.searchWeb(`${descriptor} Brasil estabelecimento`);
    if (research.startsWith('Search ') || research.startsWith('Error ')) {
      return undefined;
    }
    const compactResearch = research.slice(0, MAX_RESEARCH_CHARACTERS);
    this.database.saveMerchantResearch(merchantKey, compactResearch);
    return compactResearch;
  }

  private getDescriptor(transaction: TransactionEntity): string | undefined {
    const notes = (transaction.notes ?? '').replace(ACTUAL_AI_TAG_PATTERN, '').trim();
    const descriptor = this.merchantNoteExtractor.extract(notes) ?? notes;
    return descriptor || undefined;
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

export default MerchantResearchService;
