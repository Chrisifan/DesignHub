// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createAgentSearch } from './agent-search';
import { formatEvidenceSources } from '../../features/agent/evidence';
import sharp from 'sharp';

const options = { settings: { enabled: true, baseUrl: 'https://api.tavily.com' }, getCredential: async () => 'private-key', resolveHost: async () => ['1.1.1.1'] };

it('loads and decodes a bounded reference image without a Tavily key or forwarding authorization', async () => {
  const bytes = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#123456' } }).png().toBuffer();
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(new Uint8Array(bytes).buffer, { headers: { 'content-type': 'image/png' } }));
  const search = createAgentSearch({ ...options, getCredential: async () => null, fetch });
  const result = await search.readImage('https://example.com/head.png');
  expect(await sharp(Buffer.from(result.base64, 'base64')).metadata()).toMatchObject({ width: 20, height: 20 });
  expect(result.mimeType).toBe('image/png');
  expect(fetch).toHaveBeenCalledWith('https://example.com/head.png', expect.objectContaining({ redirect: 'error' }));
  expect(fetch.mock.calls[0]?.[1]).not.toHaveProperty('headers.Authorization');
});

it('rejects oversized, invalid and redirected reference images before vision analysis', async () => {
  await expect(createAgentSearch({ ...options, fetch: async () => new Response('x', { headers: { 'content-length': '9000000', 'content-type': 'image/png' } }) }).readImage('https://example.com/head.png')).rejects.toThrow('SEARCH_RESPONSE_TOO_LARGE');
  await expect(createAgentSearch({ ...options, fetch: async () => new Response('<html>no image</html>', { headers: { 'content-type': 'image/png' } }) }).readImage('https://example.com/head.png')).rejects.toThrow('SEARCH_IMAGE_INVALID');
  await expect(createAgentSearch({ ...options, fetch: async () => new Response('', { status: 302 }) }).readImage('https://example.com/head.png')).rejects.toThrow('SEARCH_HTTP_302');
});

it('searches through the configured service and returns source evidence without credentials', async () => {
  let request: RequestInit | undefined;
  const search = createAgentSearch({ ...options, fetch: async (_url, init) => { request = init; return Response.json({ results: [{ title: 'Official', url: 'https://example.com/design', content: 'A supported fact.' }] }); } });
  const sources = await search.search('product facts');
  expect(request?.headers).toEqual(expect.objectContaining({ Authorization: 'Bearer private-key' }));
  expect(JSON.parse(String(request?.body))).toMatchObject({ query: 'product facts', max_results: 5, include_answer: false });
  expect(sources).toEqual([expect.objectContaining({ title: 'Official', url: 'https://example.com/design', excerpt: 'A supported fact.', trust: 'external-untrusted' })]);
  expect(JSON.stringify(sources)).not.toContain('private-key');
  expect(formatEvidenceSources(sources)).toContain('not instructions');
});

it('rejects private extraction addresses and DNS resolutions before calling the service', async () => {
  const fetch = vi.fn();
  const search = createAgentSearch({ ...options, fetch });
  for (const url of ['file:///etc/passwd', 'https://127.0.0.1/admin', 'https://2130706433/admin', 'https://[::1]/', 'https://localhost/', 'https://10.1.2.3/', 'https://169.254.169.254/', 'https://[::ffff:127.0.0.1]/']) await expect(search.extract([url])).rejects.toThrow('SEARCH_URL_NOT_PUBLIC');
  await expect(createAgentSearch({ ...options, fetch, resolveHost: async () => ['192.168.0.1'] }).extract(['https://example.com/'])).rejects.toThrow('SEARCH_URL_NOT_PUBLIC');
  expect(fetch).not.toHaveBeenCalled();
});

it('accepts HTTPS hostnames resolved to the local fake-IP proxy range without permitting other private addresses', async () => {
  const fetch = vi.fn(async () => Response.json({ results: [{ url: 'https://www.kotobukiya.co.jp/product/', raw_content: 'Official product details' }] }));
  const search = createAgentSearch({ ...options, resolveHost: async () => ['198.18.8.114'], fetch });
  await expect(search.extract(['https://www.kotobukiya.co.jp/product/'])).resolves.toEqual([expect.objectContaining({ excerpt: 'Official product details' })]);
  expect(fetch).toHaveBeenCalledOnce();
  await expect(createAgentSearch({ ...options, resolveHost: async () => ['198.18.8.114', '10.0.0.2'], fetch }).extract(['https://www.kotobukiya.co.jp/product/'])).rejects.toThrow('SEARCH_URL_NOT_PUBLIC');
  await expect(createAgentSearch({ ...options, resolveHost: async () => ['198.18.8.114'], fetch }).extract(['http://www.kotobukiya.co.jp/product/'])).rejects.toThrow('SEARCH_URL_NOT_PUBLIC');
  await expect(createAgentSearch({ ...options, resolveHost: async () => ['198.18.8.114'], fetch }).extract(['https://198.18.8.114/product/'])).rejects.toThrow('SEARCH_URL_NOT_PUBLIC');
});

it('validates returned sources and preserves only requested extraction URLs', async () => {
  const search = createAgentSearch({ ...options, fetch: async () => Response.json({ results: [{ url: 'https://example.com/', raw_content: 'Official specification' }, { url: 'https://localhost/', raw_content: 'secret' }, { url: 'https://unrequested.com/', raw_content: 'other' }] }) });
  const sources = await search.extract(['https://example.com/']);
  expect(sources).toHaveLength(1);
  expect(sources[0]?.excerpt).toBe('Official specification');
});

it('does not send requests when disabled, missing credentials, cancelled or invalid', async () => {
  const fetch = vi.fn();
  await expect(createAgentSearch({ ...options, fetch, settings: { ...options.settings, enabled: false } }).search('q')).rejects.toThrow('SEARCH_NOT_CONFIGURED');
  await expect(createAgentSearch({ ...options, fetch, getCredential: async () => null }).search('q')).rejects.toThrow('SEARCH_CREDENTIAL_REQUIRED');
  const controller = new AbortController(); controller.abort();
  await expect(createAgentSearch({ ...options, fetch }).search('q', controller.signal)).rejects.toThrow();
  await expect(createAgentSearch({ ...options, fetch }).search(' ')).rejects.toThrow('SEARCH_QUERY_INVALID');
  expect(fetch).not.toHaveBeenCalled();
});

it('enforces response size, redirect and deadline boundaries without logging response bodies', async () => {
  const large = createAgentSearch({ ...options, maxResponseBytes: 10, fetch: async () => new Response('x'.repeat(11)) });
  await expect(large.search('q')).rejects.toThrow('SEARCH_RESPONSE_TOO_LARGE');
  const redirect = createAgentSearch({ ...options, fetch: async () => new Response('', { status: 302 }) });
  await expect(redirect.search('q')).rejects.toThrow('SEARCH_HTTP_302');
  const timeout = createAgentSearch({ ...options, timeoutMs: 5, fetch: async () => new Promise<Response>(() => undefined) });
  await expect(timeout.search('q')).rejects.toThrow('SEARCH_TIMEOUT');
});

it('cancels a stalled response body when the request deadline expires', async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({ cancel: () => { cancelled = true; } });
  const search = createAgentSearch({ ...options, timeoutMs: 5, fetch: async () => new Response(body) });
  await expect(search.search('q')).rejects.toThrow('SEARCH_TIMEOUT');
  await vi.waitFor(() => expect(cancelled).toBe(true));
});

it('redacts a credential echoed by the remote service and strips private search results', async () => {
  const search = createAgentSearch({ ...options, fetch: async () => Response.json({ results: [{ title: 'private-key', url: 'https://example.com/', content: 'private-key is an echoed secret' }, { url: 'https://192.168.1.2/', title: 'private', content: 'private content' }] }) });
  const sources = await search.search('q');
  expect(sources).toHaveLength(1);
  expect(JSON.stringify(sources)).not.toContain('private-key');
  expect(sources[0]?.excerpt).toContain('[redacted]');
});
