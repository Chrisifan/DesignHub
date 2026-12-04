import { access, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { constants, lstatSync as lstat, realpathSync as realpath } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { defaultProviderImageCompressionThresholdMb, isWorkspaceSettings, type WorkspaceSettings } from '../../features/workspace/settings';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { getWritableProjectLibraryLease } from './project-library-store';

export const workspaceSettingsFileName = 'settings.json';
const internalDirectoryName = '.designhub';

export type { WorkspaceBackupSettings, WorkspaceSettings } from '../../features/workspace/settings';
export { isWorkspaceSettings } from '../../features/workspace/settings';

const getInternalDirectory = (handle: ProjectLibraryHandle, workspaceId: string, writable: boolean): string => {
  if (handle.library.libraryId !== workspaceId) throw new Error('WORKSPACE_IDENTITY_MISMATCH');
  const directory = writable ? getWritableProjectLibraryLease(handle)?.directory : handle.library.directory;
  if (!directory) throw new Error('WORKSPACE_NOT_WRITABLE');
  const internal = join(directory, internalDirectoryName);
  let status: ReturnType<typeof lstat>;
  try {
    status = lstat(internal);
  } catch {
    throw new Error('INVALID_WORKSPACE_PATH');
  }
  if (!status.isDirectory() || status.isSymbolicLink() || realpath(internal) !== internal) throw new Error('INVALID_WORKSPACE_PATH');
  return internal;
};

const assertRegularSettingsFile = (path: string, allowMissing: boolean): void => {
  try {
    const status = lstat(path);
    if (!status.isFile() || status.isSymbolicLink()) throw new Error('INVALID_WORKSPACE_SETTINGS');
  } catch (error) {
    if (allowMissing && typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return;
    if (error instanceof Error && error.message === 'INVALID_WORKSPACE_SETTINGS') throw error;
    throw new Error('INVALID_WORKSPACE_SETTINGS');
  }
};

const normalizeLoadedSettings = (value: unknown): WorkspaceSettings | null => {
  if (isWorkspaceSettings(value)) return value;
  if (typeof value !== 'object' || value === null || !('backup' in value)
    || typeof value.backup !== 'object' || value.backup === null) return null;
  // An unreadable success timestamp means there is no trustworthy run record;
  // preserve a valid schedule and destination so the runtime can catch up.
  const normalized = { ...value, backup: { ...value.backup, lastRunAt: null } };
  return isWorkspaceSettings(normalized) ? normalized : null;
};

export const loadWorkspaceSettings = async (handle: ProjectLibraryHandle, workspaceId: string): Promise<WorkspaceSettings | null> => {
  const path = join(getInternalDirectory(handle, workspaceId, false), workspaceSettingsFileName);
  assertRegularSettingsFile(path, true);
  try {
    await access(path, constants.R_OK);
    const value: unknown = JSON.parse(await readFile(path, 'utf8'));
    const settings = normalizeLoadedSettings(value);
    if (!settings) throw new Error('INVALID_WORKSPACE_SETTINGS');
    return structuredClone(settings);
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return null;
    if (error instanceof SyntaxError) throw new Error('INVALID_WORKSPACE_SETTINGS');
    throw error;
  }
};

export const loadProviderImageCompressionThresholdMb = async (handle: ProjectLibraryHandle): Promise<number> =>
  (await loadWorkspaceSettings(handle, handle.library.libraryId))?.providerImageCompressionThresholdMb ?? defaultProviderImageCompressionThresholdMb;

export const saveWorkspaceSettings = async (handle: ProjectLibraryHandle, workspaceId: string, settings: WorkspaceSettings): Promise<boolean> => {
  const directory = getInternalDirectory(handle, workspaceId, true);
  if (!isWorkspaceSettings(settings)) throw new Error('INVALID_WORKSPACE_SETTINGS');
  const destination = join(directory, workspaceSettingsFileName);
  assertRegularSettingsFile(destination, true);
  const previous = settings.providerImageCompressionThresholdMb === undefined ? await loadWorkspaceSettings(handle, workspaceId) : null;
  const next = previous?.providerImageCompressionThresholdMb !== undefined
    ? { ...settings, providerImageCompressionThresholdMb: previous.providerImageCompressionThresholdMb }
    : settings;
  const temporary = join(directory, `.${workspaceSettingsFileName}.tmp-${randomUUID()}`);
  try {
    await writeFile(temporary, `${JSON.stringify(structuredClone(next), null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    await rename(temporary, destination);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  return true;
};
