import { expect, it } from 'vitest';
import { createOpenAICompatibleAdapter, type ChatRequest, type ChatToolDefinition, type ChatStreamEvent } from './adapter';

const tools: ChatToolDefinition[] = [{ type: 'function', function: { name: 'resize', description: 'Resize a project image', parameters: { type: 'object', properties: { width: { type: 'number' } }, required: ['width'], additionalProperties: false } } }];
const call = { id: 'call-1', type: 'function', function: { name: 'resize', arguments: '{"width":200}' } } as const;
const reply = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const nativeRequest: ChatRequest = { toolMode: 'native', tools, messages: [{ role: 'user', content: 'Resize this image' }] };

it('sends native tools and preserves a tool-only response and token usage', async () => {
  let body: Record<string, unknown> = {};
  const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'key', fetch: async (_url, init) => {
    body = JSON.parse(String(init?.body));
    return reply({ choices: [{ message: { content: null, tool_calls: [call] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 9, completion_tokens: 4, total_tokens: 13 } });
  } });
  const result = await adapter.chat(nativeRequest);
  expect(body.tools).toEqual(tools);
  expect(result).toMatchObject({ text: '', toolCalls: [call], usage: { promptTokens: 9, completionTokens: 4, totalTokens: 13 } });
});

it('serializes tool responses with their call id for the next model turn', async () => {
  let messages: unknown;
  const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'key', fetch: async (_url, init) => {
    messages = JSON.parse(String(init?.body)).messages;
    return reply({ choices: [{ message: { content: 'Done' } }] });
  } });
  const history: ChatRequest['messages'] = [{ role: 'assistant', content: null, tool_calls: [call] }, { role: 'tool', tool_call_id: 'call-1', content: '{"assetId":"resized"}' }];
  await adapter.chat({ ...nativeRequest, messages: history });
  expect(messages).toEqual(history);
});

it('uses only the explicitly requested structured protocol and normalizes its actions', async () => {
  let body: Record<string, unknown> = {};
  const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'key', fetch: async (_url, init) => {
    body = JSON.parse(String(init?.body));
    return reply({ choices: [{ message: { content: JSON.stringify({ tool: 'resize', params: { width: 200 } }) } }] });
  } });
  const result = await adapter.chat({ ...nativeRequest, toolMode: 'structured' } as ChatRequest);
  expect(body.tools).toBeUndefined();
  expect(JSON.stringify(body.messages)).toContain('params');
  expect(result).toMatchObject({ text: '', toolCalls: [{ ...call, id: 'structured-tool-call' }] });
});

it('rejects structured tool batches including the old array protocol', async () => {
  const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'key', fetch: async () =>
    reply({ choices: [{ message: { content: JSON.stringify({ text: 'Next', toolCalls: [{ id: 'call-1', name: 'resize', arguments: { width: 200 } }] }) } }] }) });
  await expect(adapter.chat({ ...nativeRequest, toolMode: 'structured' })).rejects.toMatchObject({ kind: 'invalid_response' });
});

it('rejects malformed or undeclared native calls without resending the request', async () => {
  let count = 0;
  const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'key', fetch: async () => {
    count++;
    return reply({ choices: [{ message: { content: null, tool_calls: [{ ...call, function: { name: 'shell', arguments: '{}' } }] } }] });
  } });
  await expect(adapter.chat(nativeRequest)).rejects.toMatchObject({ kind: 'invalid_response' });
  expect(count).toBe(1);
});

it('assembles interleaved stream arguments and exposes complete calls only at finish', async () => {
  const payloads = [
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-1', type: 'function', function: { name: 'resize', arguments: '{"width":' } }, { index: 1, id: 'call-2', type: 'function', function: { name: 'resize', arguments: '{"width":' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 1, function: { arguments: '300}' } }, { index: 0, function: { arguments: '200}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    { choices: [], usage: { total_tokens: 30 } },
  ];
  const stream = payloads.map((value) => `data: ${JSON.stringify(value)}\n\n`).join('') + 'data: [DONE]\n\n';
  const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'key', fetch: async () => new Response(stream, { headers: { 'content-type': 'text/event-stream' } }) });
  const events: ChatStreamEvent[] = [];
  for await (const event of adapter.streamChat(nativeRequest)) events.push(event);
  expect(events.flatMap((event) => event.toolCalls ?? [])).toEqual([call, { ...call, id: 'call-2', function: { name: 'resize', arguments: '{"width":300}' } }]);
  expect(events.at(-1)).toMatchObject({ usage: { totalTokens: 30 } });
});

it('rejects an interrupted native stream rather than exposing partial executable calls', async () => {
  const data = `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-1', type: 'function', function: { name: 'resize', arguments: '{"width":' } }] } }] })}\n\ndata: [DONE]\n\n`;
  const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'key', fetch: async () => new Response(data) });
  await expect(adapter.streamChat(nativeRequest)[Symbol.asyncIterator]().next()).rejects.toMatchObject({ kind: 'invalid_response' });
});

it('handles structured streaming and serializes structured tool results without native fields', async () => {
  let body: Record<string, unknown> = {};
  const text = JSON.stringify({ tool: 'resize', params: { width: 200 } });
  const frames = [{ choices: [{ delta: { content: text.slice(0, 30) } }] }, { choices: [{ delta: { content: text.slice(30) }, finish_reason: 'stop' }] }];
  const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'key', fetch: async (_url, init) => {
    body = JSON.parse(String(init?.body));
    return new Response(frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('') + 'data: [DONE]\n\n');
  } });
  const events: ChatStreamEvent[] = [];
  for await (const event of adapter.streamChat({ ...nativeRequest, toolMode: 'structured', messages: [{ role: 'assistant', content: null, tool_calls: [call] }, { role: 'tool', tool_call_id: 'call-1', content: '{"assetId":"resized"}' }] })) events.push(event);
  expect(events.flatMap((event) => event.toolCalls ?? [])).toEqual([{ ...call, id: 'structured-tool-call' }]);
  expect(events.at(-1)).toMatchObject({ text: '', finishReason: 'stop' });
  expect(events.map((event) => event.structuredDelta ?? '').join('')).toBe(text);
  expect(body.tools).toBeUndefined();
  expect((body.messages as ChatRequest['messages']).map((message) => message.role)).toEqual(['system', 'assistant', 'user']);
  expect(JSON.stringify(body.messages)).toContain('toolResult');
});

it.each([
  { calls: [{ ...call, function: { name: 'resize', arguments: '[]' } }] },
  { calls: [call, call] },
  { calls: [{ ...call, function: { name: 'resize', arguments: '{invalid' } }] },
])('rejects invalid native argument shape or duplicate call ids', async ({ calls }) => {
  const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'key', fetch: async () => reply({ choices: [{ message: { content: null, tool_calls: calls } }] }) });
  await expect(adapter.chat(nativeRequest)).rejects.toMatchObject({ kind: 'invalid_response' });
});

it('requires an explicit mode before sending tools and does not make a request', async () => {
  let count = 0;
  const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'key', fetch: async () => { count++; return reply({}); } });
  await expect(adapter.chat({ ...nativeRequest, toolMode: undefined })).rejects.toMatchObject({ kind: 'capability' });
  expect(count).toBe(0);
});

it.each(['length', 'content_filter'])('rejects non-streaming tool responses marked %s even when arguments parse', async (finishReason) => {
  const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'key', fetch: async () => reply({ choices: [{ message: { content: null, tool_calls: [call] }, finish_reason: finishReason }] }) });
  await expect(adapter.chat(nativeRequest)).rejects.toMatchObject({ kind: 'invalid_response' });
});
