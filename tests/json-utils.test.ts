import { parseBatchLlmResponses, parseLlmResponse } from '../src/utils/json-utils';

describe('parseLlmResponse', () => {
  it('parses an existing-category response', () => {
    const result = parseLlmResponse('{"type": "existing", "categoryId": "abc"}');
    expect(result).toEqual({ type: 'existing', categoryId: 'abc' });
  });

  it('parses a rule match with a categoryId', () => {
    const result = parseLlmResponse(
      '{"type": "rule", "categoryId": "def", "ruleName": "Coffee Shop"}',
    );
    expect(result).toEqual({ type: 'rule', categoryId: 'def', ruleName: 'Coffee Shop' });
  });

  it('parses a "leave uncategorized" rule match — ruleName without categoryId', () => {
    const result = parseLlmResponse(
      '{"type": "rule", "ruleName": "Amazon leave uncategorized"}',
    );
    expect(result).toEqual({ type: 'rule', ruleName: 'Amazon leave uncategorized' });
    expect(result.categoryId).toBeUndefined();
  });

  it('treats rule match with explicit null categoryId as leave-uncategorized', () => {
    const result = parseLlmResponse(
      '{"type": "rule", "categoryId": null, "ruleName": "Skip Me"}',
    );
    expect(result.type).toBe('rule');
    expect(result.ruleName).toBe('Skip Me');
    expect(result.categoryId).toBeUndefined();
  });

  it('parses a new-category response', () => {
    const result = parseLlmResponse(
      '{"type": "new", "newCategory": {"name": "Pets", "groupName": "Home", "groupIsNew": true}}',
    );
    expect(result.type).toBe('new');
    expect(result.newCategory).toEqual({ name: 'Pets', groupName: 'Home', groupIsNew: true });
  });
});

describe('parseBatchLlmResponses', () => {
  it('returns only valid responses for requested transaction ids', () => {
    const responses = parseBatchLlmResponses(JSON.stringify([
      { id: 'transaction-1', response: { type: 'existing', categoryId: 'groceries' } },
      { id: 'unknown', response: { type: 'existing', categoryId: 'ignored' } },
      { id: 'transaction-2', response: { type: 'unidentified' } },
    ]), new Set(['transaction-1', 'transaction-2']));

    expect(responses.get('transaction-1')).toEqual({ type: 'existing', categoryId: 'groceries' });
    expect(responses.get('transaction-2')).toEqual({ type: 'unidentified' });
    expect(responses.has('unknown')).toBe(false);
  });
});
