import { randomUUID } from 'node:crypto';
import { lstat, mkdir, opendir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { getWritableProjectLibraryLease } from './project-library-store';

export type CheckpointReconciliation = { missingIds: string[]; removedIds: string[]; retainedIds: string[] };
type ReconcileOptions = { referencedIds: readonly string[]; now?: number; retentionMs?: number; cleanup?: boolean };
const checkpointId = /^[a-zA-Z0-9_-]{1,200}$/u;
const missing = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT';

/** Large inputs/results live outside tasks.json; task records keep only opaque checkpoint IDs. */
export const createAgentCheckpointStore = (workspace: ProjectLibraryHandle) => {
  const internal = join(workspace.library.directory, '.designhub');
  const directory = join(internal, 'agent-checkpoints');
  const assertDirectory = (path: string) => {
    const status = lstatSync(path);
    if (!status.isDirectory() || status.isSymbolicLink() || realpathSync(path) !== path) throw new Error('INVALID_CHECKPOINT_PATH');
  };
  const writable = () => Boolean(getWritableProjectLibraryLease(workspace));
  const checkDirectory = async (create: boolean) => {
    assertDirectory(internal);
    if (create) {
      if (!writable()) throw new Error('WORKSPACE_NOT_WRITABLE');
      await mkdir(directory, { recursive: true });
    }
    assertDirectory(directory);
  };
  const pathFor = async (id: string, writable: boolean) => {
    if (!checkpointId.test(id)) throw new Error('INVALID_CHECKPOINT_ID');
    await checkDirectory(writable);
    const path = join(directory, `${id}.json`);
    try { const file = lstatSync(path); if (!file.isFile() || file.isSymbolicLink()) throw new Error('INVALID_CHECKPOINT_PATH'); }
    catch (error) { if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') throw error; }
    return path;
  };
  return {
    quarantine: async (id: string): Promise<boolean> => {
      if (!writable()) return false;
      if (!checkpointId.test(id)) throw new Error('INVALID_CHECKPOINT_ID');
      try { await checkDirectory(false); } catch (error) { if (missing(error)) return false; throw error; }
      const path = join(directory, `${id}.json`);
      // Rename the rejected directory entry itself; never dereference a symlink.
      try {
        const status = await lstat(path);
        if (!status.isFile() && !status.isSymbolicLink()) throw new Error('INVALID_CHECKPOINT_PATH');
        if (!writable()) return false;
        await rename(path, `${path}.corrupt-${randomUUID()}`); return true;
      }
      catch (error) { if (missing(error)) return false; throw error; }
    },
    reconcile: async ({ referencedIds, now = Date.now(), retentionMs = 7 * 86400000, cleanup = true }: ReconcileOptions): Promise<CheckpointReconciliation> => {
      if (!Number.isFinite(now) || !Number.isFinite(retentionMs) || retentionMs < 0) throw new Error('INVALID_CHECKPOINT_RETENTION');
      const missingIds = new Set(referencedIds);
      const removedIds: string[] = [];
      const retainedIds: string[] = [];
      try { await checkDirectory(false); }
      catch (error) { if (!missing(error)) throw error; return { missingIds: [...missingIds].sort(), removedIds, retainedIds }; }
      const entries = await opendir(directory);
      for await (const entry of entries) {
        if (!entry.name.endsWith('.json')) continue;
        const id = entry.name.slice(0, -5);
        if (!checkpointId.test(id) || !entry.isFile()) continue;
        try {
          assertDirectory(directory);
          const path = join(directory, entry.name);
          const status = await lstat(path);
          if (!status.isFile()) continue;
          if (missingIds.delete(id) || !cleanup || status.mtimeMs >= now - retentionMs || !writable()) {
            retainedIds.push(id);
          } else {
            assertDirectory(directory);
            await unlink(path);
            removedIds.push(id);
          }
        } catch (error) { if (!missing(error)) throw error; }
      }
      return { missingIds: [...missingIds].sort(), removedIds: removedIds.sort(), retainedIds: retainedIds.sort() };
    },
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
