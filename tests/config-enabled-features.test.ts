describe('config feature env parsing', () => {
  const ORIGINAL_ENV = process.env;

  afterEach(() => {
    process.env = ORIGINAL_ENV;
    jest.resetModules();
  });

  test('supports ENABLED_FEATURES comma-separated list', async () => {
    process.env = {
      ...ORIGINAL_ENV,
      FEATURES: '',
      ENABLED_FEATURES: 'webSearch,suggestNewCategories',
    };

    const config = await import('../src/config');
    expect(config.getEnabledTools()).toContain('webSearch');
    expect(config.isFeatureEnabled('suggestNewCategories')).toBe(true);
  });

  test('supports ENABLED_FEATURES JSON array', async () => {
    process.env = {
      ...ORIGINAL_ENV,
      FEATURES: '',
      ENABLED_FEATURES: '["disableRateLimiter"]',
    };

    const config = await import('../src/config');
    expect(config.isFeatureEnabled('disableRateLimiter')).toBe(true);
  });

  test('parses LLM timeout and OpenRouter tool-calling env values', async () => {
    process.env = {
      ...ORIGINAL_ENV,
      LLM_TIMEOUT_MS: '45000',
      OPENROUTER_ENABLE_TOOL_CALLING: 'true',
    };

    const config = await import('../src/config');
    expect(config.llmTimeoutMs).toBe(45000);
    expect(config.openrouterEnableToolCalling).toBe(true);
  });

  test('parses Requesty tool-calling env value', async () => {
    process.env = {
      ...ORIGINAL_ENV,
      REQUESTY_ENABLE_TOOL_CALLING: 'true',
    };

    const config = await import('../src/config');
    expect(config.requestyEnableToolCalling).toBe(true);
  });

  test('parses UberLLM tool-calling env value', async () => {
    process.env = {
      ...ORIGINAL_ENV,
      UBERLLM_ENABLE_TOOL_CALLING: 'true',
    };

    const config = await import('../src/config');
    expect(config.uberllmEnableToolCalling).toBe(true);
  });

  test('limits the token budget of each LLM batch', async () => {
    process.env = {
      ...ORIGINAL_ENV,
      LLM_BATCH_MAX_PROMPT_TOKENS: '2400',
    };

    const config = await import('../src/config');
    expect(config.llmBatchMaxPromptTokens).toBe(2400);
  });

  test('reads opt-in administrative web settings', async () => {
    process.env = {
      ...ORIGINAL_ENV,
      WEB_PORT: '8080',
      WEB_ADMIN_USERNAME: 'financeiro',
      WEB_ADMIN_PASSWORD: 'a-long-secret',
    };

    const config = await import('../src/config');
    expect(config.webPort).toBe(8080);
    expect(config.webAdminUsername).toBe('financeiro');
    expect(config.webAdminPassword).toBe('a-long-secret');
  });
});
