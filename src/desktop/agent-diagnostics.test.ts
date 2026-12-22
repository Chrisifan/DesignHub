// @vitest-environment node
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createAgentDiagnosticWriter, currentTraceContext, withTraceContext } from './agent-diagnostics';
import { createProviderAdapterResolver } from './provider-adapter-resolver';

it('keeps overlapping provider calls linked to their own message and tool contexts', async () => {
  const records: unknown[] = [];
  const invoke = async (messageId: string) => withTraceContext({ traceId: messageId, runId: 'run', messageId, stepId: 'inspect', callId: `call-${messageId}` }, async () => {
    await new Promise((resolve) => setTimeout(resolve, messageId === 'one' ? 5 : 0));
    const adapter = await createProviderAdapterResolver({ connectionId: 'openai-compatible', environment: { baseUrl: 'https://example.test/v1', apiKey: 'private-key' }, getCredential: async () => null,
      onProviderRequest: (record) => { records.push(record); },
      createAdapter: (options) => ({
        capabilities: ['conversation'],
        chat: async () => { await options.onProviderRequest!({ ...options.getDiagnosticContext?.(), requestId: `provider-${messageId}`, path: '/chat/completions', capability: 'conversation', outcome: 'success', durationMs: 1 }); return { text: 'private output', cost: null }; },
      }) as never,
    })();
    await adapter.chat({ messages: [{ role: 'user', content: 'private prompt' }] });
  });
  await Promise.all([invoke('one'), invoke('two')]);
  expect(records).toEqual(expect.arrayContaining([
    expect.objectContaining({ requestId: 'provider-one', traceId: 'one', messageId: 'one', callId: 'call-one' }),
    expect.objectContaining({ requestId: 'provider-two', traceId: 'two', messageId: 'two', callId: 'call-two' }),
  ]));
  expect(currentTraceContext()).toEqual({});
});

it('writes ordered metadata-only lifecycle JSONL without allowing extra body fields', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'agent-diagnostics-'));
  try {
    const write = createAgentDiagnosticWriter(directory);
    await Promise.all([
      write({ timestamp: '2026-12-08T00:00:00Z', event: 'message.accepted', traceId: 'message-1', runId: 'run', messageId: 'message-1', prompt: 'PRIVATE PROMPT', apiKey: 'SECRET' } as never),
      write({ timestamp: '2026-12-08T00:00:01Z', event: 'planner.failed', traceId: 'message-1', error: { code: 'PROVIDER_HTTP_ERROR', kind: 'http', status: 524, message: 'PRIVATE BODY' } } as never),
      write({ timestamp: '2026-12-08T00:00:02Z', event: 'image.download.failed', downloadPhase: 'body', receivedBytes: 40, contentLength: 200, url: 'PRIVATE signed URL' } as never),
    ]);
    const text = await readFile(join(directory, 'agent-events.jsonl'), 'utf8');
    const lines = text.trim().split('\n').map((line) => JSON.parse(line));
    expect(lines.map((line) => line.event)).toEqual(['message.accepted', 'planner.failed', 'image.download.failed']);
    expect(lines[1].error).toEqual({ code: 'PROVIDER_HTTP_ERROR', kind: 'http', status: 524 });
    expect(lines[2]).toMatchObject({ downloadPhase: 'body', receivedBytes: 40, contentLength: 200 });
    expect(text).not.toContain('PRIVATE');
    expect(text).not.toContain('SECRET');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it('retains the original trace when a stream is cancelled from another message context', async () => {
  const records: import('../features/providers/adapter').ProviderRequestLog[] = [];
  const abort = new AbortController();
  const { createOpenAICompatibleAdapter } = await import('../features/providers/adapter');
  const adapter = await createProviderAdapterResolver({ connectionId: 'openai-compatible', environment: { baseUrl: 'https://example.test/v1', apiKey: 'private-key' }, getCredential: async () => null,
    onProviderRequest: (record) => { records.push(record); },
    createAdapter: (options) => createOpenAICompatibleAdapter({ ...options, fetch: async () => new Response(new ReadableStream({ start: (controller) => {
      controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"private"}}]}\n\n'));
    } }), { headers: { 'content-type': 'text/event-stream' } }) }),
  })();
  const iterator = await withTraceContext({ traceId: 'original', messageId: 'original' }, async () => {
    const stream = adapter.streamChat({ messages: [] }, abort.signal)[Symbol.asyncIterator]();
    await stream.next();
    return stream;
  });
  await withTraceContext({ traceId: 'new-message', messageId: 'new-message' }, async () => { abort.abort(); });
  await iterator.return?.();
  expect(records.find((record) => record.outcome === 'cancelled')).toMatchObject({ traceId: 'original', messageId: 'original' });
});
