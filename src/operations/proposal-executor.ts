import OperationalDatabase, { Proposal } from './operational-database';

type RevalidateProposal = (proposal: Proposal) => Promise<boolean>;

class ProposalExecutor {
  private readonly database: OperationalDatabase;

  constructor(database: OperationalDatabase) {
    this.database = database;
  }

  public async beginExecution(
    proposalId: string,
    revalidate: RevalidateProposal,
  ): Promise<Proposal> {
    const proposal = this.database.getProposal(proposalId);
    if (!proposal) {
      throw new Error(`Proposal ${proposalId} not found`);
    }
    if (proposal.status !== 'APPROVED') {
      throw new Error(`Proposal ${proposalId} must be APPROVED before execution`);
    }

    const policy = this.database.getAutomationPolicy(proposal.automationType);
    if (policy?.mode === 'DISABLED') {
      throw new Error(`Automation ${proposal.automationType} is disabled`);
    }

    if (!await revalidate(proposal)) {
      return this.database.transitionProposal(
        proposal.id,
        'STALE',
        'SYSTEM',
        'Current resource state differs from the proposal snapshot.',
      );
    }

    return this.database.transitionProposal(
      proposal.id,
      'EXECUTING',
      'SYSTEM',
      'Current resource state matches the proposal snapshot.',
    );
  }
}

export default ProposalExecutor;
