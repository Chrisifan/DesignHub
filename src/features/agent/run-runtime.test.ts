import { expect, it, vi } from 'vitest';
import { createAgentRunRuntime } from './run-runtime';
import { agentRequestUsage, isAgentRun, type AgentRun, type AgentRunTool } from './run-model';

const input = { libraryId: 'library', projectId: 'project', goal: 'make a product poster' };
const fixture = (tools: AgentRunTool[], extra: Partial<Parameters<typeof createAgentRunRuntime>[0]> = {}) => {
  const saved: AgentRun[] = [];
  const runtime = createAgentRunRuntime({ tools, persist: async (run) => { saved.push(structuredClone(run)); }, ...extra });
  return { runtime, saved };
};
const resize: AgentRunTool = { name: 'resize', validate: () => true, execute: async ({ run, step }) => ({ artifacts: [{ id: `artifact-${step.id}`, projectId: run.projectId, kind: 'image', assetId: 'asset', title: 'resized' }], acceptance: { status: 'passed', checks: [] } }) };

it('aborts in-flight planning at the request deadline and preserves the original message across resume', async () => {
  vi.useFakeTimers();
  try {
    let seconds = 1;
    let activeSignal: AbortSignal | undefined;
    const planner = vi.fn<NonNullable<Parameters<typeof createAgentRunRuntime>[0]['planner']>>()
      .mockImplementationOnce(async (_run, signal) => {
        activeSignal = signal;
        return new Promise(() => undefined);
      }).mockResolvedValue({ type: 'complete' });
    const f = fixture([], { planner, loadExecutionLimits: async () => ({ maxDurationSeconds: seconds }) });
    const run = await f.runtime.submit(input);
    await vi.advanceTimersByTimeAsync(1000);
    await f.runtime.flush();
    expect(activeSignal?.aborted).toBe(true);
    expect(f.runtime.get(run.id)).toMatchObject({ state: 'paused', pauseReason: 'AGENT_RUN_TIME_EXCEEDED', steps: [] });
    seconds = 5;
    await f.runtime.sendMessage(run.id, '继续');
    await f.runtime.flush();
    expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', messages: [{ id: run.messages![0]!.id }] });
  } finally { vi.useRealTimers(); }
});

it('requires a call ceiling before dispatch and preserves prior reservations when rates are changed', async () => {
  let limits: import('./run-model').AgentExecutionLimits = { maxCostMicros: 900_000 };
  const paid = vi.fn(async () => ({ actualCost: 0.21, acceptance: { status: 'passed' as const, checks: [] } }));
  const f = fixture([{ name: 'generate-image', validate: () => true, paid: true, budget: { imageCalls: 1 }, execute: paid }], {
    loadExecutionLimits: async () => limits,
  });
  const run = await f.runtime.submit({ ...input, steps: ['first', 'second'].map(id => ({ id, tool: 'generate-image', params: {} })) });
  await f.runtime.flush();
  expect(paid).not.toHaveBeenCalled();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'paused', pauseReason: 'AGENT_COST_RATE_REQUIRED' });
  limits = { maxCostMicros: 900_000, ratesMicros: { imageCalls: 700_000 } };
  await f.runtime.resume(run.id); await f.runtime.flush();
  expect(paid).toHaveBeenCalledOnce();
  expect(f.runtime.get(run.id)).toMatchObject({
    state: 'paused', pauseReason: 'AGENT_COST_LIMIT_EXCEEDED', steps: [{ providerReportedCost: 0.21 }, { state: 'pending' }],
    execution: { reservedCostMicros: 700_000, cost: null }, budget: { used: { imageCalls: 1 } },
  });
  limits = { maxCostMicros: 900_000, ratesMicros: { imageCalls: 250_000 } };
  await f.runtime.resume(run.id); await f.runtime.flush();
  expect(paid).toHaveBeenCalledOnce();
  limits = { ...limits, maxCostMicros: 950_000 };
  await f.runtime.sendMessage(run.id, 'continue'); await f.runtime.flush();
  expect(paid).toHaveBeenCalledTimes(2);
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', execution: { reservedCostMicros: 950_000 }, budget: { used: { imageCalls: 2 } } });
  expect(isAgentRun(f.saved.at(-1))).toBe(true);
});

it('stops a planned operation needing new input before reserving an image call', async () => {
  const f = fixture([{ ...resize, paid: true, budget: { imageCalls: 1 } }], {
    planner: async (run) => run.steps.length ? [] : [{ id: 'repeat', tool: 'resize', params: {} }],
    getStepStopReason: () => 'AGENT_CORRECTION_NO_PROGRESS',
  });
  const run = await f.runtime.submit(input); await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'waiting-input', pauseReason: 'AGENT_CORRECTION_NO_PROGRESS', steps: [], approvals: [], budget: { used: { imageCalls: 0 } } });
  expect(f.saved.at(-1)?.state).toBe('waiting-input');
});

it('resets per-image correction allowances only for new user requests and keeps cumulative usage', async () => {
  let sequence = 0;
  const f = fixture([resize], { planner: async (run) => run.steps.some((step) => step.messageId === run.messages!.at(-1)!.id) ? [] : [
    { id: `correct-${sequence++}`, tool: 'resize', correctionOf: 'same-root-image', params: {} },
  ] });
  const run = await f.runtime.submit(input); await f.runtime.flush();
  for (let index = 0; index < 3; index++) { await f.runtime.sendMessage(run.id, `Another adjustment ${index}`); await f.runtime.flush(); }
  const snapshot = f.runtime.get(run.id)!;
  expect(snapshot).toMatchObject({ state: 'completed', corrections: { 'same-root-image': 1 }, budget: { used: { correctionsPerImage: 4 }, requestStart: { correctionsPerImage: 3 } }, approvals: [] });
  expect(agentRequestUsage(snapshot.budget).correctionsPerImage).toBe(1);
  const restored = fixture([resize], { initialRuns: [snapshot] });
  expect(restored.runtime.get(run.id)?.budget).toEqual(snapshot.budget);
  expect(restored.runtime.get(run.id)?.corrections).toEqual(snapshot.corrections);
  expect(isAgentRun(snapshot)).toBe(true);
});

it('summarizes the current request independently from earlier failed acceptance', async () => {
  const f = fixture([{ ...resize, execute: async (context) => context.run.messages!.length === 1
    ? { acceptance: { status: 'failed', checks: [{ id: 'old-check', status: 'failed', description: 'Old requirement failed' }] } }
    : resize.execute(context) }], { planner: async (run) => run.steps.some((step) => step.messageId === run.messages!.at(-1)!.id) ? [] : [
      { id: `step-${run.messages!.length}`, tool: 'resize', params: {} },
    ] });
  const run = await f.runtime.submit(input); await f.runtime.flush();
  await f.runtime.sendMessage(run.id, 'Use this new requirement'); await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', acceptance: { status: 'passed' } });
  expect(f.runtime.get(run.id)?.steps[0]?.acceptance?.status).toBe('failed');
});

it('does not interrupt ordinary work after twelve tool operations', async () => {
  const f = fixture([resize]);
  const run = await f.runtime.submit({ ...input, steps: Array.from({ length: 18 }, (_, index) => ({ id: `step-${index}`, tool: 'resize', params: {} })) });
  await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', budget: { used: { toolExecutions: 18 } }, approvals: [] });
});

it('keeps cumulative usage while giving each new user request its own automatic model and image allowance', async () => {
  let sequence = 0;
  const f = fixture([{ ...resize, budget: { imageCalls: 1 } }], { planner: async (run) => {
    const id = run.messages!.at(-1)!.id;
    return run.steps.some((step) => step.messageId === id) ? [] : [{ id: `image-${sequence++}`, tool: 'resize', params: {} }];
  } });
  const run = await f.runtime.submit({ ...input, budget: { imageCalls: 1, reasoningCalls: 2 } });
  await f.runtime.flush();
  for (let index = 0; index < 15; index++) { await f.runtime.sendMessage(run.id, `Another image ${index}`); await f.runtime.flush(); }
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', budget: { used: { toolExecutions: 16, imageCalls: 16, reasoningCalls: 32 } }, approvals: [] });
  const snapshot = f.runtime.get(run.id)!;
  const restored = fixture([{ ...resize, budget: { imageCalls: 1 } }], { initialRuns: [snapshot] });
  expect(restored.runtime.get(run.id)?.budget).toEqual(snapshot.budget);
  expect(isAgentRun(snapshot)).toBe(true);
});

it('expires legacy tool-count-only approval without silently starting paid work', async () => {
  const f = fixture([resize]);
  const run = await f.runtime.submit({ ...input, steps: [] }); await f.runtime.flush();
  const legacy: AgentRun = { ...f.runtime.get(run.id)!, state: 'waiting-approval', pauseReason: 'AGENT_BUDGET_EXCEEDED', approvals: [{ id: 'old-limit', kind: 'budget', stepId: 'inspect', fingerprint: 'old', reason: 'AGENT_BUDGET_EXCEEDED', requestedLimits: { toolExecutions: 13 }, state: 'pending', createdAt: run.createdAt }], steps: [{ id: 'inspect', tool: 'resize', params: {}, dependsOn: [], state: 'pending', attempt: 0 }] };
  const execute = vi.fn(resize.execute);
  const next = fixture([{ ...resize, execute }], { initialRuns: [legacy] });
  await next.runtime.flush();
  expect(next.runtime.get(run.id)).toMatchObject({ state: 'paused', approvals: [{ state: 'expired' }] });
  expect(execute).not.toHaveBeenCalled();
  await next.runtime.sendMessage(run.id, 'Continue checking'); await next.runtime.flush();
  expect(next.runtime.get(run.id)?.state).toBe('completed');
});

it('does not reset the current request allowance on reload or approval and requests relative usage', async () => {
  let sequence = 0;
  const tools = [{ ...resize, budget: { imageCalls: 1 } }];
  const planner = async (run: AgentRun) => {
    const current = run.steps.filter((step) => step.messageId === run.messages!.at(-1)!.id);
    const count = run.messages!.length > 1 ? 2 : 1;
    return current.length >= count ? [] : [{ id: `image-${sequence++}`, tool: 'resize', params: {} }];
  };
  const f = fixture(tools, { planner });
  const run = await f.runtime.submit({ ...input, budget: { imageCalls: 1 } }); await f.runtime.flush();
  await f.runtime.sendMessage(run.id, 'Make two more images'); await f.runtime.flush();
  const before = f.runtime.get(run.id)!;
  expect(before).toMatchObject({ state: 'waiting-approval', budget: { used: { imageCalls: 2 }, requestStart: { imageCalls: 1 } }, approvals: [{ requestedLimits: { imageCalls: 2 }, state: 'pending' }] });
  const next = fixture(tools, { initialRuns: [before], planner });
  await next.runtime.flush();
  expect(next.runtime.get(run.id)?.budget).toEqual(before.budget);
  const approval = next.runtime.get(run.id)!.approvals[0]!;
  await next.runtime.approve(run.id, approval.id); await next.runtime.flush();
  expect(next.runtime.get(run.id)).toMatchObject({ state: 'completed', budget: { used: { imageCalls: 3 }, requestStart: { imageCalls: 1 }, limits: { imageCalls: 2 } } });
  expect(isAgentRun({ ...before, budget: { ...before.budget, requestStart: { ...before.budget.used, imageCalls: 99 } } })).toBe(false);
});

it('keeps unrelated budget and rights approvals when removing a legacy tool count', async () => {
  const f = fixture([resize]);
  const run = await f.runtime.submit({ ...input, steps: [] }); await f.runtime.flush();
  const snapshot = f.runtime.get(run.id)!;
  const next = fixture([resize], { initialRuns: [{ ...snapshot, state: 'waiting-approval', approvals: [
    { id: 'mixed', stepId: 'inspect', kind: 'budget', fingerprint: 'mixed', state: 'pending', reason: 'AGENT_BUDGET_EXCEEDED', requestedLimits: { toolExecutions: 13, imageCalls: 9 }, createdAt: run.createdAt },
    { id: 'rights', stepId: 'edit', kind: 'tool', fingerprint: 'rights', state: 'pending', reason: 'AGENT_WATERMARK_RIGHTS_REQUIRED', createdAt: run.createdAt },
  ] }] });
  await next.runtime.flush();
  expect(next.runtime.get(run.id)).toMatchObject({ state: 'waiting-approval', approvals: [{ state: 'pending', requestedLimits: { imageCalls: 9 } }, { state: 'pending', reason: 'AGENT_WATERMARK_RIGHTS_REQUIRED' }] });
  expect(next.runtime.get(run.id)?.approvals[0]?.requestedLimits?.toolExecutions).toBeUndefined();
});

it('finishes after the explicit final reply without another planner call repeating the conclusion', async () => {
  const planner = vi.fn(async () => [{ id: 'answer', tool: 'discuss', params: { purpose: 'reply', message: 'Your poster is ready.' } }]);
  const f = fixture([{ name: 'discuss', validate: () => true, execute: async ({ step }) => ({ summary: String(step.params.message), acceptance: { status: 'passed', checks: [] } }) }], { planner });
  await f.runtime.submit(input); await f.runtime.flush();
  expect(planner).toHaveBeenCalledTimes(1);
  expect(f.runtime.list()[0]?.state).toBe('completed');
});

it('stops a repeated identical edit of its own output without claiming completion', async () => {
  let sequence = 0;
  const edit = vi.fn(async ({ run, step }: Parameters<AgentRunTool['execute']>[0]) => ({
    artifacts: [{ id: `image-${step.id}`, projectId: run.projectId, kind: 'image' as const, assetId: `asset-${step.id}`, title: 'Edited image' }],
    acceptance: { status: 'passed' as const, checks: [] },
  }));
  const planner = async (run: AgentRun) => run.steps.some((step) => step.messageId === run.messages!.at(-1)!.id && step.tool === 'edit-image')
    ? [{ id: `repeat-${sequence++}`, tool: 'edit-image', params: { sourceStepId: run.steps.find((step) => step.tool === 'edit-image')!.id, prompt: 'Refine the detail' } }]
    : [{ id: `edit-${sequence++}`, tool: 'edit-image', params: { sourceAssetId: 'source-image', prompt: 'Refine the detail' } }];
  const f = fixture([
    { name: 'edit-image', imageEdit: true, validate: () => true, execute: edit },
    { name: 'discuss', validate: () => true, execute: async ({ step }) => ({ summary: String(step.params.message), acceptance: { status: 'passed', checks: [] } }) },
  ], { planner });

  await f.runtime.submit(input); await f.runtime.flush();

  expect(edit).toHaveBeenCalledTimes(1);
  expect(f.runtime.list()[0]).toMatchObject({ state: 'waiting-input', pauseReason: 'AGENT_DUPLICATE_OPERATION', steps: [
    { id: 'edit-0', tool: 'edit-image', state: 'completed' },
    { tool: 'edit-image', state: 'pending' },
  ] });
});

it('allows a new user message to edit the same image lineage again', async () => {
  let sequence = 0;
  const edit = vi.fn(async ({ run, step }: Parameters<AgentRunTool['execute']>[0]) => ({
    artifacts: [{ id: `image-${step.id}`, projectId: run.projectId, kind: 'image' as const, assetId: `asset-${step.id}`, title: 'Edited image' }],
    acceptance: { status: 'passed' as const, checks: [] },
  }));
  const planner = async (run: AgentRun) => {
    const current = run.steps.filter((step) => step.messageId === run.messages!.at(-1)!.id);
    if (!current.some((step) => step.tool === 'edit-image')) return [{ id: `edit-${sequence++}`, tool: 'edit-image', params: { sourceStepId: run.steps.find((step) => step.tool === 'edit-image')?.id ?? 'original-step', sourceAssetId: 'source-image', prompt: 'Apply this request' } }];
    return [{ id: `repeat-${sequence++}`, tool: 'edit-image', params: { sourceStepId: current.find((step) => step.tool === 'edit-image')!.id, prompt: 'Apply this request' } }];
  };
  const f = fixture([
    { name: 'edit-image', imageEdit: true, validate: () => true, execute: edit },
    { name: 'discuss', validate: () => true, execute: async ({ step }) => ({ summary: String(step.params.message), acceptance: { status: 'passed', checks: [] } }) },
  ], { planner });

  const run = await f.runtime.submit(input); await f.runtime.flush();
  await f.runtime.sendMessage(run.id, 'Try another adjustment'); await f.runtime.flush();

  expect(edit).toHaveBeenCalledTimes(2);
  expect(f.runtime.get(run.id)?.steps.filter((step) => step.tool === 'edit-image' && step.state === 'completed')).toHaveLength(2);
});

it('treats an empty planner action list as completion', async () => {
  const planner = vi.fn(async () => []);
  const f = fixture([resize], { planner });

  await f.runtime.submit(input); await f.runtime.flush();

  expect(planner).toHaveBeenCalledTimes(1);
  expect(f.runtime.list()[0]).toMatchObject({ state: 'completed', planningComplete: true, steps: [] });
});

it('persists public planning progress before the plan finishes and ignores stale updates after guidance', async () => {
  let publishOld!: (progress: string | Omit<import('./run-model').AgentRunProgress, 'messageId'>) => Promise<void>;
  let finish!: () => void;
  let calls = 0;
  const f = fixture([], { planner: async (_run, _signal, publish) => {
    if (calls++ === 0) {
      publishOld = publish;
      await publish('I will preserve the title and adjust the palette.');
      await new Promise<void>((resolve) => { finish = resolve; });
    } else await publish('I will use the new blue direction.');
    return [];
  } });
  const run = await f.runtime.submit(input);
  await vi.waitFor(() => expect(f.runtime.get(run.id)?.progress?.text).toContain('preserve the title'));
  expect(f.runtime.get(run.id)?.state).toBe('running');
  expect(f.saved.at(-1)?.progress?.messageId).toBe(run.messages?.[0]?.id);
  await f.runtime.sendMessage(run.id, 'Change the direction to blue');
  await vi.waitFor(() => expect(calls).toBe(2));
  await publishOld('OBSOLETE PRIVATE TEXT');
  finish();
  await f.runtime.flush();
  expect(f.runtime.get(run.id)?.progress?.text).toBe('I will use the new blue direction.');
  expect(f.saved.some((saved) => saved.progress?.text.includes('OBSOLETE'))).toBe(false);
  expect(isAgentRun(f.runtime.get(run.id))).toBe(true);
  await f.runtime.shutdown();
});

it('saves reserved budget and stable call identity before executing each dependency', async () => {
  const events: string[] = [];
  const f = fixture([{ ...resize, execute: async ({ run, step }) => { events.push(`execute:${step.id}`); expect(run.budget.used.toolExecutions).toBeGreaterThan(0); expect(f.saved.at(-1)?.steps.find((entry) => entry.id === step.id)?.state).toBe('running'); return resize.execute({ run, step, signal: new AbortController().signal }); } }]);
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'first', tool: 'resize', params: {} }, { id: 'second', tool: 'resize', params: {}, dependsOn: ['first'] }] });
  await f.runtime.flush();
  const final = f.runtime.get(run.id)!;
  expect(events).toEqual(['execute:first', 'execute:second']);
  expect(final).toMatchObject({ state: 'completed', budget: { used: { toolExecutions: 2 } }, acceptance: { status: 'passed' } });
  expect(final.artifacts).toHaveLength(2);
  expect(new Set(final.steps.map((step) => step.callId)).size).toBe(2);
});

it('does not dispatch a paid step until the scoped budget increase is approved', async () => {
  const execute = vi.fn(async () => ({}));
  const f = fixture([{ name: 'draw', paid: true, budget: { imageCalls: 1 }, validate: () => true, execute }]);
  const run = await f.runtime.submit({ ...input, budget: { imageCalls: 1 }, steps: [{ id: 'one', tool: 'draw', params: {} }, { id: 'two', tool: 'draw', params: {} }] });
  await f.runtime.flush();
  expect(execute).toHaveBeenCalledTimes(1);
  expect(f.runtime.get(run.id)?.state).toBe('waiting-approval');
  const approval = f.runtime.get(run.id)!.approvals.find((entry) => entry.state === 'pending')!;
  await f.runtime.approve(run.id, approval.id);
  await f.runtime.flush();
  expect(execute).toHaveBeenCalledTimes(2);
  expect(f.runtime.get(run.id)?.budget.used.imageCalls).toBe(2);
  await expect(f.runtime.approve(run.id, approval.id)).rejects.toThrow('APPROVAL_NOT_PENDING');
});

it('continues independent steps but blocks dependants of an unaccepted artifact', async () => {
  const f = fixture([{ ...resize, name: 'bad', execute: async () => ({ acceptance: { status: 'failed', checks: [{ id: 'text', status: 'failed', description: 'missing text' }] } }) }, resize]);
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'bad', tool: 'bad', params: {} }, { id: 'dependent', tool: 'resize', params: {}, dependsOn: ['bad'] }, { id: 'independent', tool: 'resize', params: {} }] });
  await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'partial', steps: [{ state: 'completed' }, { state: 'blocked' }, { state: 'completed' }] });
});

it('recovers interrupted paid work as paused and requires explicit retry authorization', async () => {
  const f = fixture([resize]);
  const original = await f.runtime.submit({ ...input, steps: [] });
  await f.runtime.flush();
  const interrupted: AgentRun = { ...f.runtime.get(original.id)!, state: 'running', steps: [{ id: 'draw', tool: 'draw', params: {}, dependsOn: [], state: 'running', callId: 'original-call', attempt: 1, paid: true }] };
  const execute = vi.fn(async () => ({}));
  const recovered = fixture([{ name: 'draw', paid: true, validate: () => true, execute }], { initialRuns: [interrupted] });
  await recovered.runtime.flush();
  expect(recovered.runtime.get(original.id)).toMatchObject({ state: 'paused', steps: [{ state: 'unknown', callId: 'original-call' }] });
  await recovered.runtime.resume(original.id);
  await recovered.runtime.flush();
  expect(execute).not.toHaveBeenCalled();
  const approval = recovered.runtime.get(original.id)!.approvals.find((entry) => entry.kind === 'retry-unknown')!;
  await recovered.runtime.approve(original.id, approval.id);
  await recovered.runtime.flush();
  expect(execute).toHaveBeenCalledOnce();
  expect(recovered.runtime.get(original.id)?.steps[0]?.callId).not.toBe('original-call');
});

it('rejects malformed plans, duplicate steps, cross-project artifacts and concurrent goals', async () => {
  let release!: () => void;
  const f = fixture([{ ...resize, execute: async () => { await new Promise<void>((resolve) => { release = resolve; }); return { artifacts: [{ id: 'other', projectId: 'other', kind: 'image', title: 'bad' }] }; } }]);
  await expect(f.runtime.submit({ ...input, steps: [{ id: 'a', tool: 'unknown', params: {} }] })).rejects.toThrow('AGENT_TOOL_UNAVAILABLE');
  await expect(f.runtime.submit({ ...input, steps: [{ id: 'a', tool: 'resize', params: {} }, { id: 'a', tool: 'resize', params: {} }] })).rejects.toThrow('AGENT_PLAN_INVALID');
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'a', tool: 'resize', params: {} }] });
  await vi.waitFor(() => expect(release).toBeDefined());
  await expect(f.runtime.submit({ ...input, steps: [] })).rejects.toThrow('AGENT_PROJECT_BUSY');
  release();
  await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'failed', steps: [{ errorCode: 'AGENT_ARTIFACT_SCOPE_INVALID' }] });
});

it('pauses and drains before shutdown, ignores late results and refuses new submissions', async () => {
  let release!: () => void;
  const f = fixture([{ ...resize, execute: async () => { await new Promise<void>((resolve) => { release = resolve; }); return { summary: 'late' }; } }]);
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'a', tool: 'resize', params: {} }] });
  await vi.waitFor(() => expect(release).toBeDefined());
  const closing = f.runtime.shutdown();
  release();
  await closing;
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'paused', steps: [{ state: 'pending' }] });
  expect(f.runtime.get(run.id)?.steps[0]?.summary).toBeUndefined();
  await expect(f.runtime.submit({ ...input, steps: [] })).rejects.toThrow('AGENT_RUNTIME_CLOSED');
});

it('bounds repeated planning and counts reasoning requests before invoking the planner', async () => {
  let count = 0;
  const f = fixture([resize], { planner: async (run) => { expect(run.budget.used.reasoningCalls).toBeGreaterThan(0); count++; return [{ id: `step-${count}`, tool: 'resize', params: {} }]; } });
  const run = await f.runtime.submit({ ...input, budget: { reasoningCalls: 2 } });
  await f.runtime.flush();
  expect(count).toBe(2);
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'waiting-approval', budget: { used: { reasoningCalls: 2, toolExecutions: 2 } } });
});

it('does not dispatch when reservation persistence fails and resumes only the unstarted operation', async () => {
  const execute = vi.fn(async () => ({ acceptance: { status: 'passed' as const, checks: [] } }));
  let rejected = false;
  const f = fixture([{ name: 'draw', paid: true, budget: { imageCalls: 1 }, validate: () => true, execute }], { persist: async (run) => { if (!rejected && run.steps[0]?.state === 'running') { rejected = true; throw new Error('DISK_FULL'); } } });
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'draw', tool: 'draw', params: {} }] });
  await f.runtime.flush();
  expect(execute).not.toHaveBeenCalled();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'paused', steps: [{ state: 'pending' }], budget: { used: { imageCalls: 0, toolExecutions: 0 } } });
  await f.runtime.resume(run.id);
  await f.runtime.flush();
  expect(execute).toHaveBeenCalledOnce();
  expect(f.runtime.get(run.id)?.state).toBe('completed');
});

it('retries a known failed step explicitly without repeating completed steps', async () => {
  let fail = true;
  const f = fixture([{ ...resize, name: 'flaky', execute: async (context) => { if (fail) { fail = false; throw new Error('LOCAL_FAILED'); } return resize.execute(context); } }, resize]);
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'done', tool: 'resize', params: {} }, { id: 'failed', tool: 'flaky', params: {}, dependsOn: ['done'] }, { id: 'after', tool: 'resize', params: {}, dependsOn: ['failed'] }] });
  await f.runtime.flush();
  expect(f.runtime.get(run.id)?.state).toBe('partial');
  await f.runtime.resume(run.id);
  await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', steps: [{ attempt: 1 }, { attempt: 2 }, { attempt: 1 }] });
});

it('drains an uncooperative tool on pause and never accepts its late artifact', async () => {
  let release!: () => void;
  const f = fixture([{ ...resize, execute: async (context) => { await new Promise<void>((resolve) => { release = resolve; }); return resize.execute(context); } }]);
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'first', tool: 'resize', params: {} }] });
  await vi.waitFor(() => expect(release).toBeDefined());
  await f.runtime.pause(run.id);
  release();
  await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'paused', artifacts: [], steps: [{ state: 'pending' }] });
});

it('does not treat an ambiguous paid handler failure as a safely repeatable request', async () => {
  const execute = vi.fn(async () => { throw new Error('NETWORK_LOST'); });
  const f = fixture([{ name: 'draw', paid: true, validate: () => true, execute }]);
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'draw', tool: 'draw', params: {} }] });
  await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'waiting-approval', steps: [{ state: 'unknown' }] });
  await f.runtime.resume(run.id);
  await f.runtime.flush();
  expect(execute).toHaveBeenCalledOnce();
});

it('allows explicit inspection of unaccepted output while blocking its export', async () => {
  const f = fixture([{ ...resize, name: 'produce', execute: async () => ({ acceptance: { status: 'unverified', checks: [] } }) }, { ...resize, name: 'inspect', requiresAcceptedDependencies: false }, { ...resize, name: 'export' }]);
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'produce', tool: 'produce', params: {} }, { id: 'inspect', tool: 'inspect', params: {}, dependsOn: ['produce'] }, { id: 'export', tool: 'export', params: {}, dependsOn: ['produce'] }] });
  await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'partial', steps: [{ state: 'completed' }, { state: 'completed' }, { state: 'blocked' }] });
});

it('persists immutable child-task links before the handler waits for the result', async () => {
  let linked = false;
  const f = fixture([{ ...resize, execute: async ({ run, step, updateStep }) => {
    await updateStep!({ taskIds: ['task-child'], summary: 'child started' });
    linked = f.saved.some((entry) => entry.steps.find((item) => item.id === step.id)?.taskIds?.[0] === 'task-child');
    await expect(updateStep!({ taskIds: ['different-task'] })).rejects.toThrow('AGENT_TASK_LINK_IMMUTABLE');
    return resize.execute({ run, step, signal: new AbortController().signal });
  } }]);
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'child', tool: 'resize', params: {} }] });
  await f.runtime.flush();
  expect(linked).toBe(true);
  expect(f.runtime.get(run.id)?.steps[0]).toMatchObject({ taskIds: ['task-child'], summary: 'child started' });
});

it('accepts reviewed input only for the waiting step and revalidates its parameters', async () => {
  const f = fixture([{ name: 'mask', validate: (params) => params.mask === undefined || params.mask === 'valid-mask', execute: async ({ step }) => step.params.mask ? { acceptance: { status: 'passed', checks: [] } } : { waitingInput: 'Select a mask' } }]);
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'mask', tool: 'mask', params: {} }] });
  await f.runtime.flush();
  expect(f.runtime.get(run.id)?.state).toBe('waiting-input');
  await expect(f.runtime.provideInput(run.id, 'mask', { mask: 'invalid-mask' })).rejects.toThrow('AGENT_TOOL_PARAMS_INVALID');
  await f.runtime.provideInput(run.id, 'mask', { mask: 'valid-mask' });
  await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', revision: 1, steps: [{ params: { mask: 'valid-mask' }, attempt: 2 }] });
  await expect(f.runtime.provideInput(run.id, 'mask', {})).rejects.toThrow('AGENT_STEP_INPUT_NOT_ALLOWED');
});

it('allows the planner to recover a failed batch within the reasoning budget', async () => {
  let plans = 0;
  const f = fixture([{ name: 'fail', validate: () => true, execute: async () => { throw new Error('LOCAL_FAILED'); } }, resize], { planner: async () => { plans++; return plans === 1 ? [{ id: 'failed', tool: 'fail', params: {} }] : plans === 2 ? [{ id: 'replacement', tool: 'resize', params: {} }] : []; } });
  const run = await f.runtime.submit(input);
  await f.runtime.flush();
  expect(plans).toBe(3);
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'partial', steps: [{ state: 'failed' }, { state: 'completed' }], budget: { used: { reasoningCalls: 3 } } });
});

it('rejects cyclic persisted plans and duplicate approval records', async () => {
  const f = fixture([]);
  const run = await f.runtime.submit({ ...input, steps: [] });
  await f.runtime.flush();
  const completed = f.runtime.get(run.id)!;
  expect(isAgentRun({ ...completed, steps: [{ id: 'one', tool: 'resize', params: {}, dependsOn: ['two'], state: 'pending', attempt: 0 }, { id: 'two', tool: 'resize', params: {}, dependsOn: ['one'], state: 'pending', attempt: 0 }] })).toBe(false);
  const approval = { id: 'same', kind: 'tool', stepId: 'one', fingerprint: '{}', reason: 'confirm', state: 'pending', createdAt: completed.createdAt };
  expect(isAgentRun({ ...completed, approvals: [approval, approval] })).toBe(false);
});

it('keeps an invalid usage patch out of the saved run and allows a clean resume', async () => {
  let badUsage = true;
  const f = fixture([], { planner: async (_run, _signal, _progress, updateContext) => {
    if (badUsage) await updateContext({ contextUsage: { inputTokens: -1, contextWindow: 32000, source: 'provider', timestamp: new Date().toISOString() } });
    return [];
  } });
  const run = await f.runtime.submit(input); await f.runtime.flush();
  expect(f.saved.at(-1)).toMatchObject({ state: 'paused', pauseReason: 'AGENT_CONTEXT_PATCH_INVALID' });
  expect(f.saved.every(isAgentRun)).toBe(true);
  badUsage = false;
  await f.runtime.resume(run.id); await f.runtime.flush();
  expect(f.runtime.get(run.id)?.state).toBe('completed');
});

it.each(['approve', 'resume'])('restores the previous decision after a failed %s write', async control => {
  let fail = false;
  const f = fixture([{ ...resize, approval: 'RIGHTS_REQUIRED' }], { persist: async () => { if (fail) throw new Error('DISK_FULL'); } });
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'first', tool: 'resize', params: {} }] });
  await f.runtime.flush();
  const approval = f.runtime.get(run.id)!.approvals[0]!;
  if (control === 'resume') await f.runtime.approve(run.id, approval.id, false);
  const before = f.runtime.get(run.id)!;
  const retry = () => control === 'resume' ? f.runtime.resume(run.id) : f.runtime.approve(run.id, approval.id);
  fail = true;
  await expect(retry()).rejects.toThrow('DISK_FULL');
  expect(f.runtime.get(run.id)).toEqual(before);
  expect(f.runtime.hasActiveWork()).toBe(false);
  fail = false;
  await retry(); await f.runtime.flush();
  expect(f.runtime.get(run.id)?.state).toBe(control === 'resume' ? 'waiting-approval' : 'completed');
});

it('reports an unresolved final persistence failure from flush', async () => {
  let fail = false;
  const f = fixture([{ ...resize, execute: async (context) => { fail = true; return resize.execute(context); } }], { persist: async () => { if (fail) throw new Error('DISK_FULL'); } });
  await f.runtime.submit({ ...input, steps: [{ id: 'save', tool: 'resize', params: {} }] });
  await expect(f.runtime.flush()).rejects.toThrow('DISK_FULL');
});

it('reserves nested model work durably and pauses before an over-budget nested request', async () => {
  let calls = 0;
  const f = fixture([{ name: 'inspect', validate: () => true, execute: async ({ run, reserve, updateStep, step }) => {
    if (!step.taskIds?.length) {
      await reserve!({ reasoningCalls: 1 });
      expect(f.saved.at(-1)?.budget.used.reasoningCalls).toBe(1);
      calls++;
      await updateStep!({ taskIds: ['first-check'] });
    }
    await reserve!({ reasoningCalls: 1 }); calls++;
    return { acceptance: { status: 'passed', checks: [] }, summary: run.goal };
  } }]);
  const run = await f.runtime.submit({ ...input, budget: { reasoningCalls: 1 }, steps: [{ id: 'inspect', tool: 'inspect', params: {} }] });
  await f.runtime.flush();
  expect(calls).toBe(1);
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'waiting-approval', steps: [{ state: 'pending', taskIds: ['first-check'] }] });
  await f.runtime.approve(run.id, f.runtime.get(run.id)!.approvals[0]!.id);
  await f.runtime.flush();
  expect(calls).toBe(2);
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', budget: { used: { reasoningCalls: 2 } } });
});

it('enforces the per-image correction cap across newly planned correction steps', async () => {
  const f = fixture([resize]);
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'correction-one', tool: 'resize', params: {}, correctionOf: 'original-image' }, { id: 'correction-two', tool: 'resize', params: {}, correctionOf: 'original-image' }] });
  await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'waiting-approval', corrections: { 'original-image': 1 }, steps: [{ state: 'completed' }, { state: 'pending' }] });
  const approval = f.runtime.get(run.id)!.approvals[0]!;
  expect(approval.requestedLimits).toEqual({ correctionsPerImage: 2 });
  await f.runtime.approve(run.id, approval.id);
  await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', corrections: { 'original-image': 2 } });
});

it('resumes a known recoverable paid child without requesting permission to resend', async () => {
  const f = fixture([]);
  const run = await f.runtime.submit({ ...input, steps: [] }); await f.runtime.flush();
  const stored = { ...f.runtime.get(run.id)!, state: 'running' as const, steps: [{ id: 'child', tool: 'draw', params: {}, dependsOn: [], state: 'running' as const, attempt: 1, paid: true, taskIds: ['saved-child'] }] };
  const next = fixture([{ name: 'draw', paid: true, validate: () => true, execute: async () => ({ acceptance: { status: 'passed', checks: [] } }) }], { initialRuns: [stored], canRecoverPaidStep: (step) => step.taskIds?.[0] === 'saved-child' });
  await next.runtime.resume(run.id); await next.runtime.flush();
  expect(next.runtime.get(run.id)).toMatchObject({ state: 'completed', approvals: [] });
});

it('records explicit acceptance of an imperfect inspection and unblocks its export', async () => {
  const f = fixture([{ name: 'inspect-image', validate: () => true, execute: async () => ({ acceptance: { status: 'failed', checks: [{ id: 'color', description: 'wrong color', status: 'failed' }] } }) }, resize]);
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'check', tool: 'inspect-image', params: {} }, { id: 'export', tool: 'resize', params: {}, dependsOn: ['check'] }] });
  await f.runtime.flush();
  await f.runtime.acceptStep(run.id, 'check');
  await f.runtime.resume(run.id); await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', steps: [{ acceptance: { checks: [{ method: 'user-acceptance', status: 'passed', description: expect.stringContaining('wrong color') }] } }, { state: 'completed' }] });
  await expect(f.runtime.acceptStep(run.id, 'export')).rejects.toThrow('AGENT_ACCEPTANCE_NOT_ALLOWED');
});

it('expires pending approvals when stopped and refuses to restart from an old approval', async () => {
  const execute = vi.fn(async () => ({ acceptance: { status: 'passed' as const, checks: [] } }));
  const f = fixture([{ name: 'paid', paid: true, approval: 'RIGHTS_REQUIRED', validate: () => true, execute }]);
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'paid', tool: 'paid', params: {} }] });
  await f.runtime.flush();
  const approval = f.runtime.get(run.id)!.approvals[0]!;
  await f.runtime.stop(run.id);
  await expect(f.runtime.approve(run.id, approval.id)).rejects.toThrow('APPROVAL_NOT_PENDING');
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'stopped', approvals: [{ state: 'expired' }] });
  expect(execute).not.toHaveBeenCalled();
});

it('views interrupted runs in a read-only library without persistence during restore or shutdown', async () => {
  const f = fixture([]); const run = await f.runtime.submit({ ...input, steps: [] }); await f.runtime.flush();
  const persist = vi.fn(async () => { throw new Error('WORKSPACE_NOT_WRITABLE'); });
  const readonly = createAgentRunRuntime({ initialRuns: [{ ...f.runtime.get(run.id)!, state: 'running' }], tools: [], persist, readOnly: true });
  expect(readonly.get(run.id)?.state).toBe('paused');
  await expect(readonly.resume(run.id)).rejects.toThrow('WORKSPACE_NOT_WRITABLE');
  await readonly.shutdown();
  expect(persist).not.toHaveBeenCalled();
});

it('keeps pending approvals actionable after normal shutdown and reopen', async () => {
  const tool = { name: 'approve', approval: 'RIGHTS_REQUIRED', validate: () => true, execute: async () => ({ acceptance: { status: 'passed' as const, checks: [] } }) };
  const f = fixture([tool]); const run = await f.runtime.submit({ ...input, steps: [{ id: 'rights', tool: 'approve', params: {} }] });
  await f.runtime.flush(); await f.runtime.shutdown();
  const restored = fixture([tool], { initialRuns: f.runtime.list() });
  const saved = restored.runtime.get(run.id)!;
  expect(saved.state).toBe('waiting-approval');
  await restored.runtime.approve(run.id, saved.approvals[0]!.id); await restored.runtime.flush();
  expect(restored.runtime.get(run.id)?.state).toBe('completed');
});

it.each(['stop', 'pause'] as const)('preserves a user %s while the planner is waiting', async (action) => {
  const planner = vi.fn(async () => new Promise<never>(() => {}));
  const f = fixture([], { planner });
  const run = await f.runtime.submit(input);
  await vi.waitFor(() => expect(planner).toHaveBeenCalledOnce());
  await f.runtime[action](run.id);
  const state = action === 'stop' ? 'stopped' : 'paused';
  expect(f.saved.at(-1)).toMatchObject({ state, pauseReason: action === 'stop' ? 'AGENT_STOPPED' : 'AGENT_PAUSED' });
  if (action === 'stop') await expect(f.runtime.submit({ ...input, steps: [] })).resolves.toBeDefined();
  await f.runtime.shutdown();
});

it('can approve after a crash at the first durable nested budget request', async () => {
  const charged = vi.fn();
  const tool: AgentRunTool = { name: 'draw', paid: true, validate: () => true, execute: async ({ reserve }) => {
    await reserve!({ imageCalls: 1 });
    charged();
    return { acceptance: { status: 'passed', checks: [] } };
  } };
  const f = fixture([tool]);
  const run = await f.runtime.submit({ ...input, budget: { imageCalls: 0 }, steps: [{ id: 'image', tool: 'draw', params: {} }] });
  await f.runtime.flush();
  const boundary = f.saved.find((snapshot) => snapshot.state === 'waiting-approval')!;
  expect(boundary.steps[0]?.state).toBe('pending');
  // Older libraries could persist the same pre-dispatch approval while the step still said running.
  for (const state of ['pending', 'running'] as const) {
    const recovery = fixture([tool], { initialRuns: [{ ...boundary, steps: boundary.steps.map((step) => ({ ...step, state })) }] });
    await recovery.runtime.approve(run.id, boundary.approvals[0]!.id);
    await recovery.runtime.flush();
    expect(recovery.runtime.get(run.id)).toMatchObject({ state: 'completed', budget: { used: { imageCalls: 1 } } });
  }
  expect(charged).toHaveBeenCalledTimes(2);
});

it('keeps the independent tool approval actionable after accepting an inspection', async () => {
  const tools: AgentRunTool[] = [
    { name: 'inspect-image', validate: () => true, execute: async () => ({ acceptance: { status: 'failed', checks: [] } }) },
    { ...resize, approval: 'RIGHTS_REQUIRED' },
  ];
  const f = fixture(tools);
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'check', tool: 'inspect-image', params: {} }, { id: 'draw', tool: 'resize', params: {} }] });
  await f.runtime.flush();
  const approval = f.runtime.get(run.id)!.approvals[0]!;
  await f.runtime.acceptStep(run.id, 'check');
  expect(f.saved.filter((snapshot) => snapshot.approvals.some((entry) => entry.state === 'pending')).every((snapshot) => snapshot.state === 'waiting-approval')).toBe(true);
  const reopened = fixture(tools, { initialRuns: f.runtime.list() });
  await reopened.runtime.approve(run.id, approval.id);
  await reopened.runtime.flush();
  expect(reopened.runtime.get(run.id)?.state).toBe('completed');
});

it('protects the active project owner from controls targeting a previous run', async () => {
  const f = fixture([{ ...resize, name: 'inspect-image', execute: async () => ({ acceptance: { status: 'unverified', checks: [] } }) }, { ...resize, approval: 'RIGHTS_REQUIRED' }]);
  const older = await f.runtime.submit({ ...input, steps: [{ id: 'check', tool: 'inspect-image', params: {} }] });
  await f.runtime.flush();
  const active = await f.runtime.submit({ ...input, steps: [{ id: 'draw', tool: 'resize', params: {} }] });
  await f.runtime.flush();
  for (const act of [
    () => f.runtime.updateGoal(older.id, 'new goal'),
    () => f.runtime.resume(older.id),
    () => f.runtime.provideInput(older.id, 'check', {}),
    () => f.runtime.acceptStep(older.id, 'check'),
  ]) await expect(act()).rejects.toThrow('AGENT_PROJECT_BUSY');
  expect(f.runtime.get(older.id)).toMatchObject({ state: 'completed', goal: input.goal, acceptance: { status: 'unverified' } });
  expect(f.runtime.get(active.id)?.state).toBe('waiting-approval');
});

// Conversation runtime acceptance: durable bounded history; steering interrupts planning only;
// dispatched paid work settles once before replanning; restart/unknown approval fences survive.
it('records initial conversation and validates optional backward-compatible history', async () => {
  const f = fixture([]);
  const run = await f.runtime.submit({ ...input, steps: [], contextAssetIds: ['reference'] });
  await f.runtime.flush();
  expect(run.messages).toEqual([{ id: expect.any(String), role: 'user', text: input.goal, createdAt: run.createdAt, assetIds: ['reference'] }]);
  expect(run.contextAssetIds).toEqual(['reference']);
  expect(isAgentRun(run)).toBe(true);
  expect(isAgentRun({ ...run, messages: undefined, pendingGuidance: undefined, contextAssetIds: undefined })).toBe(true);
  expect(isAgentRun({ ...run, messages: [{ ...run.messages![0], role: 'assistant' }] })).toBe(false);
  expect(isAgentRun({ ...run, messages: [run.messages![0], run.messages![0]] })).toBe(false);
  expect(isAgentRun({ ...run, pendingGuidance: 'yes' })).toBe(false);
  expect(isAgentRun({ ...run, contextAssetIds: ['../other'] })).toBe(false);
});

it('retains a dispatched paid result once and replans before any old unfinished step', async () => {
  let release!: () => void;
  let toolSignal!: AbortSignal;
  const executed: string[] = [];
  const f = fixture([{ ...resize, paid: true, budget: { imageCalls: 1 }, execute: async (context) => {
    executed.push(context.step.id); toolSignal = context.signal;
    if (context.step.id === 'paid') await new Promise<void>((resolve) => { release = resolve; });
    return resize.execute(context);
  } }], { planner: async (run) => run.steps.some((step) => step.id === 'replacement') ? [] : [{ id: 'replacement', tool: 'resize', params: {} }] });
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'paid', tool: 'resize', params: {} }, { id: 'stale', tool: 'resize', params: {} }] });
  await vi.waitFor(() => expect(release).toBeDefined());
  const steered = await f.runtime.sendMessage(run.id, 'Use a blue background', ['reference']);
  expect(steered.pendingGuidance).toBe(true);
  expect(f.saved.at(-1)?.pendingGuidance).toBe(true);
  expect(toolSignal.aborted).toBe(false);
  release(); await f.runtime.flush();
  expect(executed).toEqual(['paid', 'replacement']);
  expect(f.runtime.get(run.id)).toMatchObject({ revision: 1, pendingGuidance: false, contextAssetIds: ['reference'], budget: { used: { imageCalls: 2 } }, steps: [{ id: 'paid', state: 'completed', attempt: 1 }, { id: 'replacement', state: 'completed' }] });
  expect(f.runtime.get(run.id)?.artifacts).toHaveLength(2);
});

it('interrupts an uncooperative planner and discards its late plan after multiple messages', async () => {
  let release!: (plan: Array<{ id: string; tool: string; params: Record<string, unknown> }>) => void;
  let originalSignal!: AbortSignal;
  let plans = 0;
  const executed: string[] = [];
  const f = fixture([{ ...resize, execute: async (context) => { executed.push(context.step.id); return resize.execute(context); } }], { planner: async (run, signal) => {
    plans++;
    if (plans === 1) { originalSignal = signal; return new Promise((resolve) => { release = resolve; }); }
    if (!run.steps.length) return [{ id: 'current', tool: 'resize', params: {} }];
    return [];
  } });
  const run = await f.runtime.submit(input);
  await vi.waitFor(() => expect(release).toBeDefined());
  await Promise.all([f.runtime.sendMessage(run.id, 'Blue background', ['blue']), f.runtime.sendMessage(run.id, 'Large title', ['blue', 'title'])]);
  await f.runtime.flush();
  expect(originalSignal.aborted).toBe(true);
  release([{ id: 'stale', tool: 'resize', params: {} }]);
  await Promise.resolve();
  expect(executed).toEqual(['current']);
  const final = f.runtime.get(run.id)!;
  expect(final.messages?.map((message) => message.text)).toEqual([input.goal, 'Blue background', 'Large title']);
  expect(final.goal).toContain('Blue background'); expect(final.goal).toContain('Large title');
  expect(final.contextAssetIds).toEqual(['blue', 'title']);
  const reopened = fixture([resize], { initialRuns: f.runtime.list() });
  expect(reopened.runtime.get(run.id)?.messages).toEqual(final.messages);
});

it('retains pending guidance and paid reservation across restart until explicit resume and unknown retry', async () => {
  const f = fixture([]); const run = await f.runtime.submit({ ...input, steps: [] }); await f.runtime.flush();
  const stored: AgentRun = { ...f.runtime.get(run.id)!, state: 'running', pendingGuidance: true, goal: `${input.goal}\n\nUse blue`, messages: [...run.messages!, { id: 'guidance', role: 'user', text: 'Use blue', createdAt: run.createdAt }], budget: { ...run.budget, used: { ...run.budget.used, imageCalls: 1, toolExecutions: 1 } }, steps: [{ id: 'paid', tool: 'resize', params: {}, dependsOn: [], paid: true, state: 'running', attempt: 1, callId: 'reserved-call' }, { id: 'stale', tool: 'resize', params: {}, dependsOn: [], state: 'pending', attempt: 0 }] };
  const next = fixture([resize], { initialRuns: [stored], planner: async () => [] });
  await next.runtime.flush();
  expect(next.runtime.get(run.id)).toMatchObject({ state: 'paused', pendingGuidance: true, budget: { used: { imageCalls: 1 } } });
  await next.runtime.resume(run.id); await next.runtime.flush();
  const resumed = next.runtime.get(run.id)!;
  expect(resumed).toMatchObject({ state: 'waiting-approval', revision: 1, pendingGuidance: false, steps: [{ id: 'paid', state: 'unknown', callId: 'reserved-call' }], budget: { used: { imageCalls: 1 } } });
  expect(resumed.approvals.at(-1)).toMatchObject({ kind: 'retry-unknown', state: 'pending' });
});

it('continues a completed conversation and expires stale approval when guidance replaces waiting work', async () => {
  const f = fixture([{ ...resize, approval: 'RIGHTS_REQUIRED' }], { planner: async () => [] });
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'old', tool: 'resize', params: {} }] }); await f.runtime.flush();
  const approval = f.runtime.get(run.id)!.approvals[0]!;
  await f.runtime.sendMessage(run.id, 'Use a different direction'); await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', revision: 1, steps: [], approvals: [{ state: 'expired' }] });
  await expect(f.runtime.approve(run.id, approval.id)).rejects.toThrow('APPROVAL_NOT_PENDING');
  await f.runtime.sendMessage(run.id, 'One more change'); await f.runtime.flush();
  expect(f.runtime.get(run.id)?.messages).toHaveLength(3);
});

it('accepts a 12000-character follow-up and keeps the full earlier message in history', async () => {
  const f = fixture([]);
  const run = await f.runtime.submit({ ...input, steps: [] }); await f.runtime.flush();
  const followUp = 'x'.repeat(12_000);
  await f.runtime.sendMessage(run.id, followUp); await f.runtime.flush();
  const updated = f.runtime.get(run.id)!;
  expect(updated.messages?.map(({ text }) => text)).toEqual([input.goal, followUp]);
  expect(updated.goal).toBe(followUp);
});

it('rejects stopped, read-only, busy, malformed and oversized messages without appending history', async () => {
  const f = fixture([]);
  const old = await f.runtime.submit({ ...input, steps: [] }); await f.runtime.flush();
  const active = await f.runtime.submit({ ...input, projectId: 'other', steps: [] }); await f.runtime.flush();
  await expect(f.runtime.sendMessage(old.id, '')).rejects.toThrow('AGENT_RUN_INPUT_INVALID');
  await expect(f.runtime.sendMessage(old.id, 'x'.repeat(12_001))).rejects.toThrow('AGENT_RUN_INPUT_INVALID');
  await expect(f.runtime.sendMessage(old.id, 'change', ['../asset'])).rejects.toThrow('AGENT_RUN_INPUT_INVALID');
  const readonly = fixture([], { readOnly: true, initialRuns: f.runtime.list() });
  await expect(readonly.runtime.sendMessage(old.id, 'change')).rejects.toThrow('WORKSPACE_NOT_WRITABLE');
  const stopped = fixture([], { initialRuns: [{ ...f.runtime.get(active.id)!, state: 'stopped' }] });
  await expect(stopped.runtime.sendMessage(active.id, 'change')).rejects.toThrow('AGENT_RUN_NOT_RESUMABLE');
  const busy = fixture([], { initialRuns: [f.runtime.get(old.id)!, { ...f.runtime.get(active.id)!, projectId: input.projectId, state: 'paused' }] });
  await expect(busy.runtime.sendMessage(old.id, 'change')).rejects.toThrow('AGENT_PROJECT_BUSY');
  expect(f.runtime.get(old.id)?.messages).toHaveLength(1);
});

it('replaces an unstarted old tool when guidance arrives during its reservation save', async () => {
  let release!: () => void;
  let reserved = false;
  const executed: string[] = [];
  const f = fixture([{ ...resize, paid: true, budget: { imageCalls: 1 }, execute: async (context) => { executed.push(context.step.id); return resize.execute(context); } }], {
    persist: async (run) => {
      if (!reserved && run.steps[0]?.state === 'running') { reserved = true; await new Promise<void>((resolve) => { release = resolve; }); }
    },
    planner: async () => [],
  });
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'stale', tool: 'resize', params: {} }] });
  await vi.waitFor(() => expect(release).toBeDefined());
  const sending = f.runtime.sendMessage(run.id, 'New direction');
  await vi.waitFor(() => expect(f.runtime.get(run.id)?.pendingGuidance).toBe(true));
  release(); await sending; await f.runtime.flush();
  expect(executed).toEqual([]);
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', steps: [], budget: { used: { imageCalls: 0, toolExecutions: 0 } } });
});

it('persists continuation as recoverable work before a terminal run starts again', async () => {
  const snapshots: AgentRun[] = [];
  const f = fixture([], { persist: async (run) => { snapshots.push(run); }, planner: async () => [] });
  const run = await f.runtime.submit({ ...input, steps: [] }); await f.runtime.flush();
  await f.runtime.sendMessage(run.id, 'Continue'); await f.runtime.flush();
  const boundary = snapshots.find((snapshot) => snapshot.pendingGuidance)!;
  expect(boundary.state).toBe('running');
  const reopened = fixture([], { initialRuns: [boundary], planner: async () => [] });
  await reopened.runtime.flush();
  expect(reopened.runtime.get(run.id)).toMatchObject({ state: 'paused', pendingGuidance: true });
  await reopened.runtime.resume(run.id); await reopened.runtime.flush();
  expect(reopened.runtime.get(run.id)?.state).toBe('completed');
});

it('persists generation preferences and merges later explicit defaults for planning', async () => {
  const f = fixture([], { planner: async () => [] });
  const run = await f.runtime.submit({ ...input, preferences: { imageCount: 2, generationRatio: '1:1' } }); await f.runtime.flush();
  await f.runtime.sendMessage(run.id, 'Landscape version', undefined, { generationRatio: '16:9' }); await f.runtime.flush();
  expect(f.runtime.get(run.id)?.preferences).toEqual({ imageCount: 2, generationRatio: '16:9' });
  expect(isAgentRun({ ...f.runtime.get(run.id), preferences: { imageCount: -1 } })).toBe(false);
});

it('preserves stop while an accepted conversation message is being saved', async () => {
  const snapshots: AgentRun[] = [];
  let release!: () => void;
  let blocked = false;
  const f = fixture([], { planner: async () => [], persist: async (snapshot) => {
    snapshots.push(snapshot);
    if (snapshot.pendingGuidance && !blocked) { blocked = true; await new Promise<void>((resolve) => { release = resolve; }); }
  } });
  const run = await f.runtime.submit({ ...input, steps: [] }); await f.runtime.flush();
  const sending = f.runtime.sendMessage(run.id, 'New direction');
  await vi.waitFor(() => expect(release).toBeDefined());
  const stopping = f.runtime.stop(run.id);
  release(); await Promise.all([sending, stopping]); await f.runtime.flush();
  expect(f.runtime.get(run.id)?.state).toBe('stopped');
  expect(snapshots.at(-1)?.state).toBe('stopped');
});

it('does not roll back a paid result completed while guidance persistence fails', async () => {
  let releaseTool!: () => void;
  let rejectWrite!: () => void;
  let fail = true;
  const f = fixture([{ ...resize, paid: true, execute: async (context) => { await new Promise<void>((resolve) => { releaseTool = resolve; }); return resize.execute(context); } }], { persist: async (snapshot) => {
    if (snapshot.pendingGuidance && fail) { fail = false; await new Promise<void>((_resolve, reject) => { const failWrite = () => reject(new Error('DISK_FULL')); rejectWrite = failWrite; }); }
  } });
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'paid', tool: 'resize', params: {} }] });
  await vi.waitFor(() => expect(releaseTool).toBeDefined());
  const sending = f.runtime.sendMessage(run.id, 'New direction');
  const rejected = expect(sending).rejects.toThrow('DISK_FULL');
  await vi.waitFor(() => expect(rejectWrite).toBeDefined());
  releaseTool();
  await vi.waitFor(() => expect(f.runtime.get(run.id)?.steps[0]?.state).toBe('completed'));
  rejectWrite(); await rejected; await f.runtime.flush();
  expect(f.runtime.get(run.id)?.steps[0]).toMatchObject({ state: 'completed', attempt: 1 });
  expect(f.runtime.get(run.id)?.artifacts).toHaveLength(1);
});

it('applies queued guidance after a dispatched tool reaches a nested budget wait', async () => {
  let release!: () => void;
  const f = fixture([{ name: 'inspect', paid: true, validate: () => true, execute: async ({ reserve }) => {
    await new Promise<void>((resolve) => { release = resolve; });
    await reserve!({ reasoningCalls: 1 });
    return {};
  } }], { planner: async () => [] });
  const run = await f.runtime.submit({ ...input, budget: { reasoningCalls: 0 }, steps: [{ id: 'inspect', tool: 'inspect', params: {} }] });
  await vi.waitFor(() => expect(release).toBeDefined());
  await f.runtime.sendMessage(run.id, 'Change direction');
  release(); await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ pendingGuidance: false, revision: 1, steps: [] });
  expect(f.runtime.get(run.id)?.approvals[0]).toMatchObject({ kind: 'budget', state: 'expired' });
  expect(f.runtime.get(run.id)?.approvals.at(-1)).toMatchObject({ stepId: 'planner', kind: 'budget', state: 'pending' });
});

it('keeps a declined unknown result in history without blocking new messages or silently resending it', async () => {
  const paid: AgentRunTool = { ...resize, paid: true, budget: { imageCalls: 1 }, execute: async () => { throw new Error('PROVIDER_RESULT_UNKNOWN'); } };
  const original = { id: 'original', tool: 'resize', params: { prompt: 'Blue', title: 'first' } };
  const f = fixture([paid], { planner: async run => run.messages?.length === 3 && !run.steps.some(step => step.id === 'resend')
    ? [{ ...original, id: 'resend', params: { prompt: 'Blue', title: 'again' } }] : [] });
  const run = await f.runtime.submit({ ...input, steps: [original] }); await f.runtime.flush();
  await f.runtime.approve(run.id, f.runtime.get(run.id)!.approvals[0]!.id, false);
  await f.runtime.sendMessage(run.id, 'What happened?'); await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', steps: [{ state: 'unknown' }], approvals: [{ state: 'rejected' }] });
  await f.runtime.sendMessage(run.id, 'Try blue again'); await f.runtime.flush();
  const pending = f.runtime.get(run.id)!;
  expect(pending).toMatchObject({ state: 'waiting-approval', pauseReason: 'PROVIDER_RESULT_UNKNOWN', budget: { used: { imageCalls: 1 } } });
  expect(pending.approvals.at(-1)).toMatchObject({ state: 'pending', stepId: 'resend' });
  const reopened = fixture([{ ...resize, paid: true, budget: { imageCalls: 1 } }], { initialRuns: [pending], planner: async () => [] });
  await reopened.runtime.approve(run.id, pending.approvals.at(-1)!.id); await reopened.runtime.flush();
  expect(reopened.runtime.get(run.id)).toMatchObject({ state: 'completed', steps: [{ state: 'unknown' }, { state: 'completed' }], budget: { used: { imageCalls: 2 } } });
});

it('keeps an authorized but undispatched unknown retry as unknown when guidance changes', async () => {
  const f = fixture([]); const run = await f.runtime.submit({ ...input, steps: [] }); await f.runtime.flush();
  const stored: AgentRun = { ...f.runtime.get(run.id)!, state: 'paused', steps: [{ id: 'paid', tool: 'resize', params: {}, dependsOn: [], state: 'pending', attempt: 1, paid: true, unknownRetryAuthorized: true, callId: 'original-call' }], budget: { ...run.budget, used: { ...run.budget.used, imageCalls: 1 } } };
  const next = fixture([resize], { initialRuns: [stored], planner: async () => [] });
  await next.runtime.sendMessage(run.id, 'New direction'); await next.runtime.flush();
  expect(next.runtime.get(run.id)).toMatchObject({ state: 'waiting-approval', steps: [{ id: 'paid', state: 'unknown', unknownRetryAuthorized: false, callId: 'original-call' }], budget: { used: { imageCalls: 1 } } });
});

it('keeps completed steps associated with their original messages across conversation turns', async () => {
  let plans = 0;
  const f = fixture([resize], { planner: async (run) => {
    if (run.steps.length > plans) { plans++; return []; }
    return [{ id: `image-${plans}`, tool: 'resize', params: {} }];
  } });
  const run = await f.runtime.submit(input); await f.runtime.flush();
  const first = f.runtime.get(run.id)!;
  expect(first.steps[0]?.messageId).toBe(first.messages![0]!.id);
  await f.runtime.sendMessage(run.id, 'Create another image'); await f.runtime.flush();
  const final = f.runtime.get(run.id)!;
  expect(final.steps.map((step) => step.messageId)).toEqual(final.messages!.map((message) => message.id));
  expect(isAgentRun(final)).toBe(true);
  expect(isAgentRun({ ...final, steps: final.steps.map((step) => ({ ...step, messageId: '../invalid' })) })).toBe(false);
});


it('correlates accepted messages, planner failures and recovery without logging conversation content', async () => {
  const records: unknown[] = [];
  let fail = true;
  const f = fixture([], {
    onDiagnostic: async (event) => { records.push(event); },
    planner: async () => { if (fail) throw Object.assign(new Error('private gateway body'), { kind: 'http', status: 524, retryAfterSeconds: 120, requestId: 'provider-attempt' }); return []; },
  });
  const run = await f.runtime.submit({ ...input, goal: 'PRIVATE USER PROMPT' });
  await f.runtime.flush();
  const messageId = run.messages![0]!.id;
  expect(records).toEqual(expect.arrayContaining([
    expect.objectContaining({ event: 'message.accepted', runId: run.id, messageId }),
    expect.objectContaining({ event: 'planner.started', runId: run.id, messageId }),
    expect.objectContaining({ event: 'planner.failed', runId: run.id, messageId, error: expect.objectContaining({ kind: 'http', status: 524, requestId: 'provider-attempt', retryAfterSeconds: 120 }) }),
    expect.objectContaining({ event: 'run.state', runId: run.id, state: 'paused' }),
  ]));
  expect(f.runtime.get(run.id)?.pauseReason).toBe('PROVIDER_HTTP_ERROR');
  fail = false;
  await f.runtime.sendMessage(run.id, 'PRIVATE FOLLOW UP');
  await f.runtime.flush();
  expect(f.runtime.get(run.id)?.state).toBe('completed');
  expect(JSON.stringify(records)).not.toContain('PRIVATE');
  expect(JSON.stringify(records)).not.toContain('private gateway body');
  const nextId = f.runtime.get(run.id)!.messages!.at(-1)!.id;
  expect(records).toContainEqual(expect.objectContaining({ event: 'planner.completed', runId: run.id, messageId: nextId }));
});

it('records tool attempts and child task links even when the diagnostic sink fails', async () => {
  const records: unknown[] = [];
  const f = fixture([{ ...resize, execute: async (context) => { await context.updateStep!({ taskIds: ['child-task'] }); return resize.execute(context); } }], {
    onDiagnostic: (event) => { records.push(event); throw new Error('LOG_DISK_UNAVAILABLE'); },
  });
  const run = await f.runtime.submit({ ...input, steps: [{ id: 'edit', tool: 'resize', params: { private: 'PRIVATE TOOL ARGUMENT' } }] });
  await f.runtime.flush();
  const final = f.runtime.get(run.id)!;
  expect(final.state).toBe('completed');
  expect(records).toEqual(expect.arrayContaining([
    expect.objectContaining({ event: 'tool.started', runId: run.id, stepId: 'edit', callId: final.steps[0]!.callId, attempt: 1 }),
    expect.objectContaining({ event: 'tool.linked', runId: run.id, taskIds: ['child-task'] }),
    expect.objectContaining({ event: 'tool.completed', runId: run.id, stepId: 'edit' }),
  ]));
  expect(JSON.stringify(records)).not.toContain('PRIVATE TOOL ARGUMENT');
});


it('pauses repeated web failures across changing queries before a third search is charged', async () => {
  const search: AgentRunTool = { name: 'search-web', budget: { searches: 1 }, validate: () => true, execute: async () => { throw new Error('SEARCH_REQUEST_FAILED'); } };
  const f = fixture([search], { planner: async run => [{ id: `search-${run.steps.length}`, tool: 'search-web', params: { query: `reference ${run.steps.length}` } }] });
  const run = await f.runtime.submit({ ...input, budget: { searches: 2 } }); await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'paused', pauseReason: 'AGENT_REPEATED_TOOL_FAILURE', approvals: [], budget: { used: { searches: 2 } } });
  expect(f.runtime.get(run.id)?.steps).toHaveLength(2);
});


it('permits distinct sequential operations on the same image', async () => {
  const first = { ...resize, imageEdit: true };
  const second = { ...resize, name: 'edit-image', imageEdit: true };
  const reply: AgentRunTool = { name: 'discuss', validate: () => true, execute: async ({ step }) => ({ summary: String(step.params.message), acceptance: { status: 'passed', checks: [] } }) };
  const f = fixture([first, second, reply], { planner: async run => run.steps.length === 0
    ? { type: 'tool', step: { id: 'size', tool: 'resize', params: { sourceAssetId: 'original' } } }
    : run.steps.length === 1 ? { type: 'tool', step: { id: 'color', tool: 'edit-image', params: { sourceStepId: 'size', prompt: 'Make the background red' } } }
    : { type: 'final', text: 'Both operations completed' } });
  const run = await f.runtime.submit({ ...input, goal: 'Resize first, then make the background red' }); await f.runtime.flush();
  expect(f.runtime.get(run.id)?.steps.some(step=>step.tool==='edit-image'&&step.state==='completed')).toBe(true);
});

it('publishes and saves a protocol failure pause even when the planner never returns a step', async () => {
  const changes: AgentRun[] = [];
  const f = fixture([], {
    onChanged: run => changes.push(run),
    planner: async () => { throw new Error('AGENT_TOOL_ARGUMENTS_INVALID'); },
  });
  const run = await f.runtime.submit(input); await f.runtime.flush();
  expect(f.runtime.hasActiveWork()).toBe(false);
  expect(f.saved.at(-1)).toMatchObject({ state: 'paused', pauseReason: 'AGENT_REPEATED_PLAN_FAILURE', consecutivePlanFailures: 3 });
  expect(changes.at(-1)).toEqual(f.runtime.get(run.id));
});

it('does not count malformed planner arguments as attempts to finish missing deliveries', async () => {
  const f = fixture([], {
    initializeDelivery: run => ({ messageId: run.messages![0]!.id, expectedImageCount: 1, slots: [{ id: 'one', brief: 'poster' }] }),
    planner: async () => { throw new Error('AGENT_TOOL_ARGUMENTS_INVALID'); },
  });
  const run = await f.runtime.submit(input); await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'paused', pauseReason: 'AGENT_REPEATED_PLAN_FAILURE', consecutivePlanFailures: 3 });
  expect(f.runtime.get(run.id)?.delivery?.completionAttempts).toBeUndefined();
});

it('replans after resume without dispatching paid actions rejected for invalid dependencies', async () => {
  const paid = { ...resize, paid: true, budget: { imageCalls: 1 } };
  const f = fixture([paid], { planner: async run => [{ id: `bad-${run.steps.length}`, tool: 'resize', params: {}, dependsOn: ['missing'] }] });
  const run = await f.runtime.submit(input); await f.runtime.flush();
  const reopened = fixture([paid], { initialRuns: [f.saved.at(-1)!], planner: async () => [] });
  await reopened.runtime.resume(run.id); await reopened.runtime.flush();
  const result = reopened.runtime.get(run.id)!;
  expect(result).toMatchObject({ state: 'completed', artifacts: [], budget: { used: { imageCalls: 0, toolExecutions: 0 } } });
  expect(result.steps.map(step => step.attempt)).toEqual([0, 0, 0]);
});

it('bounds repeated invalid tool plans before spending the whole reasoning allowance', async () => {
  const f = fixture([], { planner: async run => ({ type: 'tool', step: { id: `unknown-${run.steps.length}`, tool: 'not-a-tool', params: {} } }) });
  const run = await f.runtime.submit(input); await f.runtime.flush();
  const actual = f.runtime.get(run.id)!;
  expect(actual.budget.used.reasoningCalls).toBeLessThanOrEqual(3);
  expect(actual.state).toBe('paused');
});


it('marks a failed action recovered by its successful retry and does not replay it on resume', async () => {
  let calls = 0;
  const search: AgentRunTool = { name: 'search-web', validate: () => true, execute: async () => {
    if (++calls === 1) throw new Error('SEARCH_TIMEOUT');
    return { acceptance: { status: 'passed', checks: [{ id: 'source', status: 'passed', description: 'Source retrieved' }] } };
  } };
  const discuss: AgentRunTool = { name: 'discuss', validate: () => true, execute: async () => ({ acceptance: { status: 'passed', checks: [] } }) };
  const f = fixture([search, discuss], { planner: async run => run.steps.length < 2
    ? { type: 'tool', step: { id: `search-${run.steps.length}`, tool: 'search-web', params: { query: 'official release' } } }
    : { type: 'final', text: 'The source was found.' } });
  const run = await f.runtime.submit(input); await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', steps: [{ state: 'failed' }, { state: 'completed', recoveryOf: 'search-0' }, { state: 'completed' }] });
  const reopened = fixture([search, discuss], { initialRuns: [{ ...f.runtime.get(run.id)!, state: 'paused' }] });
  await reopened.runtime.resume(run.id); await reopened.runtime.flush();
  expect(reopened.runtime.get(run.id)?.state).toBe('completed');
  expect(calls).toBe(2);
});


it('resets consecutive invalid plan counting only after effective execution and on a new user request', async () => {
  const reply: AgentRunTool = { name: 'discuss', validate: () => true, execute: async () => ({ acceptance: { status: 'passed', checks: [] } }) };
  let count = 0;
  const f = fixture([resize, reply], { planner: async () => {
    const index = count++;
    return index === 0 || index === 2 ? { type: 'tool', step: { id: `bad-${index}`, tool: 'unknown-tool', params: {} } }
      : index === 1 ? { type: 'tool', step: { id: 'valid', tool: 'resize', params: {} } }
        : { type: 'final', text: 'Ready.' };
  } });
  const run = await f.runtime.submit(input); await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', consecutivePlanFailures: 1 });
  await f.runtime.sendMessage(run.id, 'New request'); await f.runtime.flush();
  expect(f.runtime.get(run.id)?.consecutivePlanFailures).toBe(0);
});


it.each([true, false])('validates recovery across changed search queries against a stable logical goal: %s', async (sameGoal) => {
  let calls = 0;
  const search: AgentRunTool = { name: 'search-web', validate: () => true, execute: async () => {
    if (++calls === 1) throw new Error('SEARCH_TIMEOUT');
    return { acceptance: { status: 'passed', checks: [] } };
  } };
  const reply: AgentRunTool = { name: 'discuss', validate: () => true, execute: async () => ({ acceptance: { status: 'passed', checks: [] } }) };
  const f = fixture([search, reply], { planner: async run => !run.steps.length
    ? { type: 'tool', step: { id: 'original', tool: 'search-web', logicalActionId: 'head-reference', params: { query: 'unit 13 head' } } }
    : run.steps.length === 1 ? { type: 'tool', step: { id: 'retry', tool: 'search-web', logicalActionId: sameGoal ? 'head-reference' : 'weather', recoveryOf: 'original', params: { query: 'official head detail' } } }
      : { type: 'final', text: 'Search finished.' } });
  const run = await f.runtime.submit(input); await f.runtime.flush();
  expect(calls).toBe(sameGoal ? 2 : 1);
  expect(f.runtime.get(run.id)?.state).toBe(sameGoal ? 'completed' : 'partial');
  if (!sameGoal) expect(f.runtime.get(run.id)?.steps[1]?.errorCode).toBe('AGENT_RECOVERY_INVALID');
});


it('continues paused planning from chat without losing the current image or resetting its allowance', async () => {
  let offline = true;
  const f = fixture([{ ...resize, paid: true, budget: { imageCalls: 1 } }], { planner: async run => {
    if (!run.steps.some(step => step.messageId === run.messages?.at(-1)?.id)) return [{ id: `image-${run.revision}`, tool: 'resize', params: {} }];
    if (offline) throw new Error('PROVIDER_HTTP_ERROR');
    return [];
  } });
  const run = await f.runtime.submit(input); await f.runtime.flush();
  expect(f.runtime.get(run.id)?.state).toBe('paused');
  offline = false;
  await f.runtime.sendMessage(run.id, '继续'); await f.runtime.flush();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', revision: 0, budget: { used: { imageCalls: 1 } } });
});

it('retries a transient planner failure without repeating a completed image operation', async () => {
  vi.useFakeTimers();
  let calls = 0;
  const execute = vi.fn(resize.execute);
  const f = fixture([{ ...resize, execute }], { planner: async (run) => {
    calls++;
    if (!run.steps.length) return [{ id: 'image', tool: 'resize', params: {} }];
    if (calls === 2) throw Object.assign(new Error('connection reset'), { kind: 'http', providerCode: 'ECONNRESET' });
    return [];
  } });
  try {
    const run = await f.runtime.submit(input); await vi.runAllTimersAsync(); await f.runtime.flush();
    expect(calls).toBe(3);
    expect(execute).toHaveBeenCalledOnce();
    expect(f.runtime.get(run.id)).toMatchObject({ state: 'completed', steps: [{ state: 'completed' }], budget: { used: { reasoningCalls: 3 } } });
  } finally { await f.runtime.shutdown(); vi.useRealTimers(); }
});

it('bounds planner transport retries and preserves the generated image on exhaustion', async () => {
  vi.useFakeTimers();
  const planner = vi.fn(async (run: AgentRun) => {
    if (!run.steps.length) return [{ id: 'image', tool: 'resize', params: {} }];
    throw Object.assign(new Error('connection timed out'), { kind: 'http', providerCode: 'UND_ERR_CONNECT_TIMEOUT' });
  });
  const execute = vi.fn(resize.execute);
  const f = fixture([{ ...resize, execute }], { planner });
  try {
    const run = await f.runtime.submit(input); await vi.runAllTimersAsync(); await f.runtime.flush();
    expect(planner).toHaveBeenCalledTimes(4);
    expect(execute).toHaveBeenCalledOnce();
    expect(f.runtime.get(run.id)).toMatchObject({ state: 'paused', pauseReason: 'PROVIDER_HTTP_ERROR', artifacts: [{ kind: 'image' }] });
  } finally { await f.runtime.shutdown(); vi.useRealTimers(); }
});

it('does not link recovery to a different reference-image request', async () => {
  const execute = vi.fn(async () => { throw Object.assign(new Error('LOCAL_PREPARATION_FAILED'), { safeToRetry: true }); });
  const f = fixture([{ name: 'edit-image', imageEdit: true, validate: () => true, execute }], { planner: async (run) => run.steps.length === 0
    ? [{ id: 'first', tool: 'edit-image', params: { sourceAssetId: 'source', referenceAssetIds: ['face-1'], prompt: 'Use the face' } }]
    : run.steps.length === 1 ? [{ id: 'different', tool: 'edit-image', recoveryOf: 'first', params: { sourceAssetId: 'source', referenceAssetIds: ['face-2'], prompt: 'Use the other face' } }] : [] });
  const run = await f.runtime.submit(input); await f.runtime.flush();
  expect(execute).toHaveBeenCalledOnce();
  expect(f.runtime.get(run.id)?.steps[1]).toMatchObject({ state: 'failed', attempt: 0, errorCode: 'AGENT_RECOVERY_INVALID' });
});


it('honors planner retry-after and cancels the pending retry when stopped', async () => {
  vi.useFakeTimers();
  const planner = vi.fn(async () => { throw Object.assign(new Error('slow down'), { kind: 'rate_limited', status: 429, retryAfterSeconds: 2 }); });
  const f = fixture([], { planner });
  try {
    const run = await f.runtime.submit(input);
    await vi.advanceTimersByTimeAsync(1999);
    expect(planner).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(planner).toHaveBeenCalledTimes(2);
    await f.runtime.stop(run.id); await vi.runAllTimersAsync(); await f.runtime.flush();
    expect(f.runtime.get(run.id)?.state).toBe('stopped');
    expect(planner).toHaveBeenCalledTimes(2);
  } finally { await f.runtime.shutdown(); vi.useRealTimers(); }
});

it.each([401, 403, 400])('does not retry a definitive planner HTTP %i refusal', async (status) => {
  const planner = vi.fn(async () => { throw Object.assign(new Error('request refused'), { kind: 'http', status }); });
  const f = fixture([], { planner });
  const run = await f.runtime.submit(input); await f.runtime.flush();
  expect(planner).toHaveBeenCalledOnce();
  expect(f.runtime.get(run.id)).toMatchObject({ state: 'paused', pauseReason: 'PROVIDER_HTTP_ERROR' });
});
