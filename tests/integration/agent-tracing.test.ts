// @vitest-environment node
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createAgentRunRuntime } from '../../src/features/agent/run-runtime';
import { createAgentDiagnosticWriter, withTraceContext } from '../../src/desktop/agent-diagnostics';
import { appendProviderRequestLog } from '../../src/desktop/provider-request-log';
import { createProviderAdapterResolver } from '../../src/desktop/provider-adapter-resolver';
import { createOpenAICompatibleAdapter } from '../../src/features/providers/adapter';
import { registerDesignAgentHandlers } from '../../src/desktop/ipc/register-design-agent';

it('traces a received message through a failed HTTP stream and a fresh successful follow-up', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'designhub-chain-'));
  const write = createAgentDiagnosticWriter(directory);
  let lastWrite = Promise.resolve();
  const writer: typeof write = (event) => { lastWrite = write(event); return lastWrite; };
  let fail = true;
  const runtime = createAgentRunRuntime({ persist: async () => undefined, onDiagnostic: writer, withDiagnosticContext: withTraceContext,
    tools: [{ name: 'discuss', validate: () => true, execute: async () => ({ acceptance: { status: 'passed', checks: [] } }) }],
    planner: async (run, signal) => {
      const adapter = await createProviderAdapterResolver({ connectionId: 'openai-compatible', environment: { baseUrl: 'https://example.test/v1', apiKey: 'PRIVATE KEY' }, getCredential: async () => null,
        onProviderRequest: (record) => appendProviderRequestLog(directory, record),
        createAdapter: (options) => createOpenAICompatibleAdapter({ ...options, fetch: async () => fail
          ? new Response('PRIVATE ERROR BODY', { status: 524, headers: { 'x-request-id': 'gateway-failed', 'retry-after': '120' } })
          : new Response('data: {"id":"response-ok","choices":[{"delta":{"content":"PRIVATE MODEL BODY"}}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream', 'x-request-id': 'gateway-ok' } }),
        }),
      })();
      for await (const event of adapter.streamChat({ messages: [{ role: 'user', content: run.goal }] }, signal)) expect(event).toBeDefined();
      return [{ id: 'reply', tool: 'discuss', params: { message: 'PRIVATE REPLY', purpose: 'reply' } }];
    },
  });
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const sender = { mainFrame: { url: 'http://localhost/' }, getURL: () => 'http://localhost/' };
  const library = { library: { libraryId: 'library', openMode: 'writable' } };
  registerDesignAgentHandlers({ ipc: { handle: (name: string, handler: (...args: unknown[]) => unknown) => handlers.set(name, handler) }, getWindow: () => ({ webContents: sender }), getTrustedUrl: () => sender.mainFrame.url, getLibrary: () => library, getProjectMetadata: async () => ({ name: 'Project' }),
    resolveService: async () => ({ runtime }), loadSettings: async () => ({ enabled: true }), saveSettings: async () => true, chooseExport: async () => null,
    onDiagnostic: writer, withDiagnosticContext: withTraceContext,
  } as never);
  const post = (message: string) => handlers.get('design-agent:message')!({ sender, senderFrame: sender.mainFrame }, { libraryId: 'library', projectId: 'project', traceId: message.includes('FIRST') ? 'client-first' : 'client-follow-up', message });
  try {
    await post('PRIVATE FIRST PROMPT'); await runtime.flush();
    expect(runtime.list()[0]).toMatchObject({ state: 'paused', pauseReason: 'PROVIDER_HTTP_ERROR' });
    fail = false;
    await post('PRIVATE FOLLOW UP'); await runtime.flush();
    const run = runtime.list()[0]!;
    expect(run.state).toBe('completed');
    const eventText = await vi.waitFor(async () => {
      const written = await readFile(join(directory, 'agent-events.jsonl'), 'utf8');
      const entries = written.trim().split('\n').map(line => JSON.parse(line));
      for (const message of run.messages!) {
        expect(entries).toContainEqual(expect.objectContaining({ event: 'planner.started', messageId: message.id }));
      }
      expect(entries).toContainEqual(expect.objectContaining({ event: 'planner.failed' }));
      return written;
    });
    const providerText = await readFile(join(directory, 'provider-requests.jsonl'), 'utf8');
    const events = eventText.trim().split('\n').map((line) => JSON.parse(line));
    const requests = providerText.trim().split('\n').map((line) => JSON.parse(line));
    expect(run.messages!.map((message) => message.id)).toEqual(['client-first', 'client-follow-up']);
    for (const message of run.messages!) {
      const accepted = events.find((event) => event.event === 'ipc.message.accepted' && event.messageId === message.id);
      expect(accepted).toBeDefined();
      const planned = events.find((event) => event.event === 'planner.started' && event.messageId === message.id);
      expect(planned).toBeDefined();
      const terminal = requests.find((request) => request.messageId === message.id && ['success', 'http_error'].includes(request.outcome));
      expect(terminal).toMatchObject({ runId: run.id, callId: planned.callId, traceId: message.id });
    }
    const failed = requests.find((record) => record.outcome === 'http_error');
    expect(events).toContainEqual(expect.objectContaining({ event: 'planner.failed', error: expect.objectContaining({ requestId: failed.requestId, status: 524 }) }));
    expect(eventText + providerText).not.toContain('PRIVATE');
  } finally {
    await runtime.shutdown();
    await lastWrite.catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  }
});
