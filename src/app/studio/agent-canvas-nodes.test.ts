import { expect, it } from 'vitest';
import { agentCanvasNodes } from './agent-canvas-nodes';
import type { AgentRun } from '../../features/agent/run-model';
import type { TaskRecord } from '../../features/tasks/state';
import { layoutAnchoredCanvasNodes } from './ProjectCanvasStage';
const run = { id: 'run', libraryId: 'library', projectId: 'project', state: 'running', steps: [{ id: 'draw', tool: 'generate-image', params: { width: 400, height: 200 }, state: 'running', taskIds: ['child'] }], artifacts: [] } as unknown as AgentRun;
it('reserves generation before child tasks are polled and transfers the same node to its output', () => {
  const active = agentCanvasNodes([run], [], 'library', 'project');
  expect(active.pending).toEqual([{ id: 'agent-run-draw', rowKey: 'run', width: 400, height: 200, status: 'running' }]);
  expect(active.taskIds.has('child')).toBe(true);
  const finished: AgentRun = { ...run, steps: run.steps.map((step) => ({ ...step, state: 'completed' })), artifacts: [{ id: 'image', title: 'Poster', projectId: 'project', kind: 'image', sourceStepId: 'draw', assetId: 'output' }] };
  const published = agentCanvasNodes([finished], [{ id: 'design', assetId: 'output', width: 400, height: 200, sourceTaskId: 'child', title: 'Poster', createdAt: '' }], 'library', 'project');
  expect(published.pending).toEqual([]); expect(published.nodeIds).toEqual({ design: 'agent-run-draw' });
  const result = { id: 'design', width: 400, height: 200, nodeId: published.nodeIds.design };
  expect(layoutAnchoredCanvasNodes([result], [], { 'agent-run-draw': { x: 321, y: 456 } }).design).toEqual({ x: 321, y: 456 });
});
it('keeps the reservation until the actual image reaches the canvas and clears stopped work', () => {
  const done: AgentRun = { ...run, steps: run.steps.map((step) => ({ ...step, state: 'completed' })), artifacts: [{ id: 'image', title: 'Poster', projectId: 'project', kind: 'image', sourceStepId: 'draw', assetId: 'output' }] };
  expect(agentCanvasNodes([done], [], 'library', 'project').pending).toHaveLength(1);
  expect(agentCanvasNodes([{ ...run, state: 'stopped', steps: run.steps.map((step) => ({ ...step, state: 'pending' })) }], [], 'library', 'project').pending).toEqual([]);
  expect(agentCanvasNodes([run], [], 'library', 'foreign').pending).toEqual([]);
  expect(agentCanvasNodes([{ ...run, state: 'paused', steps: run.steps.map((step) => ({ ...step, state: 'unknown' })) }], [], 'library', 'project').pending[0]?.status).toBe('unknown');
});
it('sizes edits from their source and does not reserve inspections or failed steps', () => {
  const source = { id: 'source', assetId: 'source-asset', width: 200, height: 300, sourceTaskId: 'old', title: 'Source', createdAt: '' };
  const edit: AgentRun = { ...run, steps: [{ ...run.steps[0]!, tool: 'upscale', params: { sourceAssetId: 'source-asset', toolParams: { scale: 2 } } }] };
  expect(agentCanvasNodes([edit], [source], 'library', 'project').pending[0]).toMatchObject({ width: 400, height: 600, anchorId: 'source' });
  expect(agentCanvasNodes([{ ...edit, steps: [{ ...edit.steps[0]!, state: 'failed' }] }], [source], 'library', 'project').pending).toEqual([]);
});

it('connects each output to its own inputs before and after the task is persisted', () => {
  const design = (id: string, assetId: string, sourceTaskId = id) => ({ id, assetId, sourceTaskId, title: id, width: 400, height: 300, createdAt: '' });
  const inputs = [design('base', 'asset-base'), design('material', 'asset-material'), design('other', 'asset-other')];
  const active: AgentRun = {
    ...run,
    steps: [{ ...run.steps[0]!, messageId: 'message-1', deliverySlotId: 'first' }],
    delivery: { messageId: 'message-1', expectedImageCount: 2, slots: [
      { id: 'first', brief: 'First', referenceAssetIds: ['asset-base', 'asset-material'] },
      { id: 'second', brief: 'Second', referenceAssetIds: ['asset-other'] },
    ] },
  };
  const pending = agentCanvasNodes([active], inputs, 'library', 'project');
  expect(pending.pending[0]?.anchorId).toBe('base');
  expect(pending.connections).toEqual([{ from: 'base', to: 'agent-run-draw' }, { from: 'material', to: 'agent-run-draw' }]);

  const task: TaskRecord = { id: 'child', requestId: 'child-request', state: 'completed', attempt: 1, cancelRequested: false, contextAssetIds: ['asset-base', 'asset-material'] };
  const finished: AgentRun = {
    ...active,
    state: 'completed',
    delivery: { messageId: 'message-2', expectedImageCount: 1, slots: [{ id: 'first', brief: 'Next', referenceAssetIds: ['asset-other'] }] },
    steps: active.steps.map((step) => ({ ...step, state: 'completed' })),
  };
  const published = agentCanvasNodes([finished], [...inputs, design('result', 'asset-result', 'child')], 'library', 'project', [task]);
  expect(published.pending).toEqual([]);
  expect(published.nodeIds.result).toBe('agent-run-draw');
  expect(published.connections).toEqual([{ from: 'base', to: 'result' }, { from: 'material', to: 'result' }]);
});
