import { expect, it } from 'vitest';
import { compileAgentPlannerContext, selectMessagesForCompaction } from './context-compaction';

it('compacts machine-derived context even with one user message while preserving current instructions and image identities', () => {
  const result = compileAgentPlannerContext({
    recentMessages: [{ id: 'user', role: 'user', text: 'Keep both product photos and change the title.', createdAt: '' }],
    required: [{ id: 'project', text: 'Repeated machine metadata '.repeat(100) }],
    requiredFallback: [{ id: 'project', text: 'Project brief unchanged. Reference IDs: asset-one, asset-two. Full dimensions/catalog are available through read-project.' }],
    optional: [], maxInputTokens: 400, countTokens: text => text.length,
  });
  expect(result.text).toContain('Keep both product photos and change the title.');
  expect(result.text).toContain('asset-one, asset-two');
  expect(result.structuralCompaction).toBe(true);
  expect(result.estimatedTokens).toBeLessThanOrEqual(400);
});
it('does not silently shorten the current user request to fit a small window', () => {
  expect(() => compileAgentPlannerContext({ recentMessages: [{ id: 'user', role: 'user', text: 'Required instruction '.repeat(100), createdAt: '' }], required: [], requiredFallback: [], optional: [], maxInputTokens: 400, countTokens: text => text.length })).toThrow('CONTEXT_REQUIRED_TOO_LARGE');
});

it('does not claim coverage for a message that cannot fit whole', () => {
  const messages = Array.from({ length: 6 }, (_, index) => ({ id: `message-${index}`, role: 'user' as const, text: index === 0 ? 'Complete instructions '.repeat(100) : 'Recent instruction', createdAt: '' }));
  expect(selectMessagesForCompaction(messages, undefined, { maxCharacters: 1000 })).toBeUndefined();
  expect(messages[0]!.text).toHaveLength(2200);
});
