import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { isAgentIdentifier, isAgentRun, type AgentRun } from '../../features/agent/run-model';
import { getWritableProjectLibraryLease } from './project-library-store';

export type AgentRunStore = { load: () => Promise<AgentRun[]>; save: (run: AgentRun) => Promise<void> };
export type AgentRunStoreOptions = { onCorrupt?: (id: string, code: string) => void };
const missing = (error: unknown): boolean => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');

/** One atomic file per run allows corrupt history to be isolated without losing healthy runs. */
export const createAgentRunStore = (workspace: ProjectLibraryHandle, options: AgentRunStoreOptions = {}): AgentRunStore => {
  const directory = join(workspace.library.directory, '.designhub', 'agent-runs');
  const assertDirectory = async (create: boolean): Promise<boolean> => {
    const libraryRoot = await realpath(workspace.library.directory);
    const internal = join(libraryRoot, '.designhub');
    if (libraryRoot !== workspace.library.directory) throw new Error('AGENT_RUN_PATH_INVALID');
    const internalStatus = await lstat(internal);
    if (!internalStatus.isDirectory() || internalStatus.isSymbolicLink() || await realpath(internal) !== internal) throw new Error('AGENT_RUN_PATH_INVALID');
    if (create) await mkdir(directory, { recursive: true });
    let status;
    try { status = await lstat(directory); } catch (error) { if (missing(error)) return false; throw error; }
    if (!status.isDirectory() || status.isSymbolicLink() || await realpath(directory) !== directory) throw new Error('AGENT_RUN_PATH_INVALID');
    return true;
  };
  const writable = () => { if (!getWritableProjectLibraryLease(workspace)) throw new Error('WORKSPACE_NOT_WRITABLE'); };
  return {
    load: async () => {
      if (!await assertDirectory(false)) return [];
      const runs: AgentRun[] = [];
      const files = (await readdir(directory)).filter((name) => name.endsWith('.json')).sort();
      for (const name of files) {
        const id = name.slice(0, -5);
        const path = join(directory, name);
        try {
          if (!isAgentIdentifier(id)) throw new Error('AGENT_RUN_INVALID');
          const status = await lstat(path);
          if (!status.isFile() || status.isSymbolicLink() || status.size > 16 * 1024 * 1024) throw new Error('AGENT_RUN_PATH_INVALID');
          const value: unknown = JSON.parse(await readFile(path, 'utf8'));
          if (!isAgentRun(value) || value.id !== id) throw new Error('AGENT_RUN_INVALID');
          if (value.libraryId !== workspace.library.libraryId) throw new Error('AGENT_RUN_SCOPE_INVALID');
          runs.push(value);
        } catch (error) {
          const code = error instanceof Error && /^[A-Z_]+$/u.test(error.message) ? error.message : 'AGENT_RUN_INVALID';
          options.onCorrupt?.(isAgentIdentifier(id) ? id : 'invalid-record', code);
          // Rename the directory entry itself: never dereference a rejected symlink.
          if (getWritableProjectLibraryLease(workspace)) await rename(path, `${path}.corrupt-${randomUUID()}`).catch((renameError: unknown) => { if (!missing(renameError)) throw renameError; });
        }
      }
      return runs;
    },
    save: async (run) => {
      if (!isAgentRun(run)) throw new Error('AGENT_RUN_INVALID');
      if (run.libraryId !== workspace.library.libraryId) throw new Error('AGENT_RUN_SCOPE_INVALID');
      writable();
      await assertDirectory(true);
      const path = join(directory, `${run.id}.json`);
      try { const status = await lstat(path); if (!status.isFile() || status.isSymbolicLink()) throw new Error('AGENT_RUN_PATH_INVALID'); } catch (error) { if (!missing(error)) throw error; }
      const content = JSON.stringify(run);
      if (Buffer.byteLength(content, 'utf8') > 16 * 1024 * 1024) throw new Error('AGENT_RUN_TOO_LARGE');
      const temporary = join(directory, `.${run.id}.${randomUUID()}.tmp`);
      try { await writeFile(temporary, content, { flag: 'wx', mode: 0o600 }); writable(); await rename(temporary, path); }
      finally { await rm(temporary, { force: true }); }
    },
  };
};
