// @vitest-environment node
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { initializeProjectLibrary } from '../storage/project-library-store';
import { createProjectStore } from '../storage/project-store';
import { createAgentRunStore } from '../storage/agent-runs';
import { createAgentRunRuntime } from '../../features/agent/run-runtime';
import { createEnvironmentHealthService } from './environment-health';
const directories: string[] = [];
afterEach(async () => { for (const path of directories.splice(0)) await rm(path, { recursive: true, force: true }); });
const fixture = async () => {
  const path = await mkdtemp(join(tmpdir(), 'environment-health-')); directories.push(path);
  const library = await initializeProjectLibrary(path);
  const userData = await realpath(await mkdtemp(join(tmpdir(), 'environment-config-'))); directories.push(userData);
  const options = { userData, getLibrary: () => library, hasActiveWork: () => false, prepareRepair: async () => undefined,
    hasCredential: async () => false, checkDependencies: async () => [{ id: 'dependency:image', group: 'dependencies' as const, status: 'ok' as const, code: 'IMAGE_CODEC_OK' }] };
  return { path, userData, library, options, service: createEnvironmentHealthService(options) };
};
it('checks independent chains even when the project index and Agent settings are corrupt, without altering them', async () => {
  const { path, userData, library, service } = await fixture();
  try {
    await writeFile(join(path, '.designhub', 'project-index.sqlite'), 'not a database');
    await writeFile(join(userData, 'agent-settings.json'), '{bad');
    const report = await service.scan(library.library.libraryId);
    expect(report.findings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'PROJECT_INDEX_CORRUPT', repair: 'rebuild-index' }),
      expect.objectContaining({ code: 'AGENT_SETTINGS_INVALID', repair: 'reset-config' }),
      expect.objectContaining({ code: 'PROVIDER_CONFIG_REQUIRED' }),
      expect.objectContaining({ code: 'IMAGE_CODEC_OK' }),
    ]));
    expect(await readFile(join(userData, 'agent-settings.json'), 'utf8')).toBe('{bad');
    expect(await readFile(join(path, '.designhub', 'project-index.sqlite'), 'utf8')).toBe('not a database');
  } finally { library.close(); }
});
it('backs up malformed configuration and verifies the selected reset while preserving unselected files', async () => {
  const { userData, library, service } = await fixture();
  try {
    await writeFile(join(userData, 'agent-settings.json'), '{bad');
    await writeFile(join(userData, 'provider-connections.json'), '{also bad');
    const report = await service.scan(library.library.libraryId);
    const issue = report.findings.find((item) => item.code === 'AGENT_SETTINGS_INVALID')!;
    const repaired = await service.repair(library.library.libraryId, [issue.id]);
    expect(repaired.repairedIds).toEqual([issue.id]);
    expect(repaired.restartRequired).toBe(true);
    expect(repaired.findings.some((item) => item.code === 'AGENT_SETTINGS_INVALID')).toBe(false);
    const backup = (await readdir(userData)).find((name) => name.startsWith('agent-settings.json.backup-'))!;
    expect(await readFile(join(userData, backup), 'utf8')).toBe('{bad');
    expect(await readFile(join(userData, 'provider-connections.json'), 'utf8')).toBe('{also bad');
  } finally { library.close(); }
});
it('does not repair changed findings or modify files while work is active', async () => {
  const { userData, library, options } = await fixture();
  let active = false;
  const prepare = vi.fn();
  const service = createEnvironmentHealthService({ ...options, hasActiveWork: () => active, prepareRepair: prepare });
  try {
    const path = join(userData, 'agent-settings.json');
    await writeFile(path, '{first');
    let issue = (await service.scan(library.library.libraryId)).findings.find((item) => item.code === 'AGENT_SETTINGS_INVALID')!;
    await writeFile(path, '{changed');
    expect((await service.repair(library.library.libraryId, [issue.id])).skippedIds).toEqual([issue.id]);
    issue = (await service.scan(library.library.libraryId)).findings.find((item) => item.code === 'AGENT_SETTINGS_INVALID')!;
    active = true;
    await expect(service.repair(library.library.libraryId, [issue.id])).rejects.toThrow('HEALTH_ACTIVE_WORK');
    expect(await readFile(path, 'utf8')).toBe('{changed');
  } finally { library.close(); }
});
it('isolates malformed trash with its image data intact and rebuilds the catalog', async () => {
  const { path, library, service } = await fixture();
  try {
    const store = createProjectStore(library);
    const created = await store.createProjectContainer({ libraryId: library.library.libraryId, operationId: 'bad-trash', name: 'Trash' });
    await store.moveProjectToTrash({ libraryId: library.library.libraryId, projectId: created.projectId });
    await writeFile(join(path, 'trash', created.projectId, '.designhub-trash.json'), '{broken');
    const finding = (await service.scan(library.library.libraryId)).findings.find((item) => item.code === 'INVALID_TRASH_PROJECT_METADATA')!;
    const result = await service.repair(library.library.libraryId, [finding.id]);
    expect(result.repairedIds).toEqual([finding.id]);
    expect(result.findings.some((item) => item.code === 'INVALID_TRASH_PROJECT_METADATA')).toBe(false);
    const backup = (await readdir(join(path, 'trash'))).find((name) => name.startsWith(`.${created.projectId}.backup-`))!;
    expect(await readFile(join(path, 'trash', backup, '.designhub-trash.json'), 'utf8')).toBe('{broken');
    await expect(store.listActiveProjects()).resolves.toEqual([]);
  } finally { library.close(); }
});
it('never exposes secrets, provider responses or paths in the health report', async () => {
  const { library, options } = await fixture();
  const service = createEnvironmentHealthService({ ...options, hasCredential: async () => { throw new Error('secret-123 /private/config'); } });
  try {
    const report = await service.scan(library.library.libraryId);
    expect(JSON.stringify(report)).not.toMatch(/secret-123|\/private\/config|environment-config-/u);
  } finally { library.close(); }
});

it('preserves corrupt run and memory originals while leaving unrelated files untouched', async () => {
  const { path, library, service } = await fixture();
  try {
    const runs = join(path, '.designhub', 'agent-runs'); const memory = join(path, '.designhub', 'agent-memory');
    await mkdir(runs); await mkdir(memory);
    await writeFile(join(runs, 'broken.json'), '{bad-run');
    await writeFile(join(memory, 'project.json'), '{bad-memory');
    const report = await service.scan(library.library.libraryId);
    const issue = report.findings.find((item) => item.code === 'AGENT_RUN_INVALID')!;
    expect((await readdir(runs))).toEqual(['broken.json']);
    const result = await service.repair(library.library.libraryId, [issue.id]);
    expect(result.repairedIds).toEqual([issue.id]);
    const backup = (await readdir(runs)).find((name) => name.startsWith('broken.json.backup-'))!;
    expect(await readFile(join(runs, backup), 'utf8')).toBe('{bad-run');
    expect(await readFile(join(memory, 'project.json'), 'utf8')).toBe('{bad-memory');
  } finally { library.close(); }
});
it('pauses an interrupted run without reissuing paid work or losing task references', async () => {
  const { library, service } = await fixture();
  try {
    const project = await createProjectStore(library).createProjectContainer({ libraryId: library.library.libraryId, operationId: 'run-health', name: 'Run' });
    const store = createAgentRunStore(library);
    const runtime = createAgentRunRuntime({ persist: store.save, tools: [] });
    const initial = await runtime.submit({ libraryId: library.library.libraryId, projectId: project.projectId, goal: 'Draw', steps: [] });
    await runtime.flush();
    const run = runtime.get(initial.id)!;
    run.state = 'running'; run.steps = [{ id: 'paid-image', tool: 'generate-image', params: {}, dependsOn: [], state: 'running', attempt: 1, paid: true, taskIds: ['paid-child'] }];
    await store.save(run);
    const issue = (await service.scan(library.library.libraryId)).findings.find((item) => item.code === 'AGENT_INTERRUPTED_RUN')!;
    expect(issue.repair).toBe('pause-run');
    const repaired = await service.repair(library.library.libraryId, [issue.id]);
    expect(repaired.repairedIds).toEqual([issue.id]);
    const [saved] = await store.load();
    expect(saved.state).toBe('paused');
    expect(saved.steps[0]).toMatchObject({ state: 'unknown', errorCode: 'PROVIDER_RESULT_UNKNOWN', taskIds: ['paid-child'] });
  } finally { library.close(); }
});
it('repairs multiple invalid trash containers together before rebuilding the index', async () => {
  const { path, library, service } = await fixture();
  try {
    const store = createProjectStore(library);
    for (const operationId of ['first', 'second']) {
      const project = await store.createProjectContainer({ libraryId: library.library.libraryId, operationId, name: operationId });
      await store.moveProjectToTrash({ libraryId: library.library.libraryId, projectId: project.projectId });
    }
    const trash = await store.listTrashedProjects();
    for (const item of trash) await writeFile(join(path, 'trash', item.projectId, '.designhub-trash.json'), '{invalid');
    const ids = (await service.scan(library.library.libraryId)).findings.filter((item) => item.code === 'INVALID_TRASH_PROJECT_METADATA').map((item) => item.id);
    const result = await service.repair(library.library.libraryId, ids);
    expect(result.repairedIds.sort()).toEqual(ids.sort());
    expect(result.failedIds).toEqual([]);
    await expect(store.listTrashedProjects()).resolves.toEqual([]);
  } finally { library.close(); }
});
it('continues checking credentials when provider configuration is malformed', async () => {
  const { userData, library, options } = await fixture();
  const service = createEnvironmentHealthService({ ...options, hasCredential: async () => true });
  try {
    await writeFile(join(userData, 'provider-connections.json'), '{invalid');
    const report = await service.scan(library.library.libraryId);
    expect(report.findings).toContainEqual(expect.objectContaining({ code: 'PROVIDER_CONFIG_INVALID' }));
    expect(report.findings.filter((item) => item.code === 'PROVIDER_CREDENTIAL_OK')).toHaveLength(2);
  } finally { library.close(); }
});
it('refuses to rebuild ambiguous project identities and leaves all containers intact', async () => {
  const { path, library, service } = await fixture();
  try {
    const { cp } = await import('node:fs/promises');
    const { randomUUID } = await import('node:crypto');
    const created = await createProjectStore(library).createProjectContainer({ libraryId: library.library.libraryId, operationId: 'duplicate-health', name: 'Duplicate' });
    const original = join(path, 'projects', created.projectId);
    const duplicate = join(path, 'projects', `${created.projectId}-restored-${randomUUID()}`);
    await cp(original, duplicate, { recursive: true });
    await writeFile(join(path, '.designhub', 'project-index.sqlite'), 'corrupt');
    const report = await service.scan(library.library.libraryId);
    expect(report.findings).toContainEqual(expect.objectContaining({ code: 'DUPLICATE_PROJECT_IDENTITY', status: 'error' }));
    expect(report.findings.find((item) => item.code === 'PROJECT_INDEX_CORRUPT')?.repair).toBeUndefined();
    expect(await readFile(join(original, 'designhub.project.json'), 'utf8')).toBe(await readFile(join(duplicate, 'designhub.project.json'), 'utf8'));
  } finally { library.close(); }
});
it('reports missing checkpoints and asset references without claiming they were reconstructed', async () => {
  const { path, library, service } = await fixture();
  try {
    const project = await createProjectStore(library).createProjectContainer({ libraryId: library.library.libraryId, operationId: 'missing-health', name: 'Missing' });
    const store = createAgentRunStore(library);
    const runtime = createAgentRunRuntime({ persist: store.save, tools: [] });
    const initial = await runtime.submit({ libraryId: library.library.libraryId, projectId: project.projectId, goal: 'Draw', steps: [] });
    await runtime.flush();
    const run = runtime.get(initial.id)!;
    run.artifacts = [{ id: 'evidence', projectId: project.projectId, title: 'Research', kind: 'evidence' }];
    run.contextAssetIds = ['asset-lost'];
    await store.save(run);
    const report = await service.scan(library.library.libraryId);
    expect(report.findings).toContainEqual(expect.objectContaining({ code: 'CHECKPOINT_MISSING', status: 'error' }));
    expect(report.findings).toContainEqual(expect.objectContaining({ code: 'AGENT_ASSET_REFERENCE_MISSING', status: 'error' }));
    expect(report.findings.filter((item) => ['CHECKPOINT_MISSING', 'AGENT_ASSET_REFERENCE_MISSING'].includes(item.code)).every((item) => !item.repair)).toBe(true);
    expect((await readdir(join(path, '.designhub', 'agent-runs'))).some((name) => name.includes('backup'))).toBe(false);
  } finally { library.close(); }
});
it('backs up damaged task history and retains valid records without resubmitting work', async () => {
  const { path, library, service } = await fixture();
  const task = { id: 'retained-task', requestId: 'retained-request', state: 'completed', cancelRequested: false, attempt: 1 };
  const original = JSON.stringify([task, { id: 'bad-record', requestText: 'private task text' }]);
  try {
    await writeFile(join(path, '.designhub', 'tasks.json'), original);
    const issue = (await service.scan(library.library.libraryId)).findings.find((item) => item.code === 'TASK_HISTORY_INVALID')!;
    expect(issue.repair).toBe('recover-tasks');
    const result = await service.repair(library.library.libraryId, [issue.id]);
    expect(result.repairedIds).toEqual([issue.id]);
    const { loadTaskState } = await import('../storage/task-store');
    expect(await loadTaskState(library, library.library.libraryId)).toEqual([task]);
    const backup = (await readdir(join(path, '.designhub'))).find((name) => name.startsWith('tasks.json.backup-'))!;
    expect(await readFile(join(path, '.designhub', backup), 'utf8')).toBe(original);
    expect(JSON.stringify(result)).not.toContain('private task text');
  } finally { library.close(); }
});
it('keeps unsafe symlink targets untouched and never offers to reset them', async () => {
  const { path, userData, library, service } = await fixture();
  const { symlink } = await import('node:fs/promises');
  try {
    const external = join(path, 'external.json'); await writeFile(external, '{secret');
    await symlink(external, join(userData, 'agent-settings.json'));
    const issue = (await service.scan(library.library.libraryId)).findings.find((item) => item.code === 'AGENT_SETTINGS_INVALID')!;
    expect(issue.repair).toBeUndefined();
    const result = await service.repair(library.library.libraryId, [issue.id]);
    expect(result.skippedIds).toEqual([issue.id]);
    expect(await readFile(external, 'utf8')).toBe('{secret');
  } finally { library.close(); }
});
it('reports child tasks from another project instead of accepting their IDs as healthy links', async () => {
  const { path, library, service } = await fixture();
  try {
    const project = await createProjectStore(library).createProjectContainer({ libraryId: library.library.libraryId, operationId: 'scope-health', name: 'Scoped' });
    const store = createAgentRunStore(library);
    const runtime = createAgentRunRuntime({ persist: store.save, tools: [] });
    const initial = await runtime.submit({ libraryId: library.library.libraryId, projectId: project.projectId, goal: 'Draw', steps: [] });
    await runtime.flush();
    const run = runtime.get(initial.id)!;
    run.steps = [{ id: 'image', tool: 'generate-image', params: {}, dependsOn: [], state: 'completed', attempt: 1, taskIds: ['foreign-task'] }];
    await store.save(run);
    await writeFile(join(path, '.designhub', 'tasks.json'), JSON.stringify([{ id: 'foreign-task', requestId: 'foreign-request', state: 'completed', cancelRequested: false, attempt: 1, source: { kind: 'project', id: 'other-project' } }]));
    const report = await service.scan(library.library.libraryId);
    expect(report.findings).toContainEqual(expect.objectContaining({ code: 'AGENT_CHILD_TASK_SCOPE_INVALID', status: 'error', subject: run.id }));
    expect(report.findings.some((item) => item.code === 'AGENT_CHILD_TASK_MISSING')).toBe(false);
  } finally { library.close(); }
});
