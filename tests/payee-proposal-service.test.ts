import fs from 'fs';
import os from 'os';
import path from 'path';
import OperationalDatabase from '../src/operations/operational-database';
import PayeeNormalizer from '../src/payee-normalizer';
import PayeeProposalService from '../src/payee-proposal-service';

describe('PayeeProposalService', () => {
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

  it('stores one assisted proposal for an exact normalized payee duplicate', () => {
    const service = new PayeeProposalService(database, new PayeeNormalizer());

    const created = service.createExactDuplicateProposals([
      { id: '1', name: 'Assaí Atacadista' },
      { id: '2', name: 'ASSAI-ATACADISTA' },
    ]);

    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      automationType: 'payee_normalization',
      resourceType: 'payee_equivalence',
      resourceId: 'assai atacadista',
      status: 'PENDING',
      proposedChange: { payeeIds: ['1', '2'] },
    });
    expect(database.getProposalEvents(created[0].id)).toHaveLength(1);
    expect(database.getAutomationPolicy('payee_normalization')).toMatchObject({
      mode: 'ASSISTED',
    });
  });

  it('does not create a duplicate pending proposal for the same equivalence candidate', () => {
    const service = new PayeeProposalService(database, new PayeeNormalizer());
    const payees = [
      { id: '1', name: 'Assaí Atacadista' },
      { id: '2', name: 'ASSAI-ATACADISTA' },
    ];

    service.createExactDuplicateProposals(payees);
    expect(service.createExactDuplicateProposals(payees)).toEqual([]);
  });
});
