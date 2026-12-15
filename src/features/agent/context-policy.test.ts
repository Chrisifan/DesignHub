import { expect, it } from 'vitest';
import { defaultAgentSettings } from '../../platform/agent-contracts';
import { agentContextMode, resolveAgentContext } from './context-policy';

it('migrates the legacy fixed default to automatic while preserving customized budgets', () => {
  expect(agentContextMode({ ...defaultAgentSettings, context: { maxInputTokens: 16000, modelContextTokens: 20096, reservedOutputTokens: 4096 } })).toBe('auto');
  expect(agentContextMode({ ...defaultAgentSettings, context: { maxInputTokens: 24000, modelContextTokens: 32768, reservedOutputTokens: 8000 } })).toBe('manual');
});
it('uses a normal 64K input target for recognized capable models, with output and safety headroom', () => {
  const result = resolveAgentContext(defaultAgentSettings, { modelId: 'GPT 4.1' });
  expect(result).toMatchObject({ source: 'catalog', context: { maxInputTokens: 64000, modelContextTokens: 1047576, reservedOutputTokens: 4096 } });
});
it('fits automatic input/output budgets into small provider deployments', () => {
  const result = resolveAgentContext(defaultAgentSettings, { modelId: 'private-model', metadata: { modelId: 'private-model', contextWindow: 8192, maxOutputTokens: 1024, fetchedAt: '2026-12-14T00:00:00Z' } });
  expect(result.context.reservedOutputTokens).toBe(1024);
  expect(result.context.maxInputTokens).toBeLessThan(8192 - 1024);
  expect(result.context.maxInputTokens).toBeGreaterThan(1024);
});
it('keeps a manual input ceiling while respecting a known deployment window', () => {
  const result = resolveAgentContext({ ...defaultAgentSettings, contextMode: 'manual', context: { maxInputTokens: 24000, modelContextTokens: 32768, reservedOutputTokens: 8000 } }, { modelId: 'private-model', metadata: { modelId: 'private-model', contextWindow: 16384, maxOutputTokens: 4096, fetchedAt: '2026-12-14T00:00:00Z' } });
  expect(result.source).toBe('manual');
  expect(result.context.modelContextTokens).toBe(16384);
  expect(result.context.reservedOutputTokens).toBe(4096);
  expect(result.context.maxInputTokens).toBeLessThan(16384 - 4096);
});
it('keeps unknown capacity explicitly unverified and applies a conservative fallback', () => {
  const result = resolveAgentContext(defaultAgentSettings, { modelId: 'private-model' });
  expect(result.source).toBe('fallback');
  expect(result.context.maxInputTokens).toBeLessThanOrEqual(32000);
});

it('honors an explicit manual capacity override when only the public catalog is available', () => {
  const result = resolveAgentContext({ ...defaultAgentSettings, contextMode: 'manual', context: { maxInputTokens: 128000, modelContextTokens: 2000000, reservedOutputTokens: 64000 } }, { modelId: 'GPT 4.1' });
  expect(result.context.modelContextTokens).toBe(2000000);
  expect(result.context.reservedOutputTokens).toBe(64000);
});
it('honors a separately declared deployment input limit even when its total window is larger', () => {
  const result = resolveAgentContext(defaultAgentSettings, { modelId: 'private-model', metadata: { modelId: 'private-model', contextWindow: 100000, maxInputTokens: 10000, fetchedAt: '2026-12-14T00:00:00Z' } });
  expect(result.context.maxInputTokens).toBeLessThanOrEqual(10000);
  expect(result.source).toBe('provider');
});
