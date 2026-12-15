import { describe, expect, it } from 'vitest';
import { matchModelName, resolveModelContext } from './model-context';

describe('model identity matching', () => {
  it.each(['gpt-6.1-sol', 'ChatGPT 6.1 Sol', 'OpenAI/ChatGPT_6.1_SOL', 'GPT6.1Sol'])('recognizes the user-confirmed Sol identity: %s', modelId => {
    expect(matchModelName(modelId)).toMatchObject({ canonicalModelId: 'gpt-6.1-sol', displayName: 'ChatGPT 6.1 Sol' });
  });
  it.each([
    ['GPT_4_1_MINI', 'gpt-4.1-mini'],
    ['openai/gpt-4.1', 'gpt-4.1'],
    ['Claude 4.5 Sonnet', 'claude-sonnet-4-5'],
    ['models/Gemini 2.5 Pro', 'gemini-2.5-pro'],
    ['gemni-2.5-pro', 'gemini-2.5-pro'],
    ['Claude Sonet 4.5', 'claude-sonnet-4-5'],
    ['claude-sonnet-4-5-20250929', 'claude-sonnet-4-5'],
    ['Claude Sonnet 4.5 2025-09-29', 'claude-sonnet-4-5'],
  ])('matches presentation differences and minor spelling errors across families: %s', (modelId, canonicalModelId) => {
    expect(matchModelName(modelId)).toMatchObject({ canonicalModelId });
  });
  it.each(['gpt-4.10-mini', 'gpt-41-mini', 'gpt-61-sol', 'gemini-25-pro', 'claude-sonnet-4-5-20250928', 'gpt-4.1-ultra', 'unrelated-gpt-4.1', 'gpt-6.1-sol-mini'])('does not inherit a different version or unregistered variant: %s', modelId => {
    expect(matchModelName(modelId).canonicalModelId).toBeUndefined();
  });
  it('preserves named variant identity instead of collapsing Sol, Astra, Mini and Nano', () => {
    expect(matchModelName('ChatGPT 6.2 Astra').canonicalModelId).toBe('gpt-6.2-astra');
    expect(matchModelName('ChatGPT 6.1 Astra').canonicalModelId).not.toBe('gpt-6.1-sol');
    expect(matchModelName('GPT4.1Nano').canonicalModelId).toBe('gpt-4.1-nano');
    expect(matchModelName('GPT4.1Mini').canonicalModelId).toBe('gpt-4.1-mini');
    expect(matchModelName('Claude 4.5')).toMatchObject({ match: 'ambiguous' });
    expect(resolveModelContext({ modelId: 'Claude 4.5' }).source).toBe('fallback');
  });
});

describe('model capacity provenance', () => {
  it('prefers limits from the selected deployment over the public catalog and preserves the API ID', () => {
    const result = resolveModelContext({ modelId: 'openai/gpt-4.1', metadata: { modelId: 'openai/gpt-4.1', contextWindow: 65536, maxOutputTokens: 4096, fetchedAt: '2026-12-14T00:00:00Z' } });
    expect(result).toMatchObject({ modelId: 'openai/gpt-4.1', canonicalModelId: 'gpt-4.1', source: 'provider', contextWindow: 65536, maxOutputTokens: 4096 });
  });
  it('uses a source-dated catalog entry when provider metadata is absent', () => {
    expect(resolveModelContext({ modelId: 'GPT 4.1' })).toMatchObject({ source: 'catalog', contextWindow: 1047576, maxOutputTokens: 32768, sourceUrl: expect.stringContaining('openai.com'), reviewedAt: expect.any(String) });
  });
  it('does not reuse another API model ID\'s deployment limits', () => {
    expect(resolveModelContext({ modelId: 'GPT 4.1', metadata: { modelId: 'different', contextWindow: 32000, fetchedAt: '2026-12-14T00:00:00Z' } })).toMatchObject({ source: 'catalog', contextWindow: 1047576 });
  });
  it('marks unknown names as unverified without inventing model capacity', () => {
    expect(resolveModelContext({ modelId: 'private-model-unknown' })).toMatchObject({ modelId: 'private-model-unknown', source: 'fallback', match: 'none' });
    expect(resolveModelContext({ modelId: 'private-model-unknown' }).contextWindow).toBeUndefined();
  });
});
