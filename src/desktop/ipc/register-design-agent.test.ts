import { expect, it, vi } from 'vitest';
import { registerDesignAgentHandlers } from './register-design-agent';
import { designAgentChannels } from './design-agent-channels';

// Acceptance: trusted writable scope, validated references, serialized durable posts,
// explicit run ownership, and conversation availability with legacy enabled=false.
const messageFixture = (onDiagnostic?: (event: unknown) => void | Promise<void>) => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const sender = { mainFrame: { url: 'http://localhost:5173/' }, getURL: () => 'http://localhost:5173/' };
  const library = { library: { libraryId: 'library', openMode: 'writable' } };
  const runs: Array<{ id: string; libraryId: string; projectId: string; state: string }> = [];
  const submit = vi.fn(async (input) => { const run = { ...input, id: 'run', state: 'running' }; runs.push(run); return run; });
  const sendMessage = vi.fn(async (id, message, assetIds) => ({ id, message, assetIds }));
  const validateAssets = vi.fn(async (_library, _scope, ids: string[]) => ids.every((id) => id === 'asset'));
  const resolveService = vi.fn(async () => ({ runtime: { list: () => runs, get: (id: string) => runs.find((run) => run.id === id), submit, sendMessage } }));
  registerDesignAgentHandlers({ onDiagnostic, ipc: { handle: (channel: string, listener: (...args: unknown[]) => unknown) => handlers.set(channel, listener) }, getWindow: () => ({ webContents: sender }), getTrustedUrl: () => sender.mainFrame.url, getLibrary: () => library, getProjectMetadata: async (_library: unknown, id: string) => id === 'project' ? { name: 'Project' } : null, resolveService, validateAssets, loadSettings: async () => ({ enabled: false }), saveSettings: vi.fn(), chooseExport: vi.fn() } as never);
  const event = { sender, senderFrame: sender.mainFrame };
  const scope = { libraryId: 'library', projectId: 'project' };
  const post = (input: unknown, request = event) => handlers.get('design-agent:message')!(request, input);
  return { post, scope, event, library, runs, submit, sendMessage, validateAssets, resolveService };
};

it('accepts ordinary conversation with a disabled legacy flag and validates attachments', async () => {
  const f = messageFixture();
  expect(await f.post({ ...f.scope, message: 'Draw this', assetIds: ['asset'] })).toMatchObject({ id: 'run' });
  expect(f.validateAssets).toHaveBeenCalledWith(f.library, f.scope, ['asset']);
  expect(f.submit).toHaveBeenCalledWith({ ...f.scope, goal: 'Draw this', contextAssetIds: ['asset'] });
});

it('rejects untrusted, read-only, foreign, malformed and duplicate-reference messages', async () => {
  const f = messageFixture();
  expect(await f.post({ ...f.scope, message: 'Draw' }, { ...f.event, senderFrame: {} } as never)).toBeNull();
  for (const input of [{ projectId: 'foreign' }, { libraryId: 'foreign' }, { message: ' ' }, { message: 'x'.repeat(12001) }, { assetIds: ['foreign'] }, { assetIds: ['asset', 'asset'] }, { assetIds: Array.from({ length: 9 }, (_, index) => `asset-${index}`) }, { assetIds: ['/tmp/image'] }, { runId: 'foreign' }, { unexpected: true }, { preferences: { imageCount: 9 } }, { preferences: { generationRatio: '2:7' } }, { preferences: { automaticProjectName: '' } }, { preferences: { automaticProjectName: 'x'.repeat(81) } }, { preferences: { surprise: true } }]) {
    expect(await f.post({ ...f.scope, message: 'Draw', ...input })).toBeNull();
  }
  f.library.library.openMode = 'read-only';
  expect(await f.post({ ...f.scope, message: 'Draw' })).toBeNull();
  expect(f.submit).not.toHaveBeenCalled(); expect(f.sendMessage).not.toHaveBeenCalled();
});

it('carries validated composer defaults separately from visible conversation text', async () => {
  const f = messageFixture();
  const preferences = { imageCount: 2, generationRatio: '16:9', automaticProjectName: 'Untitled project' };
  await f.post({ ...f.scope, message: 'Draw', preferences });
  expect(f.submit).toHaveBeenCalledWith({ ...f.scope, goal: 'Draw', preferences });
  await f.post({ ...f.scope, message: 'Use blue', preferences: { imageCount: 1 } });
  expect(f.sendMessage).toHaveBeenCalledWith('run', 'Use blue', undefined, { imageCount: 1 });
});

it('rechecks writable scope after attachment validation before mutating a run', async () => {
  const f = messageFixture();
  f.validateAssets.mockImplementationOnce(async () => { f.library.library.openMode = 'read-only'; return true; });
  expect(await f.post({ ...f.scope, message: 'Draw', assetIds: ['asset'] })).toBeNull();
  expect(f.submit).not.toHaveBeenCalled();
});

it('serializes concurrent project posts and sends the second message to the newly persisted run', async () => {
  const f = messageFixture();
  await Promise.all([f.post({ ...f.scope, message: 'Draw' }), f.post({ ...f.scope, message: 'Use blue', assetIds: ['asset'] })]);
  expect(f.submit).toHaveBeenCalledTimes(1);
  expect(f.sendMessage).toHaveBeenCalledWith('run', 'Use blue', ['asset']);
});

it('continues an explicitly scoped finished run while a stopped or foreign run is rejected', async () => {
  const f = messageFixture();
  f.runs.push({ ...f.scope, id: 'done', state: 'completed' }, { ...f.scope, id: 'stopped', state: 'stopped' }, { ...f.scope, projectId: 'foreign', id: 'foreign', state: 'running' });
  expect(await f.post({ ...f.scope, runId: 'done', message: 'More space' })).toMatchObject({ id: 'done' });
  expect(await f.post({ ...f.scope, runId: 'stopped', message: 'More space' })).toBeNull();
  expect(await f.post({ ...f.scope, runId: 'foreign', message: 'More space' })).toBeNull();
  expect(f.sendMessage).toHaveBeenCalledTimes(1);
});

it('checks trusted frame and project ownership before resolving the agent service', async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const sender = { mainFrame: { url: 'http://localhost:5173/' }, getURL: () => 'http://localhost:5173/' };
  const scope = { libraryId: 'library', projectId: 'project' };
  const library = { library: { libraryId: 'library', openMode: 'writable' } };
  const service = { runtime: { list: vi.fn(() => []) }, listMemory: vi.fn() };
  const resolveService = vi.fn(async () => service);
  const options = { ipc: { handle: (channel: string, listener: (...args: unknown[]) => unknown) => handlers.set(channel, listener) }, getWindow: () => ({ webContents: sender }), getTrustedUrl: () => sender.mainFrame.url, getLibrary: () => library, getProjectMetadata: async (_library: unknown, id: string) => id === 'project' ? { name: 'Project' } : null, resolveService, loadSettings: async () => ({ enabled: true }), saveSettings: vi.fn(), chooseExport: vi.fn() };
  registerDesignAgentHandlers(options as never);
  expect(await handlers.get(designAgentChannels.list)!({ sender, senderFrame: {} }, scope)).toBeNull();
  expect(await handlers.get(designAgentChannels.list)!({ sender, senderFrame: sender.mainFrame }, { ...scope, projectId: 'foreign' })).toBeNull();
  expect(resolveService).not.toHaveBeenCalled();
  expect(await handlers.get(designAgentChannels.list)!({ sender, senderFrame: sender.mainFrame }, scope)).toEqual([]);
  expect(service.runtime.list).toHaveBeenCalledWith('project');
});

it('serves a library-scoped runtime activity snapshot without reading project metadata or conversation history', async () => {
  const { createAgentRunRuntime } = await import('../../features/agent/run-runtime');
  const { defaultAgentBudgetLimits } = await import('../../features/agent/run-model');
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const sender = { mainFrame: { url: 'http://localhost:5173/' }, getURL: () => 'http://localhost:5173/' };
  const library = { library: { libraryId: 'library', openMode: 'read-only' } };
  const timestamp = '2026-12-07T00:00:00Z';
  const runtime = createAgentRunRuntime({
    readOnly: true, persist: vi.fn(), tools: [],
    initialRuns: [{
      version: 1, id: 'run', libraryId: 'library', projectId: 'project', goal: 'Saved conversation',
      state: 'completed', createdAt: timestamp, updatedAt: timestamp, revision: 1, planningComplete: true,
      budget: { limits: { ...defaultAgentBudgetLimits }, used: { toolExecutions: 1, imageCalls: 1, reasoningCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, estimatedCost: null, actualCost: null },
      steps: [{ id: 'step', tool: 'generate-image', params: {}, dependsOn: [], state: 'completed', attempt: 1, taskIds: ['child'] }],
      artifacts: [], approvals: [], acceptance: { status: 'unverified', checks: [] },
    }],
  });
  const getProjectMetadata = vi.fn(async () => ({ name: 'Project' }));
  const resolveService = vi.fn(async () => ({ runtime }));
  registerDesignAgentHandlers({
    ipc: { handle: (channel: string, listener: (...args: unknown[]) => unknown) => handlers.set(channel, listener) },
    getWindow: () => ({ webContents: sender }), getTrustedUrl: () => sender.mainFrame.url, getLibrary: () => library,
    getProjectMetadata, resolveService, loadSettings: vi.fn(), saveSettings: vi.fn(), chooseExport: vi.fn(),
  } as never);
  const handler = handlers.get('design-agent:list-activity');
  expect(handler).toBeTypeOf('function');
  const trusted = { sender, senderFrame: sender.mainFrame };
  expect(await handler!({ sender, senderFrame: {} }, 'library')).toBeNull();
  expect(await handler!(trusted, 'other-library')).toBeNull();
  expect(resolveService).not.toHaveBeenCalled();
  expect(await handler!(trusted, 'library')).toEqual([{
    id: 'run', libraryId: 'library', projectId: 'project', state: 'completed', revision: 1,
    updatedAt: timestamp, childTaskIds: ['child'],
  }]);
  expect(getProjectMetadata).not.toHaveBeenCalled();
});

it('rejects foreign run controls and disabled submissions before execution', async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const sender = { mainFrame: { url: 'http://localhost:5173/' }, getURL: () => 'http://localhost:5173/' };
  const submit = vi.fn(); const pause = vi.fn();
  registerDesignAgentHandlers({ ipc: { handle: (channel: string, listener: (...args: unknown[]) => unknown) => handlers.set(channel, listener) }, getWindow: () => ({ webContents: sender }), getTrustedUrl: () => sender.mainFrame.url, getLibrary: () => ({ library: { libraryId: 'library', openMode: 'writable' } }), getProjectMetadata: async () => ({ name: 'Project' }), resolveService: async () => ({ runtime: { get: () => ({ libraryId: 'library', projectId: 'foreign' }), submit, pause } }), loadSettings: async () => ({ enabled: false }), saveSettings: vi.fn(), chooseExport: vi.fn() } as never);
  const event = { sender, senderFrame: sender.mainFrame };
  expect(await handlers.get(designAgentChannels.submit)!(event, { libraryId: 'library', projectId: 'project', goal: 'draw' })).toBeNull();
  expect(await handlers.get(designAgentChannels.control)!(event, { libraryId: 'library', projectId: 'project', runId: 'run', action: 'pause' })).toBeNull();
  expect(submit).not.toHaveBeenCalled(); expect(pause).not.toHaveBeenCalled();
});

it('returns no activity for unsupported old project metadata without starting an agent or suppressing other failures', async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const sender = { mainFrame: { url: 'http://localhost:5173/' }, getURL: () => 'http://localhost:5173/' };
  const library = { library: { libraryId: 'library', openMode: 'writable' } };
  const scope = { libraryId: 'library', projectId: 'legacy' };
  const getProjectMetadata = vi.fn(async (_library: unknown, id: string) => {
    if (id === 'legacy') throw new Error('DOCUMENT_SCHEMA_REMOVED');
    if (id === 'broken') throw new Error('EIO');
    return id === 'project' ? { name: 'Project' } : null;
  });
  const resolveService = vi.fn(async () => ({ runtime: { list: () => [{ id: 'current' }] } }));
  registerDesignAgentHandlers({ ipc: { handle: (channel: string, listener: (...args: unknown[]) => unknown) => handlers.set(channel, listener) }, getWindow: () => ({ webContents: sender }), getTrustedUrl: () => sender.mainFrame.url, getLibrary: () => library, getProjectMetadata, resolveService, loadSettings: async () => ({ enabled: true }), saveSettings: vi.fn(), chooseExport: vi.fn() } as never);
  const event = { sender, senderFrame: sender.mainFrame };
  const list = (projectId: string) => handlers.get(designAgentChannels.list)!(event, { ...scope, projectId });
  await expect(list('legacy')).resolves.toEqual([]);
  await expect(list('legacy')).resolves.toEqual([]);
  expect(resolveService).not.toHaveBeenCalled();
  await expect(list('broken')).rejects.toThrow('EIO');
  await expect(handlers.get(designAgentChannels.message)!(event, { ...scope, message: 'Draw' })).rejects.toThrow('DOCUMENT_SCHEMA_REMOVED');
  await expect(list('project')).resolves.toEqual([{ id: 'current' }]);
  resolveService.mockRejectedValueOnce(new Error('DOCUMENT_SCHEMA_REMOVED'));
  await expect(list('project')).rejects.toThrow('DOCUMENT_SCHEMA_REMOVED');
  expect(await handlers.get(designAgentChannels.list)!({ sender, senderFrame: {} }, scope)).toBeNull();
});


it('logs message admission, rejection and dispatch failures without recording user text', async () => {
  const events: Array<Record<string, unknown>> = [];
  const f = messageFixture((event) => { events.push(event as Record<string, unknown>); });
  await f.post({ ...f.scope, message: 'PRIVATE MESSAGE', assetIds: ['asset'] });
  await f.post({ ...f.scope, message: 'PRIVATE MESSAGE', assetIds: ['foreign'] });
  f.resolveService.mockRejectedValueOnce(Object.assign(new Error('PRIVATE PROVIDER ERROR'), { kind: 'http', status: 503 }));
  await expect(f.post({ ...f.scope, message: 'PRIVATE MESSAGE' })).rejects.toThrow('PRIVATE PROVIDER ERROR');
  expect(events).toEqual(expect.arrayContaining([
    expect.objectContaining({ event: 'ipc.message.received', traceId: expect.any(String), projectId: 'project' }),
    expect.objectContaining({ event: 'ipc.message.dispatched', traceId: expect.any(String) }),
    expect.objectContaining({ event: 'ipc.message.accepted', runId: 'run' }),
    expect.objectContaining({ event: 'ipc.message.rejected', reason: 'ASSETS_INVALID' }),
    expect.objectContaining({ event: 'ipc.message.failed', error: expect.objectContaining({ code: 'PROVIDER_HTTP_ERROR', status: 503 }) }),
  ]));
  expect(JSON.stringify(events)).not.toContain('PRIVATE');
});

it('validates client diagnostic events and preserves a supplied trace as the task message identity', async () => {
  const records: unknown[] = [];
  const f = messageFixture((event) => { records.push(event); });
  await f.post({ ...f.scope, traceId: 'message-from-client', message: 'PRIVATE' });
  expect(f.submit).toHaveBeenCalledWith(expect.objectContaining({ messageId: 'message-from-client' }));
  await f.post({ ...f.scope, traceId: 'message-follow-up', runId: 'run', message: 'PRIVATE' });
  expect(f.sendMessage).toHaveBeenCalledWith('run', 'PRIVATE', undefined, undefined, 'message-follow-up');
  expect(JSON.stringify(records)).not.toContain('PRIVATE');
});

it('returns persisted delivery and recovery metadata through the trusted agent IPC without changing its shape', async () => {
  const { createAgentRunRuntime } = await import('../../features/agent/run-runtime');
  const { resolveAgentDelivery } = await import('../../features/agent/run-delivery');
  const { isAgentRun } = await import('../../features/agent/run-model');
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const sender = { mainFrame: { url: 'http://localhost:5173/' }, getURL: () => 'http://localhost:5173/' };
  const library = { library: { libraryId: 'library', openMode: 'writable' } };
  let searches = 0;
  const runtime = createAgentRunRuntime({ initializeDelivery: resolveAgentDelivery, persist: async run => { expect(isAgentRun(run)).toBe(true); }, tools: [
    { name: 'search-web', validate: () => true, execute: async () => { if (++searches === 1) throw new Error('SEARCH_TIMEOUT'); return { acceptance: { status: 'passed', checks: [] } }; } },
    { name: 'generate-image', validate: () => true, execute: async ({ run }) => ({ artifacts: [{ id: 'output', projectId: run.projectId, kind: 'image', title: 'Poster', assetId: 'image' }], acceptance: { status: 'unverified', checks: [] } }) },
    { name: 'discuss', validate: () => true, execute: async () => ({ summary: 'Delivered.', acceptance: { status: 'passed', checks: [] } }) },
  ], planner: async run => run.steps.length < 2 ? { type: 'tool', step: { id: `search-${run.steps.length}`, tool: 'search-web', params: { query: 'official reference' } } }
    : run.steps.length === 2 ? { type: 'tool', step: { id: 'draw', tool: 'generate-image', params: { prompt: 'Poster' } } } : { type: 'final', text: 'Delivered.' } });
  registerDesignAgentHandlers({ ipc: { handle: (channel: string, listener: (...args: unknown[]) => unknown) => handlers.set(channel, listener) }, getWindow: () => ({ webContents: sender }), getTrustedUrl: () => sender.mainFrame.url, getLibrary: () => library, getProjectMetadata: async () => ({ name: 'Project' }), resolveService: async () => ({ runtime }), loadSettings: async () => ({ enabled: true }), saveSettings: vi.fn(), chooseExport: vi.fn() } as never);
  try {
    const event = { sender, senderFrame: sender.mainFrame };
    await handlers.get('design-agent:message')!(event, { libraryId: 'library', projectId: 'project', message: 'Create one poster' }); await runtime.flush();
    const listed = await handlers.get(designAgentChannels.list)!(event, { libraryId: 'library', projectId: 'project' });
    expect(listed).toMatchObject([{ state: 'completed', delivery: { expectedImageCount: 1 }, steps: [{ state: 'failed' }, { recoveryOf: 'search-0' }, { deliverySlotId: 'image-1' }, { state: 'completed' }] }]);
  } finally { await runtime.shutdown(); }
});
