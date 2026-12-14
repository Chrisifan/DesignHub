import { expect, it, vi } from 'vitest';

import { createProviderConfigLoadHandler, createProviderConfigSaveHandler, createProviderModelDiscoveryHandler, createProviderSearchProbeHandler, providerConfigLoadChannel, providerConfigSaveChannel, providerModelDiscoveryChannel, providerSearchProbeChannel } from './providers';

const trustedUrl = 'http://localhost:5173/';
const window = { webContents: { mainFrame: { url: trustedUrl }, getURL: () => trustedUrl } };
const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };

it('loads and saves provider configuration only for the trusted main frame', async () => {
  const load = vi.fn(async () => ({ 'openai-compatible': {
    conversation: { baseUrl: 'https://text.example.test/v1', models: {} },
    image: { baseUrl: 'https://image.example.test/v1', imageTransport: 'images' as const, models: {} },
  } }));
  const save = vi.fn(async () => true);
  expect(providerConfigLoadChannel).toBe('provider:config-load');
  expect(providerConfigSaveChannel).toBe('provider:config-save');
  await expect(createProviderConfigLoadHandler(window, trustedUrl, load)(event)).resolves.toEqual({ 'openai-compatible': {
    conversation: { baseUrl: 'https://text.example.test/v1', models: {} },
    image: { baseUrl: 'https://image.example.test/v1', imageTransport: 'images', models: {} },
  } });
  await expect(createProviderConfigSaveHandler(window, trustedUrl, save)(event, {
    connectionId: 'openai-compatible',
    config: {
      conversation: { baseUrl: 'https://text.example.test/v1', models: { conversation: 'chat-model' } },
      image: { baseUrl: '', imageTransport: 'images', models: {} },
    },
  })).resolves.toBe(true);
  expect(save).toHaveBeenCalledWith({
    connectionId: 'openai-compatible',
    config: {
      conversation: { baseUrl: 'https://text.example.test/v1', models: { conversation: 'chat-model' } },
      image: { baseUrl: '', imageTransport: 'images', models: {} },
    },
  });
});

it('discovers provider models only for a trusted frame and a supported provider ID', async () => {
  const discover = vi.fn(async () => ['model-a']);
  const handler = createProviderModelDiscoveryHandler(window, trustedUrl, discover);
  expect(providerModelDiscoveryChannel).toBe('provider:model-discovery');
  await expect(handler(event, { connectionId: 'anthropic' })).resolves.toEqual(['model-a']);
  await expect(handler({ ...event, senderFrame: { url: 'http://evil.test/' } }, { connectionId: 'gemini' })).resolves.toBeNull();
  await expect(handler(event, { connectionId: 'unknown' })).resolves.toBeNull();
  expect(discover).toHaveBeenCalledExactlyOnceWith('anthropic');
});

it('runs native search probes only for trusted native provider selections', async () => {
  const probe = vi.fn(async () => ({ status: 'supported' as const, sourceCount: 1 }));
  const handler = createProviderSearchProbeHandler(window, trustedUrl, probe);
  expect(providerSearchProbeChannel).toBe('provider:search-probe');
  await expect(handler(event, { connectionId: 'openai' })).resolves.toEqual({ status: 'supported', sourceCount: 1 });
  await expect(handler(event, { connectionId: 'openai-compatible' })).resolves.toBeNull();
  expect(probe).toHaveBeenCalledExactlyOnceWith('openai');
});

it('rejects untrusted frames and credential-shaped payloads before storage', async () => {
  const save = vi.fn(async () => true);
  const handler = createProviderConfigSaveHandler(window, trustedUrl, save);
  const untrusted = { sender: window.webContents, senderFrame: { url: 'http://evil.test/' } };

  await expect(handler(untrusted, { connectionId: 'openai-compatible', config: { conversation: { baseUrl: 'https://api.example.test', models: {} }, image: { baseUrl: '', imageTransport: 'images', models: {} } } })).resolves.toBe(false);
  await expect(handler(event, { connectionId: 'openai-compatible', config: { conversation: { baseUrl: 'https://api.example.test', models: {} }, image: { baseUrl: '', imageTransport: 'images', models: {} }, apiKey: 'secret' } })).resolves.toBe(false);
  expect(save).not.toHaveBeenCalled();
});

it('validates discovery drafts without writing credentials or configuration', async () => {
  const discover = vi.fn(async () => ['draft-model']);
  const handler = createProviderModelDiscoveryHandler(window, trustedUrl, discover);
  await expect(handler(event, { connectionId: 'openai', draft: { baseUrl: 'https://relay.example/v1/', apiKey: 'test-key' } })).resolves.toEqual(['draft-model']);
  expect(discover).toHaveBeenCalledWith('openai', { baseUrl: 'https://relay.example/v1', apiKey: 'test-key' });
  for (const draft of [{ baseUrl: 'http://evil.test/v1' }, { baseUrl: 'https://user:pass@example.test/v1' }, { baseUrl: 'https://example.test/v1', apiKey: 'bad\r\nheader' }, { baseUrl: 'https://example.test/v1', unknown: true }]) {
    await expect(handler(event, { connectionId: 'openai', draft })).resolves.toBeNull();
  }
  expect(discover).toHaveBeenCalledTimes(1);
});


it('forwards the image credential scope for image model discovery and rejects unknown scopes', async () => {
  const discover = vi.fn(async () => ['image-model']);
  const handler = createProviderModelDiscoveryHandler(window, trustedUrl, discover);
  await expect(handler(event, { connectionId: 'openai-compatible', draft: { baseUrl: 'https://image.example/v1', profile: 'image' } })).resolves.toEqual(['image-model']);
  expect(discover).toHaveBeenCalledExactlyOnceWith('openai-compatible', { baseUrl: 'https://image.example/v1', profile: 'image' });
  await expect(handler(event, { connectionId: 'openai-compatible', draft: { baseUrl: 'https://image.example/v1', profile: 'unknown' } })).resolves.toBeNull();
  expect(discover).toHaveBeenCalledTimes(1);
});
