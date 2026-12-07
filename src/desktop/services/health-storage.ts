import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, lstat, readdir, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { HealthFinding } from '../../features/health/model';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { isDesignerLibraryState } from '../../features/designers/persistence';
import { isAgentIdentifier, isAgentRun, type AgentRun } from '../../features/agent/run-model';
import { createAgentMemoryStore } from '../storage/agent-memory-store';
import { createAgentRunStore } from '../storage/agent-runs';
import { loadTaskState, recoverValidTaskRecords, saveTaskState } from '../storage/task-store';
import { inspectTaskHealth } from '../../features/tasks/health';
import { inspectProjectStorage } from '../storage/project-store';
import { loadWorkspaceSettings } from '../storage/settings-store';
import { assertHealthDirectory, missingFile, readHealthFile } from './health-files';

export type HealthRepairPlan = { finding: HealthFinding; path?: string; kind: 'file' | 'trash' | 'index'; reset?: () => Promise<unknown> };
export const inspectHealthStorage = async (workspace: ProjectLibraryHandle, register: (plan: HealthRepairPlan) => Promise<void>, hasActiveWork = false): Promise<HealthFinding[]> => {
  const findings: HealthFinding[] = [];
  const add = (group: HealthFinding['group'], code: string, status: HealthFinding['status'], subject?: string): HealthFinding => {
    const safeSubject = subject && isAgentIdentifier(subject) ? subject : undefined;
    const finding: HealthFinding = { id: `${group}:${code}:${safeSubject ?? ''}`, group, code, status, ...(safeSubject ? { subject: safeSubject } : {}) };
    findings.push(finding); return finding;
  };
  const root = workspace.library.directory;
  const internal = join(root, '.designhub');
  try {
    await assertHealthDirectory(root); await assertHealthDirectory(internal);
    await access(root, constants.R_OK);
    add('library', 'LIBRARY_READ_OK', 'ok');
    try { await access(internal, constants.W_OK); add('library', workspace.library.openMode === 'writable' ? 'LIBRARY_WRITE_OK' : 'LIBRARY_READ_ONLY', workspace.library.openMode === 'writable' ? 'ok' : 'warning'); }
    catch { add('library', 'LIBRARY_WRITE_DENIED', 'error'); }
  } catch { add('library', 'LIBRARY_PATH_UNAVAILABLE', 'error'); return findings; }
  let projects: ReturnType<typeof inspectProjectStorage>['projects'] = [];
  try {
    const report = inspectProjectStorage(workspace); projects = report.projects;
    findings.push(...report.findings);
    for (const finding of report.findings) {
      if (finding.repair === 'rebuild-index') await register({ finding, path: join(internal, 'project-index.sqlite'), kind: 'index' });
      if (finding.repair === 'isolate-trash' && finding.subject) await register({ finding, path: join(root, 'trash', finding.subject), kind: 'trash' });
    }
  } catch { add('projects', 'PROJECT_SCAN_FAILED', 'error'); }
  try { await loadWorkspaceSettings(workspace, workspace.library.libraryId); add('library', 'WORKSPACE_SETTINGS_OK', 'ok'); }
  catch {
    const finding = add('library', 'WORKSPACE_SETTINGS_INVALID', 'error'); finding.repair = 'reset-config';
    await register({ finding, path: join(internal, 'settings.json'), kind: 'file' });
  }
  try {
    const state: unknown = JSON.parse((await readHealthFile(join(internal, 'designers.json'))).toString());
    if (!isDesignerLibraryState(state)) throw new Error('invalid');
    add('agent', 'DESIGNER_STATE_OK', 'ok');
  } catch (error) {
    if (missingFile(error)) add('agent', 'DESIGNER_STATE_EMPTY', 'ok');
    else add('agent', 'DESIGNER_STATE_INVALID', 'error');
  }
  let tasks: Awaited<ReturnType<typeof loadTaskState>> = [];
  try {
    tasks = await loadTaskState(workspace, workspace.library.libraryId);
    const issues = inspectTaskHealth(tasks);
    if (!issues.length) add('tasks', 'TASK_RECORDS_OK', 'ok');
    for (const task of issues) add('tasks', 'TASK_STATE_REPAIR_REQUIRED', 'warning', task.taskId);
  } catch {
    const finding = add('tasks', 'TASK_HISTORY_INVALID', 'error'); finding.repair = 'recover-tasks';
    let recoverable: Awaited<ReturnType<typeof loadTaskState>> = [];
    try { recoverable = recoverValidTaskRecords(JSON.parse((await readHealthFile(join(internal, 'tasks.json'), 64 * 1024 * 1024)).toString()), workspace.library.libraryId); } catch { /* Original bytes are preserved before any reset. */ }
    await register({ finding, path: join(internal, 'tasks.json'), kind: 'file', reset: () => saveTaskState(workspace, workspace.library.libraryId, recoverable) });
  }
  const runs: AgentRun[] = [];
  const runDirectory = join(internal, 'agent-runs');
  try {
    await assertHealthDirectory(runDirectory);
    for (const name of await readdir(runDirectory)) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5); const path = join(runDirectory, name);
      try {
        const value: unknown = JSON.parse((await readHealthFile(path)).toString());
        if (!isAgentRun(value) || value.id !== id || value.libraryId !== workspace.library.libraryId) throw new Error('invalid');
        runs.push(value);
        if (!projects.some((project) => project.manifest.projectId === value.projectId)) add('agent', 'AGENT_PROJECT_MISSING', 'error', id);
        const referencedTasks = value.steps.flatMap((step) => step.taskIds ?? []);
        if (referencedTasks.some((id) => !tasks.some((task) => task.id === id))) add('agent', 'AGENT_CHILD_TASK_MISSING', 'error', id);
        if (referencedTasks.some((id) => { const task = tasks.find((item) => item.id === id); return task && (task.source?.kind !== 'project' || task.source.id !== value.projectId); })) add('agent', 'AGENT_CHILD_TASK_SCOPE_INVALID', 'error', id);
        if (value.state === 'running' || value.steps.some((step) => step.state === 'running')) {
          if (hasActiveWork) add('agent', 'AGENT_RUN_ACTIVE', 'unverified', id);
          else {
            const finding = add('agent', 'AGENT_INTERRUPTED_RUN', 'warning', id); finding.repair = 'pause-run';
            await register({ finding, path, kind: 'file', reset: async () => {
              const paused = structuredClone(value);
              paused.state = 'paused'; paused.pauseReason = 'AGENT_RESTART_PAUSED'; paused.updatedAt = new Date().toISOString();
              for (const step of paused.steps) if (step.state === 'running') {
                const paid = step.paid || ['generate-image', 'edit-image'].includes(step.tool);
                step.state = paid ? 'unknown' : 'pending'; step.errorCode = paid ? 'PROVIDER_RESULT_UNKNOWN' : undefined;
                step.unknownRetryAuthorized = false;
              }
              await createAgentRunStore(workspace).save(paused);
            } });
          }
        }
      } catch {
        const finding = add('agent', 'AGENT_RUN_INVALID', 'error', isAgentIdentifier(id) ? id : undefined);
        finding.repair = 'isolate-record'; await register({ finding, path, kind: 'file' });
      }
    }
    add('agent', 'AGENT_HISTORY_CHECKED', 'ok');
  } catch (error) { if (!missingFile(error)) add('agent', 'AGENT_RUN_PATH_INVALID', 'error'); else add('agent', 'AGENT_HISTORY_EMPTY', 'ok'); }
  const memoryDirectory = join(internal, 'agent-memory');
  try {
    await assertHealthDirectory(memoryDirectory);
    for (const name of await readdir(memoryDirectory)) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      try { await createAgentMemoryStore(workspace).load({ libraryId: workspace.library.libraryId, projectId: id }); }
      catch {
        const finding = add('agent', 'AGENT_MEMORY_INVALID', 'error', isAgentIdentifier(id) ? id : undefined);
        finding.repair = 'isolate-record'; await register({ finding, path: join(memoryDirectory, name), kind: 'file' });
      }
    }
  } catch (error) { if (!missingFile(error)) add('agent', 'AGENT_MEMORY_PATH_INVALID', 'error'); }
  const requiredCheckpoints = new Set<string>();
  for (const task of tasks) {
    if (task.preparation) requiredCheckpoints.add(task.preparation.inputId);
    if (task.imageCheckpoint) requiredCheckpoints.add(task.imageCheckpoint.id);
    for (const slot of task.generationSlots ?? []) if (slot.checkpoint) requiredCheckpoints.add(slot.checkpoint.id);
  }
  for (const run of runs) {
    if (run.artifacts.some((artifact) => artifact.kind === 'evidence') || run.steps.some((step) => ['search-web', 'read-web'].includes(step.tool) && step.state === 'completed')) requiredCheckpoints.add(`evidence-${run.id}`);
    for (const artifact of run.artifacts) if (artifact.kind === 'export' && artifact.exportId) requiredCheckpoints.add(artifact.exportId);
  }
  for (const id of requiredCheckpoints) {
    if (!/^[A-Za-z0-9_-]{1,200}$/u.test(id)) { add('agent', 'CHECKPOINT_REFERENCE_INVALID', 'error'); continue; }
    try { JSON.parse((await readHealthFile(join(internal, 'agent-checkpoints', `${id}.json`), 256 * 1024 * 1024)).toString()); }
    catch (error) { add('agent', missingFile(error) ? 'CHECKPOINT_MISSING' : 'CHECKPOINT_INVALID', 'error', id); }
  }
  add('agent', 'CHECKPOINTS_CHECKED', 'ok');
  const assetsByProject = new Map<string, Set<string>>();
  for (const { manifest, directory } of projects) {
    const assetIds = new Set<string>(); assetsByProject.set(manifest.projectId, assetIds);
    try {
      const content = JSON.parse((await readHealthFile(join(directory, 'content-manifest.json'))).toString()) as { assets: Array<{ id: string; managed: boolean; contentHash: string; storagePath?: string }> };
      for (const asset of content.assets) {
        if (!asset || typeof asset.id !== 'string' || !/^[a-f0-9]{64}$/u.test(asset.contentHash)) { add('projects', 'ASSET_MANIFEST_INVALID', 'error', manifest.projectId); continue; }
        assetIds.add(asset.id);
        if (!asset.managed) continue;
        if (asset.storagePath !== `assets/${asset.contentHash}`) { add('projects', 'ASSET_MANIFEST_INVALID', 'error', manifest.projectId); continue; }
        const assetRoot = join(directory, 'assets'); const path = join(assetRoot, asset.contentHash);
        try {
          await assertHealthDirectory(assetRoot);
          const status = await lstat(path);
          if (!status.isFile() || status.isSymbolicLink() || await realpath(path) !== path) throw new Error('invalid');
          const hash = createHash('sha256'); for await (const chunk of createReadStream(path)) hash.update(chunk);
          if (hash.digest('hex') !== asset.contentHash) throw new Error('invalid');
        } catch { add('projects', 'PROJECT_ASSET_MISSING_OR_CORRUPT', 'error', manifest.projectId); }
      }
      const designs = manifest.metadata?.designs ?? [];
      if (designs.some((design) => !assetIds.has(design.assetId)) || manifest.metadata?.coverAssetId && !assetIds.has(manifest.metadata.coverAssetId)) add('projects', 'PROJECT_ASSET_REFERENCE_MISSING', 'error', manifest.projectId);
    } catch { add('projects', 'ASSET_MANIFEST_INVALID', 'error', manifest.projectId); }
  }
  for (const run of runs) {
    const ids = [...(run.contextAssetIds ?? []), ...run.artifacts.flatMap((artifact) => artifact.assetId ? [artifact.assetId] : [])];
    if (ids.some((id) => !assetsByProject.get(run.projectId)?.has(id))) add('agent', 'AGENT_ASSET_REFERENCE_MISSING', 'error', run.id);
    if (run.steps.some((step) => step.tool === 'export-image' && step.state !== 'completed')) add('agent', 'EXPORT_DIRECTORY_REQUIRED', 'unverified', run.projectId);
  }
  const searchPath = join(internal, 'search-index.sqlite'); let search: Database.Database | undefined;
  try {
    await readHealthFile(searchPath, 64 * 1024 * 1024);
    search = new Database(searchPath, { readonly: true, fileMustExist: true, timeout: 0 });
    if (search.pragma('quick_check', { simple: true }) !== 'ok') throw new Error('invalid');
    search.prepare('SELECT project_id FROM search_projects LIMIT 1').all();
    add('library', 'SEARCH_INDEX_OK', 'ok');
  } catch (error) {
    if (!missingFile(error)) {
      const finding = add('library', 'SEARCH_INDEX_INVALID', 'warning'); finding.repair = 'reset-config';
      await register({ finding, path: searchPath, kind: 'file' });
    } else add('library', 'SEARCH_INDEX_LAZY', 'ok');
  } finally { search?.close(); }
  return findings;
};
