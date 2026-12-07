// @vitest-environment node
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { initializeProjectLibrary, openProjectLibrary } from './project-library-store';
import { createAgentRunStore } from './agent-runs';
import { createAgentRunRuntime } from '../../features/agent/run-runtime';

it('round trips versioned runs, rejects traversal and isolates corrupted records', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-agent-runs-'));
  let library = await initializeProjectLibrary(root);
  try {
    const store = createAgentRunStore(library);
    const runtime = createAgentRunRuntime({ persist: store.save, tools: [] });
    const run = await runtime.submit({ libraryId: library.library.libraryId, projectId: 'project', goal: 'draw a product', steps: [] });
    await runtime.flush();
    const expected = runtime.get(run.id);
    library.close(); library = await openProjectLibrary(root);
    const reopened = createAgentRunStore(library);
    expect(await reopened.load()).toEqual([expected]);
    await expect(reopened.save({ ...expected!, id: '../escape' })).rejects.toThrow('AGENT_RUN_INVALID');
    await writeFile(join(root, '.designhub', 'agent-runs', 'broken.json'), '{invalid');
    const reports: string[] = [];
    const safe = createAgentRunStore(library, { onCorrupt: (id) => { reports.push(id); } });
    expect(await safe.load()).toEqual([expected]);
    expect(reports).toEqual(['broken']);
    expect((await readdir(join(root, '.designhub', 'agent-runs'))).some((name) => name.startsWith('broken.json.corrupt-'))).toBe(true);
    expect(await safe.load()).toEqual([expected]);
  } finally { library.close(); await rm(root, { recursive: true, force: true }); }
});

it('rejects foreign-library records and refuses to follow symlinked records', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-agent-runs-safe-'));
  const library = await initializeProjectLibrary(root);
  try {
    const store = createAgentRunStore(library);
    const runtime = createAgentRunRuntime({ persist: store.save, tools: [] });
    const run = await runtime.submit({ libraryId: library.library.libraryId, projectId: 'project', goal: 'draw', steps: [] });
    await runtime.flush();
    await expect(store.save({ ...runtime.get(run.id)!, libraryId: 'foreign' })).rejects.toThrow('AGENT_RUN_SCOPE_INVALID');
    const path = join(root, '.designhub', 'agent-runs', `${run.id}.json`);
    const before = await readFile(path, 'utf8');
    await symlink(path, join(root, '.designhub', 'agent-runs', 'linked.json'));
    expect(await store.load()).toEqual([runtime.get(run.id)]);
    expect(await readFile(path, 'utf8')).toBe(before);
    expect((await readdir(join(root, '.designhub', 'agent-runs'))).some((name) => name.startsWith('linked.json.corrupt-'))).toBe(true);
  } finally { library.close(); await rm(root, { recursive: true, force: true }); }
});

it('restores a request baseline with cumulative usage above the current request limits', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-agent-request-budget-'));
  const library = await initializeProjectLibrary(root);
  try {
    const store = createAgentRunStore(library);
    const runtime = createAgentRunRuntime({ persist: store.save, tools: [] });
    const run = await runtime.submit({ libraryId: library.library.libraryId, projectId: 'project', goal: 'Latest request', steps: [] }); await runtime.flush();
    const snapshot = runtime.get(run.id)!;
    snapshot.budget.used = { ...snapshot.budget.used, imageCalls: 16, reasoningCalls: 40, toolExecutions: 20 };
    snapshot.budget.limits = { ...snapshot.budget.limits, imageCalls: 1, reasoningCalls: 2 };
    snapshot.budget.requestStart = { ...snapshot.budget.used, imageCalls: 15, reasoningCalls: 39, toolExecutions: 19 };
    await store.save(snapshot);
    expect(await store.load()).toEqual([snapshot]);
    const invalid = { ...snapshot, budget: { ...snapshot.budget, requestStart: { ...snapshot.budget.requestStart, imageCalls: 99 } } };
    await expect(store.save(invalid)).rejects.toThrow('AGENT_RUN_INVALID');
  } finally { library.close(); await rm(root, { recursive: true, force: true }); }
});
