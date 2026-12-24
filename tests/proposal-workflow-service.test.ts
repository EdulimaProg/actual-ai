import fs from 'fs';
import os from 'os';
import path from 'path';
import OperationalDatabase from '../src/operations/operational-database';
import ProposalWorkflowService from '../src/operations/proposal-workflow-service';

describe('ProposalWorkflowService', () => {
  let directory: string;
  let database: OperationalDatabase;
  let service: ProposalWorkflowService;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-ai-workflow-'));
    database = new OperationalDatabase(path.join(directory, 'operations.sqlite'));
    database.migrate();
    database.setAutomationPolicy('payee_normalization', 'ASSISTED', {});
    service = new ProposalWorkflowService(database);
  });

  afterEach(() => {
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  function createProposal() {
    return database.createProposal({
      automationType: 'payee_normalization',
      resourceType: 'payee_equivalence',
      resourceId: 'drogasil',
      snapshot: { payees: ['one', 'two'] },
      proposedChange: { canonicalName: 'Drogasil' },
      reason: 'Equivalent names.',
    });
  }

  it('approves a pending proposal with the administrator decision in its audit trail', () => {
    const proposal = createProposal();

    const approved = service.approve(proposal.id, 'ADMIN', 'Confirmed after review');

    expect(approved.status).toBe('APPROVED');
    expect(database.getProposalEvents(proposal.id).at(-1)).toEqual(
      expect.objectContaining({ actor: 'ADMIN', toStatus: 'APPROVED' }),
    );
  });

  it('rejects a pending proposal and prevents its execution', async () => {
    const proposal = createProposal();

    const rejected = service.reject(proposal.id, 'ADMIN', 'Different businesses');

    expect(rejected.status).toBe('REJECTED');
    await expect(service.execute(proposal.id)).rejects.toThrow('must be APPROVED');
  });

  it('executes an approved proposal through its registered handler', async () => {
    const proposal = createProposal();
    service.approve(proposal.id, 'ADMIN', 'Confirmed');
    const apply = jest.fn().mockResolvedValue(undefined);
    service.registerHandler({
      automationType: 'payee_normalization',
      resourceType: 'payee_equivalence',
      revalidate: () => Promise.resolve(true),
      apply,
    });

    const result = await service.execute(proposal.id);

    expect(result.status).toBe('APPLIED');
    expect(apply).toHaveBeenCalledTimes(1);
  });
});
