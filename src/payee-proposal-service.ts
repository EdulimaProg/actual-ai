import type { APIPayeeEntity } from '@actual-app/core/src/server/api-models';
import type { Proposal } from './operations/operational-database';
import OperationalDatabase from './operations/operational-database';
import PayeeNormalizer from './payee-normalizer';

const AUTOMATION_TYPE = 'payee_normalization';
const RESOURCE_TYPE = 'payee_equivalence';

class PayeeProposalService {
  private readonly database: OperationalDatabase;

  private readonly normalizer: PayeeNormalizer;

  constructor(database: OperationalDatabase, normalizer: PayeeNormalizer) {
    this.database = database;
    this.normalizer = normalizer;
  }

  public createExactDuplicateProposals(payees: APIPayeeEntity[]): Proposal[] {
    if (!this.database.getAutomationPolicy(AUTOMATION_TYPE)) {
      this.database.setAutomationPolicy(AUTOMATION_TYPE, 'ASSISTED', {});
    }
    const namesById = new Map(payees.map((payee) => [payee.id, payee.name]));
    return this.normalizer.findExactEquivalentCandidates(payees)
      .flatMap((candidate) => {
        if (this.database.findActiveProposal(
          AUTOMATION_TYPE,
          RESOURCE_TYPE,
          candidate.normalizedName,
        )) {
          return [];
        }
        return [this.database.createProposal({
          automationType: AUTOMATION_TYPE,
          resourceType: RESOURCE_TYPE,
          resourceId: candidate.normalizedName,
          snapshot: {
            payees: candidate.payeeIds.map((id) => ({ id, name: namesById.get(id) })),
          },
          proposedChange: { payeeIds: candidate.payeeIds },
          reason: 'Payees differ only by casing, accents, punctuation, or spaces.',
        })];
      });
  }
}

export default PayeeProposalService;
