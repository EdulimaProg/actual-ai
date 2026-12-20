import MerchantNoteExtractor from '../src/merchant-note-extractor';

describe('MerchantNoteExtractor', () => {
  const extractor = new MerchantNoteExtractor();

  it.each([
    ['Compra no débito|PAGUE MENOS@        11', 'PAGUE MENOS@        11'],
    ['Compra no crédito|DROGASIL 3913', 'DROGASIL 3913'],
    ['  COMPRA NO CRÉDITO | SUPER FRANGOLANDIA  ', 'SUPER FRANGOLANDIA'],
  ])('extracts the merchant descriptor from %s', (notes, expected) => {
    expect(extractor.extract(notes)).toBe(expected);
  });

  it('does not treat unrelated notes as a merchant descriptor', () => {
    expect(extractor.extract('PIX recebido')).toBeUndefined();
  });
});
