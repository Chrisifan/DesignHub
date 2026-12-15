// @vitest-environment node
import { expect, it } from 'vitest';
import { createProviderModelContextCache } from './provider-model-context-cache';
it('binds draft discovery metadata to provider, endpoint and credential without exporting credentials', () => {
  const cache = createProviderModelContextCache();
  const scope = { connectionId: 'openai' as const, baseUrl: 'https://proxy.example/v1/', apiKey: 'secret' };
  const limits = { model: { modelId: 'model', contextWindow: 65536, fetchedAt: '2026-12-14T00:00:00Z' } };
  cache.remember(scope, limits);
  expect(cache.read({ ...scope, baseUrl: 'https://proxy.example/v1' })).toEqual(limits);
  expect(cache.read({ ...scope, apiKey: 'different' })).toBeUndefined();
  expect(cache.read({ ...scope, baseUrl: 'https://other.example/v1' })).toBeUndefined();
  expect(cache.read({ ...scope, connectionId: 'anthropic' })).toBeUndefined();
  expect(JSON.stringify(cache.read(scope))).not.toContain('secret');
  limits.model.contextWindow = 999999;
  expect(cache.read(scope)?.model.contextWindow).toBe(65536);
});
