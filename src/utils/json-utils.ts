import { UnifiedResponse } from '../types';

function cleanJsonResponse(text: string): string {
  // If the text looks like a UUID or simple ID, return it as is
  if (/^[a-zA-Z0-9_-]+$/.test(text.trim())) {
    return text.trim();
  }

  // Remove markdown code fences and any surrounding text
  let cleaned = text.replace(/```json\n?|\n?```/g, '');
  cleaned = cleaned.trim();

  // If there are no JSON structure characters, return the trimmed text as is
  if (!/[{[]/.test(cleaned) || !/[}\]]/.test(cleaned)) {
    return cleaned;
  }

  // Remove leading characters up to first JSON structure character
  cleaned = cleaned.replace(/^[^{[]*?([{[])/, '$1');
  // Remove trailing characters after last JSON structure character
  cleaned = cleaned.replace(/([}\]])[^}\]]*$/, '$1');

  return cleaned.trim();
}

function parseLlmResponse(text: string): UnifiedResponse {
  const cleanedText = cleanJsonResponse(text);
  console.log('Cleaned LLM response:', cleanedText);

  try {
    let parsed: Partial<UnifiedResponse>;
    try {
      parsed = JSON.parse(cleanedText) as Partial<UnifiedResponse>;
    } catch {
      // If not valid JSON, check if it's a simple ID
      const trimmedText = cleanedText.trim().replace(/^"|"$/g, '');

      if (/^[a-zA-Z0-9_-]+$/.test(trimmedText)) {
        console.log(`LLM returned simple ID: "${trimmedText}"`);
        return {
          type: 'existing',
          categoryId: trimmedText,
        };
      }

      throw new Error('Response is neither valid JSON nor simple ID');
    }

    if (parsed.type === 'existing' && parsed.categoryId) {
      return { type: 'existing', categoryId: parsed.categoryId };
    }
    if (parsed.type === 'rule' && parsed.ruleName) {
      // categoryId is optional — a rule that says "leave uncategorized"
      // matches with no category assignment.
      return {
        type: 'rule',
        ...(parsed.categoryId ? { categoryId: parsed.categoryId } : {}),
        ruleName: parsed.ruleName,
      };
    }
    if (parsed.type === 'new' && parsed.newCategory) {
      return {
        type: 'new',
        newCategory: parsed.newCategory,
      };
    }
    if (parsed.type === 'unidentified') {
      return { type: 'unidentified' };
    }

    // If the response doesn't match expected format but has a categoryId,
    // default to treating it as an existing category
    if (parsed.categoryId) {
      console.log('LLM response missing type but has categoryId, treating as existing category');
      return {
        type: 'existing',
        categoryId: parsed.categoryId,
      };
    }
    if (parsed && typeof parsed === 'string') {
      return {
        type: 'existing',
        categoryId: parsed,
      };
    }

    console.error('Invalid response structure from LLM:', parsed);
    throw new Error('Invalid response format from LLM');
  } catch (parseError) {
    console.error('Failed to parse LLM response:', cleanedText, parseError);
    throw new Error('Invalid response format from LLM');
  }
}

function parseBatchLlmResponses(
  text: string,
  requestedTransactionIds: Set<string>,
): Map<string, UnifiedResponse> {
  const cleanedText = cleanJsonResponse(text);
  const parsed = JSON.parse(cleanedText) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error('Batch LLM response must be a JSON array');
  }

  const responses = new Map<string, UnifiedResponse>();
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as { id?: unknown; response?: unknown };
    if (typeof candidate.id !== 'string' || !requestedTransactionIds.has(candidate.id)) continue;
    if (responses.has(candidate.id) || candidate.response === undefined) continue;

    try {
      responses.set(candidate.id, parseLlmResponse(JSON.stringify(candidate.response)));
    } catch {
      console.warn(`Ignoring invalid batch response for transaction ${candidate.id}`);
    }
  }
  return responses;
}

export { parseLlmResponse, parseBatchLlmResponses, cleanJsonResponse };
