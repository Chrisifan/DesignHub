import { expect, it } from 'vitest';
import { normalizeProviderConfig } from './config';
import { updateModelProfile } from './model-configuration';

const limits = { modelId: 'gpt-6.1-sol', contextWindow: 65536, maxOutputTokens: 8192, fetchedAt: '2026-12-14T00:00:00Z' };
const config = { conversation: { baseUrl: 'https://gateway.example/v1', models: { conversation: 'gpt-6.1-sol' }, modelLimits: { 'gpt-6.1-sol': limits } }, image: { baseUrl: '', imageTransport: 'images' as const, models: {} } };
it('persists validated model limits with the provider profile', () => {
  expect(normalizeProviderConfig(config)?.conversation).toMatchObject({ modelLimits: { 'gpt-6.1-sol': limits } });
  expect(normalizeProviderConfig({ ...config, conversation: { ...config.conversation, modelLimits: { 'gpt-6.1-sol': { ...limits, contextWindow: -1 } } } })).toBeNull();
});
it('keeps model metadata only while the endpoint and credential remain unchanged', () => {
  const current = normalizeProviderConfig(config)!;
  expect(current).not.toBeNull();
  expect(updateModelProfile(current, 'conversation', { baseUrl: config.conversation.baseUrl, catalog: ['gpt-6.1-sol'], assignments: config.conversation.models }).conversation).toMatchObject({ modelLimits: { 'gpt-6.1-sol': limits } });
  expect(updateModelProfile(current, 'conversation', { baseUrl: 'https://other.example/v1', catalog: ['gpt-6.1-sol'], assignments: config.conversation.models }).conversation).toMatchObject({ modelLimits: {} });
  expect(updateModelProfile(current, 'conversation', { baseUrl: config.conversation.baseUrl, catalog: ['gpt-6.1-sol'], assignments: config.conversation.models, keyChanged: true }).conversation).toMatchObject({ modelLimits: {} });
});
