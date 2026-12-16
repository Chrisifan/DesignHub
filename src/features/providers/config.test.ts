import { expect, it } from 'vitest';

import { defaultProviderToolCapabilities, normalizeProviderConfig, normalizeProviderConfigs, normalizeProviderToolCapabilities, providerCredentialAccount, validateProviderToolCapability, type ProviderConfig } from './config';

it('accepts canonical conversation and image profiles with independent model maps', () => {
  expect(normalizeProviderConfig({
    conversation: {
      baseUrl: ' https://text.example.test/v1/ ',
      models: { conversation: ' chat-model ', 'vision-analysis': 'vision-model' },
    },
    image: {
      baseUrl: 'https://image.example.test/openai/v1/',
      imageTransport: 'responses',
      models: { 'image-generation': 'image-model', 'image-editing': 'edit-model' },
    },
  })).toEqual({
    conversation: {
      baseUrl: 'https://text.example.test/v1',
      models: { conversation: 'chat-model', 'vision-analysis': 'vision-model' },
    },
    image: {
      baseUrl: 'https://image.example.test/openai/v1',
      imageTransport: 'responses',
      models: { 'image-generation': 'image-model', 'image-editing': 'edit-model' },
    },
  } satisfies ProviderConfig);
});

it('persists native-search verification only for the exact provider model tested', () => {
  expect(normalizeProviderConfig({
    conversation: { baseUrl: 'https://api.anthropic.com/v1', models: { conversation: 'claude-sonnet' } },
    image: { baseUrl: '', imageTransport: 'images', models: {} },
    nativeSearch: { model: 'claude-sonnet', status: 'supported', testedAt: '2026-12-11T00:00:00.000Z' },
  })).toMatchObject({ nativeSearch: { model: 'claude-sonnet', status: 'supported', testedAt: '2026-12-11T00:00:00.000Z' } });
  expect(normalizeProviderConfig({
    conversation: { baseUrl: 'https://api.anthropic.com/v1', models: {} },
    image: { baseUrl: '', imageTransport: 'images', models: {} },
    nativeSearch: { model: 'claude-sonnet', status: 'maybe', testedAt: 'invalid' },
  })).toBeNull();
});

it('preserves a bounded native-search diagnosis and rejects arbitrary response text', () => {
  const config = { conversation: { baseUrl: 'https://api.openai.com/v1', models: { conversation: 'test-model' } }, image: { baseUrl: '', imageTransport: 'images', models: {} }, nativeSearch: { model: 'test-model', status: 'unverified', testedAt: '2026-12-14T00:00:00Z', reason: 'no-search-call' } };
  expect(normalizeProviderConfig(config)).toMatchObject({ nativeSearch: { reason: 'no-search-call' } });
  expect(normalizeProviderConfig({ ...config, nativeSearch: { ...config.nativeSearch, reason: 'raw provider response body' } })).toBeNull();
});

it('normalizes an optional model catalog while leaving legacy provider shapes unchanged', () => {
  expect(normalizeProviderConfig({
    conversation: { baseUrl: 'https://api.example.test/v1', models: { conversation: 'chat-default' }, availableModels: ['chat-default', 'chat-fast', 'chat-default'] },
    image: { baseUrl: '', imageTransport: 'images', models: {} },
  })?.conversation).toEqual({ baseUrl: 'https://api.example.test/v1', models: { conversation: 'chat-default' }, availableModels: ['chat-default', 'chat-fast'] });
  expect(normalizeProviderConfig({
    conversation: { baseUrl: 'https://legacy.example/v1', models: { conversation: 'legacy-chat' } },
    image: { baseUrl: '', imageTransport: 'images', models: {} },
  })?.conversation).toEqual({ baseUrl: 'https://legacy.example/v1', models: { conversation: 'legacy-chat' } });
});

it('migrates flat historical configuration into two profiles', () => {
  expect(normalizeProviderConfig({
    baseUrl: 'https://gateway.example.test/openai/v1/',
    imageTransport: 'responses',
    models: {
      conversation: 'chat-model',
      'vision-analysis': 'vision-model',
      'image-generation': 'image-model',
      'image-editing': 'edit-model',
    },
  })).toEqual({
    conversation: {
      baseUrl: 'https://gateway.example.test/openai/v1',
      models: { conversation: 'chat-model', 'vision-analysis': 'vision-model' },
    },
    image: {
      baseUrl: 'https://gateway.example.test/openai/v1',
      imageTransport: 'responses',
      models: { 'image-generation': 'image-model', 'image-editing': 'edit-model' },
    },
  } satisfies ProviderConfig);
});

it('derives profile-specific credential accounts', () => {
  expect(providerCredentialAccount('openai-compatible', 'conversation')).toBe('openai-compatible:conversation');
  expect(providerCredentialAccount('openai-compatible', 'image')).toBe('openai-compatible:image');
});

it('accepts native OpenAI, Anthropic, and Gemini conversation providers while retaining the compatible legacy entry', () => {
  expect(normalizeProviderConfigs({
    'openai-compatible': {
      conversation: { baseUrl: 'https://legacy.example/v1', models: { conversation: 'legacy-chat', 'vision-analysis': 'legacy-vision' } },
      image: { baseUrl: 'https://images.example/v1', imageTransport: 'responses', models: { 'image-generation': 'legacy-image' } },
    },
    openai: { conversation: { baseUrl: 'https://api.openai.com/v1', models: { conversation: 'gpt-test' } }, image: { baseUrl: '', imageTransport: 'images', models: {} } },
    anthropic: { conversation: { baseUrl: 'https://api.anthropic.com/v1', models: { conversation: 'claude-test' } }, image: { baseUrl: '', imageTransport: 'images', models: {} } },
    gemini: { conversation: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', models: { conversation: 'gemini-test' } }, image: { baseUrl: '', imageTransport: 'images', models: {} } },
  })).toEqual(expect.objectContaining({
    'openai-compatible': expect.objectContaining({ conversation: expect.objectContaining({ models: { conversation: 'legacy-chat', 'vision-analysis': 'legacy-vision' } }), image: expect.objectContaining({ models: { 'image-generation': 'legacy-image' }, imageTransport: 'responses' }) }),
    openai: expect.anything(),
    anthropic: expect.anything(),
    gemini: expect.anything(),
  }));
});

it('allows an unconfigured canonical profile for independent saving', () => {
  expect(normalizeProviderConfig({
    conversation: { baseUrl: 'https://text.example', models: {} },
    image: { baseUrl: '', imageTransport: 'images', models: {} },
  })).toEqual({
    conversation: { baseUrl: 'https://text.example', models: {} },
    image: { baseUrl: '', imageTransport: 'images', models: {} },
  });
});

it('rejects malformed profiles, unsupported fields, and cross-profile model settings', () => {
  expect(normalizeProviderConfig(null)).toBeNull();
  expect(normalizeProviderConfig({ baseUrl: '', models: {} })).toBeNull();
  expect(normalizeProviderConfig({
    conversation: { baseUrl: 'https://text.example', models: { 'image-generation': 'wrong-profile' } },
    image: { baseUrl: 'https://image.example', imageTransport: 'images', models: {} },
  })).toBeNull();
  expect(normalizeProviderConfig({
    conversation: { baseUrl: 'file:///tmp/provider', models: {} },
    image: { baseUrl: 'https://image.example', imageTransport: 'images', models: {} },
  })).toBeNull();
  expect(normalizeProviderConfig({
    conversation: { baseUrl: 'https://text.example', models: {} },
    image: { baseUrl: 'https://image.example', imageTransport: 'unknown', models: {} },
  })).toBeNull();
  expect(normalizeProviderConfig({
    conversation: { baseUrl: 'https://text.example', models: {}, extra: true },
    image: { baseUrl: 'https://image.example', imageTransport: 'images', models: {} },
  })).toBeNull();
});

it('normalizes concrete tool capabilities and rejects invalid ranges or duplicates', () => {
  const capabilities = normalizeProviderToolCapabilities([{
    tool: 'inpaint',
    supportsMask: true,
    supportsTransparency: true,
    maxWidth: 4096,
    maxBytes: 4_000_000,
    supportsRemoteCancellation: false,
    supportsStatusQuery: true,
    parameterRanges: { feather: { min: 0, max: 100 } },
  }]);
  expect(capabilities).toEqual([{
    tool: 'inpaint',
    supportsMask: true,
    supportsTransparency: true,
    maxWidth: 4096,
    maxBytes: 4_000_000,
    supportsRemoteCancellation: false,
    supportsStatusQuery: true,
    parameterRanges: { feather: { min: 0, max: 100 } },
  }]);
  expect(normalizeProviderToolCapabilities([capabilities?.[0], capabilities?.[0]])).toBeNull();
  expect(normalizeProviderToolCapabilities([{
    tool: 'inpaint', supportsMask: true, supportsTransparency: true,
    maxWidth: 0, supportsRemoteCancellation: false, supportsStatusQuery: false,
  }])).toBeNull();
});

it('validates tool, mask, dimensions, transparency and parameter range requirements', () => {
  const capabilities = [{
    tool: 'inpaint' as const,
    supportsMask: false,
    supportsTransparency: false,
    maxWidth: 1024,
    supportsRemoteCancellation: false,
    supportsStatusQuery: false,
    parameterRanges: { feather: { min: 0, max: 20 } },
  }];
  expect(validateProviderToolCapability({ tool: 'inpaint', hasMask: true }, capabilities)).toMatchObject({ ok: false, reason: 'MASK_UNSUPPORTED' });
  expect(validateProviderToolCapability({ tool: 'inpaint', requiresTransparency: true }, capabilities)).toMatchObject({ ok: false, reason: 'TRANSPARENCY_UNSUPPORTED' });
  expect(validateProviderToolCapability({ tool: 'inpaint', width: 2048 }, capabilities)).toMatchObject({ ok: false, reason: 'SIZE_UNSUPPORTED' });
  expect(validateProviderToolCapability({ tool: 'inpaint', params: { feather: 21 } }, capabilities)).toMatchObject({ ok: false, reason: 'PARAMETER_OUT_OF_RANGE' });
  expect(validateProviderToolCapability({ tool: 'inpaint' }, capabilities)).toMatchObject({ ok: true });
  expect(validateProviderToolCapability({ tool: 'expand' }, capabilities)).toMatchObject({ ok: false, reason: 'TOOL_UNSUPPORTED' });
});

it('declares generated outpainting masks for expand in the default capability set', () => {
  expect(validateProviderToolCapability({ tool: 'expand', hasMask: true }, defaultProviderToolCapabilities)).toMatchObject({
    ok: true,
    capability: { tool: 'expand', supportsMask: true },
  });
});
