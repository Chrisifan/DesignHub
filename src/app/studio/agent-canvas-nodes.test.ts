import { expect, it } from 'vitest';
import { agentCanvasNodes } from './agent-canvas-nodes';
import type { AgentRun } from '../../features/agent/run-model';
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
