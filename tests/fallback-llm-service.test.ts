import FallbackLlmService from '../src/fallback-llm-service';
import { DailyRequestLimitReachedError } from '../src/utils/rate-limiter';
import { LlmServiceI } from '../src/types';

describe('FallbackLlmService', () => {
  it('uses the explicitly configured fallback after a daily quota error', async () => {
    const primary: LlmServiceI = {
      ask: jest.fn().mockRejectedValue(new DailyRequestLimitReachedError('groq', 60000)),
    };
    const fallback: LlmServiceI = {
      ask: jest.fn().mockResolvedValue({ type: 'unidentified' }),
    };
    const service = new FallbackLlmService(primary, fallback, 'ollama');

    await expect(service.ask('prompt')).resolves.toEqual({ type: 'unidentified' });
    expect(fallback.ask).toHaveBeenCalledWith('prompt');
  });

  it('does not send provider errors other than daily quota exhaustion to another provider', async () => {
    const primary: LlmServiceI = {
      ask: jest.fn().mockRejectedValue(new Error('Invalid API key')),
    };
    const fallback: LlmServiceI = {
      ask: jest.fn(),
    };
    const service = new FallbackLlmService(primary, fallback, 'ollama');

    await expect(service.ask('prompt')).rejects.toThrow('Invalid API key');
    expect(fallback.ask).not.toHaveBeenCalled();
  });
});
