import fs from 'fs';
import os from 'os';
import path from 'path';
import ClassificationCache from '../src/transaction/classification-cache';
import OperationalDatabase from '../src/operations/operational-database';
import GivenActualData from './test-doubles/given/given-actual-data';

describe('ClassificationCache', () => {
  let directory: string;
  let database: OperationalDatabase;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-ai-fork-'));
    database = new OperationalDatabase(path.join(directory, 'operations.sqlite'));
    database.migrate();
  });

  afterEach(() => {
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('reuses an existing category for an equal expense description', () => {
    const cache = new ClassificationCache(database);
    const original = GivenActualData.createTransaction(
      'first', -100, '', 'Compra no débito|DROGASIL 3913 #actual-ai',
    );
    const repeated = GivenActualData.createTransaction(
      'second', -200, '', 'Compra no crédito|DROGASIL 3913',
    );

    cache.save(original, { type: 'existing', categoryId: 'pharmacy' });

    expect(cache.get(repeated)).toEqual({ type: 'existing', categoryId: 'pharmacy' });
  });

  it('does not reuse an expense classification for an income transaction', () => {
    const cache = new ClassificationCache(database);
    const expense = GivenActualData.createTransaction(
      'expense', -100, '', 'Compra no crédito|DROGASIL 3913',
    );
    const income = GivenActualData.createTransaction(
      'income', 100, '', 'Compra no crédito|DROGASIL 3913',
    );

    cache.save(expense, { type: 'existing', categoryId: 'pharmacy' });

    expect(cache.get(income)).toBeUndefined();
  });

  it('uses a payee when the transaction has no notes', () => {
    const cache = new ClassificationCache(database);
    const original = GivenActualData.createTransaction('first', -100, 'PAGUE MENOS');
    const repeated = GivenActualData.createTransaction('second', -200, 'PAGUE MENOS');

    cache.save(original, { type: 'existing', categoryId: 'pharmacy' });

    expect(cache.get(repeated)).toEqual({ type: 'existing', categoryId: 'pharmacy' });
  });

  it('does not persist responses that cannot safely be reused', () => {
    const cache = new ClassificationCache(database);
    const transaction = GivenActualData.createTransaction(
      'new-category', -100, '', 'Compra no crédito|LOJA NOVA',
    );

    cache.save(transaction, {
      type: 'new',
      newCategory: { name: 'Nova', groupName: 'Grupo', groupIsNew: true },
    });

    expect(cache.get(transaction)).toBeUndefined();
  });

  it('does not cache an unidentified response because it must remain reprocessable', () => {
    const cache = new ClassificationCache(database);
    const transaction = GivenActualData.createTransaction(
      'unidentified', -100, '', 'Compra no crédito|LOJA NOVA',
    );

    cache.save(transaction, { type: 'unidentified' });

    expect(cache.get(transaction)).toBeUndefined();
  });
});
