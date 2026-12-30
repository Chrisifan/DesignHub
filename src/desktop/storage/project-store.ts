import { createHash, randomUUID } from 'node:crypto';
import { constants, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

import Database from 'better-sqlite3';

import type { ProjectLibraryDescriptor, ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import type {
  CreateProjectContainerInput,
  CreateProjectContainerResult,
  DuplicateProjectInput,
  ImportProjectPackageInput,
  ImportProjectPackageResult,
  ActiveProject,
  ProjectStore,
  RestoreProjectResult,
  TrashedProject,
  TrashProjectInput,
  UpdateProjectMetadataInput,
} from '../../features/workspace/project-store';
import { createProjectMetadata, updateProjectMetadata, type ProjectCanvasLayout, type ProjectDesign, type ProjectMetadata, type ProjectMetadataInput } from '../../features/projects/metadata';
import { canPurge } from '../../features/workspace/trash-policy';
import { decodeProjectPackage } from '../../features/delivery/project-package';
import { isSafePackagePath } from '../../features/delivery/package-policy';
import { getWritableProjectLibraryLease, projectLibraryManifestName } from './project-library-store';

export const projectManifestName = 'designhub.project.json';
export const projectContentManifestName = 'content-manifest.json';
export const projectDatabaseName = 'project.sqlite';
export const workspaceProjectIndexName = 'project-index.sqlite';

const projectLibraryKind = 'designhub-project-library';
const projectKind = 'designhub-project';
const projectFormatVersion = 1;
const internalDirectoryName = '.designhub';
const trashMetadataName = '.designhub-trash.json';
const trashMetadataKind = 'designhub-trash-entry';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

type ProjectLibraryManifest = {
  kind: typeof projectLibraryKind;
  libraryId: string;
  formatVersion: number;
};

type ProjectManifest = {
  kind: typeof projectKind;
  projectId: string;
  operationId: string;
  name: string;
  formatVersion: number;
  createdAt: string;
  metadata?: ProjectMetadata;
  importedPackageId?: string;
};

type ProjectContentManifest = {
  formatVersion: number;
  projectId: string;
  assets: unknown[];
};

export type ExtractedProjectPackageInput = {
  libraryId: string;
  operationId: string;
  packageId: string;
  sourceProjectId: string;
  readOnly: boolean;
  entries: string[];
  directory: string;
  contentHashes: ReadonlyMap<string, string>;
};

type ProjectOperation = {
  projectId: string;
  directoryName: string;
  state: 'pending' | 'published';
};

type IndexedProject = {
  projectId: string;
  directoryName: string;
  displayName: string;
};

type TrashState = 'trashing' | 'trashed' | 'restoring';

type TrashEntry = {
  projectId: string;
  originalRelativePath: string;
  deletedAt: string;
  state: TrashState;
};

type TrashMetadata = Omit<TrashEntry, 'state'> & {
  kind: typeof trashMetadataKind;
  transition?: 'restoring';
  restoreRelativePath?: string;
};

type ProjectStoreOptions = {
  failAt?: ProjectStoreFault;
  getLiveReferenceCount?: (projectId: string) => number;
  onRestoreDestinationReserved?: (directory: string) => void;
  prepareProject?: (temporaryDirectory: string, projectId: string) => void;
};

export type ProjectStoreFault = 'database-write'
  | 'publish'
  | 'index-update'
  | 'trash-after-metadata'
  | 'trash-after-rename'
  | 'restore-after-reservation'
  | 'restore-after-copy'
  | 'restore-after-source-delete'
  | 'purge-after-delete'
  | 'import-file-copy';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const errorCode = (error: unknown): string | null => {
  if (!isRecord(error) || typeof error.code !== 'string') return null;
  return error.code;
};

const isIndexCorruption = (error: unknown): boolean => {
  const code = errorCode(error);
  return code === 'SQLITE_CORRUPT' || code === 'SQLITE_NOTADB';
};

const isInvalidProjectDatabaseError = (error: unknown): boolean => {
  const code = errorCode(error);
  return code === 'ENOENT' || code === 'SQLITE_CORRUPT' || code === 'SQLITE_NOTADB' || code === 'SQLITE_ERROR';
};

const isRegularLocalFile = (path: string): boolean => {
  try {
    const status = lstatSync(path);
    return status.isFile() && !status.isSymbolicLink() && realpathSync(path) === path;
  } catch {
    return false;
  }
};

const readJson = (path: string, errorMessage: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    throw new Error(errorMessage);
  }
};

const isProjectLibraryManifest = (value: unknown): value is ProjectLibraryManifest => isRecord(value)
  && value.kind === projectLibraryKind
  && typeof value.libraryId === 'string'
  && typeof value.formatVersion === 'number'
  && Number.isInteger(value.formatVersion)
  && value.formatVersion > 0;

const isProjectManifest = (value: unknown): value is ProjectManifest => isRecord(value)
  && value.kind === projectKind
  && typeof value.projectId === 'string'
  && uuidPattern.test(value.projectId)
  && typeof value.operationId === 'string'
  && value.operationId.length > 0
  && value.operationId.length <= 512
  && !/\u0000/u.test(value.operationId)
  && typeof value.name === 'string'
  && value.name.trim().length > 0
  && Number.isInteger(value.formatVersion)
  && value.formatVersion === projectFormatVersion
  && typeof value.createdAt === 'string'
  && !Number.isNaN(Date.parse(value.createdAt))
  && (value.metadata === undefined || isRecord(value.metadata))
  && (value.importedPackageId === undefined || (typeof value.importedPackageId === 'string' && value.importedPackageId.trim().length > 0 && value.importedPackageId.length <= 512 && !/\u0000/u.test(value.importedPackageId)));

const isProjectContentManifest = (value: unknown, projectId: string): value is ProjectContentManifest => isRecord(value)
  && value.formatVersion === projectFormatVersion
  && value.projectId === projectId
  && Array.isArray(value.assets);

const hasValidProjectDatabase = (projectDirectory: string, manifest: ProjectManifest): boolean => {
  const databasePath = join(projectDirectory, projectDatabaseName);
  if (!isRegularLocalFile(databasePath)) return false;
  let database: Database.Database | null = null;
  try {
    database = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 0 });
    if (database.pragma('user_version', { simple: true }) !== projectFormatVersion) return false;
    const metadata = database.prepare('SELECT project_id as projectId, display_name as displayName, format_version as formatVersion FROM project_metadata WHERE project_id = ?').get(manifest.projectId);
    return isRecord(metadata)
      && metadata.projectId === manifest.projectId
      && metadata.displayName === manifest.name
      && metadata.formatVersion === manifest.formatVersion;
  } catch (error) {
    if (isInvalidProjectDatabaseError(error)) return false;
    throw error;
  } finally {
    database?.close();
  }
};

const validateProjectName = (name: string): string => {
  const trimmedName = name.trim();
  if (!trimmedName || trimmedName === '.' || trimmedName === '..' || /[\\/\u0000-\u001F]/u.test(trimmedName)) {
    throw new Error('INVALID_PROJECT_NAME');
  }
  return trimmedName;
};

const validateOperationId = (operationId: string): void => {
  if (!operationId || operationId.length > 512 || /\u0000/u.test(operationId)) throw new Error('INVALID_OPERATION_ID');
};

const isProjectOperation = (value: unknown): value is ProjectOperation => isRecord(value)
  && typeof value.projectId === 'string'
  && uuidPattern.test(value.projectId)
  && value.directoryName === value.projectId
  && (value.state === 'pending' || value.state === 'published');

const validateProjectOperation = (value: unknown): ProjectOperation => {
  if (!isProjectOperation(value)) throw new Error('INVALID_PROJECT_INDEX');
  return value;
};

const getManagedRootDirectory = (workspaceDirectory: string, name: string): string => {
  const directory = join(workspaceDirectory, name);
  let status: ReturnType<typeof lstatSync>;
  try {
    status = lstatSync(directory);
  } catch {
    throw new Error('INVALID_WORKSPACE_PATH');
  }
  if (!status.isDirectory() || status.isSymbolicLink() || realpathSync(directory) !== directory) throw new Error('INVALID_WORKSPACE_PATH');
  return directory;
};

const validateWorkspace = (workspace: ProjectLibraryDescriptor, workspaceId: string, requireWritable = true): { directory: string; projectsDirectory: string; trashDirectory: string; indexDirectory: string } => {
  if (requireWritable && workspace.openMode !== 'writable') throw new Error('WORKSPACE_NOT_WRITABLE');
  if (workspace.libraryId !== workspaceId) throw new Error('WORKSPACE_IDENTITY_MISMATCH');

  const directory = realpathSync(workspace.directory);
  if (directory !== workspace.directory) throw new Error('INVALID_WORKSPACE_PATH');
  const manifest = readJson(join(directory, projectLibraryManifestName), 'INVALID_PROJECT_LIBRARY_MANIFEST');
  if (!isProjectLibraryManifest(manifest)) throw new Error('INVALID_PROJECT_LIBRARY_MANIFEST');
  if (manifest.libraryId !== workspace.libraryId) throw new Error('WORKSPACE_IDENTITY_MISMATCH');
  if (manifest.formatVersion !== workspace.formatVersion) throw new Error('WORKSPACE_FORMAT_CHANGED');

  const projectsDirectory = getManagedRootDirectory(directory, 'projects');
  const trashDirectory = getManagedRootDirectory(directory, 'trash');
  const indexDirectory = getManagedRootDirectory(directory, internalDirectoryName);
  return { directory, projectsDirectory, trashDirectory, indexDirectory };
};

const configureIndex = (database: Database.Database): void => {
  database.pragma('journal_mode = DELETE');
  database.exec(`
    CREATE TABLE IF NOT EXISTS project_operations (
      operation_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      directory_name TEXT NOT NULL UNIQUE,
      state TEXT NOT NULL CHECK (state IN ('pending', 'published'))
    );
    CREATE TABLE IF NOT EXISTS projects (
      project_id TEXT PRIMARY KEY,
      directory_name TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS trash_entries (
      project_id TEXT PRIMARY KEY,
      original_relative_path TEXT NOT NULL,
      deleted_at TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('trashing', 'trashed', 'restoring'))
    );
  `);
};

const readValidPublishedProject = (projectDirectory: string): ProjectManifest | null => {
  if (!isRegularLocalFile(join(projectDirectory, projectManifestName))
    || !isRegularLocalFile(join(projectDirectory, projectContentManifestName))
    || !isRegularLocalFile(join(projectDirectory, projectDatabaseName))) return null;
  let manifest: unknown;
  let contentManifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(join(projectDirectory, projectManifestName), 'utf8')) as unknown;
    contentManifest = JSON.parse(readFileSync(join(projectDirectory, projectContentManifestName), 'utf8')) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError || errorCode(error) === 'ENOENT') return null;
    throw error;
  }
  if (!isProjectManifest(manifest)
    || !isProjectContentManifest(contentManifest, manifest.projectId)
    || !hasValidProjectDatabase(projectDirectory, manifest)) return null;
  return manifest;
};

const isProjectDirectoryName = (directoryName: string, projectId: string): boolean => {
  if (directoryName === projectId) return true;
  const restoredPrefix = `${projectId}-restored-`;
  return directoryName.startsWith(restoredPrefix) && uuidPattern.test(directoryName.slice(restoredPrefix.length));
};

const getOriginalRelativePath = (directoryName: string, projectId: string): string => {
  if (!isProjectDirectoryName(directoryName, projectId)) throw new Error('INVALID_PROJECT_DIRECTORY');
  return `projects/${directoryName}`;
};

const getManagedProjectDirectory = (rootDirectory: string, directoryName: string): string => {
  const directory = join(rootDirectory, directoryName);
  let status: ReturnType<typeof lstatSync>;
  try {
    status = lstatSync(directory);
  } catch {
    throw new Error('UNMANAGED_PROJECT_DIRECTORY');
  }
  if (!status.isDirectory() || status.isSymbolicLink()) throw new Error('UNMANAGED_PROJECT_DIRECTORY');
  const canonicalDirectory = realpathSync(directory);
  if (canonicalDirectory !== directory || dirname(canonicalDirectory) !== rootDirectory) throw new Error('UNMANAGED_PROJECT_DIRECTORY');
  return canonicalDirectory;
};

const pathEntryExists = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false;
    throw error;
  }
};

const isOriginalRelativePath = (value: unknown, projectId: string): value is string => {
  if (typeof value !== 'string' || !value.startsWith('projects/')) return false;
  const directoryName = value.slice('projects/'.length);
  return isProjectDirectoryName(directoryName, projectId) && `projects/${directoryName}` === value;
};

const isTrashMetadata = (value: unknown): value is TrashMetadata => isRecord(value)
  && value.kind === trashMetadataKind
  && typeof value.projectId === 'string'
  && uuidPattern.test(value.projectId)
  && isOriginalRelativePath(value.originalRelativePath, value.projectId)
  && typeof value.deletedAt === 'string'
  && !Number.isNaN(Date.parse(value.deletedAt))
  && (value.transition === undefined || value.transition === 'restoring')
  && (value.restoreRelativePath === undefined || isOriginalRelativePath(value.restoreRelativePath, value.projectId));

const readTrashMetadata = (projectDirectory: string): TrashMetadata | null => {
  if (!isRegularLocalFile(join(projectDirectory, trashMetadataName))) return null;
  let metadata: unknown;
  try {
    metadata = JSON.parse(readFileSync(join(projectDirectory, trashMetadataName), 'utf8')) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError || errorCode(error) === 'ENOENT') return null;
    throw error;
  }
  return isTrashMetadata(metadata) ? metadata : null;
};

const scanPublishedProjects = (projectsDirectory: string, projectId?: string): Array<{ manifest: ProjectManifest; directoryName: string }> => readdirSync(projectsDirectory, { withFileTypes: true })
  .filter((entry) => !entry.name.startsWith('.'))
  .filter((entry) => {
    if (entry.isSymbolicLink()) throw new Error('UNMANAGED_PROJECT_DIRECTORY');
    return entry.isDirectory() && (projectId === undefined || isProjectDirectoryName(entry.name, projectId));
  })
  .flatMap((entry) => {
    const projectDirectory = getManagedProjectDirectory(projectsDirectory, entry.name);
    const manifest = readValidPublishedProject(projectDirectory);
    if (!manifest || !isProjectDirectoryName(entry.name, manifest.projectId)) return [];
    return [{ manifest, directoryName: entry.name }];
  });

const scanTrashedProjects = (trashDirectory: string): TrashMetadata[] => readdirSync(trashDirectory, { withFileTypes: true })
  .filter((entry) => uuidPattern.test(entry.name))
  .filter((entry) => {
    if (entry.isSymbolicLink()) throw new Error('UNMANAGED_PROJECT_DIRECTORY');
    return entry.isDirectory();
  })
  .flatMap((entry) => {
    const projectDirectory = getManagedProjectDirectory(trashDirectory, entry.name);
    const manifest = readValidPublishedProject(projectDirectory);
    if (!manifest) return [];
    const metadata = readTrashMetadata(projectDirectory);
    if (!metadata || manifest.projectId !== entry.name || metadata.projectId !== manifest.projectId) throw new Error('INVALID_TRASH_PROJECT_METADATA');
    return [metadata];
  });

const reconcileTrashedProjects = (database: Database.Database, metadata: TrashMetadata[]): Set<string> => {
  const insertTrash = database.prepare("INSERT INTO trash_entries (project_id, original_relative_path, deleted_at, state) VALUES (?, ?, ?, 'trashed') ON CONFLICT(project_id) DO UPDATE SET original_relative_path = excluded.original_relative_path, deleted_at = excluded.deleted_at, state = 'trashed'");
  const removeProject = database.prepare('DELETE FROM projects WHERE project_id = ?');
  const reconcile = database.transaction((metadata: TrashMetadata): void => {
    insertTrash.run(metadata.projectId, metadata.originalRelativePath, metadata.deletedAt);
    removeProject.run(metadata.projectId);
  });
  metadata.forEach((entry) => reconcile(entry));
  const present = new Set(metadata.map((entry) => entry.projectId));
  const clearMissing = database.prepare('DELETE FROM trash_entries WHERE project_id = ?');
  const stale = database.prepare('SELECT project_id as projectId FROM trash_entries').all() as Array<{ projectId: string }>;
  stale.filter((entry) => !present.has(entry.projectId)).forEach((entry) => clearMissing.run(entry.projectId));
  return present;
};

const reconcilePublishedProjects = (
  database: Database.Database,
  publishedProjects: Array<{ manifest: ProjectManifest; directoryName: string }>,
  trashedProjectIds: Set<string>,
): void => {
  const insertProject = database.prepare('INSERT OR IGNORE INTO projects (project_id, directory_name, display_name) VALUES (?, ?, ?)');
  const insertOperation = database.prepare("INSERT OR IGNORE INTO project_operations (operation_id, project_id, directory_name, state) VALUES (?, ?, ?, 'published')");
  const getOperation = database.prepare('SELECT project_id as projectId, directory_name as directoryName FROM project_operations WHERE operation_id = ?');
  const reconcile = database.transaction(({ manifest, directoryName }: { manifest: ProjectManifest; directoryName: string }): void => {
    insertProject.run(manifest.projectId, directoryName, manifest.name);
    insertOperation.run(manifest.operationId, manifest.projectId, manifest.projectId);
    const operation = getOperation.get(manifest.operationId) as Pick<ProjectOperation, 'projectId' | 'directoryName'> | undefined;
    if (!operation || operation.projectId !== manifest.projectId || operation.directoryName !== manifest.projectId) throw new Error('INDEX_MANIFEST_CONFLICT');
  });
  publishedProjects
    .filter(({ manifest }) => !trashedProjectIds.has(manifest.projectId))
    .forEach((project) => reconcile(project));
};

const reconcileIndex = (database: Database.Database, projectsDirectory: string, trashDirectory: string): void => {
  const publishedProjects = scanPublishedProjects(projectsDirectory);
  const trashedProjects = scanTrashedProjects(trashDirectory);
  const activeProjectIds = new Set<string>();
  publishedProjects.forEach(({ manifest }) => {
    if (activeProjectIds.has(manifest.projectId)) throw new Error('DUPLICATE_PROJECT_IDENTITY');
    activeProjectIds.add(manifest.projectId);
  });
  if (trashedProjects.some((entry) => activeProjectIds.has(entry.projectId))) throw new Error('DUPLICATE_PROJECT_IDENTITY');
  const trashedProjectIds = reconcileTrashedProjects(database, trashedProjects);
  reconcilePublishedProjects(database, publishedProjects, trashedProjectIds);
};

const rebuildCorruptIndex = (indexPath: string, projectsDirectory: string, trashDirectory: string): Database.Database => {
  const temporaryPath = `${indexPath}.rebuild-${randomUUID()}`;
  const corruptPath = `${indexPath}.corrupt-${randomUUID()}`;
  let temporaryDatabase: Database.Database | null = null;
  let movedCorruptIndex = false;
  let publishedReplacement = false;
  try {
    temporaryDatabase = new Database(temporaryPath);
    configureIndex(temporaryDatabase);
    reconcileIndex(temporaryDatabase, projectsDirectory, trashDirectory);
    temporaryDatabase.close();
    temporaryDatabase = null;
    if (existsSync(indexPath)) {
      renameSync(indexPath, corruptPath);
      movedCorruptIndex = true;
    }
    renameSync(temporaryPath, indexPath);
    publishedReplacement = true;
    return new Database(indexPath, { fileMustExist: true, timeout: 0 });
  } catch (error) {
    temporaryDatabase?.close();
    if (movedCorruptIndex) {
      if (publishedReplacement && existsSync(indexPath)) rmSync(indexPath, { force: true });
      if (!existsSync(indexPath)) renameSync(corruptPath, indexPath);
    }
    if (existsSync(temporaryPath)) rmSync(temporaryPath, { force: true });
    throw error;
  }
};

const openIndex = (indexDirectory: string, projectsDirectory: string, trashDirectory: string): Database.Database => {
  const indexPath = join(indexDirectory, workspaceProjectIndexName);
  let database: Database.Database | null = null;
  try {
    database = new Database(indexPath, { timeout: 0 });
    configureIndex(database);
    reconcileIndex(database, projectsDirectory, trashDirectory);
    return database;
  } catch (error) {
    database?.close();
    if (!isIndexCorruption(error)) throw error;
    return rebuildCorruptIndex(indexPath, projectsDirectory, trashDirectory);
  }
};

const reserveOperation = (database: Database.Database, operationId: string): ProjectOperation => {
  const getOperation = database.prepare('SELECT project_id as projectId, directory_name as directoryName, state FROM project_operations WHERE operation_id = ?');
  const insertOperation = database.prepare("INSERT INTO project_operations (operation_id, project_id, directory_name, state) VALUES (?, ?, ?, 'pending')");
  const reserve = database.transaction((): ProjectOperation => {
    const existing = getOperation.get(operationId);
    if (existing) return validateProjectOperation(existing);
    const projectId = randomUUID();
    insertOperation.run(operationId, projectId, projectId);
    return { projectId, directoryName: projectId, state: 'pending' };
  });
  return reserve();
};

const getPublishedProject = (database: Database.Database, projectsDirectory: string, operation: ProjectOperation, operationId: string): ProjectManifest | null => {
  const indexedProject = database.prepare('SELECT project_id as projectId, directory_name as directoryName, display_name as displayName FROM projects WHERE project_id = ?').get(operation.projectId);
  const directoryName = indexedProject === undefined
    ? operation.directoryName
    : (() => {
      if (!isRecord(indexedProject) || typeof indexedProject.projectId !== 'string' || typeof indexedProject.directoryName !== 'string' || typeof indexedProject.displayName !== 'string') {
        throw new Error('INVALID_PROJECT_INDEX');
      }
      if (indexedProject.projectId !== operation.projectId || !isProjectDirectoryName(indexedProject.directoryName, operation.projectId)) throw new Error('INVALID_PROJECT_INDEX');
      return indexedProject.directoryName;
    })();
  const candidateDirectory = join(projectsDirectory, directoryName);
  if (!pathEntryExists(candidateDirectory)) return null;
  const projectDirectory = getManagedProjectDirectory(projectsDirectory, directoryName);
  const manifest = readValidPublishedProject(projectDirectory);
  if (!manifest || manifest.projectId !== operation.projectId || manifest.operationId !== operationId) return null;
  return manifest;
};

const markPublished = (database: Database.Database, operationId: string, operation: ProjectOperation, manifest: ProjectManifest): void => {
  const updateOperation = database.prepare("UPDATE project_operations SET state = 'published' WHERE operation_id = ?");
  const insertProject = database.prepare('INSERT OR IGNORE INTO projects (project_id, directory_name, display_name) VALUES (?, ?, ?)');
  const publish = database.transaction((): void => {
    updateOperation.run(operationId);
    insertProject.run(operation.projectId, operation.directoryName, manifest.name);
  });
  publish();
};

const initializeProject = (
  temporaryDirectory: string,
  input: CreateProjectContainerInput,
  operation: ProjectOperation,
  name: string,
  failAt: ProjectStoreFault | undefined,
): void => {
  const createdAt = new Date().toISOString();
  const metadata = createProjectMetadata({
    projectId: operation.projectId,
    workspaceId: input.libraryId,
    name,
    automaticNamePending: input.automaticNamePending,
    generationRatio: input.generationRatio,
    brief: input.brief,
    activeDesignerVersionId: input.activeDesignerVersionId,
    contributorDesignerVersionIds: input.contributorDesignerVersionIds,
    designerSnapshot: input.designerSnapshot,
    coverAssetId: input.coverAssetId,
    designs: input.designs,
    canvasLayout: input.canvasLayout,
    createdAt,
    updatedAt: createdAt,
  });
  const databasePath = join(temporaryDirectory, projectDatabaseName);
  const projectDatabase = new Database(databasePath);
  try {
    const initializeMetadata = projectDatabase.transaction((): void => {
      projectDatabase.pragma(`user_version = ${projectFormatVersion}`);
      projectDatabase.exec('CREATE TABLE project_metadata (project_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, format_version INTEGER NOT NULL);');
      if (failAt === 'database-write') throw new Error('INJECTED_DATABASE_WRITE_FAILURE');
      projectDatabase.prepare('INSERT INTO project_metadata (project_id, display_name, format_version) VALUES (?, ?, ?)').run(operation.projectId, name, projectFormatVersion);
    });
    initializeMetadata();
  } finally {
    projectDatabase.close();
  }

  const projectManifest: ProjectManifest = {
    kind: projectKind,
    projectId: operation.projectId,
    operationId: input.operationId,
    name,
    formatVersion: projectFormatVersion,
    createdAt,
    ...(input.automaticNamePending || input.brief !== undefined || input.activeDesignerVersionId !== undefined || input.contributorDesignerVersionIds !== undefined || input.designerSnapshot !== undefined || input.coverAssetId !== undefined || input.designs !== undefined || input.canvasLayout !== undefined ? { metadata } : {}),
  };
  writeFileSync(join(temporaryDirectory, projectManifestName), `${JSON.stringify(projectManifest, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  writeFileSync(join(temporaryDirectory, projectContentManifestName), `${JSON.stringify({ formatVersion: projectFormatVersion, projectId: operation.projectId, assets: [] }, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
};

const createProject = (handle: ProjectLibraryHandle, options: ProjectStoreOptions, input: CreateProjectContainerInput): CreateProjectContainerResult => {
  const workspace = getWritableProjectLibraryLease(handle);
  if (!workspace) throw new Error('WORKSPACE_NOT_WRITABLE');
  const name = validateProjectName(input.name);
  validateOperationId(input.operationId);
  const paths = validateWorkspace(workspace, input.libraryId);
  const index = openIndex(paths.indexDirectory, paths.projectsDirectory, paths.trashDirectory);

  try {
    const operation = reserveOperation(index, input.operationId);
    const publishedProject = getPublishedProject(index, paths.projectsDirectory, operation, input.operationId);
    if (operation.state === 'published' && !publishedProject) throw new Error('PUBLISHED_PROJECT_MISSING');
    if (publishedProject) {
      markPublished(index, input.operationId, operation, publishedProject);
      return { projectId: operation.projectId };
    }

    const projectDirectory = join(paths.projectsDirectory, operation.directoryName);
    const temporaryDirectory = join(paths.projectsDirectory, `.${operation.directoryName}.creating-${randomUUID()}`);
    let ownsTemporaryDirectory = false;
    let published = false;
    try {
      if (existsSync(projectDirectory)) throw new Error('PROJECT_DIRECTORY_CONFLICT');
      mkdirSync(temporaryDirectory);
      ownsTemporaryDirectory = true;
      initializeProject(temporaryDirectory, input, operation, name, options.failAt);
      options.prepareProject?.(temporaryDirectory, operation.projectId);
      if (options.failAt === 'publish') throw new Error('INJECTED_PUBLISH_FAILURE');
      renameSync(temporaryDirectory, projectDirectory);
      ownsTemporaryDirectory = false;
      published = true;
      if (options.failAt === 'index-update') throw new Error('INJECTED_INDEX_UPDATE_FAILURE');
      const publishedManifest = getPublishedProject(index, paths.projectsDirectory, operation, input.operationId);
      if (!publishedManifest) throw new Error('PUBLISHED_PROJECT_MISSING');
      markPublished(index, input.operationId, operation, publishedManifest);
      return { projectId: operation.projectId };
    } catch (error) {
      if (!published && ownsTemporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
      throw error;
    }
  } finally {
    index.close();
  }
};

const validateProjectId = (projectId: string): void => {
  if (!uuidPattern.test(projectId)) throw new Error('INVALID_PROJECT_ID');
};

const getActiveProject = (database: Database.Database, projectsDirectory: string, projectId: string): IndexedProject & { directory: string; manifest: ProjectManifest } => {
  const value = database.prepare('SELECT project_id as projectId, directory_name as directoryName, display_name as displayName FROM projects WHERE project_id = ?').get(projectId);
  if (!isRecord(value) || value.projectId !== projectId || typeof value.directoryName !== 'string' || typeof value.displayName !== 'string') {
    throw new Error('PROJECT_NOT_FOUND');
  }
  if (!isProjectDirectoryName(value.directoryName, projectId)) throw new Error('INVALID_PROJECT_INDEX');
  const projectDirectory = getManagedProjectDirectory(projectsDirectory, value.directoryName);
  const manifest = readValidPublishedProject(projectDirectory);
  if (!manifest || manifest.projectId !== projectId) throw new Error('PROJECT_NOT_FOUND');
  return { projectId, directoryName: value.directoryName, displayName: value.displayName, directory: projectDirectory, manifest };
};

const getTrashedProject = (database: Database.Database, projectId: string): TrashEntry => {
  const value = database.prepare('SELECT project_id as projectId, original_relative_path as originalRelativePath, deleted_at as deletedAt, state FROM trash_entries WHERE project_id = ?').get(projectId);
  if (!isRecord(value)
    || value.projectId !== projectId
    || !isOriginalRelativePath(value.originalRelativePath, projectId)
    || typeof value.deletedAt !== 'string'
    || Number.isNaN(Date.parse(value.deletedAt))
    || (value.state !== 'trashing' && value.state !== 'trashed' && value.state !== 'restoring')) {
    throw new Error('TRASH_ENTRY_NOT_FOUND');
  }
  return { projectId, originalRelativePath: value.originalRelativePath, deletedAt: value.deletedAt, state: value.state };
};

const writeTrashMetadata = (projectDirectory: string, entry: TrashedProject): void => {
  const metadata: TrashMetadata = { kind: trashMetadataKind, ...entry };
  writeFileSync(join(projectDirectory, trashMetadataName), `${JSON.stringify(metadata, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
};

const removeTrashMetadata = (projectDirectory: string): void => {
  rmSync(join(projectDirectory, trashMetadataName), { force: true });
};

const listActiveProjects = (handle: ProjectLibraryHandle): ActiveProject[] => {
  const workspace = handle.library;
  const paths = validateWorkspace(workspace, workspace.libraryId, false);
  if (workspace.openMode !== 'writable') {
    return scanPublishedProjects(paths.projectsDirectory)
      .map(({ manifest }) => toActiveProject(manifest))
      .sort((left, right) => left.name.localeCompare(right.name) || left.projectId.localeCompare(right.projectId));
  }
  const index = openIndex(paths.indexDirectory, paths.projectsDirectory, paths.trashDirectory);
  try {
    return (index.prepare('SELECT project_id as projectId, directory_name as directoryName FROM projects ORDER BY display_name, project_id').all() as Array<{ projectId: string; directoryName: string }>)
      .map(({ projectId, directoryName }) => {
        const manifest = readValidPublishedProject(getManagedProjectDirectory(paths.projectsDirectory, directoryName));
        if (!manifest || manifest.projectId !== projectId) throw new Error('PROJECT_NOT_FOUND');
        return toActiveProject(manifest);
      });
  } finally {
    index.close();
  }
};

const toActiveProject = (manifest: ProjectManifest): ActiveProject => {
  if (!manifest.metadata) return { projectId: manifest.projectId, name: manifest.name };
  const metadata = manifest.metadata;
  return {
    projectId: manifest.projectId,
    name: metadata.name,
    ...(metadata.generationRatio === undefined ? {} : { generationRatio: metadata.generationRatio }),
    ...(metadata.brief === undefined ? {} : { brief: metadata.brief }),
    ...(metadata.activeDesignerVersionId === undefined ? {} : { activeDesignerVersionId: metadata.activeDesignerVersionId }),
    ...(metadata.contributorDesignerVersionIds === undefined ? {} : { contributorDesignerVersionIds: [...metadata.contributorDesignerVersionIds] }),
    ...(metadata.designerSnapshot === undefined ? {} : { designerSnapshot: structuredClone(metadata.designerSnapshot) }),
    ...(metadata.designs === undefined ? {} : { designs: structuredClone(metadata.designs) }),
    ...(metadata.canvasLayout === undefined ? {} : { canvasLayout: structuredClone(metadata.canvasLayout) }),
    ...(metadata.category === undefined ? {} : { category: metadata.category }),
    createdAt: metadata.createdAt,
    updatedAt: metadata.updatedAt,
  };
};

const readProjectMetadata = (manifest: ProjectManifest, workspaceId: string): ProjectMetadata => manifest.metadata
  ? createProjectMetadata(structuredClone(manifest.metadata) as ProjectMetadataInput)
  : createProjectMetadata({ projectId: manifest.projectId, workspaceId, name: manifest.name, createdAt: manifest.createdAt, updatedAt: manifest.createdAt });

const getProjectManifestForId = (handle: ProjectLibraryHandle, projectId: string): { manifest: ProjectManifest; directory: string } | null => {
  validateProjectId(projectId);
  const workspace = handle.library;
  const paths = validateWorkspace(workspace, workspace.libraryId, false);
  if (workspace.openMode !== 'writable') {
    const found = scanPublishedProjects(paths.projectsDirectory, projectId).find(({ manifest }) => manifest.projectId === projectId);
    return found ? { manifest: found.manifest, directory: getManagedProjectDirectory(paths.projectsDirectory, found.directoryName) } : null;
  }

  // A valid indexed project can serve reads without reconciling the entire library.
  const indexPath = join(paths.indexDirectory, workspaceProjectIndexName);
  if (isRegularLocalFile(indexPath) && !pathEntryExists(join(paths.trashDirectory, projectId))) {
    let index: Database.Database | undefined;
    try {
      index = new Database(indexPath, { readonly: true, fileMustExist: true, timeout: 0 });
      const { directory, manifest } = getActiveProject(index, paths.projectsDirectory, projectId);
      return { directory, manifest };
    } catch {
      // A stale or damaged index can be recovered by the regular reconciliation path.
    } finally {
      index?.close();
    }
  }

  const index = openIndex(paths.indexDirectory, paths.projectsDirectory, paths.trashDirectory);
  try {
    const { directory, manifest } = getActiveProject(index, paths.projectsDirectory, projectId);
    return { directory, manifest };
  } finally {
    index.close();
  }
};

export const resolveProjectDirectory = (handle: ProjectLibraryHandle, projectId: string): string | null => {
  const found = getProjectManifestForId(handle, projectId);
  return found?.directory ?? null;
};

const getProjectMetadata = (handle: ProjectLibraryHandle, projectId: string): ProjectMetadata | null => {
  const found = getProjectManifestForId(handle, projectId);
  return found ? readProjectMetadata(found.manifest, handle.library.libraryId) : null;
};

const updateProjectMetadataForHandle = (handle: ProjectLibraryHandle, input: UpdateProjectMetadataInput): ProjectMetadata => {
  const workspace = getWritableProjectLibraryLease(handle);
  if (!workspace) throw new Error('WORKSPACE_NOT_WRITABLE');
  if (workspace.libraryId !== input.libraryId) throw new Error('WORKSPACE_IDENTITY_MISMATCH');
  const paths = validateWorkspace(workspace, input.libraryId);
  const index = openIndex(paths.indexDirectory, paths.projectsDirectory, paths.trashDirectory);
  try {
    const project = getActiveProject(index, paths.projectsDirectory, input.projectId);
    const directory = getManagedProjectDirectory(paths.projectsDirectory, project.directoryName);
    const manifest = readValidPublishedProject(directory);
    if (!manifest) throw new Error('PROJECT_NOT_FOUND');
    const current = readProjectMetadata(manifest, workspace.libraryId);
    const next = updateProjectMetadata(current, input.patch);
    const nextManifest: ProjectManifest = { ...manifest, name: next.name, metadata: next };
    const temporary = join(directory, `.${projectManifestName}.tmp-${randomUUID()}`);
    try {
      writeFileSync(temporary, `${JSON.stringify(nextManifest, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
      renameSync(temporary, join(directory, projectManifestName));
    } catch (error) {
      if (pathEntryExists(temporary)) rmSync(temporary, { force: true });
      throw error;
    }
    const database = new Database(join(directory, projectDatabaseName), { timeout: 0 });
    try {
      database.prepare('UPDATE project_metadata SET display_name = ? WHERE project_id = ?').run(next.name, input.projectId);
    } finally {
      database.close();
    }
    index.prepare('UPDATE projects SET display_name = ? WHERE project_id = ?').run(next.name, input.projectId);
    return structuredClone(next);
  } finally {
    index.close();
  }
};

const addProjectDesignsForHandle = (handle: ProjectLibraryHandle, input: { libraryId: string; projectId: string; designs: ProjectDesign[]; canvasLayout?: ProjectCanvasLayout }): ProjectDesign[] => {
  if (handle.library.libraryId !== input.libraryId) throw new Error('WORKSPACE_IDENTITY_MISMATCH');
  const current = getProjectMetadata(handle, input.projectId);
  if (!current) throw new Error('PROJECT_NOT_FOUND');
  const existing = current.designs ?? [];
  const incoming = new Map(input.designs.map((design) => [design.id, design]));
  const merged = [...existing.map((design) => incoming.get(design.id) ?? design), ...input.designs.filter((design) => !existing.some((current) => current.id === design.id))];
  const next = updateProjectMetadataForHandle(handle, { libraryId: input.libraryId, projectId: input.projectId, patch: { designs: merged, ...(input.canvasLayout ? { canvasLayout: { ...input.canvasLayout, nodes: { ...current.canvasLayout?.nodes, ...input.canvasLayout.nodes } } } : {}) } });
  return structuredClone(next.designs ?? []);
};

const listProjectDesignsForHandle = (handle: ProjectLibraryHandle, input: { libraryId: string; projectId: string }): ProjectDesign[] => {
  if (handle.library.libraryId !== input.libraryId) throw new Error('WORKSPACE_IDENTITY_MISMATCH');
  const metadata = getProjectMetadata(handle, input.projectId);
  if (!metadata) throw new Error('PROJECT_NOT_FOUND');
  return structuredClone(metadata.designs ?? []);
};

const loadProjectCanvasLayoutForHandle = (handle: ProjectLibraryHandle, input: { libraryId: string; projectId: string }): ProjectCanvasLayout | null => {
  if (handle.library.libraryId !== input.libraryId) throw new Error('WORKSPACE_IDENTITY_MISMATCH');
  const metadata = getProjectMetadata(handle, input.projectId);
  if (!metadata) throw new Error('PROJECT_NOT_FOUND');
  return metadata.canvasLayout ? structuredClone(metadata.canvasLayout) : null;
};

const saveProjectCanvasLayoutForHandle = (handle: ProjectLibraryHandle, input: { libraryId: string; projectId: string; layout: ProjectCanvasLayout }): ProjectCanvasLayout => {
  const next = updateProjectMetadataForHandle(handle, {
    libraryId: input.libraryId,
    projectId: input.projectId,
    patch: { canvasLayout: input.layout },
  });
  if (!next.canvasLayout) throw new Error('INVALID_PROJECT_CANVAS_LAYOUT');
  return structuredClone(next.canvasLayout);
};

const duplicateProject = async (handle: ProjectLibraryHandle, input: DuplicateProjectInput): Promise<CreateProjectContainerResult> => {
  const workspace = getWritableProjectLibraryLease(handle);
  if (!workspace) throw new Error('WORKSPACE_NOT_WRITABLE');
  if (workspace.libraryId !== input.libraryId) throw new Error('WORKSPACE_IDENTITY_MISMATCH');
  const sourceMetadata = getProjectMetadata(handle, input.sourceProjectId);
  const sourceDirectory = resolveProjectDirectory(handle, input.sourceProjectId);
  if (!sourceMetadata || !sourceDirectory) throw new Error('PROJECT_NOT_FOUND');
  const created = await createProject(handle, {}, {
    libraryId: input.libraryId,
    operationId: input.operationId,
    name: input.name?.trim() || `${sourceMetadata.name} copy`,
    brief: sourceMetadata.brief,
    activeDesignerVersionId: sourceMetadata.activeDesignerVersionId,
    contributorDesignerVersionIds: sourceMetadata.contributorDesignerVersionIds,
    designerSnapshot: sourceMetadata.designerSnapshot,
    coverAssetId: sourceMetadata.coverAssetId,
    designs: sourceMetadata.designs?.map((design) => {
      const { projectId: _ignoredProjectId, ...copy } = design;
      void _ignoredProjectId;
      return copy;
    }),
    canvasLayout: sourceMetadata.canvasLayout,
  });
  const destinationDirectory = resolveProjectDirectory(handle, created.projectId);
  if (!destinationDirectory) throw new Error('PROJECT_NOT_FOUND');
  ['assets'].forEach((directoryName) => {
    const sourcePath = join(sourceDirectory, directoryName);
    if (existsSync(sourcePath)) cpSync(sourcePath, join(destinationDirectory, directoryName), { recursive: true, force: true });
  });
  const sourceContentPath = join(sourceDirectory, projectContentManifestName);
  if (existsSync(sourceContentPath)) {
    const content = JSON.parse(readFileSync(sourceContentPath, 'utf8')) as Record<string, unknown>;
    writeFileSync(join(destinationDirectory, projectContentManifestName), `${JSON.stringify({ ...content, projectId: created.projectId }, null, 2)}\n`, { encoding: 'utf8' });
  }
  return created;
};

const decodePackageJson = <T>(bytes: Uint8Array | undefined): T => {
  if (!bytes) throw new Error('INVALID_PACKAGE');
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    throw new Error('INVALID_PACKAGE');
  }
};

const validateImportedMetadata = (metadata: unknown, sourceProjectId: string): ProjectMetadata | undefined => {
  if (metadata === undefined) return undefined;
  if (!isRecord(metadata) || metadata.projectId !== sourceProjectId) throw new Error('INVALID_PACKAGE');
  try {
    return createProjectMetadata(metadata as unknown as ProjectMetadataInput);
  } catch {
    throw new Error('INVALID_PACKAGE');
  }
};

const importedProjectCreateInput = (
  input: Pick<CreateProjectContainerInput, 'libraryId' | 'operationId'>,
  sourceManifest: ProjectManifest,
  sourceContent: ProjectContentManifest,
): CreateProjectContainerInput => {
  const metadata = validateImportedMetadata(sourceManifest.metadata, sourceManifest.projectId);
  const managedAssetIds = new Set(sourceContent.assets.flatMap((asset) => isRecord(asset) && asset.managed === true && typeof asset.id === 'string' ? [asset.id] : []));
  if (metadata?.designs?.some((design) => !managedAssetIds.has(design.assetId))
    || (metadata?.coverAssetId !== undefined && !managedAssetIds.has(metadata.coverAssetId))) throw new Error('INVALID_PACKAGE');
  return {
    libraryId: input.libraryId,
    operationId: input.operationId,
    name: sourceManifest.name,
    generationRatio: metadata?.generationRatio,
    brief: metadata?.brief,
    activeDesignerVersionId: metadata?.activeDesignerVersionId,
    contributorDesignerVersionIds: metadata?.contributorDesignerVersionIds,
    designerSnapshot: metadata?.designerSnapshot,
    coverAssetId: metadata?.coverAssetId,
    designs: metadata?.designs?.map((design) => {
      const { projectId: _sourceProjectId, ...importedDesign } = design;
      void _sourceProjectId;
      return importedDesign;
    }),
    canvasLayout: metadata?.canvasLayout,
  };
};

const validateImportedContentClosure = (content: ProjectContentManifest, pack: Awaited<ReturnType<typeof decodeProjectPackage>>): void => {
  const seenHashes = new Set<string>();
  const allowedEntries = new Set([projectManifestName, projectContentManifestName, projectDatabaseName]);
  content.assets.forEach((asset) => {
    if (!isRecord(asset)) throw new Error('INVALID_PACKAGE');
    const managed = asset.managed === true;
    if (!managed) return;
    if (typeof asset.contentHash !== 'string' || !/^[0-9a-f]{64}$/iu.test(asset.contentHash)
      || asset.storagePath !== `assets/${asset.contentHash}`
      || seenHashes.has(asset.contentHash)
      || !pack.manifest.entries.includes(asset.storagePath)
      || !pack.files[asset.storagePath]) throw new Error('INVALID_PACKAGE');
    const bytes = pack.files[asset.storagePath];
    if (createHash('sha256').update(bytes).digest('hex') !== asset.contentHash) throw new Error('INVALID_PACKAGE');
    seenHashes.add(asset.contentHash);
    allowedEntries.add(asset.storagePath);
  });
  if (pack.manifest.entries.some((path) => !allowedEntries.has(path))) throw new Error('INVALID_PACKAGE');
};

const extractedPackageFile = (directory: string, path: string): string => {
  if (!isSafePackagePath(path)) throw new Error('INVALID_PACKAGE');
  const target = join(directory, path);
  const relativeTarget = relative(directory, target);
  if (!relativeTarget || relativeTarget === '..' || relativeTarget.startsWith(`..${sep}`) || relativeTarget.includes(`..${sep}`)) {
    throw new Error('INVALID_PACKAGE');
  }
  let status;
  let realDirectory: string;
  let realTarget: string;
  try {
    status = lstatSync(target);
    realDirectory = realpathSync(directory);
    realTarget = realpathSync(target);
  } catch {
    throw new Error('INVALID_PACKAGE');
  }
  const realRelative = relative(realDirectory, realTarget);
  if (!status.isFile() || status.isSymbolicLink() || !realRelative || realRelative === '..' || realRelative.startsWith(`..${sep}`)) throw new Error('INVALID_PACKAGE');
  return target;
};

const validateExtractedContentClosure = (
  content: ProjectContentManifest,
  input: ExtractedProjectPackageInput,
): void => {
  const seenHashes = new Set<string>();
  const allowedEntries = new Set([projectManifestName, projectContentManifestName, projectDatabaseName]);
  for (const asset of content.assets) {
    if (!isRecord(asset)) throw new Error('INVALID_PACKAGE');
    if (asset.managed !== true) continue;
    if (typeof asset.contentHash !== 'string' || !/^[0-9a-f]{64}$/iu.test(asset.contentHash)
      || asset.storagePath !== `assets/${asset.contentHash}`
      || seenHashes.has(asset.contentHash)
      || !input.entries.includes(asset.storagePath)) throw new Error('INVALID_PACKAGE');
    extractedPackageFile(input.directory, asset.storagePath);
    if (input.contentHashes.get(asset.storagePath) !== asset.contentHash) throw new Error('INVALID_PACKAGE');
    seenHashes.add(asset.contentHash);
    allowedEntries.add(asset.storagePath);
  }
  if (input.entries.some((path) => !allowedEntries.has(path))) throw new Error('INVALID_PACKAGE');
};

export const importProjectPackageToWorkspace = async (
  handle: ProjectLibraryHandle,
  input: ImportProjectPackageInput,
  options: ProjectStoreOptions = {},
): Promise<ImportProjectPackageResult> => {
  const workspace = getWritableProjectLibraryLease(handle);
  if (!workspace) throw new Error('WORKSPACE_NOT_WRITABLE');
  if (workspace.libraryId !== input.libraryId) throw new Error('WORKSPACE_IDENTITY_MISMATCH');
  validateOperationId(input.operationId);
  const paths = validateWorkspace(workspace, input.libraryId);
  const pack = await decodeProjectPackage(input.archive);
  if (pack.manifest.readOnly) throw new Error('READ_ONLY_PACKAGE');
  const sourceManifest = decodePackageJson<ProjectManifest>(pack.files[projectManifestName]);
  const sourceContent = decodePackageJson<ProjectContentManifest>(pack.files[projectContentManifestName]);
  if (!isProjectManifest(sourceManifest) || sourceManifest.projectId !== pack.manifest.projectId || !isProjectContentManifest(sourceContent, sourceManifest.projectId)) throw new Error('INVALID_PACKAGE');
  if (!pack.manifest.entries.includes(projectManifestName) || !pack.manifest.entries.includes(projectContentManifestName)) throw new Error('INVALID_PACKAGE');
  validateImportedContentClosure(sourceContent, pack);
  pack.manifest.entries.forEach((path) => {
    if (!isSafePackagePath(path) || path === projectManifestName || path === projectContentManifestName || path === projectDatabaseName) return;
    const bytes = pack.files[path];
    if (!bytes) throw new Error('INVALID_PACKAGE');
  });
  if (scanPublishedProjects(paths.projectsDirectory).some(({ manifest }) => manifest.importedPackageId === pack.manifest.packageId)) throw new Error('PACKAGE_ALREADY_IMPORTED');
  const createInput = importedProjectCreateInput(input, sourceManifest, sourceContent);
  const created = createProject(handle, {
    ...options,
    prepareProject: (temporaryDirectory, projectId) => {
      let copiedFiles = 0;
      pack.manifest.entries.forEach((path) => {
        if (!isSafePackagePath(path) || path === projectManifestName || path === projectContentManifestName || path === projectDatabaseName) return;
        const bytes = pack.files[path];
        if (!bytes) throw new Error('INVALID_PACKAGE');
        if (options.failAt === 'import-file-copy' && copiedFiles === 0) {
          copiedFiles += 1;
          throw new Error('INJECTED_IMPORT_FILE_COPY_FAILURE');
        }
        const target = join(temporaryDirectory, path);
        const relativeTarget = relative(temporaryDirectory, target);
        if (!relativeTarget || relativeTarget === '..' || relativeTarget.startsWith(`..${sep}`) || relativeTarget.includes(`..${sep}`)) throw new Error('INVALID_PACKAGE');
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, bytes, { flag: 'wx' });
        copiedFiles += 1;
      });
      const generatedManifestPath = join(temporaryDirectory, projectManifestName);
      const generatedManifest = readJson(generatedManifestPath, 'INVALID_PROJECT_MANIFEST') as ProjectManifest;
      writeFileSync(generatedManifestPath, `${JSON.stringify({ ...generatedManifest, importedPackageId: pack.manifest.packageId }, null, 2)}\n`, { encoding: 'utf8' });
      writeFileSync(join(temporaryDirectory, projectContentManifestName), `${JSON.stringify({ ...sourceContent, projectId }, null, 2)}\n`, { encoding: 'utf8' });
    },
  }, createInput);
  return created;
};

export const importExtractedProjectPackageToWorkspace = async (
  handle: ProjectLibraryHandle,
  input: ExtractedProjectPackageInput,
  options: ProjectStoreOptions = {},
): Promise<ImportProjectPackageResult> => {
  const workspace = getWritableProjectLibraryLease(handle);
  if (!workspace) throw new Error('WORKSPACE_NOT_WRITABLE');
  if (workspace.libraryId !== input.libraryId) throw new Error('WORKSPACE_IDENTITY_MISMATCH');
  validateOperationId(input.operationId);
  if (input.readOnly) throw new Error('READ_ONLY_PACKAGE');
  if (!input.packageId.trim() || !uuidPattern.test(input.sourceProjectId)
    || !input.entries.includes(projectManifestName)
    || !input.entries.includes(projectContentManifestName)
    || new Set(input.entries).size !== input.entries.length) throw new Error('INVALID_PACKAGE');
  const paths = validateWorkspace(workspace, input.libraryId);
  const sourceManifest = readJson(extractedPackageFile(input.directory, projectManifestName), 'INVALID_PACKAGE') as ProjectManifest;
  const sourceContent = readJson(extractedPackageFile(input.directory, projectContentManifestName), 'INVALID_PACKAGE') as ProjectContentManifest;
  if (!isProjectManifest(sourceManifest) || sourceManifest.projectId !== input.sourceProjectId || !isProjectContentManifest(sourceContent, sourceManifest.projectId)) {
    throw new Error('INVALID_PACKAGE');
  }
  for (const path of input.entries) extractedPackageFile(input.directory, path);
  validateExtractedContentClosure(sourceContent, input);
  if (scanPublishedProjects(paths.projectsDirectory).some(({ manifest }) => manifest.importedPackageId === input.packageId)) {
    throw new Error('PACKAGE_ALREADY_IMPORTED');
  }
  const createInput = importedProjectCreateInput(input, sourceManifest, sourceContent);
  return createProject(handle, {
    ...options,
    prepareProject: (temporaryDirectory, projectId) => {
      let copiedFiles = 0;
      input.entries.forEach((path) => {
        if (path === projectManifestName || path === projectContentManifestName || path === projectDatabaseName) return;
        if (options.failAt === 'import-file-copy' && copiedFiles === 0) {
          copiedFiles += 1;
          throw new Error('INJECTED_IMPORT_FILE_COPY_FAILURE');
        }
        const source = extractedPackageFile(input.directory, path);
        const target = join(temporaryDirectory, path);
        const relativeTarget = relative(temporaryDirectory, target);
        if (!relativeTarget || relativeTarget === '..' || relativeTarget.startsWith(`..${sep}`) || relativeTarget.includes(`..${sep}`)) throw new Error('INVALID_PACKAGE');
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(source, target, constants.COPYFILE_EXCL);
        copiedFiles += 1;
      });
      const generatedManifestPath = join(temporaryDirectory, projectManifestName);
      const generatedManifest = readJson(generatedManifestPath, 'INVALID_PROJECT_MANIFEST') as ProjectManifest;
      writeFileSync(generatedManifestPath, `${JSON.stringify({ ...generatedManifest, importedPackageId: input.packageId }, null, 2)}\n`, { encoding: 'utf8' });
      writeFileSync(join(temporaryDirectory, projectContentManifestName), `${JSON.stringify({ ...sourceContent, projectId }, null, 2)}\n`, { encoding: 'utf8' });
    },
  }, createInput);
};

const listTrashedProjects = (handle: ProjectLibraryHandle): TrashedProject[] => {
  const workspace = getWritableProjectLibraryLease(handle);
  if (!workspace) throw new Error('WORKSPACE_NOT_WRITABLE');
  const paths = validateWorkspace(workspace, workspace.libraryId);
  const index = openIndex(paths.indexDirectory, paths.projectsDirectory, paths.trashDirectory);
  try {
    return (index.prepare("SELECT project_id as projectId, original_relative_path as originalRelativePath, deleted_at as deletedAt FROM trash_entries WHERE state = 'trashed' ORDER BY deleted_at, project_id").all() as TrashedProject[]);
  } finally {
    index.close();
  }
};

const moveProjectToTrash = (handle: ProjectLibraryHandle, options: ProjectStoreOptions, input: TrashProjectInput): TrashedProject => {
  const workspace = getWritableProjectLibraryLease(handle);
  if (!workspace) throw new Error('WORKSPACE_NOT_WRITABLE');
  validateProjectId(input.projectId);
  const paths = validateWorkspace(workspace, input.libraryId);
  const index = openIndex(paths.indexDirectory, paths.projectsDirectory, paths.trashDirectory);
  try {
    const activeProject = getActiveProject(index, paths.projectsDirectory, input.projectId);
    const projectDirectory = getManagedProjectDirectory(paths.projectsDirectory, activeProject.directoryName);
    const trashDirectory = join(paths.trashDirectory, input.projectId);
    if (pathEntryExists(trashDirectory)) throw new Error('TRASH_DIRECTORY_CONFLICT');
    removeTrashMetadata(projectDirectory);
    const entry: TrashedProject = {
      projectId: input.projectId,
      originalRelativePath: getOriginalRelativePath(activeProject.directoryName, input.projectId),
      deletedAt: new Date().toISOString(),
    };
    index.prepare("INSERT INTO trash_entries (project_id, original_relative_path, deleted_at, state) VALUES (?, ?, ?, 'trashing')").run(entry.projectId, entry.originalRelativePath, entry.deletedAt);
    try {
      writeTrashMetadata(projectDirectory, entry);
      if (options.failAt === 'trash-after-metadata') throw new Error('INJECTED_TRASH_AFTER_METADATA');
      renameSync(projectDirectory, trashDirectory);
      if (options.failAt === 'trash-after-rename') throw new Error('INJECTED_TRASH_AFTER_RENAME');
      const markTrashed = index.transaction((): void => {
        index.prepare("UPDATE trash_entries SET state = 'trashed' WHERE project_id = ?").run(entry.projectId);
        index.prepare('DELETE FROM projects WHERE project_id = ?').run(entry.projectId);
      });
      markTrashed();
      return entry;
    } catch (error) {
      if (pathEntryExists(projectDirectory) && options.failAt !== 'trash-after-metadata') {
        removeTrashMetadata(projectDirectory);
        index.prepare('DELETE FROM trash_entries WHERE project_id = ?').run(entry.projectId);
      }
      throw error;
    }
  } finally {
    index.close();
  }
};

const restoreProjectFromTrash = (handle: ProjectLibraryHandle, options: ProjectStoreOptions, input: TrashProjectInput): RestoreProjectResult => {
  const workspace = getWritableProjectLibraryLease(handle);
  if (!workspace) throw new Error('WORKSPACE_NOT_WRITABLE');
  validateProjectId(input.projectId);
  const paths = validateWorkspace(workspace, input.libraryId);
  const index = openIndex(paths.indexDirectory, paths.projectsDirectory, paths.trashDirectory);
  try {
    const entry = getTrashedProject(index, input.projectId);
    if (entry.state !== 'trashed') throw new Error('TRASH_ENTRY_NOT_READY');
    const trashProjectDirectory = getManagedProjectDirectory(paths.trashDirectory, entry.projectId);
    const manifest = readValidPublishedProject(trashProjectDirectory);
    const metadata = readTrashMetadata(trashProjectDirectory);
    if (!manifest || !metadata || manifest.projectId !== entry.projectId || metadata.projectId !== entry.projectId) throw new Error('TRASH_ENTRY_NOT_FOUND');
    const originalDirectoryName = entry.originalRelativePath.slice('projects/'.length);
    index.prepare("UPDATE trash_entries SET state = 'restoring' WHERE project_id = ?").run(entry.projectId);
    let restoredDirectoryName = originalDirectoryName;
    let restoredDirectory = join(paths.projectsDirectory, restoredDirectoryName);
    while (true) {
      try {
        mkdirSync(restoredDirectory);
        break;
      } catch (error) {
        if (errorCode(error) !== 'EEXIST') throw error;
        restoredDirectoryName = `${entry.projectId}-restored-${randomUUID()}`;
        restoredDirectory = join(paths.projectsDirectory, restoredDirectoryName);
      }
    }
    try {
      options.onRestoreDestinationReserved?.(restoredDirectory);
      if (options.failAt === 'restore-after-reservation') throw new Error('INJECTED_RESTORE_AFTER_RESERVATION');
      const copyDestinationDirectory = getManagedProjectDirectory(paths.projectsDirectory, restoredDirectoryName);
      cpSync(trashProjectDirectory, copyDestinationDirectory, { recursive: true, force: false, errorOnExist: true });
      if (options.failAt === 'restore-after-copy') throw new Error('INJECTED_RESTORE_AFTER_COPY');
      removeTrashMetadata(getManagedProjectDirectory(paths.projectsDirectory, restoredDirectoryName));
      const sourceDirectory = getManagedProjectDirectory(paths.trashDirectory, entry.projectId);
      getManagedProjectDirectory(paths.projectsDirectory, restoredDirectoryName);
      rmSync(sourceDirectory, { recursive: true, force: false });
      if (options.failAt === 'restore-after-source-delete') throw new Error('INJECTED_RESTORE_AFTER_SOURCE_DELETE');
      const markRestored = index.transaction((): void => {
        index.prepare('DELETE FROM trash_entries WHERE project_id = ?').run(entry.projectId);
        index.prepare('INSERT INTO projects (project_id, directory_name, display_name) VALUES (?, ?, ?)').run(entry.projectId, restoredDirectoryName, manifest.name);
      });
      markRestored();
      return { projectId: entry.projectId, restoredRelativePath: `projects/${restoredDirectoryName}` };
    } catch (error) {
      if (pathEntryExists(trashProjectDirectory)) {
        index.prepare("UPDATE trash_entries SET state = 'trashed' WHERE project_id = ?").run(entry.projectId);
      }
      throw error;
    }
  } finally {
    index.close();
  }
};

const purgeProjectFromTrash = (handle: ProjectLibraryHandle, options: ProjectStoreOptions, input: TrashProjectInput): void => {
  const workspace = getWritableProjectLibraryLease(handle);
  if (!workspace) throw new Error('WORKSPACE_NOT_WRITABLE');
  validateProjectId(input.projectId);
  if (!options.getLiveReferenceCount) throw new Error('LIVE_REFERENCE_PROVIDER_UNAVAILABLE');
  const paths = validateWorkspace(workspace, input.libraryId);
  const index = openIndex(paths.indexDirectory, paths.projectsDirectory, paths.trashDirectory);
  try {
    const entry = getTrashedProject(index, input.projectId);
    if (entry.state !== 'trashed') throw new Error('TRASH_ENTRY_NOT_READY');
    const liveReferences = options.getLiveReferenceCount(entry.projectId);
    if (!Number.isInteger(liveReferences) || liveReferences < 0) throw new Error('INVALID_LIVE_REFERENCE_COUNT');
    if (!canPurge(liveReferences)) throw new Error('PROJECT_HAS_LIVE_REFERENCES');
    const trashProjectDirectory = getManagedProjectDirectory(paths.trashDirectory, entry.projectId);
    const manifest = readValidPublishedProject(trashProjectDirectory);
    const metadata = readTrashMetadata(trashProjectDirectory);
    if (!manifest || !metadata || manifest.projectId !== entry.projectId || metadata.projectId !== entry.projectId) throw new Error('TRASH_ENTRY_NOT_FOUND');
    rmSync(trashProjectDirectory, { recursive: true, force: false });
    if (options.failAt === 'purge-after-delete') throw new Error('INJECTED_PURGE_AFTER_DELETE');
    index.prepare('DELETE FROM trash_entries WHERE project_id = ?').run(entry.projectId);
  } finally {
    index.close();
  }
};

export const createProjectStore = (handle: ProjectLibraryHandle, options: ProjectStoreOptions = {}): ProjectStore => ({
  createProjectContainer: async (input): Promise<CreateProjectContainerResult> => createProject(handle, options, input),
  duplicateProject: async (input): Promise<CreateProjectContainerResult> => duplicateProject(handle, input),
  importProjectPackage: async (input): Promise<ImportProjectPackageResult> => importProjectPackageToWorkspace(handle, input, options),
  listActiveProjects: async (): Promise<ActiveProject[]> => listActiveProjects(handle),
  getProjectMetadata: async (projectId): Promise<ProjectMetadata | null> => getProjectMetadata(handle, projectId),
  updateProjectMetadata: async (input): Promise<ProjectMetadata> => updateProjectMetadataForHandle(handle, input),
  addProjectDesigns: async (input) => addProjectDesignsForHandle(handle, input),
  listProjectDesigns: async (input) => listProjectDesignsForHandle(handle, input),
  loadProjectCanvasLayout: async (input) => loadProjectCanvasLayoutForHandle(handle, input),
  saveProjectCanvasLayout: async (input) => saveProjectCanvasLayoutForHandle(handle, input),
  moveProjectToTrash: async (input): Promise<TrashedProject> => moveProjectToTrash(handle, options, input),
  listTrashedProjects: async (): Promise<TrashedProject[]> => listTrashedProjects(handle),
  restoreProjectFromTrash: async (input): Promise<RestoreProjectResult> => restoreProjectFromTrash(handle, options, input),
  purgeProjectFromTrash: async (input): Promise<void> => purgeProjectFromTrash(handle, options, input),
});

/** Independent read-only checks: never opens the writable reconciliation path. */
export const inspectProjectStorage = (handle: ProjectLibraryHandle): {
  findings: import('../../features/health/model').HealthFinding[];
  projects: Array<{ manifest: ProjectManifest; directory: string }>;
} => {
  const findings: import('../../features/health/model').HealthFinding[] = [];
  const projects: Array<{ manifest: ProjectManifest; directory: string }> = [];
  const add = (code: string, status: 'ok' | 'error' | 'warning', subject?: string, repair?: import('../../features/health/model').HealthFinding['repair']) => {
    findings.push({ id: `projects:${code}:${subject ?? ''}`, group: 'projects', code, status, ...(subject ? { subject } : {}), ...(repair ? { repair } : {}) });
  };
  let paths: ReturnType<typeof validateWorkspace>;
  try { paths = validateWorkspace(handle.library, handle.library.libraryId, false); }
  catch { add('PROJECT_LIBRARY_STRUCTURE_INVALID', 'error'); return { findings, projects }; }
  const identities = new Set<string>();
  const seenOperations = new Set<string>();
  const active = new Map<string, string>();
  const publishedOperations: Array<{ id: string; projectId: string }> = [];
  const trashed: TrashMetadata[] = [];
  for (const root of [paths.projectsDirectory, paths.trashDirectory]) {
    let entries: string[];
    try { entries = readdirSync(root); } catch { add('PROJECT_DIRECTORY_UNREADABLE', 'error'); continue; }
    for (const name of entries) {
      if (name.startsWith('.') || root === paths.trashDirectory && !uuidPattern.test(name)) continue;
      const subject = uuidPattern.test(name) || /^[0-9a-f-]+-restored-[0-9a-f-]+$/iu.test(name) ? name : undefined;
      try {
        const directory = getManagedProjectDirectory(root, name);
        const manifest = readValidPublishedProject(directory);
        if (!manifest) { add('PROJECT_CONTAINER_INVALID', 'error', subject); continue; }
        if (!isProjectDirectoryName(name, manifest.projectId)) { add('PROJECT_DIRECTORY_IDENTITY_INVALID', 'error', subject); continue; }
        if (identities.has(manifest.projectId)) add('DUPLICATE_PROJECT_IDENTITY', 'error', manifest.projectId);
        identities.add(manifest.projectId);
        if (root === paths.trashDirectory) {
          const metadata = readTrashMetadata(directory);
          if (!metadata || metadata.projectId !== manifest.projectId) add('INVALID_TRASH_PROJECT_METADATA', 'error', name, 'isolate-trash');
          else trashed.push(metadata);
        } else {
          if (seenOperations.has(manifest.operationId)) add('INDEX_MANIFEST_CONFLICT', 'error', manifest.projectId);
          seenOperations.add(manifest.operationId);
          active.set(manifest.projectId, name);
          publishedOperations.push({ id: manifest.operationId, projectId: manifest.projectId });
          // Validate embedded metadata using the same contract as project opening.
          readProjectMetadata(manifest, handle.library.libraryId);
          projects.push({ manifest, directory });
        }
      } catch (error) {
        const code = errorCode(error);
        add(code?.startsWith('SQLITE_BUSY') ? 'PROJECT_DATABASE_LOCKED' : 'PROJECT_CONTAINER_UNREADABLE', 'error', subject);
      }
    }
  }
  const indexPath = join(paths.indexDirectory, workspaceProjectIndexName);
  let database: Database.Database | undefined;
  try {
    if (!existsSync(indexPath)) add('PROJECT_INDEX_MISSING', 'warning', undefined, 'rebuild-index');
    else {
      if (!isRegularLocalFile(indexPath)) throw new Error('UNSAFE_INDEX_PATH');
      database = new Database(indexPath, { readonly: true, fileMustExist: true, timeout: 0 });
      if (database.pragma('quick_check', { simple: true }) !== 'ok') throw Object.assign(new Error('corrupt'), { code: 'SQLITE_CORRUPT' });
      const rows = database.prepare('SELECT project_id as id, directory_name as directory FROM projects').all() as Array<{ id: string; directory: string }>;
      const operations = database.prepare('SELECT operation_id as id, project_id as projectId, directory_name as directory, state FROM project_operations').all() as Array<{ id: string; projectId: string; directory: string; state: string }>;
      const indexedTrash = database.prepare('SELECT project_id as id, original_relative_path as original, deleted_at as deleted, state FROM trash_entries').all() as Array<{ id: string; original: string; deleted: string; state: string }>;
      const operationMismatch = publishedOperations.some((project) => !operations.some((operation) => operation.id === project.id && operation.projectId === project.projectId && operation.directory === project.projectId && operation.state === 'published'));
      const trashMismatch = indexedTrash.length !== trashed.length || trashed.some((entry) => !indexedTrash.some((row) => row.id === entry.projectId && row.original === entry.originalRelativePath && row.deleted === entry.deletedAt && row.state === 'trashed'));
      const mismatch = rows.length !== active.size || rows.some((row) => active.get(row.id) !== row.directory) || operationMismatch || trashMismatch;
      add(mismatch ? 'PROJECT_INDEX_STALE' : 'PROJECT_INDEX_OK', mismatch ? 'warning' : 'ok', undefined, mismatch ? 'rebuild-index' : undefined);
    }
  } catch (error) {
    if (isIndexCorruption(error) || errorCode(error) === 'SQLITE_ERROR') add('PROJECT_INDEX_CORRUPT', 'error', undefined, 'rebuild-index');
    else add('PROJECT_INDEX_UNAVAILABLE', 'error');
  } finally { database?.close(); }
  if (!findings.some((finding) => finding.status === 'error' && finding.code !== 'PROJECT_INDEX_CORRUPT')) add('PROJECT_CONTAINERS_OK', 'ok');
  // Never rebuild from an incomplete or ambiguous source catalog.
  if (findings.some((finding) => finding.status === 'error' && !['PROJECT_INDEX_CORRUPT', 'INVALID_TRASH_PROJECT_METADATA'].includes(finding.code))) {
    for (const finding of findings) if (finding.repair === 'rebuild-index') delete finding.repair;
  }
  return { findings, projects };
};

/** Stage and validate the replacement before publishing; preserve original bytes. */
export const rebuildProjectIndex = (handle: ProjectLibraryHandle): string | null => {
  const library = getWritableProjectLibraryLease(handle);
  if (!library) throw new Error('WORKSPACE_NOT_WRITABLE');
  const paths = validateWorkspace(library, library.libraryId);
  const check = inspectProjectStorage(handle);
  if (check.findings.some((finding) => finding.status === 'error' && finding.code !== 'PROJECT_INDEX_CORRUPT')) throw new Error('PROJECT_REPAIR_SOURCE_INVALID');
  const indexPath = join(paths.indexDirectory, workspaceProjectIndexName);
  const staged = `${indexPath}.repair-${randomUUID()}`;
  const backup = `${indexPath}.backup-${randomUUID()}`;
  let database: Database.Database | undefined;
  let moved = false;
  try {
    database = new Database(staged);
    configureIndex(database);
    reconcileIndex(database, paths.projectsDirectory, paths.trashDirectory);
    database.close(); database = undefined;
    if (existsSync(indexPath)) {
      if (!isRegularLocalFile(indexPath)) throw new Error('INVALID_PROJECT_INDEX');
      // Acquire an exclusive read-write lock before moving an existing valid DB.
      let lock: Database.Database | undefined;
      try {
        lock = new Database(indexPath, { fileMustExist: true, timeout: 0 });
        lock.exec('BEGIN EXCLUSIVE');
        lock.exec('ROLLBACK');
      } catch (error) { if (!isIndexCorruption(error)) throw error; }
      finally { lock?.close(); }
      renameSync(indexPath, backup); moved = true;
    }
    renameSync(staged, indexPath);
    return moved ? backup : null;
  } catch (error) {
    database?.close();
    if (moved && !existsSync(indexPath)) renameSync(backup, indexPath);
    throw error;
  } finally { if (existsSync(staged)) rmSync(staged); }
};
