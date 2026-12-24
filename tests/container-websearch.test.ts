import fs from 'fs';
import os from 'os';
import path from 'path';

describe('container tool service wiring', () => {
  const ORIGINAL_ENV = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...ORIGINAL_ENV };
  });

  afterEach(() => {
    process.env = ORIGINAL_ENV;
  });

  test('creates ToolService when webSearch is enabled', async () => {
    process.env.FEATURES = '["webSearch"]';
    process.env.VALUESERP_API_KEY = 'value-serp-key';

    const mod = await import('../src/container');
    const toolService = mod.createToolService();

    expect(toolService).toBeDefined();
    expect(toolService!.getTools()).toHaveProperty('webSearch');
  });

  test('creates no ToolService when no tool is enabled', async () => {
    process.env.FEATURES = '["classifyOnStartup"]';

    const mod = await import('../src/container');

    expect(mod.createToolService()).toBeUndefined();
    expect(mod.shouldCreateMerchantResearchService()).toBe(false);
  });

  test('enables merchant research only when web search is enabled', async () => {
    process.env.FEATURES = '["webSearch"]';

    const mod = await import('../src/container');

    expect(mod.shouldCreateMerchantResearchService()).toBe(true);
  });

  test('opens the operational database only when explicitly configured', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-ai-fork-container-'));
    const databasePath = path.join(directory, 'operations.sqlite');
    process.env.OPERATIONAL_DB_PATH = databasePath;

    try {
      const mod = await import('../src/container');

      expect(mod.operationalDatabase).toBeDefined();
      expect(fs.existsSync(databasePath)).toBe(true);
      mod.operationalDatabase?.close();
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
