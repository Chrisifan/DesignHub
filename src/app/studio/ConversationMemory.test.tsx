import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { confirmProjectMemory, deleteProjectMemory, updateProjectMemory, type ProjectMemoryEntry } from '../../features/agent/project-memory';
import type { AgentMemoryControl } from '../../platform/agent-contracts';
import { ConversationMemory } from './ConversationMemory';

const originalApi = window.designhub;
afterEach(() => { window.designhub = originalApi; });
const scope = { libraryId: 'library', projectId: 'project' };
const entry = (id: string, status: ProjectMemoryEntry['status'] = 'active', patch: Partial<ProjectMemoryEntry> = {}): ProjectMemoryEntry => ({ ...scope, id, key: id, text: `${id} requirement`, kind: 'requirement', status, source: { messageId: 'message', quote: `Original ${id} quote` }, createdAt: '2026-12-05T00:00:00Z', updatedAt: '2026-12-05T00:00:00Z', ...patch });
const setup = (initial: ProjectMemoryEntry[] = [entry('title'), entry('color', 'candidate'), entry('size', 'inactive')]) => {
  let entries = initial;
  const api = {
    listAgentMemory: vi.fn(async (): Promise<ProjectMemoryEntry[] | null> => structuredClone(entries)),
    updateAgentMemory: vi.fn(async (input: AgentMemoryControl): Promise<ProjectMemoryEntry[] | null> => {
      entries = input.action === 'confirm' ? confirmProjectMemory(entries, input, input.id) : input.action === 'delete' ? deleteProjectMemory(entries, input, input.id) : updateProjectMemory(entries, input, input.id, { ...(input.text === undefined ? {} : { text: input.text }), ...(input.status === undefined ? {} : { status: input.status }) });
      return structuredClone(entries);
    }),
  };
  window.designhub = api;
  return api;
};
const open = () => { fireEvent.click(screen.getByText('Remembered requirements')); };
const row = (id: string) => within(screen.getByRole('article', { name: `${id} requirement` }));

it('loads only current project requirements with statuses and their source quotes inside collapsed details', async () => {
  setup([entry('title'), entry('color', 'candidate'), entry('size', 'inactive'), entry('old', 'superseded'), entry('foreign', 'active', { projectId: 'other' })]);
  render(<ConversationMemory locale="en" {...scope} />);
  expect(screen.getByText('Remembered requirements').closest('details')).not.toHaveAttribute('open');
  open();
  expect(await screen.findByRole('article', { name: 'title requirement' })).toBeInTheDocument();
  expect(row('title').getByText('Active')).toBeInTheDocument();
  expect(row('color').getByText('Needs confirmation')).toBeInTheDocument();
  expect(row('size').getByText('Inactive')).toBeInTheDocument();
  expect(row('old').getByText('Superseded')).toBeInTheDocument();
  expect(row('title').getByText('Original title quote')).toBeInTheDocument();
  expect(screen.queryByText('foreign requirement')).not.toBeInTheDocument();
  expect(screen.queryByText('Agent')).not.toBeInTheDocument();
});

it('confirms, deactivates, reactivates, edits and deletes through project-scoped memory operations', async () => {
  const api = setup();
  render(<ConversationMemory locale="en" {...scope} />); open();
  await screen.findByRole('article', { name: 'color requirement' });
  fireEvent.click(row('color').getByRole('button', { name: 'Confirm' }));
  await waitFor(() => expect(row('color').getByText('Active')).toBeInTheDocument());
  expect(api.updateAgentMemory).toHaveBeenLastCalledWith({ ...scope, id: 'color', action: 'confirm' });
  fireEvent.click(row('title').getByRole('button', { name: 'Deactivate' }));
  await waitFor(() => expect(row('title').getByText('Inactive')).toBeInTheDocument());
  fireEvent.click(row('title').getByRole('button', { name: 'Reactivate' }));
  await waitFor(() => expect(row('title').getByText('Active')).toBeInTheDocument());
  fireEvent.click(row('title').getByRole('button', { name: 'Edit' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Requirement' }), { target: { value: '   Revised title   ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save requirement' }));
  expect(await screen.findByRole('article', { name: 'Revised title' })).toBeInTheDocument();
  expect(api.updateAgentMemory).toHaveBeenLastCalledWith({ ...scope, id: 'title', action: 'update', text: 'Revised title' });
  fireEvent.click(within(screen.getByRole('article', { name: 'Revised title' })).getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(screen.queryByRole('article', { name: 'Revised title' })).not.toBeInTheDocument());
  expect(api.updateAgentMemory).toHaveBeenLastCalledWith({ ...scope, id: 'title', action: 'delete' });
});

it('keeps candidate requirements out of active memory until explicitly confirmed and cancels empty edits', async () => {
  const api = setup();
  render(<ConversationMemory locale="en" {...scope} />); open();
  await screen.findByRole('article', { name: 'color requirement' });
  expect(row('color').queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument();
  fireEvent.click(row('color').getByRole('button', { name: 'Edit' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Requirement' }), { target: { value: ' ' } });
  expect(screen.getByRole('button', { name: 'Save requirement' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(row('color').getByText('Needs confirmation')).toBeInTheDocument();
  expect(api.updateAgentMemory).not.toHaveBeenCalled();
});

it('allows read-only viewing while disabling every memory mutation', async () => {
  const api = setup();
  render(<ConversationMemory locale="en" {...scope} readOnly />); open();
  await screen.findByRole('article', { name: 'title requirement' });
  for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
  fireEvent.click(row('color').getByRole('button', { name: 'Confirm' }));
  expect(api.updateAgentMemory).not.toHaveBeenCalled();
  expect(row('title').getByText('Original title quote')).toBeInTheDocument();
});

it('shows load failure without claiming empty memory and supports retry', async () => {
  const api = setup();
  api.listAgentMemory.mockRejectedValueOnce(new Error('private failure'));
  render(<ConversationMemory locale="en" {...scope} />); open();
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load remembered requirements. Try again.');
  expect(screen.queryByText('No remembered requirements yet.')).not.toBeInTheDocument();
  expect(screen.queryByText('private failure')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('article', { name: 'title requirement' })).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('treats an unavailable memory response as a load failure and an empty list as an empty state', async () => {
  const api = setup([]);
  api.listAgentMemory.mockResolvedValueOnce(null);
  render(<ConversationMemory locale="en" {...scope} />); open();
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load remembered requirements. Try again.');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('No remembered requirements yet.')).toBeInTheDocument();
});

it('retains an unsuccessful edit for retry without exposing host error details', async () => {
  const api = setup();
  api.updateAgentMemory.mockRejectedValueOnce(new Error('private failure'));
  render(<ConversationMemory locale="en" {...scope} />); open();
  await screen.findByRole('article', { name: 'title requirement' });
  fireEvent.click(row('title').getByRole('button', { name: 'Edit' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Requirement' }), { target: { value: 'Retry title' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save requirement' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not update remembered requirements. Try again.');
  expect(screen.getByRole('textbox', { name: 'Requirement' })).toHaveValue('Retry title');
  fireEvent.click(screen.getByRole('button', { name: 'Save requirement' }));
  expect(await screen.findByRole('article', { name: 'Retry title' })).toBeInTheDocument();
});

it('ignores an old project load and refreshes memory when the revision changes', async () => {
  const api = setup();
  let resolveLoad!: (value: ProjectMemoryEntry[]) => void;
  api.listAgentMemory.mockImplementationOnce(() => new Promise((resolve) => { resolveLoad = resolve; }));
  const view = render(<ConversationMemory locale="en" {...scope} revision={1} />); open();
  await waitFor(() => expect(api.listAgentMemory).toHaveBeenCalledWith(scope));
  api.listAgentMemory.mockResolvedValueOnce([entry('new', 'active', { projectId: 'other' })]);
  view.rerender(<ConversationMemory locale="en" libraryId="library" projectId="other" revision={1} />);
  await screen.findByRole('article', { name: 'new requirement' });
  await act(async () => { resolveLoad([entry('old')]); });
  expect(screen.queryByText('old requirement')).not.toBeInTheDocument();
  api.listAgentMemory.mockResolvedValueOnce([entry('refreshed', 'active', { projectId: 'other' })]);
  view.rerender(<ConversationMemory locale="en" libraryId="library" projectId="other" revision={2} />);
  expect(await screen.findByRole('article', { name: 'refreshed requirement' })).toBeInTheDocument();
  expect(api.listAgentMemory).toHaveBeenLastCalledWith({ libraryId: 'library', projectId: 'other' });
});

it('defers revision refresh until an update finishes and prevents duplicate mutations', async () => {
  const api = setup();
  let resolveUpdate!: (value: ProjectMemoryEntry[]) => void;
  api.updateAgentMemory.mockImplementationOnce(() => new Promise((resolve) => { resolveUpdate = resolve; }));
  const view = render(<ConversationMemory locale="en" {...scope} revision={1} />); open();
  await screen.findByRole('article', { name: 'title requirement' });
  fireEvent.click(row('title').getByRole('button', { name: 'Delete' }));
  view.rerender(<ConversationMemory locale="en" {...scope} revision={2} />);
  fireEvent.click(row('color').getByRole('button', { name: 'Confirm' }));
  expect(api.updateAgentMemory).toHaveBeenCalledTimes(1);
  expect(api.listAgentMemory).toHaveBeenCalledTimes(1);
  api.listAgentMemory.mockResolvedValueOnce([entry('refreshed')]);
  await act(async () => { resolveUpdate([]); });
  expect(await screen.findByRole('article', { name: 'refreshed requirement' })).toBeInTheDocument();
});

it.each(['scope', 'unmount'] as const)('ignores a pending update after %s', async (change) => {
  const api = setup();
  let resolveUpdate!: (value: ProjectMemoryEntry[]) => void;
  api.updateAgentMemory.mockImplementationOnce(() => new Promise((resolve) => { resolveUpdate = resolve; }));
  const view = render(<ConversationMemory locale="en" {...scope} />); open();
  await screen.findByRole('article', { name: 'title requirement' });
  fireEvent.click(row('title').getByRole('button', { name: 'Delete' }));
  expect(row('color').getByRole('button', { name: 'Confirm' })).toBeDisabled();
  if (change === 'scope') {
    api.listAgentMemory.mockResolvedValueOnce([entry('new', 'active', { projectId: 'other' })]);
    view.rerender(<ConversationMemory locale="en" libraryId="library" projectId="other" />);
    await screen.findByRole('article', { name: 'new requirement' });
  } else view.unmount();
  await act(async () => { resolveUpdate([entry('stale')]); });
  expect(screen.queryByText('stale requirement')).not.toBeInTheDocument();
  if (change === 'scope') expect(screen.getByRole('article', { name: 'new requirement' })).toBeInTheDocument();
});
