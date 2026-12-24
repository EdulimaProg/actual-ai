import fs from 'fs';
import os from 'os';
import path from 'path';
import OperationalDatabase from '../src/operations/operational-database';

interface ReconciliationOperation {
  id: string;
  target: Record<string, string>;
  intendedState: Record<string, string>;
}

describe('OperationalDatabase', () => {
  let directory: string;
  let database: OperationalDatabase;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-ai-fork-'));
    database = new OperationalDatabase(path.join(directory, 'operations.sqlite'));
  });

  afterEach(() => {
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('creates and records the initial operational migration', () => {
    database.migrate();

    expect(database.getAppliedMigrations()).toEqual([
      '001_initial_operational_schema',
      '002_proposals_and_audit',
      '003_merchant_research_cache',
      '004_classification_cache',
      '005_provider_rate_limits',
    ]);
  });

  it('persists a classification response by its fingerprint', () => {
    database.migrate();

    database.saveClassification('expense|drogasil 3913', 'existing', 'pharmacy');

    expect(database.getClassification('expense|drogasil 3913')).toEqual(
      expect.objectContaining({
        fingerprint: 'expense|drogasil 3913',
        responseType: 'existing',
        categoryId: 'pharmacy',
      }),
    );
  });

  it('persists provider daily quota state across application restarts', () => {
    database.migrate();
    const resetAt = new Date('2026-12-25T00:00:00.000Z');

    database.saveProviderDailyQuota('groq', 0, resetAt);

    expect(database.getProviderDailyQuota('groq')).toEqual({
      provider: 'groq',
      requestsRemaining: 0,
      resetAt,
    });
  });

  it('returns the existing operation for a repeated idempotency key', () => {
    database.migrate();

    const first = database.startOperation({
      idempotencyKey: 'categorize:budget-1:transaction-1:v1',
      operationType: 'categorize_transaction',
      target: { transactionId: 'transaction-1' },
      intendedState: { categoryId: 'category-1' },
    });
    const repeated = database.startOperation({
      idempotencyKey: 'categorize:budget-1:transaction-1:v1',
      operationType: 'categorize_transaction',
      target: { transactionId: 'transaction-1' },
      intendedState: { categoryId: 'category-1' },
    });

    expect(repeated).toEqual(first);
    expect(database.getRecoverableOperations()).toHaveLength(1);
  });

  it('marks an interrupted operation as applied only after state reconciliation', async () => {
    database.migrate();
    const operation = database.startOperation({
      idempotencyKey: 'categorize:budget-1:transaction-1:v1',
      operationType: 'categorize_transaction',
      target: { transactionId: 'transaction-1' },
      intendedState: { categoryId: 'category-1' },
    });

    const reconciled = await database.reconcileInterruptedOperations((
      pending: ReconciliationOperation,
    ) => {
      expect(pending.id).toBe(operation.id);
      expect(pending.target).toEqual({ transactionId: 'transaction-1' });
      expect(pending.intendedState).toEqual({ categoryId: 'category-1' });
      return Promise.resolve('APPLIED');
    });

    expect(reconciled).toEqual([operation.id]);
    expect(database.getOperation(operation.id)?.status).toBe('APPLIED');
  });
});
