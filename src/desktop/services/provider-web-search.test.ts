import { expect, it, vi } from 'vitest';
import { probeProviderNativeSearch, searchProviderWeb } from './provider-web-search';
import type { ProviderRequestLog } from '../../features/providers/adapter';

const options = { connectionId: 'openai' as const, baseUrl: 'https://gateway.example/v1', apiKey: 'private-api-key', model: 'test-model', query: 'private user search query' };
const searchCall = { type: 'web_search_call', status: 'completed', action: { type: 'search', sources: [{ type: 'url', url: 'https://example.org/release', title: 'Release notes' }] } };

it('probes OpenAI Responses native web search and normalizes citations as untrusted evidence', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ output: [{ type: 'web_search_call', status: 'completed' }, { type: 'message', content: [{ type: 'output_text', text: 'A recent release note.', annotations: [{ type: 'url_citation', url: 'https://platform.openai.com/docs/changelog', title: 'Changelog' }] }] }] }));
  const result = await probeProviderNativeSearch({ connectionId: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: 'private-key', model: 'gpt-test', fetch: fetcher });
  expect(result.status).toBe('supported');
  expect(result.sources[0]).toMatchObject({ title: 'Changelog', url: 'https://platform.openai.com/docs/changelog', trust: 'external-untrusted' });
  expect(fetcher.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/responses');
  expect(JSON.stringify(result)).not.toContain('private-key');
});

it('requires an actual OpenAI web search and requests its structured source metadata', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ output: [searchCall] }));
  await probeProviderNativeSearch({ ...options, fetch: fetcher });
  const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
  expect(body.tool_choice).toEqual({ type: 'web_search' });
  expect(body.include).toContain('web_search_call.action.sources');
  expect(body.stream).toBe(false);
});

it('verifies completed search sources even when no inline citation was returned', async () => {
  const result = await searchProviderWeb({ ...options, fetch: async () => Response.json({ output: [searchCall] }) });
  expect(result.status).toBe('supported');
  expect(result.sources).toEqual([expect.objectContaining({ url: 'https://example.org/release', trust: 'external-untrusted' })]);
});

it('recognizes a completed native page-open action as a source', async () => {
  const result = await searchProviderWeb({ ...options, fetch: async () => Response.json({ output: [{ type: 'web_search_call', status: 'completed', action: { type: 'open_page', url: 'https://example.org/release' } }] }) });
  expect(result.status).toBe('supported');
  expect(result.sources[0]?.url).toBe('https://example.org/release');
});

it('does not verify citations without a completed native search call', async () => {
  const result = await searchProviderWeb({ ...options, fetch: async () => Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'From memory.', annotations: [{ type: 'url_citation', url: 'https://example.org/release' }] }] }] }) });
  expect(result).toMatchObject({ status: 'unverified', reason: 'no-search-call' });
});

it('records an unsuccessful native search event instead of treating its citations as verification', async () => {
  const records: ProviderRequestLog[] = [];
  const result = await searchProviderWeb({ ...options, onProviderRequest: record => { records.push(record); }, fetch: async () => Response.json({ output: [{ type: 'web_search_call', status: 'failed' }, { type: 'message', content: [{ type: 'output_text', text: 'Cached answer.', annotations: [{ type: 'url_citation', url: 'https://example.org/release' }] }] }] }) });
  expect(result).toMatchObject({ status: 'unverified', reason: 'no-search-call' });
  expect(records.at(-1)).toMatchObject({ searchEventCount: 1, searchEventStatuses: ['failed'], searchStatus: 'unverified' });
});

it('distinguishes a completed search with no usable sources', async () => {
  const result = await searchProviderWeb({ ...options, fetch: async () => Response.json({ output: [{ type: 'web_search_call', status: 'completed' }] }) });
  expect(result).toMatchObject({ status: 'unverified', reason: 'no-sources', sources: [] });
});

it('logs malformed successful responses without recording keys, queries or raw bodies', async () => {
  const records: ProviderRequestLog[] = [];
  const result = await searchProviderWeb({ ...options, onProviderRequest: record => { records.push(record); }, fetch: async () => new Response(`<html>${options.apiKey} ${options.query}</html>`, { headers: { 'content-type': 'text/html', 'x-request-id': 'server-search-id', authorization: options.apiKey, 'set-cookie': options.apiKey } }) });
  expect(result).toMatchObject({ status: 'unverified', reason: 'invalid-json' });
  expect(records.map(record => record.outcome)).toEqual(['started', 'response_received', 'invalid_response']);
  expect(records.at(-1)).toMatchObject({ capability: 'web-search', path: '/responses', status: 200, searchStatus: 'unverified', searchReason: 'invalid-json', responseHeaders: { 'content-type': 'text/html', 'x-request-id': 'server-search-id' } });
  expect(new Set(records.map(record => record.requestId)).size).toBe(1);
  expect(JSON.stringify(records)).not.toContain(options.apiKey);
  expect(JSON.stringify(records)).not.toContain(options.query);
  expect(JSON.stringify(records)).not.toContain('<html>');
  expect(records.at(-1)?.responseHeaders).not.toHaveProperty('set-cookie');
});

it('identifies a gateway returning Chat Completions data for a Responses request', async () => {
  const records: ProviderRequestLog[] = [];
  const result = await searchProviderWeb({ ...options, onProviderRequest: record => { records.push(record); }, fetch: async () => Response.json({ choices: [{ message: { content: 'No native search metadata.' } }] }) });
  expect(result).toMatchObject({ status: 'unverified', reason: 'unexpected-response' });
  expect(records.at(-1)).toMatchObject({ responseKeys: ['choices'], searchReason: 'unexpected-response' });
});

it('records search events and source counts for verified requests', async () => {
  const records: ProviderRequestLog[] = [];
  await searchProviderWeb({ ...options, getDiagnosticContext: () => ({ purpose: 'connection-test', traceId: 'search-probe' }), onProviderRequest: record => { records.push(record); }, fetch: async () => Response.json({ id: 'response-search', output: [searchCall] }) });
  expect(records.at(-1)).toMatchObject({ purpose: 'connection-test', traceId: 'search-probe', outcome: 'success', searchStatus: 'supported', searchEventCount: 1, searchSourceCount: 1, responseOutputTypes: ['web_search_call'] });
});

it('logs failed transport attempts without leaking the original error text', async () => {
  const records: ProviderRequestLog[] = [];
  await expect(searchProviderWeb({ ...options, onProviderRequest: record => { records.push(record); }, fetch: async () => { throw new Error(`${options.apiKey} ${options.query}`); } })).rejects.toThrow('PROVIDER_SEARCH_REQUEST_FAILED');
  expect(records.map(record => record.outcome)).toEqual(['started', 'network_error']);
  expect(JSON.stringify(records)).not.toContain(options.apiKey);
  expect(JSON.stringify(records)).not.toContain(options.query);
});

it('does not confuse unsupported tool choice with an unsupported search tool', async () => {
  await expect(searchProviderWeb({ ...options, fetch: async () => Response.json({ error: { message: 'tool_choice is not supported' } }, { status: 400 }) })).rejects.toThrow('PROVIDER_SEARCH_HTTP_400');
});

it('keeps successful search usable when diagnostic storage fails', async () => {
  const result = await searchProviderWeb({ ...options, onProviderRequest: async () => { throw new Error('disk full'); }, fetch: async () => Response.json({ output: [searchCall] }) });
  expect(result.status).toBe('supported');
});

it('uses Anthropic server-side search and reports explicit unsupported-tool responses', async () => {
  const anthropic = vi.fn<typeof fetch>(async () => Response.json({ content: [{ type: 'text', text: 'Found it.' }, { type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://example.org/release', title: 'Release notes' }] }] }));
  const result = await searchProviderWeb({ connectionId: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'secret', model: 'claude-test', query: 'release', fetch: anthropic });
  expect(result.status).toBe('supported');
  expect(result.sources[0]?.url).toBe('https://example.org/release');
  expect(anthropic).toHaveBeenCalledWith('https://api.anthropic.com/v1/messages', expect.objectContaining({ headers: expect.objectContaining({ 'anthropic-version': '2023-06-01' }) }));
  await expect(searchProviderWeb({ connectionId: 'gemini', baseUrl: 'https://google.example/v1beta', apiKey: 'secret', model: 'gemini-test', query: 'q', fetch: async () => Response.json({ error: { message: 'tool not supported' } }, { status: 400 }) })).resolves.toEqual({ status: 'unsupported', sources: [] });
});

it('reports inconclusive results separately and refuses native probing on generic compatible endpoints', async () => {
  await expect(searchProviderWeb({ connectionId: 'gemini', baseUrl: 'https://google.example/v1beta', apiKey: 'secret', model: 'gemini-test', query: 'q', fetch: async () => Response.json({ candidates: [{ content: { parts: [{ text: 'No citations returned.' }] } }] }) })).resolves.toMatchObject({ status: 'unverified', sources: [] });
  await expect(probeProviderNativeSearch({ connectionId: 'openai-compatible', baseUrl: 'https://gateway.example/v1', apiKey: 'secret', model: 'model' })).rejects.toThrow('PROVIDER_SEARCH_UNSUPPORTED');
});


it('records a provider deadline as a search timeout and gives runtime searches time beyond the probe deadline', async () => {
  vi.useFakeTimers();
  const records: ProviderRequestLog[] = [];
  try {
    const fetcher: typeof fetch = async (_url, init) => new Promise((_resolve, reject) => { init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true }); });
    const pending = searchProviderWeb({ ...options, timeoutMs: 90000, fetch: fetcher, onProviderRequest: record => { records.push(record); } });
    const rejection = expect(pending).rejects.toThrow('PROVIDER_SEARCH_TIMEOUT');
    await vi.advanceTimersByTimeAsync(31000);
    expect(records.map(record => record.outcome)).toEqual(['started']);
    await vi.advanceTimersByTimeAsync(59000); await rejection;
    expect(records.at(-1)).toMatchObject({ outcome: 'network_error', error: { code: 'PROVIDER_SEARCH_TIMEOUT' } });
  } finally { vi.useRealTimers(); }
});
