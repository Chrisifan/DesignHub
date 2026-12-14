import { expect, it, vi } from 'vitest';
import { createNativeChatAdapter } from './native-adapters';

const reply = (payload: unknown): Response => Response.json(payload);

it('maps Anthropic tool calls to the normalized provider contract', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => reply({ id: 'msg_1', model: 'claude-sonnet', content: [
    { type: 'text', text: 'Searching.' },
    { type: 'tool_use', id: 'call_1', name: 'search-web', input: { query: 'latest release' } },
  ], usage: { input_tokens: 17, output_tokens: 9 }, stop_reason: 'tool_use' }));
  const adapter = createNativeChatAdapter({ provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'private-key', fetch: fetcher });
  const response = await adapter.chat({ toolMode: 'native', model: 'claude-sonnet', maxTokens: 900, messages: [{ role: 'user', content: 'Find the latest release' }], tools: [{ type: 'function', function: { name: 'search-web', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } }] });
  expect(response.text).toBe('Searching.');
  expect(response.toolCalls).toEqual([{ id: 'call_1', type: 'function', function: { name: 'search-web', arguments: '{"query":"latest release"}' } }]);
  expect(response.usage).toEqual({ promptTokens: 17, completionTokens: 9, totalTokens: 26 });
  const [url, init] = fetcher.mock.calls[0]!;
  expect(url).toBe('https://api.anthropic.com/v1/messages');
  expect(new Headers(init?.headers).get('x-api-key')).toBe('private-key');
  expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'claude-sonnet', max_tokens: 900, tools: [{ name: 'search-web' }] });
});

it('preserves image inputs in Anthropic vision requests', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => reply({ content: [{ type: 'text', text: 'A red poster' }], usage: { input_tokens: 3, output_tokens: 2 } }));
  const adapter = createNativeChatAdapter({ provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'private-key', fetch: fetcher });
  await adapter.analyzeVision({ model: 'claude-sonnet', prompt: 'Describe the image', images: [{ base64: 'cG5n', mimeType: 'image/png' }] });
  const [, init] = fetcher.mock.calls[0]!;
  expect(JSON.parse(String(init?.body))).toMatchObject({ messages: [{ content: [{ type: 'text', text: 'Describe the image' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'cG5n' } }] }] });
});

it('maps Gemini function calls and keeps its key out of the request body', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => reply({ candidates: [{ content: { parts: [{ functionCall: { name: 'read-web', args: { urls: ['https://example.com'] } } }] } }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 4, totalTokenCount: 16 } }));
  const adapter = createNativeChatAdapter({ provider: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'private-key', fetch: fetcher });
  const response = await adapter.chat({ toolMode: 'native', tools: [{ type: 'function', function: { name: 'read-web', parameters: { type: 'object' } } }], model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'Read this source' }] });
  expect(response.toolCalls).toEqual([{ id: expect.any(String), type: 'function', function: { name: 'read-web', arguments: '{"urls":["https://example.com"]}' } }]);
  const [url] = fetcher.mock.calls[0]!;
  expect(String(url)).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
  expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get('x-goog-api-key')).toBe('private-key');
  expect(response.usage).toEqual({ promptTokens: 12, completionTokens: 4, totalTokens: 16 });
});

it('uses structured tool instructions and decodes the action for native providers', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => reply({ content: [{ type: 'text', text: '{"tool":"read-web","params":{"urls":["https://example.com"]}}' }], stop_reason: 'end_turn' }));
  const adapter = createNativeChatAdapter({ provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'secret', fetch: fetcher });
  const response = await adapter.chat({ toolMode: 'structured', tools: [{ type: 'function', function: { name: 'read-web', parameters: { type: 'object' } } }], model: 'claude-test', messages: [{ role: 'user', content: 'Read this source' }] });
  expect(response.toolCalls?.[0]?.function.name).toBe('read-web');
  expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body)).system).toContain('Return one JSON object only');
});

it('rejects an interrupted Anthropic stream before publishing executable actions', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response('data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"call_1","name":"read-web"}}\n\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{}"}}\n\n'));
  const adapter = createNativeChatAdapter({ provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'secret', fetch: fetcher });
  const collect = async () => { for await (const event of adapter.streamChat({ model: 'claude-test', toolMode: 'native', tools: [{ type: 'function', function: { name: 'read-web', parameters: { type: 'object' } } }], messages: [{ role: 'user', content: 'Read' }] })) expect(event.toolCalls).toBeUndefined(); };
  await expect(collect()).rejects.toThrow('PROVIDER_TOOL_RESPONSE_INVALID');
});

it('creates an OpenAI native chat adapter on its selected API root', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => reply({ id: 'chat_1', model: 'gpt-test', choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }));
  const adapter = createNativeChatAdapter({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: 'private-key', fetch: fetcher });
  await expect(adapter.chat({ messages: [{ role: 'user', content: 'Reply OK' }] })).resolves.toMatchObject({ text: 'OK', model: 'gpt-test' });
});

it('streams Anthropic text deltas and emits a completed tool call', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response([
    'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_stream","model":"claude-sonnet","usage":{"input_tokens":8,"output_tokens":0}}}\n\n',
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello"}}\n\n',
    'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"call_stream","name":"search-web","input":{}}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\\"query\\\":\\\"news\\\"}"}}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":3},"delta":{"stop_reason":"tool_use"}}\n\n',
    'event: message_stop\ndata: {"type":"message_stop"}\n\n',
  ].join(''), { headers: { 'content-type': 'text/event-stream' } }));
  const adapter = createNativeChatAdapter({ provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'private-key', fetch: fetcher });
  const events: unknown[] = [];
  for await (const event of adapter.streamChat({ toolMode: 'native', model: 'claude-sonnet', messages: [{ role: 'user', content: 'hello' }], tools: [{ type: 'function', function: { name: 'search-web', parameters: { type: 'object' } } }] })) events.push(event);
  expect(events).toEqual([
    { text: 'Hello' },
    { text: '', toolCalls: [{ id: 'call_stream', type: 'function', function: { name: 'search-web', arguments: '{"query":"news"}' } }], model: 'claude-sonnet', usage: { promptTokens: 8, completionTokens: 3, totalTokens: 11 }, finishReason: 'tool_calls' },
  ]);
});
