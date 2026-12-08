import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { ActiveProject } from '../../features/workspace/project-store';
import { createProjectMetadata } from '../../features/projects/metadata';
import type { Project } from './types';
import { Studio } from './Studio';
import { defaultAgentBudgetLimits, type AgentRun } from '../../features/agent/run-model';

vi.mock('./ProjectCanvas', () => ({
  ProjectCanvas: ({ project, onBack, onGenerationRatioChange }: { project: Project; onBack: () => void; onGenerationRatioChange: (ratio: '1:1') => void }) => (
    <div>
      <output aria-label="Project name">{project.name}</output>
      <output aria-label="Project update time">{project.updatedAt}</output>
      <button onClick={() => onGenerationRatioChange('1:1')}>Update project</button>
      <button onClick={onBack}>Return home</button>
    </div>
  ),
}));

const originalDesktopApi = window.designhub;
afterEach(() => { window.designhub = originalDesktopApi; });

const library = { libraryId: 'workspace-1', directory: '/workspace', formatVersion: 1, openMode: 'writable' as const };
const projects: ActiveProject[] = [
  { projectId: 'older', name: 'A older', updatedAt: '2026-10-19T00:00:00.000Z' },
  { projectId: 'newer', name: 'Z newer', updatedAt: '2026-10-20T00:00:00.000Z' },
];
const renderStudio = () => render(<Studio library={library} locale="en" theme="light" onLocaleChange={vi.fn()} onThemeChange={vi.fn()} />);

it('exposes active projects at home and in navigation, opens the project and clears finished activity', async () => {
  const run: AgentRun = { version: 1, id: 'run-active', libraryId: library.libraryId, projectId: 'older', goal: 'Poster', state: 'running', planningComplete: false, revision: 0, steps: [], artifacts: [], approvals: [], acceptance: { status: 'unverified', checks: [] }, budget: { limits: { ...defaultAgentBudgetLimits }, used: { toolExecutions: 0, imageCalls: 0, reasoningCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null }, createdAt: '2026-12-07T00:00:00Z', updatedAt: '2026-12-07T00:00:00Z' };
  let receive!: (value: AgentRun) => void;
  window.designhub = { listActiveProjects: async () => projects, listAgentRuns: async ({ projectId }) => projectId === 'older' ? [run] : [], onAgentRunChanged: (listener) => { receive = listener; return () => undefined; } };
  renderStudio();
  const activity = await screen.findByRole('region', { name: 'Project activity' });
  expect(within(activity).getByText('A older')).toBeVisible();
  expect(within(activity).queryByText('Z newer')).toBeNull();
  const navigation = screen.getByRole('navigation', { name: 'Project navigation' });
  expect(within(navigation).getByRole('button', { name: 'Open project A older' })).toHaveTextContent('Processing');
  fireEvent.click(within(activity).getByRole('button', { name: /A older/ }));
  expect(screen.getByLabelText('Project update time')).toBeVisible();
  expect(within(navigation).getByLabelText('Processing')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Return home' }));
  act(() => receive({ ...run, state: 'completed', updatedAt: '2026-12-07T00:00:02Z' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Project activity' })).toBeNull());
  expect(within(navigation).queryByLabelText('Processing')).toBeNull();
});

it('keeps the updated timestamp returned by a project edit', async () => {
  const metadata = createProjectMetadata({ projectId: 'older', workspaceId: library.libraryId, name: 'A older', updatedAt: '2026-10-21T00:00:00.000Z' });
  window.designhub = { listActiveProjects: vi.fn(async () => projects), updateProjectMetadata: vi.fn(async () => metadata) };
  renderStudio();
  fireEvent.click(await screen.findByRole('button', { name: 'Open project A older' }));
  fireEvent.click(screen.getByRole('button', { name: 'Update project' }));
  await waitFor(() => expect(screen.getByLabelText('Project update time')).toHaveTextContent(metadata.updatedAt));
});

it('reloads persisted update times when returning from the canvas so the latest edited project moves first', async () => {
  let persisted = projects;
  const listActiveProjects = vi.fn(async () => persisted);
  window.designhub = { listActiveProjects };
  const { container } = renderStudio();
  fireEvent.click(await screen.findByRole('button', { name: 'Open project A older' }));
  persisted = projects.map((project) => project.projectId === 'older' ? { ...project, updatedAt: '2026-10-21T00:00:00.000Z' } : project);
  fireEvent.click(screen.getByRole('button', { name: 'Return home' }));
  await waitFor(() => expect(listActiveProjects).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(Array.from(container.querySelectorAll('.studio-sidebar__project')).map((row) => row.getAttribute('aria-label'))).toEqual(['Open project A older', 'Open project Z newer']));
});

it('collapses project navigation on entry, lets the user expand it, and restores the home sidebar', async () => {
  window.designhub = { listActiveProjects: vi.fn(async () => projects) };
  renderStudio();
  const navigation = await screen.findByRole('navigation', { name: 'Project navigation' });
  expect(navigation).toHaveAttribute('data-collapsed', 'false');
  fireEvent.click(await screen.findByRole('button', { name: 'Open project A older' }));
  expect(navigation).toHaveAttribute('data-collapsed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));
  expect(navigation).toHaveAttribute('data-collapsed', 'false');
  fireEvent.click(screen.getByRole('button', { name: 'Return home' }));
  expect(navigation).toHaveAttribute('data-collapsed', 'false');
});

it('starts home design requests through the same conversation engine without a separate image-model gate', async () => {
  const sendAgentMessage = vi.fn(async () => ({ id: 'conversation' }));
  const createProjectContainer = vi.fn(async () => ({ projectId: 'created' }));
  const legacy = vi.fn(async () => null);
  window.designhub = { listActiveProjects: async () => [], createProjectContainer, sendAgentMessage: sendAgentMessage as never, submitConversation: legacy };
  renderStudio();
  const input = await screen.findByRole('textbox', { name: 'Design request' });
  fireEvent.change(input, { target: { value: 'Discuss a restrained poster layout' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send and create project' }));
  await waitFor(() => expect(sendAgentMessage).toHaveBeenCalledWith(expect.objectContaining({
    libraryId: library.libraryId, projectId: 'created', message: 'Discuss a restrained poster layout',
    preferences: expect.objectContaining({ automaticProjectName: 'Untitled project' }),
  })));
  expect(legacy).not.toHaveBeenCalled();
});

it('updates the open project name when the first-message model summary arrives', async () => {
  const listeners: Array<(run: AgentRun) => void> = [];
  window.designhub = {
    listActiveProjects: async () => [],
    createProjectContainer: async () => ({ projectId: 'created' }),
    sendAgentMessage: async () => null,
    onAgentRunChanged: (listener) => { listeners.push(listener); return () => undefined; },
  };
  renderStudio();
  fireEvent.change(await screen.findByRole('textbox', { name: 'Design request' }), { target: { value: 'Create a blue poster' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send and create project' }));
  await waitFor(() => expect(screen.getByLabelText('Project name')).toHaveTextContent('Untitled project'));

  const now = new Date().toISOString();
  const run: AgentRun = {
    version: 1, id: 'run-name', libraryId: library.libraryId, projectId: 'created', goal: 'Create a blue poster',
    preferences: { automaticProjectName: 'Untitled project' }, generatedProjectName: 'Blue poster',
    messages: [{ id: 'message-name', role: 'user', text: 'Create a blue poster', createdAt: now }],
    state: 'running', steps: [], artifacts: [], acceptance: { status: 'unverified', checks: [] },
    budget: { limits: { ...defaultAgentBudgetLimits }, used: { toolExecutions: 0, imageCalls: 0, reasoningCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null },
    approvals: [], createdAt: now, updatedAt: now, planningComplete: false, revision: 1,
  };
  act(() => listeners.forEach((listener) => listener(run)));
  await waitFor(() => expect(screen.getByLabelText('Project name')).toHaveTextContent('Blue poster'));
});
