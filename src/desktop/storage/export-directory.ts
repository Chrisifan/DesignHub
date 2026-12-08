import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, lstat, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join } from 'node:path';

type DirectorySetting = { version: 1; directory: string; dev: number; ino: number };

/** App-local preference: only native folder selection can create a directory grant. */
export const createExportDirectoryStore = (userData: string) => {
  const path = join(userData, 'export-directory.json');
  const read = async (): Promise<DirectorySetting | null> => {
    try {
      const status = await lstat(path);
      if (!status.isFile() || status.isSymbolicLink() || status.size > 16000) throw new Error('EXPORT_SETTINGS_INVALID');
      const value = JSON.parse(await readFile(path, 'utf8')) as DirectorySetting;
      if (value.version !== 1 || typeof value.directory !== 'string' || !isAbsolute(value.directory) || typeof value.dev !== 'number' || typeof value.ino !== 'number') throw new Error('EXPORT_SETTINGS_INVALID');
      return value;
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return null;
      throw error;
    }
  };
  const inspect = async (directory: string) => {
    try {
      const status = await lstat(directory);
      if (!status.isDirectory() || status.isSymbolicLink() || await realpath(directory) !== directory) throw new Error();
      await access(directory, constants.W_OK);
      return status;
    } catch { throw new Error('AGENT_EXPORT_DIRECTORY_INVALID'); }
  };
  const resolve = async () => {
    const saved = await read();
    if (!saved) return null;
    const status = await inspect(saved.directory);
    if (status.dev !== saved.dev || status.ino !== saved.ino) throw new Error('AGENT_EXPORT_DIRECTORY_INVALID');
    return saved.directory;
  };
  return {
    load: async () => (await read())?.directory ?? null,
    resolve,
    save: async (directory: string) => {
      const selected = await lstat(directory);
      if (!selected.isDirectory() || selected.isSymbolicLink()) throw new Error('AGENT_EXPORT_DIRECTORY_INVALID');
      const canonical = await realpath(directory);
      const status = await inspect(canonical);
      try {
        const previous = await lstat(path);
        if (!previous.isFile() || previous.isSymbolicLink()) throw new Error('EXPORT_SETTINGS_INVALID');
      } catch (error) { if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') throw error; }
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify({ version: 1, directory: canonical, dev: status.dev, ino: status.ino }), { flag: 'wx', mode: 0o600 });
        await rename(temporary, path);
      } finally { await rm(temporary, { force: true }); }
      return canonical;
    },
    targetPath: async (name: string) => {
      const directory = await resolve();
      if (!directory) throw new Error('AGENT_EXPORT_DIRECTORY_REQUIRED');
      const extension = extname(name);
      return join(directory, `${basename(name, extension)}-${randomUUID()}${extension}`);
    },
  };
};
