import { expect, it, vi } from 'vitest';
import { discoverProviderModels } from './provider-model-catalog';

it('discovers OpenAI-compatible models without exposing its credential in the result', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ data: [{ id: 'model-z' }, { id: 'model-a' }, { object: 'not-a-model' }] }));
  await expect(discoverProviderModels({ connectionId: 'openai-compatible', baseUrl: 'https://gateway.example/v1/', apiKey: 'secret', fetch: fetcher })).resolves.toEqual(['model-z', 'model-a']);
  expect(fetcher).toHaveBeenCalledWith('https://gateway.example/v1/models', expect.objectContaining({ headers: { authorization: 'Bearer secret' } }));
});

it('uses Anthropic model listing headers and Gemini generation capability metadata', async () => {
  const anthropic = vi.fn<typeof fetch>(async () => Response.json({ data: [{ id: 'claude-sonnet' }] }));
  await expect(discoverProviderModels({ connectionId: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'anthropic-secret', fetch: anthropic })).resolves.toEqual(['claude-sonnet']);
  expect(anthropic).toHaveBeenCalledWith('https://api.anthropic.com/v1/models?limit=100', expect.objectContaining({ headers: { 'x-api-key': 'anthropic-secret', 'anthropic-version': '2023-06-01' } }));
  const gemini = vi.fn<typeof fetch>(async () => Response.json({ models: [{ name: 'models/gemini-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed', supportedGenerationMethods: ['embedContent'] }] }));
  await expect(discoverProviderModels({ connectionId: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'google-secret', fetch: gemini })).resolves.toEqual(['gemini-flash']);
  expect(gemini.mock.calls[0]?.[0]).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100');
  expect(new Headers(gemini.mock.calls[0]?.[1]?.headers).get('x-goog-api-key')).toBe('google-secret');
});

it('reports unavailable credentials and provider catalog errors distinctly', async () => {
  await expect(discoverProviderModels({ connectionId: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: '' })).rejects.toThrow('PROVIDER_API_KEY_REQUIRED');
  await expect(discoverProviderModels({ connectionId: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: 'secret', fetch: async () => new Response('', { status: 403 }) })).rejects.toThrow('PROVIDER_MODEL_LIST_HTTP_403');
});
