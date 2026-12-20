import PayeeNormalizer from '../src/payee-normalizer';

describe('PayeeNormalizer', () => {
  const normalizer = new PayeeNormalizer();

  it('finds payees that differ only by casing, accents, punctuation, and spaces', () => {
    const candidates = normalizer.findExactEquivalentCandidates([
      { id: '1', name: 'Assaí Atacadista' },
      { id: '2', name: '  ASSAI-ATACADISTA  ' },
      { id: '3', name: 'Assaí Atacadista 001' },
    ]);

    expect(candidates).toEqual([
      {
        normalizedName: 'assai atacadista',
        payeeIds: ['1', '2'],
      },
    ]);
  });

  it('does not report a candidate for a unique or empty name', () => {
    const candidates = normalizer.findExactEquivalentCandidates([
      { id: '1', name: 'Mercado Central' },
      { id: '2', name: '   ' },
    ]);

    expect(candidates).toEqual([]);
  });
});
