import { randomUUID } from 'node:crypto';
import { lstat, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { isToolActivity, type ToolActivity } from '../../features/delivery/tool-activity';
import { getWritableProjectLibraryLease } from './project-library-store';

const writes = new Map<string, Promise<unknown>>();
const active = new Set<string>();
const sessions = new WeakMap<ProjectLibraryHandle, ToolActivity[]>();

const filePath = async (handle: ProjectLibraryHandle, writable: boolean) => {
  const directory = writable ? getWritableProjectLibraryLease(handle)?.directory : handle.library.directory;
  if (!directory) throw new Error('WORKSPACE_NOT_WRITABLE');
  const internal = join(await realpath(directory), '.designhub');
  const status = await lstat(internal);
  if (!status.isDirectory() || status.isSymbolicLink() || await realpath(internal) !== internal) throw new Error('INVALID_WORKSPACE_PATH');
  const path = join(internal, 'tool-activities.json');
  try {
    const file = await lstat(path);
    if (!file.isFile() || file.isSymbolicLink() || file.size > 16 * 1024 * 1024) throw new Error('INVALID_TOOL_ACTIVITY');
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  return path;
};

const read = async (path: string): Promise<ToolActivity[]> => {
  try {
    const value: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (!Array.isArray(value) || !value.every(isToolActivity)) throw new Error('INVALID_TOOL_ACTIVITY');
    return value;
  } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
};

export const listToolActivities = async (handle: ProjectLibraryHandle, projectId: string): Promise<ToolActivity[]> => {
  const path = await filePath(handle, false);
  await writes.get(path)?.catch(() => undefined);
  const merged = new Map((await read(path)).map((entry) => [entry.id, entry]));
  for (const entry of sessions.get(handle) ?? []) merged.set(entry.id, entry);
  return [...merged.values()].filter((entry) => entry.projectId === projectId).map((entry) => ({
    ...entry, state: entry.state === 'running' && !active.has(entry.id) ? 'interrupted' : entry.state,
  }));
};

export const saveToolActivity = async (handle: ProjectLibraryHandle, entry: ToolActivity): Promise<void> => {
  if (!isToolActivity(entry)) throw new Error('INVALID_TOOL_ACTIVITY');
  if (entry.state === 'running') active.add(entry.id); else active.delete(entry.id);
  sessions.set(handle, [...(sessions.get(handle) ?? []).filter((current) => current.id !== entry.id), entry]);
  if (handle.library.openMode !== 'writable') return;
  const path = await filePath(handle, true);
  const write = (writes.get(path) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    const entries = await read(path);
    const next = [...entries.filter((current) => current.id !== entry.id), entry];
    const temporary = `${path}.${randomUUID()}.tmp`;
    try { await writeFile(temporary, JSON.stringify(next), { flag: 'wx' }); await rename(temporary, path); }
    finally { await rm(temporary, { force: true }); }
  });
  writes.set(path, write);
  try { await write; } finally { if (writes.get(path) === write) writes.delete(path); }
};
