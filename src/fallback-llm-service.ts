import { LlmServiceI, UnifiedResponse } from './types';
import { DailyRequestLimitReachedError } from './utils/rate-limiter';

/**
 * Fallback is deliberately narrow: only an exhausted daily request quota can
 * move financial data to another explicitly configured provider.
 */
class FallbackLlmService implements LlmServiceI {
  constructor(
    private readonly primary: LlmServiceI,
    private readonly fallback: LlmServiceI,
    private readonly fallbackProvider: string,
  ) {}

  public async ask(prompt: string): Promise<UnifiedResponse> {
    try {
      return await this.primary.ask(prompt);
    } catch (error) {
      if (!(error instanceof DailyRequestLimitReachedError)) throw error;
      console.warn(`Daily quota exhausted. Switching this request to configured fallback provider: ${this.fallbackProvider}`);
      return this.fallback.ask(prompt);
    }
  }

  public async askBatch(
    prompt: string,
    transactionIds: Set<string>,
  ): Promise<Map<string, UnifiedResponse>> {
    if (!this.primary.askBatch || !this.fallback.askBatch) {
      throw new Error('Configured LLM service does not support batch classification');
    }
    try {
      return await this.primary.askBatch(prompt, transactionIds);
    } catch (error) {
      if (!(error instanceof DailyRequestLimitReachedError)) throw error;
      console.warn(`Daily quota exhausted. Switching this batch to configured fallback provider: ${this.fallbackProvider}`);
      return this.fallback.askBatch(prompt, transactionIds);
    }
  }

  public async searchWeb(query: string): Promise<string> {
    if (!this.primary.searchWeb) return 'Search functionality is not available.';
    return this.primary.searchWeb(query);
  }
}

export default FallbackLlmService;
