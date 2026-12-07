import { expect, it } from 'vitest';
import { buildAgentContext, estimateContextTokens } from './context-budget';

it('always retains required constraints and selects optional context in priority order', () => {
  const result = buildAgentContext({ required: [{ id: 'goal', text: 'goal' }, { id: 'text', text: '标题必须写夏日限定' }], optional: [{ id: 'old', text: 'x'.repeat(150), priority: 0 }, { id: 'new', text: 'latest image', priority: 10 }], maxInputTokens: 65 });
  expect(result.text).toContain('标题必须写夏日限定');
  expect(result.includedIds).toContain('new');
  expect(result.omittedIds).toEqual(['old']);
  expect(result.estimatedTokens).toBeLessThanOrEqual(65);
  expect(result.estimated).toBe(true);
});

it('refuses to silently omit a required goal that cannot fit the model window', () => {
  expect(() => buildAgentContext({ required: [{ id: 'goal', text: 'a'.repeat(200) }], optional: [], modelContextTokens: 100, reservedOutputTokens: 50, imageTokens: 20 })).toThrow('CONTEXT_REQUIRED_TOO_LARGE');
});

it('supports exact counters and accounts for image and output reservations', () => {
  const result = buildAgentContext({ required: [{ id: 'goal', text: 'abcd' }], optional: [], maxInputTokens: 100, modelContextTokens: 40, reservedOutputTokens: 20, imageTokens: 8, countTokens: (text) => text.length });
  expect(result.estimated).toBe(false);
  expect(result.estimatedTokens).toBeLessThanOrEqual(20);
});

it('estimates Chinese conservatively and rejects invalid budgets or duplicate context ids', () => {
  expect(estimateContextTokens('夏日限定')).toBeGreaterThanOrEqual(4);
  expect(estimateContextTokens('{}!@#$%^')).toBeGreaterThanOrEqual(8);
  expect(() => buildAgentContext({ required: [], optional: [], maxInputTokens: -1 })).toThrow('CONTEXT_BUDGET_INVALID');
  expect(() => buildAgentContext({ required: [{ id: 'a', text: 'a' }], optional: [{ id: 'a', text: 'b' }] })).toThrow('CONTEXT_SECTION_INVALID');
});
