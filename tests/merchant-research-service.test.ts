import fs from 'fs';
import os from 'os';
import path from 'path';
import MerchantResearchService from '../src/transaction/merchant-research-service';
import OperationalDatabase from '../src/operations/operational-database';
import GivenActualData from './test-doubles/given/given-actual-data';

describe('MerchantResearchService', () => {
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

  it('searches once and reuses a compact cached result for the same merchant note', async () => {
    const searchWeb = jest.fn().mockResolvedValue('Drogasil is a Brazilian pharmacy chain.');
    const service = new MerchantResearchService(database, { ask: jest.fn(), searchWeb });
    const transaction = GivenActualData.createTransaction('1', -100, '', 'Compra no crédito|DROGASIL 3913');

    const first = await service.getResearch(transaction);
    const second = await service.getResearch(transaction);

    expect(first).toBe('Drogasil is a Brazilian pharmacy chain.');
    expect(second).toBe(first);
    expect(searchWeb).toHaveBeenCalledTimes(1);
    expect(searchWeb).toHaveBeenCalledWith('DROGASIL 3913 Brasil estabelecimento');
  });
});
