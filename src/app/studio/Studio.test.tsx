import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { ActiveProject } from '../../features/workspace/project-store';
import { createProjectMetadata } from '../../features/projects/metadata';
import type { Project } from './types';
import { Studio } from './Studio';

vi.mock('./ProjectCanvas', () => ({
  ProjectCanvas: ({ project, onBack, onGenerationRatioChange }: { project: Project; onBack: () => void; onGenerationRatioChange: (ratio: '1:1') => void }) => (
    <div>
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
  await waitFor(() => expect(sendAgentMessage).toHaveBeenCalledWith(expect.objectContaining({ libraryId: library.libraryId, projectId: 'created', message: 'Discuss a restrained poster layout' })));
  expect(legacy).not.toHaveBeenCalled();
});
