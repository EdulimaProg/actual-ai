// Define a custom error type for API rate limiting errors
interface RateLimitError extends Error {
  statusCode?: number;
  responseHeaders?: Record<string, string>;
}

interface RetryParams {
  retryAfterMs?: number;
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitter: boolean;
}

interface TokenBucket {
  limit: number;
  remaining: number;
  resetTimestamp: number;
}

export interface ProviderDailyQuota {
  provider: string;
  requestsRemaining: number;
  resetAt: Date;
}

export interface ProviderDailyQuotaStore {
  getProviderDailyQuota(provider: string): ProviderDailyQuota | undefined;
  saveProviderDailyQuota(provider: string, requestsRemaining: number, resetAt: Date): unknown;
}

/**
 * A daily request quota cannot be recovered within a normal classification run.
 * Callers must defer remaining work instead of waiting and retrying every item.
 */
export class DailyRequestLimitReachedError extends Error {
  public readonly provider: string;

  public readonly retryAfterMs?: number;

  constructor(provider: string, retryAfterMs?: number) {
    super(`Rate limit reached for ${provider}: daily request quota is exhausted`);
    this.name = 'DailyRequestLimitReachedError';
    this.provider = provider;
    this.retryAfterMs = retryAfterMs;
  }
}

class RateLimiter {
  private requestCounts = new Map<string, number>();

  private lastRequestTime = new Map<string, number>();

  private maxRequestsPerMinute = new Map<string, number>();

  private tokenBuckets = new Map<string, TokenBucket>();

  private debugMode = false;

  private readonly dailyQuotaStore?: ProviderDailyQuotaStore;

  constructor(debug = false, dailyQuotaStore?: ProviderDailyQuotaStore) {
    this.debugMode = debug;
    this.dailyQuotaStore = dailyQuotaStore;
  }

  public setProviderLimit(provider: string, limit: number): void {
    this.maxRequestsPerMinute.set(provider, limit);
  }

  public setProviderTokenLimit(provider: string, limit: number): void {
    this.tokenBuckets.set(provider, {
      limit,
      remaining: limit,
      resetTimestamp: Date.now() + 60_000,
    });
  }

  public enableDebug(): void {
    this.debugMode = true;
  }

  public async executeWithRateLimiting<T>(
    provider: string,
    operation: () => Promise<T>,
    retryParams: RetryParams | undefined = undefined,
    estimatedTokens = 0,
  ): Promise<T> {
    const persistedQuota = this.dailyQuotaStore?.getProviderDailyQuota(provider);
    if (persistedQuota?.requestsRemaining === 0 && persistedQuota.resetAt.getTime() > Date.now()) {
      throw new DailyRequestLimitReachedError(
        provider,
        persistedQuota.resetAt.getTime() - Date.now(),
      );
    }

    const effectiveRetryParams = retryParams ?? {
      maxRetries: 5,
      baseDelayMs: 1000,
      maxDelayMs: 60000,
      jitter: true,
    };
    let attempt = 0;
    let lastError: Error | null = null;

    while (attempt <= effectiveRetryParams.maxRetries) {
      try {
        if (attempt > 0) {
          console.log(`Retry attempt ${attempt}/${effectiveRetryParams.maxRetries} for ${provider}...`);
        }

        // Wait before proceeding if we need to
        await this.waitIfNeeded(provider, estimatedTokens);

        // Track this request
        this.trackRequest(provider);
        this.consumeEstimatedTokens(provider, estimatedTokens);

        return await operation();
      } catch (error) {
        lastError = error as Error;

        if (this.isRateLimitError(error)) {
          this.updateTokenBucketFromError(provider, error);

          const dailyRequestLimit = this.isDailyRequestLimit(error);
          const retryAfterMs = dailyRequestLimit
            ? this.extractDailyRequestRetryAfterMs(error)
            : this.extractRetryAfterMs(error);
          this.persistDailyRequestQuota(provider, error, retryAfterMs);
          if (dailyRequestLimit) {
            throw new DailyRequestLimitReachedError(provider, retryAfterMs);
          }

          // Get retry delay from error or calculate backoff
          const retryDelayMs = retryAfterMs ?? this.calculateBackoff(
            attempt,
            effectiveRetryParams.baseDelayMs,
            effectiveRetryParams.maxDelayMs,
            effectiveRetryParams.jitter,
          );

          // Add additional details in debug mode
          if (this.debugMode) {
            console.log(`Rate limit details for ${provider}:`, this.getRateLimitDebugInfo(provider, error));
          }

          console.log(`Rate limit hit for ${provider}. Waiting ${retryDelayMs}ms before retry.`);
          await this.sleep(retryDelayMs);
          attempt += 1;
        } else {
          // Not a rate limit error, rethrow
          throw error;
        }
      }
    }

    // If we've exhausted all retries
    throw new Error(`Rate limit retries exceeded (${effectiveRetryParams.maxRetries}). Last error: ${lastError?.message}`);
  }

  private getRateLimitDebugInfo(provider: string, error: unknown): object {
    const bucket = this.tokenBuckets.get(provider);
    const errorInfo: { message: string; statusCode?: number; headers?: Record<string, string> } = {
      message: '',
    };

    if (error instanceof Error) {
      errorInfo.message = error.message;
      // Type guard for rate limit errors
      const rateLimitError = error as Partial<RateLimitError>;
      if ('statusCode' in error) errorInfo.statusCode = rateLimitError.statusCode;
      if ('responseHeaders' in error) errorInfo.headers = rateLimitError.responseHeaders;
    }

    return {
      provider,
      errorInfo,
      tokenBucket: bucket ?? 'No token data available',
      requestsInLastMinute: this.requestCounts.get(provider) ?? 0,
      maxRequestsPerMinute: this.maxRequestsPerMinute.get(provider) ?? 'No limit set',
    };
  }

  private updateTokenBucketFromError(provider: string, error: unknown): void {
    if (!(error instanceof Error)) return;

    try {
      const headerLimit = this.getResponseHeader(error, 'x-ratelimit-limit-tokens');
      const headerRemaining = this.getResponseHeader(error, 'x-ratelimit-remaining-tokens');
      const headerReset = this.getResponseHeader(error, 'x-ratelimit-reset-tokens');
      if (headerLimit && headerRemaining && headerReset) {
        const limit = Number(headerLimit);
        const remaining = Number(headerRemaining);
        const resetMs = this.parseDurationMs(headerReset);
        if (Number.isFinite(limit) && Number.isFinite(remaining) && resetMs !== undefined) {
          this.tokenBuckets.set(provider, {
            limit,
            remaining,
            resetTimestamp: Date.now() + resetMs,
          });
          return;
        }
      }

      const errorMsg = error.message;

      // Extract Groq token information
      // Example: "Limit 100000, Used 99336, Requested 821"
      const limitMatch = /Limit (\d+), Used (\d+), Requested (\d+)/.exec(errorMsg);
      if (limitMatch) {
        const [, limitStr, usedStr] = limitMatch;
        const limit = parseInt(limitStr, 10);
        const used = parseInt(usedStr, 10);

        // Extract wait time: "Please try again in 2m14.975999999s"
        const waitTimeMatch = /try again in ((\d+)m)?(\d+(\.\d+)?)s/i.exec(errorMsg);
        let waitTimeMs = 0;

        if (waitTimeMatch) {
          const minutes = waitTimeMatch[2] ? parseInt(waitTimeMatch[2], 10) : 0;
          const seconds = parseFloat(waitTimeMatch[3]);
          waitTimeMs = (minutes * 60 + seconds) * 1000;
        }

        const now = Date.now();
        this.tokenBuckets.set(provider, {
          limit,
          remaining: Math.max(0, limit - used),
          resetTimestamp: now + waitTimeMs,
        });

        if (this.debugMode) {
          console.log(`Updated token bucket for ${provider}:`, this.tokenBuckets.get(provider));
        }
      }
    } catch (e) {
      console.warn('Error updating token bucket from error:', e);
    }
  }

  private isRateLimitError(error: unknown): boolean {
    if (error instanceof Error) {
      // Check for common rate limit status codes and messages
      const rateLimitError = error as Partial<RateLimitError>;
      if ('statusCode' in error && rateLimitError.statusCode === 429) {
        return true;
      }

      // Check for rate limit messages
      const errorMessage = error.message.toLowerCase();
      return errorMessage.includes('rate limit')
        || errorMessage.includes('too many requests');
    }
    return false;
  }

  private persistDailyRequestQuota(
    provider: string,
    error: unknown,
    retryAfterMs?: number,
  ): void {
    if (!(error instanceof Error) || !this.dailyQuotaStore) return;

    const remainingRaw = this.getResponseHeader(error, 'x-ratelimit-remaining-requests');
    const resetRaw = this.getResponseHeader(error, 'x-ratelimit-reset-requests');
    const remaining = remainingRaw === undefined ? undefined : Number(remainingRaw);
    const resetMs = resetRaw === undefined ? retryAfterMs : this.parseDurationMs(resetRaw);

    if (remaining !== undefined && Number.isInteger(remaining) && remaining >= 0 && resetMs !== undefined) {
      this.dailyQuotaStore.saveProviderDailyQuota(
        provider,
        remaining,
        new Date(Date.now() + resetMs),
      );
      return;
    }

    if (this.isDailyRequestLimit(error) && retryAfterMs !== undefined) {
      this.dailyQuotaStore.saveProviderDailyQuota(
        provider,
        0,
        new Date(Date.now() + retryAfterMs),
      );
    }
  }

  private isDailyRequestLimit(error: unknown): boolean {
    if (!(error instanceof Error)) return false;

    const remainingRequests = this.getResponseHeader(error, 'x-ratelimit-remaining-requests');
    if (remainingRequests === '0') return true;

    return /requests per day\s*\(\s*rpd\s*\)/i.test(error.message)
      || /\brpd\b/i.test(error.message);
  }

  private extractRetryAfterMs(error: unknown): number | undefined {
    if (error instanceof Error) {
      try {
        const retryAfter = this.getResponseHeader(error, 'retry-after');
        if (retryAfter && !Number.isNaN(Number(retryAfter))) {
          return Number(retryAfter) * 1000;
        }

        const resetRequests = this.getResponseHeader(error, 'x-ratelimit-reset-requests');
        const resetRequestsMs = resetRequests === undefined
          ? undefined
          : this.parseDurationMs(resetRequests);
        if (resetRequestsMs !== undefined) return resetRequestsMs;

        // Try to extract from Groq error message
        const match = /try again in ((?:(?:\d+)m)?\d+(?:\.\d+)?s)/i.exec(error.message);
        if (match) return this.parseDurationMs(match[1]);
      } catch (e) {
        console.warn('Error extracting retry-after information:', e);
      }
    }
    return undefined;
  }

  private extractDailyRequestRetryAfterMs(error: unknown): number | undefined {
    if (!(error instanceof Error)) return undefined;

    const resetRequests = this.getResponseHeader(error, 'x-ratelimit-reset-requests');
    const resetRequestsMs = resetRequests === undefined
      ? undefined
      : this.parseDurationMs(resetRequests);
    return resetRequestsMs ?? this.extractRetryAfterMs(error);
  }

  private getResponseHeader(error: Error, name: string): string | undefined {
    const headers = (error as Partial<RateLimitError>).responseHeaders;
    if (!headers) return undefined;

    const expected = name.toLowerCase();
    const found = Object.entries(headers).find(([key]) => key.toLowerCase() === expected);
    return found?.[1];
  }

  private parseDurationMs(value: string): number | undefined {
    const match = /^(?:(\d+)m)?(\d+(?:\.\d+)?)s$/i.exec(value.trim());
    if (!match) return undefined;

    const minutes = match[1] ? parseInt(match[1], 10) : 0;
    const seconds = parseFloat(match[2]);
    return Math.ceil((minutes * 60 + seconds) * 1000);
  }

  private calculateBackoff(
    attempt: number,
    baseDelay: number,
    maxDelay: number,
    jitter: boolean,
  ): number {
    // Exponential backoff: baseDelay * 2^attempt
    let delay = Math.min(baseDelay * 2 ** attempt, maxDelay);

    // Add jitter to avoid thundering herd problem
    if (jitter) {
      delay *= (0.5 + Math.random() * 0.5);
    }

    return Math.floor(delay);
  }

  private trackRequest(provider: string): void {
    const now = Date.now();
    const count = this.requestCounts.get(provider) ?? 0;
    const lastTime = this.lastRequestTime.get(provider) ?? 0;

    // Reset counter if more than a minute has passed
    if (now - lastTime > 60000) {
      this.requestCounts.set(provider, 1);
    } else {
      this.requestCounts.set(provider, count + 1);
    }

    this.lastRequestTime.set(provider, now);
  }

  private consumeEstimatedTokens(provider: string, estimatedTokens: number): void {
    if (estimatedTokens <= 0) return;
    const bucket = this.tokenBuckets.get(provider);
    if (!bucket) return;
    bucket.remaining = Math.max(0, bucket.remaining - estimatedTokens);
  }

  private async waitIfNeeded(provider: string, estimatedTokens = 0): Promise<void> {
    const limit = this.maxRequestsPerMinute.get(provider) ?? 0;
    const count = this.requestCounts.get(provider) ?? 0;
    const lastTime = this.lastRequestTime.get(provider) ?? 0;
    const now = Date.now();
    let waitTime = 0;

    // Check token bucket first - this has priority
    const bucket = this.tokenBuckets.get(provider);
    if (bucket && bucket.resetTimestamp > now) {
      if (estimatedTokens > 0 && estimatedTokens <= bucket.limit && bucket.remaining < estimatedTokens) {
        waitTime = bucket.resetTimestamp - now + 1000;
        console.log(`Waiting ${waitTime}ms for token budget to reset for ${provider}`);
        await this.sleep(waitTime);
        this.resetBucketIfElapsed(bucket);
        return;
      }
      // If we're close to the limit and reset time is in the future
      if (bucket.remaining < bucket.limit * 0.10) {
        waitTime = bucket.resetTimestamp - now + 1000; // add 1 second buffer
        console.log(`Waiting ${waitTime}ms for token bucket to reset for ${provider}`);
        await this.sleep(waitTime);
        this.resetBucketIfElapsed(bucket);
        return;
      }
    }

    // If we have a request limit set and we're approaching it
    if (limit && count >= limit * 0.8) {
      // If less than a minute has passed since the first request in this window
      if (now - lastTime < 60000) {
        // Calculate time remaining until the minute is up
        waitTime = 60000 - (now - lastTime) + 100; // add 100ms buffer
        console.log(`Preemptively waiting ${waitTime}ms to avoid rate limit for ${provider}`);
        await this.sleep(waitTime);
      }
    }
  }

  private resetBucketIfElapsed(bucket: TokenBucket): void {
    if (Date.now() >= bucket.resetTimestamp) {
      bucket.remaining = bucket.limit;
      bucket.resetTimestamp = Date.now() + 60_000;
    }
  }

  protected sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });
  }
}

export default RateLimiter;
