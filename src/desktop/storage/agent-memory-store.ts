import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { isProjectMemoryEntry, type ProjectMemoryEntry, type ProjectMemoryScope } from '../../features/agent/project-memory';
import { getWritableProjectLibraryLease } from './project-library-store';

const missing = (error: unknown): boolean => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
/** Versioned internal project memory; never part of project image metadata or portable packages. */
export const createAgentMemoryStore = (workspace: ProjectLibraryHandle) => {
  const root = realpathSync(workspace.library.directory);
  const directory = join(root, '.designhub', 'agent-memory');
  const pending = new Map<string, Promise<unknown>>();
  const validateScope = (scope: ProjectMemoryScope): void => {
    if (scope.libraryId !== workspace.library.libraryId || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/u.test(scope.projectId)) throw new Error('PROJECT_MEMORY_SCOPE_INVALID');
  };
  const pathFor = async (scope: ProjectMemoryScope, writable: boolean): Promise<string> => {
    validateScope(scope);
    if (writable && !getWritableProjectLibraryLease(workspace)) throw new Error('WORKSPACE_NOT_WRITABLE');
    const internal = join(root, '.designhub');
    for (const path of [internal, directory]) {
      if (writable && path === directory) await mkdir(directory, { recursive: true });
      try {
        const status = lstatSync(path);
        if (!status.isDirectory() || status.isSymbolicLink() || realpathSync(path) !== path) throw new Error('PROJECT_MEMORY_PATH_INVALID');
      } catch (error) { if (!writable && missing(error)) continue; throw error; }
    }
    const path = join(directory, `${scope.projectId}.json`);
    try { const status = lstatSync(path); if (!status.isFile() || status.isSymbolicLink() || status.size > 16 * 1024 * 1024) throw new Error('PROJECT_MEMORY_PATH_INVALID'); }
    catch (error) { if (!missing(error)) throw error; }
    return path;
  };
  const load = async (scope: ProjectMemoryScope): Promise<ProjectMemoryEntry[]> => {
    const path = await pathFor(scope, false);
    let content: string;
    try { content = await readFile(path, 'utf8'); } catch (error) { if (missing(error)) return []; throw error; }
    let value: unknown;
    try { value = JSON.parse(content); } catch { throw new Error('PROJECT_MEMORY_STORE_INVALID'); }
    if (!value || typeof value !== 'object' || !('formatVersion' in value) || value.formatVersion !== 1 || !('entries' in value) || !Array.isArray(value.entries)
      || value.entries.length > 1000 || value.entries.some((entry) => !isProjectMemoryEntry(entry) || entry.libraryId !== scope.libraryId || entry.projectId !== scope.projectId)
      || new Set(value.entries.map((entry: ProjectMemoryEntry) => entry.id)).size !== value.entries.length) throw new Error('PROJECT_MEMORY_STORE_INVALID');
    return structuredClone(value.entries);
  };
  const write = async (scope: ProjectMemoryScope, entries: readonly ProjectMemoryEntry[]): Promise<ProjectMemoryEntry[]> => {
    if (entries.length > 1000 || entries.some((entry) => !isProjectMemoryEntry(entry) || entry.libraryId !== scope.libraryId || entry.projectId !== scope.projectId) || new Set(entries.map((entry) => entry.id)).size !== entries.length) throw new Error('PROJECT_MEMORY_STORE_INVALID');
    const path = await pathFor(scope, true);
    const temporary = `${path}.${randomUUID()}.tmp`;
    try { await writeFile(temporary, JSON.stringify({ formatVersion: 1, entries }), { flag: 'wx', mode: 0o600 }); await rename(temporary, path); }
    finally { await rm(temporary, { force: true }); }
    return structuredClone([...entries]);
  };
  const mutate = async (scope: ProjectMemoryScope, operation: (entries: ProjectMemoryEntry[]) => ProjectMemoryEntry[]): Promise<ProjectMemoryEntry[]> => {
    validateScope(scope);
    const change = (pending.get(scope.projectId) ?? Promise.resolve()).catch(() => undefined).then(async () => write(scope, operation(await load(scope))));
    pending.set(scope.projectId, change);
    try { return await change; } finally { if (pending.get(scope.projectId) === change) pending.delete(scope.projectId); }
  };
  return { load, mutate, save: async (scope: ProjectMemoryScope, entries: readonly ProjectMemoryEntry[]) => mutate(scope, () => structuredClone([...entries])) };
};
