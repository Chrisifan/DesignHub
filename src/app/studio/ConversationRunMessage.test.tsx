import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConversationRunMessage } from './ConversationRunMessage';
import { defaultAgentBudgetLimits, type AgentRun } from '../../features/agent/run-model';
const original = window.designhub;
afterEach(() => { window.designhub = original; });
const run: AgentRun = { version: 1, id: 'run', libraryId: 'library', projectId: 'project', goal: 'Draw poster', state: 'waiting-approval', planningComplete: false, revision: 0, steps: [], artifacts: [], acceptance: { status: 'unverified', checks: [] }, approvals: [{ id: 'approval', kind: 'budget', stepId: 'planner', fingerprint: 'f', reason: 'AGENT_BUDGET_EXCEEDED', requestedLimits: { imageCalls: 9 }, state: 'pending', createdAt: '2026-12-05T00:00:00Z' }], budget: { used: { toolExecutions: 0, imageCalls: 0, reasoningCalls: 0, correctionsPerImage: 0, searches: 0, extracts: 0 }, limits: { ...defaultAgentBudgetLimits }, actualCost: null, estimatedCost: null }, createdAt: '2026-12-05T00:00:00Z', updatedAt: '2026-12-05T00:00:00Z' };
it('shows live thinking and tool calls in the existing process hierarchy with management tucked away', () => {
  const view = render(<ConversationRunMessage run={{ ...run, state: 'running', approvals: [] }} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText('Thinking')).toBeVisible();
  expect(screen.queryByText(/Acceptance result/u)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Pause', hidden: true })).toBeNull();
  view.rerender(<ConversationRunMessage run={{ ...run, state: 'running', approvals: [], steps: [{ id: 'draw', tool: 'generate-image', params: {}, dependsOn: [], state: 'running', attempt: 1 }] }} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText('Drawing')).toBeVisible();
  expect(screen.getByText('Generate image')).toBeVisible();
  expect(screen.getByText('Generate image')).toHaveClass('agent-progress-text');
  view.rerender(<ConversationRunMessage run={{ ...run, state: 'completed', approvals: [], steps: [{ id: 'draw', tool: 'generate-image', params: {}, dependsOn: [], state: 'completed', attempt: 1 }, { id: 'reply', tool: 'discuss', params: {}, dependsOn: [], state: 'completed', attempt: 1, summary: 'Your blue poster is ready.' }] }} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText('Your blue poster is ready.')).toBeVisible();
  expect(screen.getByText('Process').closest('details')).not.toHaveAttribute('open');
  expect(screen.getByText('Your blue poster is ready.').closest('details')).toBeNull();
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
it('renders incremental reply text as the answer before the plan completes, then replaces it without duplication', async () => {
  const task: AgentRun = { ...run, state: 'running', approvals: [], progress: { kind: 'reply', stepId: 'answer', text: 'The poster is ready' } };
  const view = render(<ConversationRunMessage run={task} locale="en" readOnly={false} notify={vi.fn()} />);
  const answer = screen.getByText('The poster is ready');
  expect(answer).toBeVisible();
  expect(answer.closest('.agent-turn-process')).toBeNull();
  expect(view.container.querySelector('.agent-turn-process')).not.toHaveAttribute('open');
  view.rerender(<ConversationRunMessage run={{ ...task, progress: { ...task.progress!, text: 'The poster is ready. I preserved the title.' } }} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(await screen.findByText('The poster is ready. I preserved the title.')).toBeVisible();
  view.rerender(<ConversationRunMessage run={{ ...task, state: 'completed', steps: [{ id: 'answer', tool: 'discuss', params: { purpose: 'reply' }, dependsOn: [], state: 'completed', attempt: 1, summary: 'The poster is ready. I preserved the title.' }] }} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getAllByText('The poster is ready. I preserved the title.')).toHaveLength(1);
});
it('does not show a previous message reply preview while new guidance is being planned', () => {
  const task: AgentRun = { ...run, state: 'running', approvals: [], messages: [{ id: 'new-message', role: 'user', text: 'Use blue instead', createdAt: run.createdAt }], progress: { kind: 'reply', messageId: 'old-message', text: 'OBSOLETE ANSWER' } };
  render(<ConversationRunMessage run={task} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.queryByText('OBSOLETE ANSWER')).toBeNull();
  expect(screen.getByText('Thinking')).toBeVisible();
});

it('keeps a finished answer out of the process even when an older run has a duplicate thinking update', () => {
  const task: AgentRun = { ...run, state: 'running', approvals: [], progress: { kind: 'thinking', text: 'Your poster is ready.' }, steps: [{ id: 'answer', tool: 'discuss', params: { purpose: 'reply' }, dependsOn: [], state: 'completed', attempt: 1, summary: 'Your poster is ready.' }] };
  render(<ConversationRunMessage run={task} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getAllByText('Your poster is ready.')).toHaveLength(1);
  expect(screen.getByText('Your poster is ready.').closest('.agent-turn-process')).toBeNull();
});
it('keeps an in-flight tool visible in its original message after new guidance arrives', () => {
  render(<ConversationRunMessage run={{ ...run, state: 'running', approvals: [], steps: [{ id: 'draw', tool: 'edit-image', params: {}, dependsOn: [], state: 'running', attempt: 1 }] }} historical locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.getByText('Edit image')).toBeVisible();
  expect(screen.getByText('Edit image')).toHaveClass('agent-progress-text');
});
it('puts explicit budget decisions inside a reply without a second goal or start form', async () => {
  const controlAgentRun = vi.fn(async () => run);
  window.designhub = { controlAgentRun };
  render(<ConversationRunMessage run={run} locale="en" readOnly={false} notify={vi.fn()} />);
  expect(screen.queryByRole('textbox', { name: 'Task goal' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Start task' })).toBeNull();
  expect(screen.getByText('8 → 9')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(controlAgentRun).toHaveBeenCalledWith({ libraryId: 'library', projectId: 'project', runId: 'run', action: 'approve', approvalId: 'approval' }));
});
it('chooses an export folder inline then continues the waiting output', async () => {
  const chooseAgentExportDirectory = vi.fn(async () => ({ id: 'directory', label: 'Output' }));
  const controlAgentRun = vi.fn(async () => run);
  window.designhub = { chooseAgentExportDirectory, controlAgentRun };
  render(<ConversationRunMessage run={{ ...run, state: 'waiting-input', approvals: [], pauseReason: 'AGENT_EXPORT_DIRECTORY_REQUIRED' }} locale="en" readOnly={false} notify={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Choose export folder' }));
  await waitFor(() => expect(controlAgentRun).toHaveBeenCalledWith(expect.objectContaining({ action: 'resume', runId: 'run' })));
});

it('draws and imports a mask for the waiting step source image', async () => {
  const source = { id: 'source-1', name: 'Source', format: 'PNG' as const, mimeType: 'image/png', contentHash: '0'.repeat(64), managed: true, decode: { width: 20, height: 10 } };
  const task: AgentRun = { ...run,  state: 'waiting-input', pauseReason: 'AGENT_MASK_REQUIRED', steps: [
    { id: 'waiting', tool: 'inpaint', params: { sourceStepId: 'draw' }, dependsOn: ['draw'], state: 'waiting-input', attempt: 1 },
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
  expect(item).toMatchObject({ mimeType: 'image/png', metadata: { purpose: 'agent-mask', tool: 'inpaint' } });
  expect(Array.from(item!.data as Uint8Array).slice(0, 8)).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
});
