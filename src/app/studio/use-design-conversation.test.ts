import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useDesignConversation } from './use-design-conversation';
import { defaultAgentBudgetLimits, type AgentRun } from '../../features/agent/run-model';

const original = window.designhub;
afterEach(() => { window.designhub = original; });
const scope = { libraryId: 'library', projectId: 'project' };
const run = (patch: Partial<AgentRun> = {}): AgentRun => ({ version: 1, id: 'run', ...scope, goal: 'Create poster', state: 'running', planningComplete: false, revision: 0, steps: [], artifacts: [], approvals: [], acceptance: { status: 'unverified', checks: [] }, budget: { limits: { ...defaultAgentBudgetLimits }, used: { toolExecutions: 0, imageCalls: 0, reasoningCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null }, createdAt: '2026-12-05T00:00:00Z', updatedAt: '2026-12-05T00:00:00Z', ...patch });

it('receives live run events without waiting for polling, ignores old/foreign events and unsubscribes', async () => {
  let receive!: (value: AgentRun) => void;
  const unsubscribe = vi.fn();
  window.designhub = { listAgentRuns: async () => [run()], sendAgentMessage: async () => run(), onAgentRunChanged: (listener) => { receive = listener; return unsubscribe; } };
  const view = renderHook(() => useDesignConversation({ ...scope, readOnly: false, notify: vi.fn() }));
  await waitFor(() => expect(view.result.current.ready).toBe(true));
  act(() => { receive(run({ updatedAt: '2026-12-05T00:00:01Z', progress: { kind: 'reply', text: 'First words' } })); });
  await waitFor(() => expect(view.result.current.runs[0]?.progress?.text).toBe('First words'));
  act(() => {
    receive(run({ projectId: 'foreign', updatedAt: '2026-12-05T00:00:03Z', progress: { text: 'FOREIGN' } }));
    receive(run({ updatedAt: '2026-12-05T00:00:00Z', progress: { text: 'OLD' } }));
  });
  await act(async () => { await new Promise((resolve) => requestAnimationFrame(resolve)); });
  expect(view.result.current.runs[0]?.progress?.text).toBe('First words');
  view.unmount(); expect(unsubscribe).toHaveBeenCalled();
});

it('sends a regular composer message as scoped guidance to the running conversation without an enable switch', async () => {
  const sendAgentMessage = vi.fn(async () => run({ pendingGuidance: true }));
  window.designhub = { listAgentRuns: vi.fn(async () => [run()]), sendAgentMessage };
  const { result } = renderHook(() => useDesignConversation({ ...scope, readOnly: false, notify: vi.fn() }));
  await waitFor(() => expect(result.current.runs).toHaveLength(1));
  await act(async () => { expect(await result.current.send('Make it blue', [], ['reference'], { imageCount: 1, generationRatio: 'original' })).toBe(true); });
  expect(sendAgentMessage).toHaveBeenCalledWith({ ...scope, traceId: expect.stringMatching(/^message-/u), runId: 'run', message: 'Make it blue', assetIds: ['reference'], preferences: { imageCount: 1, generationRatio: 'original' } });
  expect(result.current.runs[0]?.pendingGuidance).toBe(true);
});

it('imports attached bytes before submitting and never sends if attachment import fails', async () => {
  const sendAgentMessage = vi.fn<(input: import('../../platform/agent-contracts').AgentMessageInput) => Promise<AgentRun>>(async () => run());
  window.designhub = { listAgentRuns: async () => [], sendAgentMessage, importAssets: vi.fn(async () => [{ status: 'error' as const, error: 'decode', item: { name: 'ref.png' } }]) };
  const notify = vi.fn();
  const { result } = renderHook(() => useDesignConversation({ ...scope, readOnly: false, notify }));
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => { expect(await result.current.send('Use this', [{ name: 'ref.png', mimeType: 'image/png', bytes: new Uint8Array([1]), previewUrl: 'data:image/png;base64,AQ==' }], [], {})).toBe(false); });
  expect(sendAgentMessage).not.toHaveBeenCalled();
  expect(notify).toHaveBeenCalled();
});

it('prevents duplicate sends and ignores responses from a previous project', async () => {
  let resolve!: (value: AgentRun) => void;
  const sendAgentMessage = vi.fn(() => new Promise<AgentRun>((done) => { resolve = done; }));
  window.designhub = { listAgentRuns: async () => [], sendAgentMessage };
  const { result, rerender } = renderHook(({ projectId }) => useDesignConversation({ libraryId: 'library', projectId, readOnly: false, notify: vi.fn() }), { initialProps: { projectId: 'project' } });
  await waitFor(() => expect(result.current.ready).toBe(true));
  let first!: Promise<boolean>;
  act(() => { first = result.current.send('Draw', [], [], {}); });
  await act(async () => { expect(await result.current.send('Draw twice', [], [], {})).toBe(false); });
  rerender({ projectId: 'other' });
  await act(async () => { resolve(run()); await first; });
  expect(result.current.runs).toEqual([]);
  expect(sendAgentMessage).toHaveBeenCalledOnce();
});

it('stops through the current run control and blocks read-only writes', async () => {
  const controlAgentRun = vi.fn(async () => run({ state: 'stopped' }));
  const sendAgentMessage = vi.fn<(input: import('../../platform/agent-contracts').AgentMessageInput) => Promise<AgentRun>>(async () => run());
  window.designhub = { listAgentRuns: async () => [run()], sendAgentMessage, controlAgentRun };
  const { result, rerender } = renderHook(({ readOnly }) => useDesignConversation({ ...scope, readOnly, notify: vi.fn() }), { initialProps: { readOnly: false } });
  await waitFor(() => expect(result.current.runs).toHaveLength(1));
  await act(async () => { await result.current.stop(); });
  expect(controlAgentRun).toHaveBeenCalledWith({ ...scope, runId: 'run', action: 'stop' });
  rerender({ readOnly: true });
  await act(async () => { expect(await result.current.send('Draw', [], [], {})).toBe(false); });
  expect(sendAgentMessage).not.toHaveBeenCalled();
});

it('keeps a newly accepted run when an older empty list arrives afterward', async () => {
  let finishList!: (runs: AgentRun[]) => void;
  const listAgentRuns = vi.fn(async () => [] as AgentRun[]);
  window.designhub = { listAgentRuns, sendAgentMessage: async () => run() };
  const { result } = renderHook(() => useDesignConversation({ ...scope, readOnly: false, notify: vi.fn() }));
  await waitFor(() => expect(result.current.ready).toBe(true));
  listAgentRuns.mockImplementationOnce(() => new Promise<AgentRun[]>((resolve) => { finishList = resolve; }));
  let refresh!: Promise<void>;
  act(() => { refresh = result.current.refresh(); });
  await act(async () => { await result.current.send('Draw', [], [], {}); });
  await act(async () => { finishList([]); await refresh; });
  expect(result.current.runs).toHaveLength(1);
  expect(result.current.running).toBe(true);
});

it('does not replace a newer poll snapshot with the earlier send acknowledgment', async () => {
  let finishSend!: (run: AgentRun) => void;
  const listAgentRuns = vi.fn(async () => [run()]);
  window.designhub = { listAgentRuns, sendAgentMessage: () => new Promise<AgentRun>((resolve) => { finishSend = resolve; }) };
  const { result } = renderHook(() => useDesignConversation({ ...scope, readOnly: false, notify: vi.fn() }));
  await waitFor(() => expect(result.current.ready).toBe(true));
  let send!: Promise<boolean>;
  act(() => { send = result.current.send('More', [], [], {}); });
  listAgentRuns.mockResolvedValue([run({ state: 'completed', updatedAt: '2026-12-05T00:02:00Z' })]);
  await act(async () => { await result.current.refresh(); });
  await act(async () => { finishSend(run({ updatedAt: '2026-12-05T00:01:00Z' })); await send; });
  expect(result.current.runs[0]?.state).toBe('completed');
});

it('lets the conversation recover after an initial history load fails', async () => {
  const listAgentRuns = vi.fn(async () => [] as AgentRun[]).mockRejectedValueOnce(new Error('storage unavailable'));
  window.designhub = { listAgentRuns, sendAgentMessage: async () => run() };
  const { result } = renderHook(() => useDesignConversation({ ...scope, readOnly: false, notify: vi.fn() }));
  await waitFor(() => expect(result.current.loadFailed).toBe(true));
  await act(async () => { await result.current.retry(); });
  expect(result.current.ready).toBe(true);
  expect(result.current.loadFailed).toBe(false);
});

it('starts a new conversation after the latest run was explicitly stopped', async () => {
  const sendAgentMessage = vi.fn<(input: import('../../platform/agent-contracts').AgentMessageInput) => Promise<AgentRun>>(async () => run());
  window.designhub = { listAgentRuns: async () => [run({ id: 'old', state: 'completed', createdAt: '2026-12-04T00:00:00Z' }), run({ id: 'stopped', state: 'stopped' })], sendAgentMessage };
  const { result } = renderHook(() => useDesignConversation({ ...scope, readOnly: false, notify: vi.fn() }));
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => { await result.current.send('A fresh design', [], [], {}); });
  expect(sendAgentMessage.mock.calls[0]?.[0]).not.toHaveProperty('runId');
});

it('does not submit delayed guidance after leaving and reopening the same project', async () => {
  let finishImport!: (items: import('../../features/assets/import-assets').AssetImportResult[]) => void;
  const sendAgentMessage = vi.fn(async () => run());
  window.designhub = {
    listAgentRuns: async () => [run()], sendAgentMessage,
    importAssets: () => new Promise((resolve) => { finishImport = resolve; }),
  };
  const { result, rerender } = renderHook(({ projectId }) => useDesignConversation({ libraryId: 'library', projectId, readOnly: false, notify: vi.fn() }), { initialProps: { projectId: 'project' } });
  await waitFor(() => expect(result.current.ready).toBe(true));
  let sending!: Promise<boolean>;
  act(() => { sending = result.current.send('Use this new direction', [{ name: 'reference.png', mimeType: 'image/png', bytes: new Uint8Array([1]), previewUrl: 'data:image/png;base64,AQ==' }], [], {}); });
  rerender({ projectId: 'other' });
  rerender({ projectId: 'project' });
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => {
    finishImport([{ status: 'success', asset: { id: 'reference', name: 'reference.png', format: 'PNG', mimeType: 'image/png', managed: true, contentHash: 'hash' } }]);
    expect(await sending).toBe(false);
  });
  expect(sendAgentMessage).not.toHaveBeenCalled();
});

it('ignores a delayed message acknowledgment after leaving and reopening the same project', async () => {
  let finishSend!: (value: AgentRun) => void;
  window.designhub = { listAgentRuns: async () => [], sendAgentMessage: () => new Promise((resolve) => { finishSend = resolve; }) };
  const { result, rerender } = renderHook(({ projectId }) => useDesignConversation({ libraryId: 'library', projectId, readOnly: false, notify: vi.fn() }), { initialProps: { projectId: 'project' } });
  await waitFor(() => expect(result.current.ready).toBe(true));
  let sending!: Promise<boolean>;
  act(() => { sending = result.current.send('Make it blue', [], [], {}); });
  rerender({ projectId: 'other' });
  rerender({ projectId: 'project' });
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => { finishSend(run()); expect(await sending).toBe(false); });
  expect(result.current.runs).toEqual([]);
});


it('records local blocking reasons and carries one trace identity into an accepted send', async () => {
  const diagnostics: Array<Record<string, unknown>> = [];
  const sendAgentMessage = vi.fn<(input: import('../../platform/agent-contracts').AgentMessageInput) => Promise<AgentRun>>(async () => run());
  window.designhub = { listAgentRuns: async () => [], sendAgentMessage,
    recordAgentDiagnostic: async (event) => { diagnostics.push(event); return true; },
  };
  const { result, rerender } = renderHook(({ readOnly }) => useDesignConversation({ ...scope, readOnly, notify: vi.fn() }), { initialProps: { readOnly: true } });
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => { expect(await result.current.send('PRIVATE PROMPT', [], [], {})).toBe(false); });
  expect(diagnostics).toContainEqual(expect.objectContaining({ event: 'client.send.rejected', reason: 'WORKSPACE_READ_ONLY', traceId: expect.any(String) }));
  expect(sendAgentMessage).not.toHaveBeenCalled();
  rerender({ readOnly: false });
  await act(async () => { expect(await result.current.send('PRIVATE PROMPT', [], [], {})).toBe(true); });
  const posted = sendAgentMessage.mock.calls[0]![0];
  expect(diagnostics).toContainEqual(expect.objectContaining({ event: 'client.send.started', traceId: posted.traceId }));
  expect(diagnostics).toContainEqual(expect.objectContaining({ event: 'client.send.accepted', traceId: posted.traceId }));
  expect(JSON.stringify(diagnostics)).not.toContain('PRIVATE PROMPT');
});
