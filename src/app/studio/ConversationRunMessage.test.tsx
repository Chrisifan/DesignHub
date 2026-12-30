import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConversationRunMessage } from './ConversationRunMessage';
import { defaultAgentBudgetLimits, type AgentRun } from '../../features/agent/run-model';
import { buildPlan } from '../../features/agent/agent-plan';
const original = window.designhub;
afterEach(() => { window.designhub = original; vi.useRealTimers(); });
const run: AgentRun = { version: 1, id: 'run', libraryId: 'library', projectId: 'project', goal: 'Draw poster', state: 'waiting-approval', planningComplete: false, revision: 0, steps: [], artifacts: [], acceptance: { status: 'unverified', checks: [] }, approvals: [{ id: 'approval', kind: 'budget', stepId: 'planner', fingerprint: 'f', reason: 'AGENT_BUDGET_EXCEEDED', requestedLimits: { imageCalls: 9 }, state: 'pending', createdAt: '2026-12-05T00:00:00Z' }], budget: { used: { toolExecutions: 0, imageCalls: 0, reasoningCalls: 0, correctionsPerImage: 0, searches: 0, extracts: 0 }, limits: { ...defaultAgentBudgetLimits }, actualCost: null, estimatedCost: null }, createdAt: '2026-12-05T00:00:00Z', updatedAt: '2026-12-05T00:00:00Z' };
it('shows a concrete tool conclusion outside the collapsed process, including historical turns', () => {
  const task: AgentRun = { ...run, state: 'completed', approvals: [], steps: [{ id: 'resize', tool: 'resize', params: { width: 800, height: 600 }, dependsOn: [], state: 'completed', attempt: 1 }], artifacts: [{ id: 'output', projectId: 'project', kind: 'image', title: 'resize' }] };
  const view = render(<ConversationRunMessage run={task} locale="zh-CN" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText('已调整尺寸，可在画布查看结果。')).toBeVisible();
  expect(screen.getByText('已调整尺寸，可在画布查看结果。').closest('details')).toBeNull();
  view.rerender(<ConversationRunMessage run={task} historical locale="zh-CN" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText('已调整尺寸，可在画布查看结果。')).toBeVisible();
});

it('measures active processing from the latest continuation message', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-09T12:05:01Z'));
  const task: AgentRun = { ...run, state: 'running', messages: [
    { id: 'first', role: 'user', text: 'Draw poster', createdAt: '2026-12-09T12:00:00Z' },
    { id: 'continued', role: 'user', text: 'Use blue', createdAt: '2026-12-09T12:05:00Z' },
  ] };
  render(<ConversationRunMessage run={task} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByRole('timer')).toHaveAccessibleName('Running for 0:01');
});

it('opens a retained export through the desktop bridge and explains a missing file', async () => {
  const openExportedFile = vi.fn(async () => false);
  window.designhub = { openExportedFile };
  const task: AgentRun = { ...run, state: 'completed', approvals: [], steps: [{ id: 'export', tool: 'export-image', params: { format: 'png' }, dependsOn: [], state: 'completed', attempt: 1 }], artifacts: [{ id: 'output', projectId: 'project', kind: 'export', exportId: 'export-1', title: '/Exports/海报 #1.png' }] };
  render(<ConversationRunMessage run={task} historical locale="zh-CN" readOnly notify={vi.fn()} />);
  expect(screen.getByText('已导出 1 个文件。')).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: 'PNG 图片' }));
  await waitFor(() => expect(openExportedFile).toHaveBeenCalledWith({ libraryId: 'library', projectId: 'project', path: '/Exports/海报 #1.png' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('无法打开文件');
});

it('changes the default folder from a finished export without restarting the completed run', async () => {
  const chooseAgentExportDirectory = vi.fn(async () => ({ id: 'saved', label: 'New folder' }));
  const controlAgentRun = vi.fn(async () => run);
  const notify = vi.fn();
  window.designhub = { chooseAgentExportDirectory, controlAgentRun };
  render(<ConversationRunMessage run={{ ...run, state: 'completed', approvals: [], artifacts: [{ id: 'output', projectId: 'project', kind: 'export', title: '/Exports/image.png' }] }} locale="en" readOnly={false} notify={notify} />);
  fireEvent.click(screen.getByRole('button', { name: 'Change export folder' }));
  await waitFor(() => expect(notify).toHaveBeenCalledWith('Export folder saved. Future exports will use it automatically.'));
  expect(controlAgentRun).not.toHaveBeenCalled();
});
it.each([
  ['paused', 'GENERATED_IMAGE_URL_FETCH_FAILED', '图片已生成，但下载结果失败。本轮已暂停；请检查网络后发送“继续”，重试取回已有图片，不会重新生图。', 'The image was generated, but downloading it failed. This request is paused; check the network and send “continue” to retrieve the existing image without generating it again.'],
  ['paused', 'GENERATED_IMAGE_URL_HTTP_403', '图片已生成，但下载结果失败。本轮已暂停；请检查网络后发送“继续”，重试取回已有图片，不会重新生图。', 'The image was generated, but downloading it failed. This request is paused; check the network and send “continue” to retrieve the existing image without generating it again.'],
  ['stopped', 'AGENT_STOPPED', '已按你的操作停止本轮处理。你可以发送新的要求。', 'This request was stopped as requested. You can send a new request.'],
  ['paused', 'AGENT_PAUSED', '本轮处理已暂停。发送“继续”可接着处理，也可以补充或调整要求。', 'This request is paused. Send “continue” to proceed, or add or change your requirements.'],
  ['paused', 'AGENT_CONTEXT_COMPACTION_TIMEOUT', '整理历史对话超时，原对话已保留。请稍后重试。', 'Conversation summarization timed out. Your history is intact. Try again later.'],
  ['paused', 'LOCAL_STORAGE_WRITE_FAILED', '本地保存失败。请检查存储空间和写入权限后发送“继续”。', 'Local save failed. Check free space and write permissions, then send “continue”.'],
  ['paused', 'AGENT_RESTART_PAUSED', '上次处理在应用退出或中断后暂停。发送“继续”可接着处理。', 'The previous request was paused after the app closed or was interrupted. Send “continue” to proceed.'],
  ['paused', 'PROVIDER_STAGE_TIMEOUT', '模型响应超时，本轮处理已暂停。请稍后发送“继续”重试。', 'The model response timed out and this request is paused. Send “continue” to retry later.'],
  ['paused', 'PROVIDER_RESPONSE_INVALID', '模型服务已返回响应，但内容无法解析。本轮已暂停；请检查模型或 API 兼容设置，调整后再继续。', 'The model returned a response that could not be parsed. This request is paused; check model or API compatibility settings before continuing.'],
  ['paused', 'PROVIDER_HTTP_ERROR', '模型请求失败或连接超时。本轮已暂停；请检查网络、API 地址和服务状态，确认恢复后再继续。', 'The model request failed or timed out connecting. This request is paused; check the network, API address, and service status before continuing.'],
  ['paused', 'AGENT_PLAN_INVALID', '模型返回的执行方案无法使用，本轮处理已暂停。发送“继续”可重新规划。', 'The model returned an unusable plan and this request is paused. Send “continue” to plan again.'],
  ['paused', 'PROVIDER_TOOL_RESPONSE_INVALID', '模型返回的执行方案无法使用，本轮处理已暂停。发送“继续”可重新规划。', 'The model returned an unusable plan and this request is paused. Send “continue” to plan again.'],
  ['paused', 'AGENT_APPROVAL_REJECTED', '你已拒绝本次确认，后续处理已暂停。可以发送新的要求或调整处理方式。', 'You declined the confirmation, so further processing is paused. Send a new request or change the approach.'],
  ['paused', 'AGENT_BUDGET_POLICY_UPDATED', '执行额度规则已更新，旧任务已暂停。发送“继续”可按当前规则接着处理。', 'Execution limits have changed and the previous request is paused. Send “continue” to proceed under the current rules.'],
  ['paused', 'UNRECOGNIZED_INTERNAL_ERROR', '本轮处理遇到问题，已暂停。你可以发送“继续”重试，或补充要求。', 'This request encountered a problem and is paused. Send “continue” to retry, or add requirements.'],
  ['partial', undefined, '本轮仅完成了部分处理。你可以查看已有结果，继续说明需要调整的地方。', 'Only part of this request was completed. Review the available results and tell me what to adjust.'],
  ['failed', undefined, '本轮处理未能完成。你可以发送“继续”重试，或调整要求。', 'This request could not be completed. Send “continue” to retry, or change your requirements.'],
] as const)('explains %s / %s without exposing internal codes', (state, pauseReason, zh, en) => {
  const task = { ...run, state, pauseReason, approvals: [] };
  const view = render(<ConversationRunMessage run={task} locale="zh-CN" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText(zh)).toBeVisible();
  expect(screen.queryByText('已停止处理。你可以继续发送要求。')).toBeNull();
  view.rerender(<ConversationRunMessage run={task} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText(en)).toBeVisible();
  if (pauseReason) expect(view.container.textContent).not.toContain(pauseReason);
});
it('warns about an unconfirmed image result even after an explicit stop', () => {
  render(<ConversationRunMessage run={{ ...run, state: 'stopped', pauseReason: 'AGENT_STOPPED', approvals: [], steps: [{ id: 'draw', tool: 'generate-image', params: {}, dependsOn: [], state: 'unknown', paid: true, attempt: 1 }] }} locale="zh-CN" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText('本轮处理已中断，但有图片请求的结果尚未确认。请先核对已有结果；再次提交图片请求可能产生额外费用。')).toBeVisible();
  expect(screen.queryByText(/已按你的操作停止/)).toBeNull();
});
it('does not append interruption copy to historical turns or a completed final reply', () => {
  const task: AgentRun = { ...run, state: 'paused', pauseReason: 'PROVIDER_STAGE_TIMEOUT', approvals: [] };
  const view = render(<ConversationRunMessage run={task} historical locale="en" readOnly={false} notify={vi.fn()} />);
  expect(view.container.textContent).toBe('');
  view.rerender(<ConversationRunMessage run={{ ...task, steps: [{ id: 'reply', tool: 'discuss', params: { purpose: 'reply' }, dependsOn: [], state: 'completed', attempt: 1, summary: 'Please clarify the background color.' }] }} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText('Please clarify the background color.')).toBeVisible();
  expect(screen.queryByText(/timed out/)).toBeNull();
});
it('shows live thinking and tool calls in the existing process hierarchy with management tucked away', () => {
  const view = render(<ConversationRunMessage run={{ ...run, state: 'running', approvals: [] }} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByRole('status')).toHaveTextContent('Planning the steps');
  const orb = view.container.querySelector('.agent-process-orb');
  expect(orb).toHaveAttribute('aria-hidden', 'true');
  expect(orb).toHaveAttribute('data-orb-mode', 'reason');
  expect(screen.queryByText(/Acceptance result/u)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Pause', hidden: true })).toBeNull();
  view.rerender(<ConversationRunMessage run={{ ...run, state: 'running', approvals: [], steps: [{ id: 'draw', tool: 'generate-image', params: {}, dependsOn: [], state: 'running', attempt: 1 }] }} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText('Drawing')).toBeVisible();
  expect(view.container.querySelector('.agent-process-orb')).toBe(orb);
  expect(orb).toHaveAttribute('data-orb-mode', 'generate');
  expect(screen.getByText('Generate image')).toBeVisible();
  expect(screen.getByText('Generate image')).toHaveClass('agent-progress-text');
  view.rerender(<ConversationRunMessage run={{ ...run, state: 'completed', approvals: [], steps: [{ id: 'draw', tool: 'generate-image', params: {}, dependsOn: [], state: 'completed', attempt: 1 }, { id: 'reply', tool: 'discuss', params: {}, dependsOn: [], state: 'completed', attempt: 1, summary: 'Your blue poster is ready.' }] }} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText('Your blue poster is ready.')).toBeVisible();
  expect(screen.getByText('Process').closest('details')).not.toHaveAttribute('open');
  expect(screen.getByText('Your blue poster is ready.').closest('details')).toBeNull();
  expect(orb).not.toBeInTheDocument();
});
it('shows elapsed time only while the current run is active', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-08T12:00:01Z'));
  const activeRun = { ...run, createdAt: '2026-12-08T12:00:00Z', state: 'running' as const, approvals: [] };
  const view = render(<ConversationRunMessage run={activeRun} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByRole('timer', { name: 'Running for 0:01' })).toBeVisible();
  view.rerender(<ConversationRunMessage run={activeRun} historical locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.queryByRole('timer')).toBeNull();
  view.rerender(<ConversationRunMessage run={{ ...activeRun, state: 'completed' }} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.queryByRole('timer')).toBeNull();
  vi.useRealTimers();
});
it('renders a partial result as a normal reply without task management or repeated pre-action prose', () => {
  const task: AgentRun = { ...run, state: 'partial', approvals: [], steps: [
    { id: 'intent', tool: 'discuss', params: {}, dependsOn: [], state: 'completed', attempt: 1, summary: 'I will move the star away from the edge.' },
    { id: 'inspect', tool: 'inspect-image', params: {}, dependsOn: [], state: 'completed', attempt: 1, acceptance: { status: 'failed', checks: [] } },
    { id: 'final', tool: 'discuss', params: {}, dependsOn: [], state: 'completed', attempt: 1, summary: 'The revised image is ready, but the star still needs checking.' },
  ], acceptance: { status: 'partial', checks: [{ id: 'inspect-size', description: 'Wrong dimensions', status: 'failed' }] } };
  const { container } = render(<ConversationRunMessage run={task} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText('The revised image is ready, but the star still needs checking.')).toBeVisible();
  expect(screen.getByText('I will move the star away from the edge.')).not.toBeVisible();
  expect(screen.getByText('I will move the star away from the edge.').closest('.agent-turn-process')).not.toBeNull();
  for (const text of ['Partially completed', 'Task details', 'Budget and usage', 'Remembered requirements', 'Accept this result', 'Continue']) expect(screen.queryByText(text)).toBeNull();
  expect(container.querySelectorAll('button')).toHaveLength(0);
  expect(container.querySelector('.agent-turn-process')).not.toHaveAttribute('open');
});
it('shows incremental text as progress until the final reply replaces it without duplication', async () => {
  const task: AgentRun = { ...run, state: 'running', approvals: [], progress: { kind: 'reply', stepId: 'answer', text: 'The poster is ready' } };
  const view = render(<ConversationRunMessage run={task} locale="en" readOnly={false} notify={vi.fn()} />);
  const answer = screen.getByText('The poster is ready');
  expect(answer).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('Preparing a response');
  expect(view.container.querySelector('.agent-process-orb')).toHaveAttribute('data-orb-mode', 'write');
  expect(answer.closest('.agent-turn-process')).toHaveAttribute('open');
  view.rerender(<ConversationRunMessage run={{ ...task, progress: { ...task.progress!, text: 'The poster is ready. I preserved the title.' } }} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(await screen.findByText('The poster is ready. I preserved the title.')).toBeVisible();
  view.rerender(<ConversationRunMessage run={{ ...task, state: 'completed', steps: [{ id: 'answer', tool: 'discuss', params: { purpose: 'reply' }, dependsOn: [], state: 'completed', attempt: 1, summary: 'The poster is ready. I preserved the title.' }] }} locale="en" readOnly={false} notify={vi.fn()} />);
  const finalAnswer = screen.getByText('The poster is ready. I preserved the title.');
  expect(finalAnswer).toBeVisible();
  expect(finalAnswer.closest('.agent-turn-process')).toBeNull();
});
it('does not show a previous message reply preview while new guidance is being planned', () => {
  const task: AgentRun = { ...run, state: 'running', approvals: [], messages: [{ id: 'new-message', role: 'user', text: 'Use blue instead', createdAt: run.createdAt }], progress: { kind: 'reply', messageId: 'old-message', text: 'OBSOLETE ANSWER' } };
  render(<ConversationRunMessage run={task} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.queryByText('OBSOLETE ANSWER')).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('Planning the steps');
});

it('keeps a finished answer out of the process even when an older run has a duplicate thinking update', () => {
  const task: AgentRun = { ...run, state: 'running', approvals: [], progress: { kind: 'thinking', text: 'Your poster is ready.' }, steps: [{ id: 'answer', tool: 'discuss', params: { purpose: 'reply' }, dependsOn: [], state: 'completed', attempt: 1, summary: 'Your poster is ready.' }] };
  render(<ConversationRunMessage run={task} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getAllByText('Your poster is ready.')).toHaveLength(1);
  expect(screen.getByText('Your poster is ready.').closest('.agent-turn-process')).toBeNull();
});
it('keeps an in-flight tool visible in its original message after new guidance arrives', () => {
  const active: AgentRun = { ...run, state: 'running', approvals: [], steps: [{ id: 'draw', tool: 'edit-image', params: {}, dependsOn: [], state: 'running', attempt: 1 }] };
  const view = render(<ConversationRunMessage run={active} historical locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText('Edit image')).toBeVisible();
  expect(screen.getByText('Edit image')).toHaveClass('agent-progress-text');
  expect(view.container.querySelector('.agent-process-orb')).toHaveAttribute('data-orb-mode', 'generate');
  view.rerender(<ConversationRunMessage run={{ ...active, state: 'stopped' }} historical locale="en" readOnly={false} notify={vi.fn()} />);
  expect(view.container.querySelector('.agent-process-orb')).toBeNull();
  expect(screen.getByText('Edit image')).not.toHaveClass('agent-progress-text');
});
it('shows the waiting status without duplicating the composer approval actions or a task form', () => {
  const { container } = render(<ConversationRunMessage run={run} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.queryByRole('textbox', { name: 'Task goal' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Start task' })).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('Waiting for approval to continue');
  expect(screen.getByRole('status').closest('details')).toHaveAttribute('open');
  expect(container.querySelector('.agent-process-orb')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
});
it('chooses an export folder inline then continues the waiting output', async () => {
  const chooseAgentExportDirectory = vi.fn(async () => ({ id: 'directory', label: 'Output' }));
  const controlAgentRun = vi.fn(async () => run);
  window.designhub = { chooseAgentExportDirectory, controlAgentRun };
  render(<ConversationRunMessage run={{ ...run, state: 'waiting-input', approvals: [], pauseReason: 'AGENT_EXPORT_DIRECTORY_REQUIRED' }} locale="en" readOnly={false} notify={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Choose export folder' }));
  await waitFor(() => expect(controlAgentRun).toHaveBeenCalledWith(expect.objectContaining({ action: 'resume', runId: 'run' })));
});

it('offers a direct resume for an older subject edit that was waiting for a mask', async () => {
  const goal = '后面的城堡鲜亮一点，翅膀更大一点 不要改变人';
  const task: AgentRun = { ...run, goal, approvals: [], state: 'waiting-input', pauseReason: 'AGENT_MASK_REQUIRED', steps: [
    { id: 'waiting', tool: 'edit-image', params: { sourceAssetId: 'source' }, dependsOn: [], state: 'waiting-input', attempt: 1 },
  ] };
  const controlAgentRun = vi.fn(async () => task);
  window.designhub = { controlAgentRun };
  render(<ConversationRunMessage run={task} locale="zh-CN" readOnly={false} notify={vi.fn()} />);
  expect(screen.queryByText('请为编辑选择遮罩图片。')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '绘制遮罩' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
  await waitFor(() => expect(controlAgentRun).toHaveBeenCalledWith({ action: 'resume', runId: task.id, libraryId: task.libraryId, projectId: task.projectId }));
});

it.each(['inpaint', 'edit-image'] as const)('draws and imports a mask for the waiting %s source image', async (tool) => {
  const source = { id: 'source-1', name: 'Source', format: 'PNG' as const, mimeType: 'image/png', contentHash: '0'.repeat(64), managed: true, decode: { width: 20, height: 10 } };
  const task: AgentRun = { ...run,  state: 'waiting-input', pauseReason: 'AGENT_MASK_REQUIRED', steps: [
    { id: 'waiting', tool, params: { sourceStepId: 'draw' }, dependsOn: ['draw'], state: 'waiting-input', attempt: 1 },
  ], artifacts: [{ id: 'source-artifact', projectId: run.projectId, kind: 'image', title: 'Source', assetId: source.id, sourceStepId: 'draw' }] };
  const api = { listAssets: vi.fn(async () => [source]), readAsset: vi.fn(async (): Promise<Uint8Array | null> => null), importAssets: vi.fn<(input: import('../../features/assets/asset-store').AssetImportInput) => Promise<import('../../features/assets/import-assets').AssetImportResult[]>>(async () => []), controlAgentRun: vi.fn(async () => task) };
  window.designhub = api;
  render(<ConversationRunMessage run={task} locale="en" readOnly={false} notify={vi.fn()} />);
  const f = { api };
  f.api.readAsset.mockResolvedValue(new Uint8Array([137, 80, 78, 71]));
  f.api.importAssets.mockResolvedValue([{ status: 'success', asset: { ...source, id: 'drawn-mask' } }]);
  const draw = await screen.findByRole('button', { name: 'Draw mask' });
  await waitFor(() => expect(draw).toBeEnabled());
  fireEvent.click(draw);
  fireEvent.click(await screen.findByRole('button', { name: 'Select regions' }));
  const image = await screen.findByRole('img', { name: 'Source image for region selection' });
  const stage = image.parentElement!;
  vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100, toJSON: () => ({}) });
  fireEvent.mouseDown(stage, { clientX: 20, clientY: 10 });
  fireEvent.mouseUp(stage, { clientX: 70, clientY: 50 });
  fireEvent.click(screen.getByRole('button', { name: 'Apply and run' }));
  await waitFor(() => expect(f.api.controlAgentRun).toHaveBeenCalledWith({ libraryId: run.libraryId, projectId: run.projectId, runId: task.id, action: 'input', stepId: 'waiting', params: { maskAssetId: 'drawn-mask', region: { x: 2, y: 1, width: 5, height: 4 } } }));
  expect(f.api.readAsset).toHaveBeenCalledWith({ libraryId: run.libraryId, projectId: run.projectId, assetId: source.id });
  expect(f.api.importAssets).toHaveBeenCalledTimes(1);
  const item = f.api.importAssets.mock.calls[0]?.[0].items[0];
  expect(item).toMatchObject({ mimeType: 'image/png', metadata: { purpose: 'agent-mask', tool } });
  expect(Array.from(item!.data as Uint8Array).slice(0, 8)).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
});


it('shows the concrete source failure even when the step failed and later work is waiting for approval', () => {
  const task: AgentRun = { ...run, steps: [{ id: 'read', tool: 'read-web', params: {}, dependsOn: [], state: 'failed', attempt: 1, errorCode: 'SEARCH_URL_NOT_PUBLIC' }] };
  render(<ConversationRunMessage run={task} locale="zh-CN" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText(/来源地址未通过公网检查/)).toBeInTheDocument();
  expect(document.body.textContent).not.toContain('SEARCH_URL_NOT_PUBLIC');
});


it('shows a saved single image without a redundant delivery checklist or quality verdict', () => {
  const task: AgentRun = { ...run, state: 'completed', approvals: [], acceptance: { status: 'unverified', checks: [] }, steps: [{ id: 'image', tool: 'generate-image', messageId: undefined, params: {}, dependsOn: [], state: 'completed', attempt: 1 }], artifacts: [{ id: 'image-artifact', sourceStepId: 'image', projectId: 'project', kind: 'image', assetId: 'asset', title: 'Poster' }] };
  task.messages = [{ id: 'message', role: 'user', text: 'Generate a poster', createdAt: run.createdAt }];
  task.delivery = { messageId: 'message', expectedImageCount: 1, slots: [{ id: 'image-1', brief: 'Poster' }] };
  task.steps[0]!.deliverySlotId = 'image-1';
  task.plan = buildPlan(task);
  render(<ConversationRunMessage run={task} locale="zh-CN" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText('已生成图片，可在画布查看结果。')).toBeVisible();
  expect(screen.queryByText(/交付进度|未验证|质量检查通过/)).not.toBeInTheDocument();
});

it('introduces the multi-image checklist when work begins and shows when a result is being retrieved', () => {
  const task: AgentRun = { ...run, state: 'running', approvals: [], steps: [], messages: [
    { id: 'message', role: 'user', text: 'Generate two images', createdAt: run.createdAt },
  ], delivery: { messageId: 'message', expectedImageCount: 2, slots: [{ id: 'image-1', brief: 'Wide', ratio: '16:9' }, { id: 'image-2', brief: 'Portrait', ratio: '9:16' }] } };
  task.plan = buildPlan(task);
  const view = render(<ConversationRunMessage run={task} locale="zh-CN" readOnly={false} notify={vi.fn()} />);
  expect(screen.queryByText('交付进度')).not.toBeInTheDocument();
  const started: AgentRun = { ...task, steps: [
    { id: 'draw', tool: 'generate-image', params: {}, dependsOn: [], messageId: 'message', state: 'running',
      attempt: 1, deliverySlotId: 'image-1', imageResultStage: 'retrieving' },
  ] };
  started.plan = buildPlan(started);
  view.rerender(<ConversationRunMessage run={started} locale="zh-CN" readOnly={false} notify={vi.fn()} />);
  const summary = screen.getByText('交付进度').closest('summary');
  expect(summary).toHaveTextContent('0/2');
  expect(summary?.parentElement).not.toHaveAttribute('open');
  expect(screen.getByText('正在取回结果图片')).toBeVisible();
});

it.each([
  ['passed', '质量检查通过'],
  ['unverified', '已检查，部分要求仍无法确认'],
] as const)('shows a %s output inspection verdict inside the process for an edited image', (status, verdict) => {
  const acceptance = { status, checks: [] };
  const task: AgentRun = { ...run, state: 'completed', approvals: [], acceptance, steps: [
    { id: 'edit', tool: 'edit-image', params: {}, dependsOn: [], state: 'completed', attempt: 1 },
    { id: 'review', tool: 'inspect-image', params: { purpose: 'output', sourceStepId: 'edit' }, dependsOn: ['edit'], state: 'completed', attempt: 1, acceptance },
  ], artifacts: [
    { id: 'output', projectId: 'project', kind: 'image', sourceStepId: 'edit', assetId: 'asset', title: 'Edited image' },
  ] };
  render(<ConversationRunMessage run={task} locale="zh-CN" readOnly={false} notify={vi.fn()} />);
  const process = screen.getByText('处理过程');
  expect(screen.getByText('已编辑图片，可在画布查看结果。')).toBeVisible();
  expect(screen.getByText(verdict)).not.toBeVisible();
  fireEvent.click(process);
  expect(screen.getByText('检查生成结果')).toBeVisible();
  expect(screen.getByText(verdict)).toBeVisible();
});

it('uses the verdict as the visible reply when inspecting an existing image without a written response', () => {
  const acceptance = { status: 'passed' as const, checks: [] };
  const task: AgentRun = { ...run, goal: 'Inspect the existing poster', state: 'completed', approvals: [], acceptance, steps: [
    { id: 'review', tool: 'inspect-image', params: { sourceAssetId: 'poster' }, dependsOn: [], state: 'completed', attempt: 1, acceptance },
  ] };
  render(<ConversationRunMessage run={task} locale="zh-CN" readOnly={false} notify={vi.fn()} />);
  const verdict = screen.getByText('质量检查通过');
  expect(verdict).toBeVisible();
  expect(verdict.closest('details')).toBeNull();
});

it('shows missing output quantity and recovered failures without hiding their history', () => {
  const task: AgentRun = { ...run, state: 'waiting-input', pauseReason: 'AGENT_DELIVERY_INCOMPLETE', approvals: [], messages: [{ id: 'message', role: 'user', text: 'Generate two images', createdAt: run.createdAt }], delivery: { messageId: 'message', expectedImageCount: 2, slots: [{ id: 'image-1', brief: 'First' }, { id: 'image-2', brief: 'Second' }] }, steps: [
    { id: 'failed-search', tool: 'search-web', messageId: 'message', params: {}, dependsOn: [], state: 'failed', attempt: 1, errorCode: 'SEARCH_TIMEOUT' },
    { id: 'successful-search', tool: 'search-web', messageId: 'message', params: {}, dependsOn: [], state: 'completed', attempt: 1, recoveryOf: 'failed-search' },
  ] };
  render(<ConversationRunMessage run={task} locale="zh-CN" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText('已恢复')).toBeInTheDocument();
  expect(screen.getByText(/尚缺 2 张图片/)).toBeInTheDocument();
});


it('distinguishes a saved image from a later planning connection failure', () => {
  const task: AgentRun = { ...run, state: 'paused', pauseReason: 'PROVIDER_HTTP_ERROR', approvals: [], steps: [{ id: 'edit', tool: 'edit-image', params: {}, dependsOn: [], state: 'completed', attempt: 1 }], artifacts: [{ id: 'saved', projectId: 'project', kind: 'image', assetId: 'asset-result', sourceStepId: 'edit', title: 'Edited image' }] };
  render(<ConversationRunMessage run={task} locale="zh-CN" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText('图片已生成并保存到画布，后续规划因连接异常暂停。发送“继续”可接着处理，已有图片会保留。')).toBeVisible();
});
