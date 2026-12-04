import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { getWritableProjectLibraryLease } from './project-library-store';

/** Large inputs/results live outside tasks.json; task records keep only opaque checkpoint IDs. */
export const createAgentCheckpointStore = (workspace: ProjectLibraryHandle) => {
  const directory = join(realpathSync(workspace.library.directory), '.designhub', 'agent-checkpoints');
  const pathFor = async (id: string, writable: boolean) => {
    if (!/^[a-zA-Z0-9_-]{1,200}$/u.test(id)) throw new Error('INVALID_CHECKPOINT_ID');
    if (writable && !getWritableProjectLibraryLease(workspace)) throw new Error('WORKSPACE_NOT_WRITABLE');
    if (writable) await mkdir(directory, { recursive: true });
    const status = lstatSync(directory);
    if (!status.isDirectory() || status.isSymbolicLink() || realpathSync(directory) !== directory) throw new Error('INVALID_CHECKPOINT_PATH');
    const path = join(directory, `${id}.json`);
    try { const file = lstatSync(path); if (!file.isFile() || file.isSymbolicLink()) throw new Error('INVALID_CHECKPOINT_PATH'); }
    catch (error) { if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') throw error; }
    return path;
  };
  return {
    save: async (id: string, value: unknown) => {
      const path = await pathFor(id, true);
      const temporary = `${path}.${randomUUID()}.tmp`;
      try { await writeFile(temporary, JSON.stringify(value, (_key, item) => item instanceof Uint8Array ? { agentBytes: Buffer.from(item).toString('base64') } : item?.type === 'Buffer' && Array.isArray(item.data) ? { agentBytes: Buffer.from(item.data).toString('base64') } : item), { flag: 'wx', mode: 0o600 }); await rename(temporary, path); }
      finally { await rm(temporary, { force: true }); }
    },
    load: async (id: string): Promise<unknown> => {
      try { return JSON.parse(await readFile(await pathFor(id, false), 'utf8'), (_key, item) => item && typeof item === 'object' && typeof item.agentBytes === 'string' && Object.keys(item).length === 1 ? new Uint8Array(Buffer.from(item.agentBytes, 'base64')) : item); }
      catch (error) { if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') throw new Error('TASK_CHECKPOINT_MISSING'); throw error; }
    },
  };
};
