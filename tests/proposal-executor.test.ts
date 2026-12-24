import fs from 'fs';
import os from 'os';
import path from 'path';
import OperationalDatabase, { Proposal } from '../src/operations/operational-database';
import ProposalExecutor from '../src/operations/proposal-executor';

describe('ProposalExecutor', () => {
  let directory: string;
  let database: OperationalDatabase;
  let executor: ProposalExecutor;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-ai-executor-'));
    database = new OperationalDatabase(path.join(directory, 'operations.sqlite'));
    database.migrate();
    executor = new ProposalExecutor(database);
  });

  afterEach(() => {
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  function createApprovedCategorizationProposal() {
    database.setAutomationPolicy('categorization', 'ASSISTED', {});
    const proposal = database.createProposal({
      automationType: 'categorization',
      resourceType: 'transaction',
      resourceId: 'transaction-1',
      snapshot: { categoryId: null },
      proposedChange: { categoryId: 'category-1' },
      reason: 'Existing category matches the merchant pattern.',
    });
    return database.transitionProposal(proposal.id, 'APPROVED', 'ADMIN', 'Approved after review');
  }

  it('starts an approved proposal only after current state matches its snapshot', async () => {
    const proposal = createApprovedCategorizationProposal();

    const result = await executor.beginExecution(proposal.id, (pending: Proposal) => {
      expect(pending.snapshot).toEqual({ categoryId: null });
      return Promise.resolve(true);
    });

    expect(result.status).toBe('EXECUTING');
  });

  it('marks an approved proposal as stale when the resource changed', async () => {
    const proposal = createApprovedCategorizationProposal();

    const result = await executor.beginExecution(proposal.id, () => Promise.resolve(false));

    expect(result.status).toBe('STALE');
  });

  it('does not start a proposal when its automation is disabled', async () => {
    database.setAutomationPolicy('categorization', 'DISABLED', {});
    const proposal = database.createProposal({
      automationType: 'categorization',
      resourceType: 'transaction',
      resourceId: 'transaction-1',
      snapshot: { categoryId: null },
      proposedChange: { categoryId: 'category-1' },
      reason: 'Existing category matches the merchant pattern.',
    });
    const approved = database.transitionProposal(proposal.id, 'APPROVED', 'ADMIN', 'Approved after review');

    await expect(executor.beginExecution(approved.id, () => Promise.resolve(true)))
      .rejects.toThrow('Automation categorization is disabled');
    expect(database.getProposal(approved.id)?.status).toBe('APPROVED');
  });

  it('applies a revalidated proposal and records the final state', async () => {
    const proposal = createApprovedCategorizationProposal();
    const apply = jest.fn().mockResolvedValue(undefined);

    const result = await executor.execute(proposal.id, () => Promise.resolve(true), apply);

    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ status: 'EXECUTING' }));
    expect(result.status).toBe('APPLIED');
    expect(database.getProposalEvents(proposal.id).map((event) => event.toStatus)).toEqual([
      'PENDING', 'APPROVED', 'EXECUTING', 'APPLIED',
    ]);
  });

  it('records a failed application without applying it again', async () => {
    const proposal = createApprovedCategorizationProposal();

    const result = await executor.execute(
      proposal.id,
      () => Promise.resolve(true),
      () => Promise.reject(new Error('Actual API unavailable')),
    );

    expect(result.status).toBe('FAILED');
    expect(database.getProposal(proposal.id)?.status).toBe('FAILED');
  });
});
