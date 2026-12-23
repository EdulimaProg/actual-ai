import HistoricalCategoryMatcher from '../src/transaction/historical-category-matcher';
import GivenActualData from './test-doubles/given/given-actual-data';

describe('HistoricalCategoryMatcher', () => {
  const matcher = new HistoricalCategoryMatcher();

  it('reuses a consistent category for matching notes while ignoring Actual AI tags', () => {
    const historicalTransaction = GivenActualData.createTransaction(
      'historical',
      -100,
      '',
      'Compra no débito|MERCADINHO SAO LUIZ #actual-ai',
      undefined,
      undefined,
      undefined,
      false,
      'supermarket',
    );
    const pendingTransaction = GivenActualData.createTransaction(
      'pending',
      -200,
      '',
      'Compra no crédito|MERCADINHO SAO LUIZ',
    );

    expect(matcher.findCategoryId(pendingTransaction, [historicalTransaction], [])).toBe('supermarket');
  });

  it('matches an exact non-purchase banking description', () => {
    const historicalTransaction = GivenActualData.createTransaction(
      'historical',
      -100,
      '',
      'Pagamento cartão|MERCADO CENTRAL #actual-ai',
      undefined,
      undefined,
      undefined,
      false,
      'groceries',
    );
    const pendingTransaction = GivenActualData.createTransaction(
      'pending',
      -100,
      '',
      'Pagamento cartão|MERCADO CENTRAL',
    );

    expect(matcher.findCategoryId(pendingTransaction, [historicalTransaction], [])).toBe('groceries');
  });

  it('does not reuse a category when historical matches disagree or are transfers', () => {
    const target = GivenActualData.createTransaction('pending', -100, '', 'Compra no débito|DROGASIL 3913');
    const first = GivenActualData.createTransaction('first', -100, '', 'Compra no débito|DROGASIL 3913', undefined, undefined, undefined, false, 'pharmacy');
    const second = GivenActualData.createTransaction('second', -100, '', 'Compra no débito|DROGASIL 3913', undefined, undefined, undefined, false, 'groceries');
    const transfer = GivenActualData.createTransaction('transfer', -100, '', 'Transferência enviada pelo Pix|DROGASIL 3913', undefined, undefined, undefined, false, 'pharmacy');

    expect(matcher.findCategoryId(target, [first, second], [])).toBeUndefined();
    expect(matcher.findCategoryId(target, [transfer], [])).toBeUndefined();
  });
});
