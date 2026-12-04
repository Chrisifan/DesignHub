import { expect, it } from 'vitest';
import { createUpdateWorkGate } from './work-gate';

it('blocks installation during in-flight work and fences new work until released', async () => {
  const gate = createUpdateWorkGate();
  let finish!: () => void;
  const operation = gate.run('project:save', () => new Promise<void>((resolve) => { finish = resolve; }));
  expect(gate.acquire()).toBe(false);
  finish(); await operation;
  expect(gate.acquire()).toBe(true);
  await expect(gate.run('agent:submit', async () => 'started')).rejects.toThrow('UPDATE_INSTALLING');
  gate.release();
  expect(await gate.run('project:save', async () => 'saved')).toBe('saved');
});

it('keeps failed-save evidence until the same save succeeds', async () => {
  const gate = createUpdateWorkGate();
  await gate.run('workspace:settings-save', async () => false, { libraryId: 'library-a' });
  expect(gate.acquire()).toBe(false);
  await gate.run('profile:get', async () => ({}));
  expect(gate.acquire()).toBe(false);
  await gate.run('workspace:settings-save', async () => true, { libraryId: 'library-a' });
  expect(gate.acquire()).toBe(true);
});

it.each(['designer:save-state', 'profile:save', 'project:update-metadata', 'project:save-canvas-layout', 'provider:config-save', 'provider:status-save', 'task:save', 'workspace:settings-save'])('retains failed persistence for %s until a later save succeeds', async (channel) => {
  const gate = createUpdateWorkGate();
  await gate.run(channel, async () => null, { libraryId: 'library-a', projectId: 'project-a' });
  expect(gate.acquire()).toBe(false);
  await gate.run(channel, async () => ({}), { libraryId: 'library-a', projectId: 'project-a' });
  expect(gate.acquire()).toBe(true);
});

it('does not let another project clear a failed project save', async () => {
  const gate = createUpdateWorkGate();
  await gate.run('project:save-canvas-layout', async () => null, { libraryId: 'library-a', projectId: 'project-a' });
  await gate.run('project:save-canvas-layout', async () => ({}), { libraryId: 'library-a', projectId: 'project-b' });
  expect(gate.acquire()).toBe(false);
  await gate.run('project:save-canvas-layout', async () => ({}), { libraryId: 'library-a', projectId: 'project-a' });
  expect(gate.acquire()).toBe(true);
});
