import type { APIPayeeEntity } from '@actual-app/core/src/server/api-models';

export interface PayeeEquivalenceCandidate {
  normalizedName: string;
  payeeIds: string[];
}

class PayeeNormalizer {
  public findExactEquivalentCandidates(payees: APIPayeeEntity[]): PayeeEquivalenceCandidate[] {
    const idsByNormalizedName = payees.reduce((candidates, payee) => {
      const normalizedName = this.normalize(payee.name);
      if (!normalizedName) {
        return candidates;
      }
      candidates.set(
        normalizedName,
        [...(candidates.get(normalizedName) ?? []), payee.id],
      );
      return candidates;
    }, new Map<string, string[]>());

    return [...idsByNormalizedName.entries()]
      .filter(([, payeeIds]) => payeeIds.length > 1)
      .map(([normalizedName, payeeIds]) => ({ normalizedName, payeeIds }));
  }

  private normalize(name: string): string {
    return name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase('pt-BR')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }
}

export default PayeeNormalizer;
