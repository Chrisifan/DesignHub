import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AgentTimeline } from './AgentTimeline';
import { defaultAgentBudgetLimits, type AgentRun } from '../../features/agent/run-model';
import type { TaskRecord } from '../../features/tasks/state';
const task: TaskRecord = { id: 'turn', requestId: 'request', agentTurn: true, state: 'running', cancelRequested: false, attempt: 1, capability: 'design-generation', source: { kind: 'project', id: 'project' }, requestText: '生成海报', agentEvents: [{ kind: 'planning', at: '2026-12-03T00:00:00Z', detail: '正在明确三张海报的主体' }] };
const props = { locale: 'zh-CN' as const, tasks: [task], designs: [], projectId: 'project', selectedDesignIds: [], readOnly: false, onFocusDesign: vi.fn(), onCancel: vi.fn(), onRetry: vi.fn() };
it('shows a conclusion for a completed manual tool instead of retaining its in-flight progress', () => {
  const edit: TaskRecord = { ...task, agentTurn: false, capability: 'local-transform', tool: 'resize', requestText: 'Resize the image', state: 'completed', progressText: 'Still resizing…' };
  render(<AgentTimeline {...props} tasks={[edit]} />);
  expect(screen.getByText('调整尺寸已完成。')).toBeVisible();
  expect(screen.queryByText('Still resizing…')).toBeNull();
});
it('localizes manual tool requests and links the exact source design even when assets are shared', () => {
  const source = { id: 'source', assetId: 'shared', sourceTaskId: 'old', title: '夏日海报', width: 800, height: 600, createdAt: '' };
  const duplicate = { ...source, id: 'duplicate', title: '另一张海报' };
  const edit: TaskRecord = { ...task, agentTurn: false, capability: 'image-editing', tool: 'remove-background', sourceAssetId: 'shared', sourceDesignId: 'source', requestText: 'Remove the background and preserve the subject with clean edges', state: 'completed', agentEvents: [] };
  const onFocusDesign = vi.fn();
  const view = render(<AgentTimeline {...props} tasks={[edit]} designs={[duplicate, source]} onFocusDesign={onFocusDesign} />);
  expect(screen.queryByText(edit.requestText!)).toBeNull();
  expect(screen.getByText('去除背景')).toBeVisible();
  const target = screen.getByRole('button', { name: '在画布中查看原图 夏日海报' });
  expect(within(target).getByRole('img', { name: '夏日海报' })).toBeVisible();
  fireEvent.click(target);
  expect(onFocusDesign).toHaveBeenCalledWith(source);
  view.rerender(<AgentTimeline {...props} locale="en" tasks={[edit]} designs={[duplicate, source]} />);
  expect(screen.getByText('Remove background')).toBeVisible();
  expect(screen.getByRole('button', { name: 'View source image 夏日海报 on canvas' })).toBeVisible();
});
it('keeps custom editing instructions and shows a missing source without linking a different design', () => {
  const edit: TaskRecord = { ...task, agentTurn: false, capability: 'image-editing', tool: 'inpaint', sourceDesignId: 'deleted', sourceAssetId: 'asset', requestText: '把花朵换成蓝色', agentEvents: [] };
  const unrelated = { id: 'other', assetId: 'asset', sourceTaskId: 'old', title: '同素材的另一张图', width: 100, height: 100, createdAt: '' };
  render(<AgentTimeline {...props} tasks={[edit]} designs={[unrelated]} />);
  expect(screen.getByText('局部重绘')).toBeVisible();
  expect(screen.getByText('把花朵换成蓝色')).toBeVisible();
  expect(screen.getByText('原图已不在画布中')).toBeVisible();
  expect(screen.getByRole('img', { name: '原图' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /查看原图/ })).toBeNull();
});
it('resolves legacy source assets and deduplicates the source thumbnail from attachments', () => {
  const source = { id: 'source', assetId: 'asset', sourceTaskId: 'old', title: '原始海报', width: 100, height: 100, createdAt: '' };
  const edit: TaskRecord = { ...task, agentTurn: false, capability: 'local-transform', tool: 'resize', sourceAssetId: 'asset', contextAssetIds: ['asset'], requestText: 'Resize the image', agentEvents: [] };
  const { container } = render(<AgentTimeline {...props} tasks={[edit]} designs={[source]} />);
  expect(screen.getByText('调整尺寸')).toBeVisible();
  expect(screen.getByRole('button', { name: '在画布中查看原图 原始海报' })).toBeVisible();
  expect(container.querySelectorAll('.project-chat-user img')).toHaveLength(1);
});
it('retains the user-supplied background description without showing the internal instruction', () => {
  const edit: TaskRecord = { ...task, agentTurn: false, capability: 'image-editing', tool: 'replace-background', requestText: 'Replace the background while preserving the original subject', toolParams: { source: 'description', prompt: '清晨的海边' }, agentEvents: [] };
  render(<AgentTimeline {...props} tasks={[edit]} />);
  expect(screen.getByText('替换背景')).toBeVisible();
  expect(screen.getByText('清晨的海边')).toBeVisible();
  expect(screen.queryByText(edit.requestText!)).toBeNull();
});
it.each([
  ['replace-background', 'Replace the background while preserving the original subject', '替换背景', 'Replace background'],
  ['expand', 'Expand the image edges while preserving the primary composition', '扩展图片', 'Expand image'],
  ['smart-crop', 'Smart crop while preserving the primary subject', '智能裁切', 'Smart crop'],
  ['upscale', 'Upscale the image while preserving important details', '放大图像', 'Upscale image'],
  ['remove-watermark', 'Remove a watermark only from an explicitly selected region', '移除水印', 'Remove watermark'],
] as const)('localizes the built-in %s instruction and explains missing source metadata', (tool, requestText, zh, en) => {
  const edit: TaskRecord = { ...task, agentTurn: false, capability: 'image-editing', tool, requestText, agentEvents: [] };
  const view = render(<AgentTimeline {...props} tasks={[edit]} />);
  expect(screen.getByText(zh)).toBeVisible();
  expect(screen.queryByText(requestText)).toBeNull();
  expect(screen.getByText('未记录原图信息')).toBeVisible();
  view.rerender(<AgentTimeline {...props} locale="en" tasks={[edit]} />);
  expect(screen.getByText(en)).toBeVisible();
  expect(screen.getByText('Source image was not recorded')).toBeVisible();
});
it('includes generation-based image tools in the conversation', () => {
  render(<AgentTimeline {...props} tasks={[{ ...task, agentTurn: false, capability: 'image-generation', tool: 'expand', state: 'completed', agentEvents: [] }]} />);
  expect(screen.getByText('扩展图片')).toBeVisible();
  expect(screen.getByText('扩展图片已完成。')).toBeVisible();
});
it('keeps run-owned image steps in their parent run rather than duplicate conversation turns', () => {
  const child: TaskRecord = { ...task, id: 'agent-child-image', requestId: 'agent-child-image', agentTurn: false, capability: 'image-editing', requestText: 'INTERNAL CHILD PROMPT' };
  render(<AgentTimeline {...props} tasks={[child]} />);
  expect(screen.queryByText('INTERNAL CHILD PROMPT')).toBeNull();
});
it('shows stopping until execution acknowledges cancellation and prevents duplicate stop requests', () => {
  const { container, rerender } = render(<AgentTimeline {...props} tasks={[{ ...task, cancelRequested: true }]} />);
  expect(screen.getByRole('button', { name: '正在停止…' })).toBeDisabled();
  expect(container.querySelector('.agent-process-orb')).toBeNull();
  expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument();
  rerender(<AgentTimeline {...props} tasks={[{ ...task, state: 'cancelled', cancelRequested: true }]} />);
  expect(screen.queryByRole('button', { name: '正在停止…' })).not.toBeInTheDocument();
  expect(screen.getByText(/在下方对话重新发送/)).toBeVisible();
  expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument();
});
it('keeps user image attachments stable when the planner selects different execution references', () => {
  const { container, rerender } = render(<AgentTimeline {...props} tasks={[{ ...task, explicitAssetIds: [], contextAssetIds: ['automatic-reference'] }]} />);
  expect(container.querySelector('.project-chat-user img')).toBeNull();
  rerender(<AgentTimeline {...props} tasks={[{ ...task, explicitAssetIds: ['user-reference'], contextAssetIds: ['automatic-reference'] }]} />);
  expect(container.querySelectorAll('.project-chat-user img')).toHaveLength(1);
  expect(container.querySelector('.project-chat-user img')).toHaveAttribute('alt', '参考图片 1');
});
it('does not relabel historical agent-selected references as user attachments', () => {
  const { container } = render(<AgentTimeline {...props} tasks={[{ ...task, contextAssetIds: ['historical-reference'], designContext: { version: 1, libraryId: 'library', projectId: 'project', brief: '', canvas: { width: 100, height: 100, currentImageAssetIds: [] }, attachmentAssetIds: [], userMessage: '再画一张', baseRevisionId: null } }]} />);
  expect(container.querySelector('.project-chat-user img')).toBeNull();
});
it('animates the active step and updates its public summary in place', () => {
  const { rerender, container } = render(<AgentTimeline {...props} />);
  expect(screen.getByText('正在明确三张海报的主体')).toBeVisible();
  expect(container.querySelectorAll('.agent-process-orb')).toHaveLength(1);
  expect(container.querySelector('.agent-process-orb')).toHaveAttribute('data-orb-mode', 'reason');
  rerender(<AgentTimeline {...props} tasks={[{ ...task, agentEvents: [{ ...task.agentEvents![0]!, detail: '正在明确三张海报的主体、构图与配色。' }] }]} />);
  expect(screen.getByText('正在明确三张海报的主体、构图与配色。')).toBeVisible();
  expect(screen.queryByText('正在明确三张海报的主体', { exact: true })).toBeNull();
});
it('shows the final answer above its images outside the collapsed process', () => {
  const text = '已生成 1 张图片。\n\n紫色机体与橙色光环形成视觉中心，保留前景人物。';
  const { container } = render(<AgentTimeline {...props} tasks={[{ ...task, state: 'completed', result: { text, imageCount: 1, assetIds: ['output'] } }]} />);
  const answer = screen.getByText('紫色机体与橙色光环形成视觉中心，保留前景人物。');
  expect(answer).toBeVisible();
  expect(answer.closest('.agent-turn-process')).toBeNull();
  expect(container.querySelector('.agent-turn-process')).not.toHaveAttribute('open');
  expect(screen.queryByText('已生成 1/1 张图片')).toBeNull();
});
it('explains historical image results without inventing a visual description', () => {
  render(<AgentTimeline {...props} tasks={[{ ...task, state: 'completed', result: { imageCount: 1, assetIds: ['output'] } }]} />);
  expect(screen.queryByText('本轮需求：生成海报')).toBeNull();
  expect(screen.getByText(/已生成 1 张图片/u)).toBeVisible();
  expect(screen.queryByText(/全部符合/u)).toBeNull();
});
it('hides request paragraphs already saved in history while retaining the result', () => {
  render(<AgentTimeline {...props} tasks={[{ ...task, state: 'completed', result: { text: '已生成 1 张图片。\n\n本轮需求：生成海报\n\n紫色机体与橙色光环。', assetIds: ['output'] } }]} />);
  expect(screen.queryByText('本轮需求：生成海报')).toBeNull();
  expect(screen.getByText('紫色机体与橙色光环。')).toBeVisible();
});
it('places each review beside its thumbnail and shows review details in a tooltip without expanding its card', () => {
  const reviews = [{ verdict: 'passed' as const, summary: '第一张检查的长篇说明', issues: [] }, { verdict: 'needs-review' as const, summary: '第二张需要调整', issues: ['缺少标题'] }, { verdict: 'unverified' as const, summary: '第三张未能验证', issues: [] }];
  const slots = (['primary', 'composition', 'expressive'] as const).map((id, index) => ({ id, direction: id, state: 'completed' as const, attempt: 1, assetId: `a${index}`, review: reviews[index]! }));
  const designs = slots.map((slot, index) => ({ id: `design-${index}`, sourceTaskId: 'turn', assetId: slot.assetId, title: `图片 ${index + 1}`, width: 100, height: 100, createdAt: '' }));
  const { container } = render(<AgentTimeline {...props} tasks={[{ ...task, state: 'completed', generationSlots: slots }]} designs={designs} />);
  expect(container.querySelector('.agent-turn-review')).toBeNull();
  const first = container.querySelectorAll<HTMLElement>('.agent-output-card')[0]!;
  expect(within(first).getByText('已检查')).toBeVisible();
  expect(screen.queryByText('第一张检查的长篇说明')).toBeNull();
  fireEvent.mouseEnter(within(first).getByRole('button', { name: '图片 1：已检查，查看详情' }));
  expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent('第一张检查的长篇说明');
  expect(first.querySelector('.agent-output-review-details')).toBeNull();
  expect(screen.queryByText('第二张需要调整')).toBeNull();
  expect(screen.getByText('需留意')).toBeVisible();
  expect(screen.getByText('未验证')).toBeVisible();
  fireEvent.click(within(first).getByRole('button', { name: '在画布中查看 图片 1' }));
  expect(props.onFocusDesign).toHaveBeenCalledWith(designs[0]);
  expect(container.querySelector('.agent-process-orb')).toBeNull();
});

it('merges durable conversational messages with old task history in one log', () => {
  const run: AgentRun = { version: 1, id: 'new-run', libraryId: 'library', projectId: 'project', goal: 'Create poster\nMake it blue', messages: [{ id: 'initial', role: 'user', text: 'Create poster', createdAt: '2026-12-04T00:00:00Z' }, { id: 'guidance', role: 'user', text: 'Make it blue', createdAt: '2026-12-04T00:01:00Z' }], pendingGuidance: true, state: 'running', planningComplete: false, revision: 0, steps: [], artifacts: [], approvals: [], acceptance: { status: 'unverified', checks: [] }, budget: { limits: { ...defaultAgentBudgetLimits }, used: { toolExecutions: 0, imageCalls: 0, reasoningCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null }, createdAt: '2026-12-04T00:00:00Z', updatedAt: '2026-12-04T00:01:00Z' };
  const { container } = render(<AgentTimeline {...props} runs={[run]} notify={vi.fn()} />);
  expect(screen.getAllByRole('log')).toHaveLength(1);
  expect([...container.querySelectorAll('.project-chat-user')].map((entry) => entry.textContent)).toEqual(['生成海报', 'Create poster', 'Make it blue']);
  expect(screen.getByText('已收到补充要求，当前操作完成后采用新方向。')).toBeVisible();
  expect(screen.queryByText('设计 Agent')).toBeNull();
});

it('keeps earlier assistant replies with their original user message after guidance', async () => {
  const run: AgentRun = { version: 1, id: 'history', libraryId: 'library', projectId: 'project', goal: 'First\nSecond', messages: [{ id: 'first-message', role: 'user', text: 'First', createdAt: '2026-12-04T00:00:00Z' }, { id: 'second-message', role: 'user', text: 'Second', createdAt: '2026-12-04T00:01:00Z' }], state: 'completed', planningComplete: true, revision: 1, steps: [{ id: 'first-reply', tool: 'discuss', messageId: 'first-message', params: {}, dependsOn: [], state: 'completed', attempt: 1, summary: 'First answer' }, { id: 'second-reply', tool: 'discuss', messageId: 'second-message', params: {}, dependsOn: [], state: 'completed', attempt: 1, summary: 'Second answer' }], artifacts: [], approvals: [], acceptance: { status: 'passed', checks: [] }, budget: { limits: { ...defaultAgentBudgetLimits }, used: { toolExecutions: 2, imageCalls: 0, reasoningCalls: 2, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null }, createdAt: '2026-12-04T00:00:00Z', updatedAt: '2026-12-04T00:01:00Z' };
  render(<AgentTimeline {...props} tasks={[]} runs={[run]} />);
  const first = screen.getByText('First', { exact: true }).closest('article')!;
  const second = screen.getByText('Second', { exact: true }).closest('article')!;
  expect(within(first).getByText('First answer')).toBeVisible();
  expect(within(first).queryByText('Second answer')).toBeNull();
  expect(within(second).getByText('Second answer')).toBeVisible();
  expect(within(second).queryByText('First answer')).toBeNull();
  await waitFor(() => expect(screen.queryByText('正在读取记住的要求…')).toBeNull());
});
