import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, realpath, rename } from 'node:fs/promises';
import { dirname } from 'node:path';

export const missingFile = (error: unknown): boolean => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
export const assertHealthDirectory = async (path: string): Promise<void> => {
  const status = await lstat(path);
  if (!status.isDirectory() || status.isSymbolicLink() || await realpath(path) !== path) throw new Error('HEALTH_PATH_INVALID');
};
export const readHealthFile = async (path: string, maximum = 16 * 1024 * 1024): Promise<Buffer> => {
  await assertHealthDirectory(dirname(path));
  const status = await lstat(path);
  if (!status.isFile() || status.isSymbolicLink() || status.size > maximum || await realpath(path) !== path) throw new Error('HEALTH_PATH_INVALID');
  return readFile(path);
};
export const fileFingerprint = async (path: string): Promise<string> => {
  try { return createHash('sha256').update(await readHealthFile(path, 64 * 1024 * 1024)).digest('hex'); }
  catch (error) { if (missingFile(error)) return 'missing'; throw error; }
};
export const preserveHealthFile = async (path: string, expected: string): Promise<string> => {
  if (await fileFingerprint(path) !== expected || expected === 'missing') throw new Error('HEALTH_FINDING_CHANGED');
  const backup = `${path}.backup-${randomUUID()}`;
  await rename(path, backup);
  return backup;
};
