import { expect, it } from 'vitest';
import { resolveAgentDelivery, agentMissingDeliverySlots, agentDeliveryOutputs, bindAgentDeliverySlot } from './run-delivery';
import { defaultAgentBudgetLimits, isAgentRun, type AgentRun, type AgentStep } from './run-model';

const run = (text: string, imageCount = 1): AgentRun => ({ version: 1, id: 'run', libraryId: 'library', projectId: 'project', goal: text, messages: [{ id: 'message', role: 'user', text, createdAt: '2026-12-14T00:00:00Z' }], state: 'running', steps: [], artifacts: [], approvals: [], acceptance: { status: 'unverified', checks: [] }, planningComplete: false, revision: 0, preferences: { imageCount }, budget: { limits: { ...defaultAgentBudgetLimits }, used: { toolExecutions: 0, imageCalls: 0, reasoningCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null }, createdAt: '2026-12-14T00:00:00Z', updatedAt: '2026-12-14T00:00:00Z' });

it.each([
  ['生成三张独立海报', 1, 3], ['Make two product sizes and export', 1, 2], ['Create two separate posters', 1, 2], ['制作一张三联画，包含三个人', 3, 1], ['修改0号机和2号机的头部', 1, 1], ['生成海报', 3, 3], ['生成12张图片', 1, 12],
] as const)('resolves file quantity for %s without counting subjects or default overrides', (text, fallback, count) => {
  const delivery = resolveAgentDelivery(run(text, fallback));
  expect(delivery?.expectedImageCount).toBe(count);
  expect(delivery?.slots).toHaveLength(count > 8 ? 0 : count);
});

it.each(['搜索第13号机的图片参考', '查找资料，不要生成三张图片', 'Tell me how image search works'])('does not demand images for a research or discussion request: %s', text => {
  expect(resolveAgentDelivery(run(text, 3))).toBeUndefined();
});

it('replaces an output in its own slot and excludes inspections and reused aliases from the file count', () => {
  const current = run('生成两张海报'); current.delivery = resolveAgentDelivery(current);
  const add = (step: AgentStep, assetId: string) => { current.steps.push(step); current.artifacts.push({ id: `artifact-${step.id}`, projectId: 'project', sourceStepId: step.id, kind: 'image', assetId, title: 'Image' }); };
  const first: AgentStep = { id: 'first', tool: 'generate-image', messageId: 'message', params: { prompt: 'First poster' }, dependsOn: [], state: 'completed', attempt: 1 };
  bindAgentDeliverySlot(current, first); add(first, 'original');
  const edit: AgentStep = { id: 'edit', tool: 'edit-image', messageId: 'message', params: { sourceAssetId: 'original', prompt: 'Change background' }, dependsOn: [], state: 'completed', attempt: 1 };
  bindAgentDeliverySlot(current, edit); add(edit, 'corrected');
  add({ id: 'inspect', tool: 'inspect-image', messageId: 'message', params: { sourceAssetId: 'corrected' }, dependsOn: [], state: 'completed', attempt: 1 }, 'corrected');
  expect(agentDeliveryOutputs(current).get('image-1')?.assetId).toBe('corrected');
  expect(agentMissingDeliverySlots(current)).toEqual(['image-2']);
  expect(isAgentRun(current)).toBe(true);
});

it('rejects cross-slot source changes and malformed persisted recovery references', () => {
  const current = run('修改两张图片'); current.messages![0]!.assetIds = ['unit-0', 'unit-2']; current.delivery = resolveAgentDelivery(current);
  const wrong: AgentStep = { id: 'wrong', tool: 'edit-image', deliverySlotId: 'image-1', messageId: 'message', params: { sourceAssetId: 'unit-2', prompt: 'Fix head' }, dependsOn: [], state: 'pending', attempt: 0 };
  expect(() => bindAgentDeliverySlot(current, wrong)).toThrow('AGENT_DELIVERY_SLOT_INVALID');
  current.steps.push({ ...wrong, deliverySlotId: 'image-2', recoveryOf: 'nonexistent' });
  expect(isAgentRun(current)).toBe(false);
});
