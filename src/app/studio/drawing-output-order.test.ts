import { expect, it } from 'vitest';
import { orderDrawingOutputs } from './drawing-output-order';
import type { ProjectDesign } from '../../features/projects/metadata';
import type { TaskRecord } from '../../features/tasks/state';
it('keeps unrelated artwork in place and uses planned numbering when outputs complete out of order', () => {
  const designs: ProjectDesign[] = [3, 1, 2].map((index) => ({ id: `d${index}`, assetId: `a${index}`, sourceTaskId: 'turn', title: `图片 ${index}`, width: 100, height: 100, createdAt: '' }));
  const unrelated = { ...designs[0]!, id: 'other', sourceTaskId: 'other' };
  const task: TaskRecord = { id: 'turn', requestId: 'r', state: 'completed', cancelRequested: false, attempt: 1, agentTurn: true, generationSlots: [{ id: 'primary', direction: 'one', state: 'completed', attempt: 1, assetId: 'a1' }, { id: 'composition', direction: 'two', state: 'completed', attempt: 1, assetId: 'a2' }, { id: 'expressive', direction: 'three', state: 'completed', attempt: 1, assetId: 'a3' }] };
  expect(orderDrawingOutputs([designs[0]!, unrelated, designs[1]!, designs[2]!], [task]).map((design) => design.id)).toEqual(['d1', 'other', 'd2', 'd3']);
});
