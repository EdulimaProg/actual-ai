import fs from 'fs';
import os from 'os';
import path from 'path';
import OperationalDatabase from '../src/operations/operational-database';

describe('proposal persistence', () => {
  let directory: string;
  let database: OperationalDatabase;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-ai-proposal-'));
    database = new OperationalDatabase(path.join(directory, 'operations.sqlite'));
    database.migrate();
  });

  afterEach(() => {
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('creates a pending proposal with an auditable creation event', () => {
    const proposal = database.createProposal({
      automationType: 'categorization',
      resourceType: 'transaction',
      resourceId: 'transaction-1',
      snapshot: { categoryId: null },
      proposedChange: { categoryId: 'category-1' },
      reason: 'Existing category matches the merchant pattern.',
    });

    expect(proposal.status).toBe('PENDING');
    expect(database.getProposalEvents(proposal.id)).toEqual([
      expect.objectContaining({
        fromStatus: null,
        toStatus: 'PENDING',
        reason: 'Existing category matches the merchant pattern.',
      }),
    ]);
  });

  it('allows only the defined approval lifecycle transitions', () => {
    const proposal = database.createProposal({
      automationType: 'categorization',
      resourceType: 'transaction',
      resourceId: 'transaction-1',
      snapshot: { categoryId: null },
      proposedChange: { categoryId: 'category-1' },
      reason: 'Existing category matches the merchant pattern.',
    });

    expect(() => database.transitionProposal(proposal.id, 'APPLIED', 'ADMIN', 'Skip review'))
      .toThrow('Invalid proposal transition from PENDING to APPLIED');

    database.transitionProposal(proposal.id, 'APPROVED', 'ADMIN', 'Approved after review');
    database.transitionProposal(proposal.id, 'EXECUTING', 'SYSTEM', 'Data is unchanged');
    const applied = database.transitionProposal(proposal.id, 'APPLIED', 'SYSTEM', 'Applied successfully');

    expect(applied.status).toBe('APPLIED');
    expect(database.getProposalEvents(proposal.id)).toHaveLength(4);
  });

  it('prevents an applied proposal from being executed again', () => {
    const proposal = database.createProposal({
      automationType: 'categorization',
      resourceType: 'transaction',
      resourceId: 'transaction-1',
      snapshot: { categoryId: null },
      proposedChange: { categoryId: 'category-1' },
      reason: 'Existing category matches the merchant pattern.',
    });

    database.transitionProposal(proposal.id, 'APPROVED', 'ADMIN', 'Approved after review');
    database.transitionProposal(proposal.id, 'EXECUTING', 'SYSTEM', 'Data is unchanged');
    database.transitionProposal(proposal.id, 'APPLIED', 'SYSTEM', 'Applied successfully');

    expect(() => database.transitionProposal(proposal.id, 'EXECUTING', 'SYSTEM', 'Retry'))
      .toThrow('Invalid proposal transition from APPLIED to EXECUTING');
  });

  it('lists proposals by status with the most recently created first', () => {
    const pending = database.createProposal({
      automationType: 'payee_normalization',
      resourceType: 'payee_equivalence',
      resourceId: 'one',
      snapshot: {},
      proposedChange: {},
      reason: 'First proposal',
    });
    const approved = database.createProposal({
      automationType: 'payee_normalization',
      resourceType: 'payee_equivalence',
      resourceId: 'two',
      snapshot: {},
      proposedChange: {},
      reason: 'Second proposal',
    });
    database.transitionProposal(approved.id, 'APPROVED', 'ADMIN', 'Reviewed');

    expect(database.listProposals('PENDING')).toEqual([
      expect.objectContaining({ id: pending.id, status: 'PENDING' }),
    ]);
    expect(database.listProposals()).toEqual([
      expect.objectContaining({ id: approved.id }),
      expect.objectContaining({ id: pending.id }),
    ]);
  });

  it('persists automation policy changes with an audit record', () => {
    database.setAutomationPolicy('payee_normalization', 'ASSISTED', { limit: 10 }, 'ADMIN');

    expect(database.listAutomationPolicies()).toEqual([
      expect.objectContaining({ automationType: 'payee_normalization', mode: 'ASSISTED' }),
    ]);
    expect(database.getAuditLogs()).toEqual([
      expect.objectContaining({ eventType: 'automation_policy_updated', proposalId: undefined }),
    ]);
  });
});
