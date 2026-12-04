import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AgentTimeline } from './AgentTimeline';
import type { TaskRecord } from '../../features/tasks/state';
const task: TaskRecord = { id: 'turn', requestId: 'request', agentTurn: true, state: 'running', cancelRequested: false, attempt: 1, capability: 'design-generation', source: { kind: 'project', id: 'project' }, requestText: '生成海报', agentEvents: [{ kind: 'planning', at: '2026-12-03T00:00:00Z', detail: '正在明确三张海报的主体' }] };
const props = { locale: 'zh-CN' as const, tasks: [task], designs: [], projectId: 'project', selectedDesignIds: [], readOnly: false, onFocusDesign: vi.fn(), onCancel: vi.fn(), onRetry: vi.fn() };
it('shows stopping until execution acknowledges cancellation and prevents duplicate stop requests', () => {
  const { rerender } = render(<AgentTimeline {...props} tasks={[{ ...task, cancelRequested: true }]} />);
  expect(screen.getByRole('button', { name: '正在停止…' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument();
  rerender(<AgentTimeline {...props} tasks={[{ ...task, state: 'cancelled', cancelRequested: true }]} />);
  expect(screen.queryByRole('button', { name: '正在停止…' })).not.toBeInTheDocument();
  expect(screen.getByText('已停止')).toBeVisible();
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
  expect(container.querySelector('.agent-process-spinner')).not.toBeNull();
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
  expect(container.querySelector('.agent-process-spinner')).toBeNull();
});
