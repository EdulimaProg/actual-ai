import OperationalDatabase, { Proposal } from './operational-database';
import ProposalExecutor from './proposal-executor';

export interface ProposalHandler {
  automationType: string;
  resourceType: string;
  revalidate(proposal: Proposal): Promise<boolean>;
  apply(proposal: Proposal): Promise<void>;
}

class ProposalWorkflowService {
  private readonly database: OperationalDatabase;

  private readonly executor: ProposalExecutor;

  private readonly handlers = new Map<string, ProposalHandler>();

  constructor(database: OperationalDatabase, executor = new ProposalExecutor(database)) {
    this.database = database;
    this.executor = executor;
  }

  public approve(proposalId: string, actor: string, reason: string): Proposal {
    return this.database.transitionProposal(proposalId, 'APPROVED', actor, reason);
  }

  public reject(proposalId: string, actor: string, reason: string): Proposal {
    return this.database.transitionProposal(proposalId, 'REJECTED', actor, reason);
  }

  public cancel(proposalId: string, actor: string, reason: string): Proposal {
    return this.database.transitionProposal(proposalId, 'CANCELLED', actor, reason);
  }

  public registerHandler(handler: ProposalHandler): void {
    this.handlers.set(this.getHandlerKey(handler.automationType, handler.resourceType), handler);
  }

  public async execute(proposalId: string): Promise<Proposal> {
    const proposal = this.database.getProposal(proposalId);
    if (!proposal) {
      throw new Error(`Proposal ${proposalId} not found`);
    }
    if (proposal.status !== 'APPROVED') {
      throw new Error(`Proposal ${proposalId} must be APPROVED before execution`);
    }

    const handler = this.handlers.get(this.getHandlerKey(
      proposal.automationType,
      proposal.resourceType,
    ));
    if (!handler) {
      throw new Error(
        `No execution handler is registered for ${proposal.automationType}/${proposal.resourceType}`,
      );
    }
    return this.executor.execute(proposalId, handler.revalidate, handler.apply);
  }

  private getHandlerKey(automationType: string, resourceType: string): string {
    return `${automationType}:${resourceType}`;
  }
}

export default ProposalWorkflowService;
