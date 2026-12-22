import { recordToolOperation } from './services/tool-activity';
import { createFeishuLocalAgent } from './services/feishu-local-agent';
import { registerFeishuHandlers } from './ipc/register-feishu';
import { feishuChannels } from './ipc/feishu-channels';
import { listToolActivities } from './storage/tool-activity-store';
import { copyFileToClipboard } from './services/file-clipboard';
import { createAgentDiagnosticWriter, currentTraceContext, withTraceContext } from './agent-diagnostics';
import { createHealthMaintenanceGate } from './services/health-maintenance';
import { createEnvironmentHealthService } from './services/environment-health';
import { inspectHealthDependencies } from './services/health-dependencies';
import { registerEnvironmentHealthHandlers } from './ipc/environment-health';
import { createFeishuMessageRouter } from './services/feishu-message-router';
import { publishProjectChanged } from './ipc/project-events';
import { publishAgentRunChanged } from './ipc/agent-run-events';
import { app, BrowserWindow, ClipboardItem, clipboard, dialog, ipcMain, nativeImage, net, protocol, safeStorage, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createUpdateWorkGate } from './updates/work-gate';
import { initializeAppUpdates } from './updates/lifecycle';
import { handleSquirrelStartup } from './updates/squirrel-startup';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { access, appendFile, lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createContentSecurityPolicy } from './csp';
import { createDesignerArtworkProtocolHandler, designerArtworkScheme } from './artwork-protocol';
import { registerCredentialHandlers } from './ipc/register-credentials';
import { focusExistingWindow, recreateWindowOnActivate } from './lifecycle';
import { createProjectStore, resolveProjectDirectory } from './storage/project-store';
import type { ProjectLibraryHandle } from '../features/project-library/open-project-library';
import { registerProjectHandlers } from './ipc/register-projects';
import { registerContentHandlers } from './ipc/register-content-handlers';
import { createAssetStore } from './storage/asset-store';
import { loadDesignerState, readDesignerArtwork, saveDesignerState } from './storage/designer-store';
import { runStorageSmoke } from './storage/storage-smoke';
import { createWindowOptions } from './window-options';
import { createCredentialBoundary, createUnavailableCredentialStore, type SystemCredentialStore, type CredentialBoundary } from './security/credentials';
import { createKeyringCredentialStore, migrateLegacyCredentials, migrateLegacyProviderCredential } from './security/keyring-credentials';
import { createEncryptedFileCredentialStore, migrateCredentialAccounts } from './security/durable-credentials';
import { registerTaskHandlers } from './ipc/register-task-handlers';
import { loadTaskState } from './storage/task-store';
import { inspectTaskHealth } from '../features/tasks/health';
import { type AgentTaskService } from '../features/agent/task-service';
import { generatedImageBytes, type GeneratedImageDownloadDiagnostic } from './generated-image-bytes';
import { diagnosticError } from '../features/agent/diagnostics';
import { appendImageResponseLog } from './image-generation-log';
import { appendProviderRequestLog } from './provider-request-log';
import { bindAgentTaskService } from './ipc/agent';
import { registerAgentHandlers } from './ipc/register-agent';
import { createPortfolioSourceInspector } from './portfolio-source-inspector';
import { registerPortfolioHandlers } from './ipc/register-portfolio';
import { registerExportHandlers } from './ipc/register-export';
import { exportSceneToFile } from './export-scene';
import { createPsdExportService } from './services/psd-export-service';
import { encodePsdInWorker } from './services/psd-worker-client';
import { createProviderAdapterResolver } from './provider-adapter-resolver';
import { registerSupportHandlers } from './ipc/register-support-handlers';
import { createWorkspaceBackupStore } from './storage/backup-store';
import { loadProviderImageCompressionThresholdMb, loadWorkspaceSettings, saveWorkspaceSettings } from './storage/settings-store';
import { registerSearchHandlers } from './ipc/register-search';
import { createSearchIndexStore } from './storage/search-index-store';
import { registerProjectPackageHandlers } from './ipc/register-project-package';
import { appendWorkspaceExportHistory, loadWorkspaceExportHistory } from './storage/export-history-store';
import { loadProviderConfigs, updateProviderConfigs } from './security/provider-config';
import { loadProviderConnectionStatuses, saveProviderConnectionStatuses } from './security/provider-status';
import { registerSettingsProviderHandlers } from './ipc/register-settings-provider';
import { createProjectLibraryLifecycleHandlers } from './ipc/project-library';
import { registerProjectLibraryHandlers } from './ipc/register-project-library';
import { createProjectLibrarySettingsStore } from './storage/project-library-settings-store';
import { initializeProjectLibrary, openProjectLibrary } from './storage/project-library-store';
import { createProfileStore } from './storage/profile-store';
import { normalizeProfileAvatar } from './profile-avatar';
import { registerProfileHandlers } from './ipc/register-profile';
import { createImageToolIpcHandlers } from './ipc/image-tools';
import { registerImageToolIpcHandlers } from './ipc/register-image-tools';
import { createAgentTaskServiceForLibrary } from './services/task-service-factory';
import { createImageToolService } from './services/image-tool-service';
import { createProjectPackageService } from './services/project-package-service';
import { importProjectPackageArchive } from './storage/project-package-import';
import { providerConnectionIds, providerCredentialAccount, providerProfiles } from '../features/providers/config';
import { createDesignAgentService } from './services/design-agent-service';
import { discoverProviderModelCatalog } from './services/provider-model-catalog';
import { createProviderModelContextCache } from './services/provider-model-context-cache';
import { resolveAgentContext } from '../features/agent/context-policy';
import type { AgentSettings } from '../platform/agent-contracts';
import { probeProviderNativeSearch, searchProviderWeb } from './services/provider-web-search';
import { createAgentSettingsStore } from './storage/agent-settings';
import { createAgentCheckpointStore } from './storage/agent-checkpoints';
import { createAgentExportService } from './services/agent-export';
import { recognizeAgentText } from './services/agent-ocr';
import { registerDesignAgentHandlers } from './ipc/register-design-agent';
import { registerExportPreferences } from './ipc/register-export-preferences';
import { createExportDirectoryStore } from './storage/export-directory';
import { createAgentRunStore } from './storage/agent-runs';

protocol.registerSchemesAsPrivileged([
  {
    scheme: designerArtworkScheme,
    privileges: { secure: true, standard: true },
  },
]);

const testUserDataDirectory = process.env.DESIGNHUB_TEST_USER_DATA;
declare const DESIGNHUB_UPDATE_CHANNEL: string | undefined;
const packagedTestBuild = app.isPackaged && typeof DESIGNHUB_UPDATE_CHANNEL !== 'undefined' && DESIGNHUB_UPDATE_CHANNEL === 'test';
// Keep existing profiles, encrypted credentials and Chromium preferences across the rebrand.
const userDataDirectory = testUserDataDirectory ?? join(app.getPath('appData'), packagedTestBuild ? 'DesignHubTest' : 'designhub');
mkdirSync(userDataDirectory, { recursive: true });
app.setPath('userData', userDataDirectory);
app.setName('Formelier');
// Match the AppUserModelID assigned to Squirrel's Formelier.exe shortcuts.
if (process.platform === 'win32') app.setAppUserModelId('com.squirrel.formelier.Formelier');
const squirrelStartup = handleSquirrelStartup(process.platform, process.argv, process.execPath, (path, args) => {
  const child = spawn(path, args, { detached: true, stdio: 'ignore' });
  child.on('error', () => app.quit());
  child.on('exit', () => app.quit());
  child.unref();
});
if (squirrelStartup) {
  const timer = setTimeout(() => app.quit(), 5000);
  timer.unref();
}
const ownsSingleInstanceLock = !squirrelStartup && app.requestSingleInstanceLock();
const updateWorkGate = createUpdateWorkGate();
const healthMaintenance = createHealthMaintenanceGate();
const guardedIpc = {
  handle: (channel: string, listener: (...args: unknown[]) => unknown) => ipcMain.handle(channel, (event, ...args) => {
    return updateWorkGate.run(channel, () => healthMaintenance.run(channel, () => listener(event, ...args)), args[0]);
  }),
};

let activeWindow: BrowserWindow | null = null;
let activeTrustedUrl: string | null = null;
let activeProjectLibraryHandle: ProjectLibraryHandle | null = null;
let taskServicePromise: Promise<AgentTaskService> | null = null;
const createdTaskServices = new Set<AgentTaskService>();
type DesignAgentService = Awaited<ReturnType<typeof createDesignAgentService>>;
let designAgentPromise: Promise<DesignAgentService> | null = null;
let agentExportService: ReturnType<typeof createAgentExportService> | null = null;
const createdDesignAgents = new Set<DesignAgentService>();
let feishuLocalAgent: ReturnType<typeof createFeishuLocalAgent> | null = null;
let credentialStore: SystemCredentialStore = createUnavailableCredentialStore();
let credentialBoundary: CredentialBoundary = createCredentialBoundary(credentialStore);
const portfolioSourceInspector = createPortfolioSourceInspector();

const providerConfigPath = (): string => join(app.getPath('userData'), 'provider-connections.json');
const modelContextDiscoveryCache = createProviderModelContextCache();
const loadProviderConfigsWithContext = () => updateProviderConfigs(providerConfigPath(), async configs => {
  let next = configs;
  for (const connectionId of providerConnectionIds) {
    const config = configs[connectionId];
    if (!config?.conversation.baseUrl) continue;
    let apiKey: string;
    try { apiKey = await credentialStore.getCredential?.(providerCredentialAccount(connectionId, 'conversation')) ?? ''; } catch { continue; }
    const scope = { connectionId, baseUrl: config.conversation.baseUrl, apiKey };
    const scopeId = modelContextDiscoveryCache.scopeId(scope);
    const cached = modelContextDiscoveryCache.read(scope);
    const stale = config.conversation.modelLimits !== undefined && config.conversation.modelLimitsScope !== scopeId;
    const limits = cached ?? (stale ? {} : config.conversation.modelLimits);
    const modelLimitsScope = cached ? scopeId : stale ? undefined : config.conversation.modelLimitsScope;
    if (JSON.stringify(limits) !== JSON.stringify(config.conversation.modelLimits) || modelLimitsScope !== config.conversation.modelLimitsScope) {
      next = { ...next, [connectionId]: { ...config, conversation: { ...config.conversation, modelLimits: limits, modelLimitsScope } } };
    }
  }
  // Draft discovery can precede credential storage. Bind and persist it only
  // after the credential currently saved for that endpoint matches the cache.
  return next;
});
let agentDiagnosticWriter: ReturnType<typeof createAgentDiagnosticWriter> | undefined;
const logAgentDiagnostic = (event: import('../features/agent/diagnostics').AgentDiagnostic): Promise<void> => {
  agentDiagnosticWriter ??= createAgentDiagnosticWriter(join(app.getPath('userData'), 'logs'));
  return agentDiagnosticWriter(event);
};
const imageGenerationLogDirectory = (): string => join(app.getPath('userData'), 'logs');
const logImageResponse = (record: import('../features/providers/adapter').ImageResponseLog): Promise<void> => appendImageResponseLog(
  imageGenerationLogDirectory(),
  record,
  { append: appendFile, makeDirectory: mkdir },
);
const logProviderRequest = (record: import('../features/providers/adapter').ProviderRequestLog): Promise<void> => appendProviderRequestLog(
  imageGenerationLogDirectory(),
  record,
  { append: appendFile, makeDirectory: mkdir },
);
const loadGeneratedImageBytes = async (image: import('../features/providers/adapter').GeneratedImage, signal?: AbortSignal) => {
  const started = Date.now();
  try {
    return await generatedImageBytes(image, (input, init) => net.fetch(input instanceof URL ? input.toString() : input, init), signal);
  } catch (error) {
    const failure = diagnosticError(error);
    if (!signal?.aborted && failure.code.startsWith('GENERATED_IMAGE_')) {
      const diagnostic = (error as Error & { diagnostic?: GeneratedImageDownloadDiagnostic }).diagnostic;
      void logAgentDiagnostic({
        ...currentTraceContext(), timestamp: new Date().toISOString(), event: 'image.download.failed',
        durationMs: Date.now() - started, error: failure, downloadPhase: diagnostic?.phase,
        receivedBytes: diagnostic?.receivedBytes, contentLength: diagnostic?.contentLength,
      }).catch(() => undefined);
    }
    throw error;
  }
};

let libraryClosing: Promise<void> = Promise.resolve();
const closeActiveProjectLibrary = (): Promise<void> => {
  const handle = activeProjectLibraryHandle;
  const service = taskServicePromise;
  const designAgent = designAgentPromise;
  const exports = agentExportService;
  activeProjectLibraryHandle = null;
  taskServicePromise = null;
  designAgentPromise = null;
  agentExportService = null;
  if (!handle) return libraryClosing;
  const closing = libraryClosing.then(async () => {
    let failure: unknown;
    try {
      await feishuLocalAgent?.flush();
      if (designAgent) {
        try { const agent = await designAgent; try { await agent.runtime.shutdown(); } finally { createdDesignAgents.delete(agent); } }
        catch (error) { failure = error; }
      }
      if (service) {
        const owner = await service;
        await owner.shutdown();
        createdTaskServices.delete(owner);
      }
    } finally { exports?.clear(); handle.close(); }
    if (failure) throw failure;
  });
  libraryClosing = closing.catch(() => undefined);
  return closing;
};

const activateProjectLibrary = async (handle: ProjectLibraryHandle): Promise<void> => {
  await closeActiveProjectLibrary();
  activeProjectLibraryHandle = handle;
  void feishuLocalAgent?.restoreForLibrary().catch(() => undefined);
};

const createSystemCredentialStore = async (): Promise<SystemCredentialStore> => {
  const durable = createEncryptedFileCredentialStore(join(app.getPath('userData'), 'secure'), safeStorage);
  try {
    const { Entry } = await import('@napi-rs/keyring');
    const keyring = createKeyringCredentialStore((service, account) => new Entry(service, account));
    await migrateCredentialAccounts(keyring, durable, [
      'openai-compatible',
      ...providerProfiles.map((profile) => providerCredentialAccount('openai-compatible', profile)),
    ]);
  } catch {}
  return durable;
};

const migrateLegacyCredentialFile = async (directory: string, store: SystemCredentialStore): Promise<void> => {
  const file = join(directory, 'credentials.bin');
  await migrateLegacyCredentials({
    read: async () => {
      try {
        const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        const values = Object.entries(parsed);
        if (!values.every(([connectionId, value]) => connectionId.trim() && typeof value === 'string' && value.length > 0)) return null;
        return Object.fromEntries(values) as Record<string, string>;
      } catch {
        return null;
      }
    },
    remove: async () => { await rm(file, { force: true }); },
    decrypt: (value) => {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('SYSTEM_CREDENTIAL_STORE_UNAVAILABLE');
      return safeStorage.decryptString(Buffer.from(value, 'base64'));
    },
    store,
  });
};

export const createMainProjectStore = (library: ProjectLibraryHandle) => createProjectStore(library);

const storageSmokeResultPath = process.env.DESIGNHUB_STORAGE_SMOKE_RESULT;
const devServerUrl = typeof MAIN_WINDOW_VITE_DEV_SERVER_URL === 'undefined' ? undefined : MAIN_WINDOW_VITE_DEV_SERVER_URL;

const createWindow = (): { window: BrowserWindow; trustedUrl: string } => {
  const options = createWindowOptions(process.platform);
  const icon = join(__dirname, devServerUrl ? '../../public/formelier-icon.png' : '../renderer/formelier-icon.png');
  const window = new BrowserWindow({ ...options, title: 'Formelier', icon, webPreferences: { ...options.webPreferences, preload: join(__dirname, 'preload.cjs') } });
  if (process.platform === 'darwin') app.dock?.setIcon(icon);
  const trustedUrl = devServerUrl ?? pathToFileURL(join(__dirname, '../renderer/index.html')).toString();
  const contentSecurityPolicy = createContentSecurityPolicy(Boolean(devServerUrl));
  window.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [contentSecurityPolicy] } });
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== trustedUrl) event.preventDefault();
  });
  if (devServerUrl) {
    void window.loadURL(devServerUrl);
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'));
  }
  activeWindow = window;
  activeTrustedUrl = trustedUrl;
  window.on('closed', () => {
    if (activeWindow !== window) return;
    activeWindow = null;
    activeTrustedUrl = null;
    if (!feishuLocalAgent?.connection.keepAlive()) void closeActiveProjectLibrary().catch(() => undefined);
    portfolioSourceInspector.discardAll();
  });
  return { window, trustedUrl };
};

const getAgentTaskService = (): Promise<AgentTaskService> => {
  if (healthMaintenance.isActive()) return Promise.reject(new Error('HEALTH_REPAIR_IN_PROGRESS'));
  if (!activeProjectLibraryHandle) return Promise.reject(new Error('PROJECT_LIBRARY_NOT_OPEN'));
  if (taskServicePromise) return taskServicePromise;
  const handle = activeProjectLibraryHandle;
  const pending = createAgentTaskServiceForLibrary({
    workspace: activeProjectLibraryHandle,
    credentialStore,
    providerConfigPath: providerConfigPath(),
    generatedImageBytes: loadGeneratedImageBytes,
    onImageResponse: logImageResponse,
    onProviderRequest: logProviderRequest,
  }).then(bindAgentTaskService).then((service) => { createdTaskServices.add(service); return service; }).catch((error: unknown) => {
    if (activeProjectLibraryHandle === handle && taskServicePromise === pending) taskServicePromise = null;
    throw error;
  });
  taskServicePromise = pending;
  return taskServicePromise;
};

const resolveConversationSession = async (settings?: AgentSettings) => {
  const [agentSettings, configs] = await Promise.all([settings ?? createAgentSettingsStore(app.getPath('userData')).load(), loadProviderConfigsWithContext()]);
  const connectionId = providerConnectionIds.includes(agentSettings.providerId) ? agentSettings.providerId : 'openai-compatible';
  const profile = configs[connectionId]?.conversation;
  const modelId = profile?.models.conversation ?? '';
  const context = resolveAgentContext(agentSettings, { modelId, metadata: profile?.modelLimits?.[modelId] });
  const adapter = await createProviderAdapterResolver({
    connectionId, config: configs[connectionId],
    environment: { baseUrl: process.env.DESIGNHUB_PROVIDER_BASE_URL, apiKey: process.env.DESIGNHUB_PROVIDER_API_KEY },
    getCredential: async account => credentialStore.getCredential?.(account) ?? null,
    onImageResponse: logImageResponse, onProviderRequest: logProviderRequest,
  })();
  return { adapter, context };
};
const resolveConversationAdapter = async () => (await resolveConversationSession()).adapter;

const getDesignAgentService = async (workspace: ProjectLibraryHandle): Promise<DesignAgentService> => {
  if (healthMaintenance.isActive()) throw new Error('HEALTH_REPAIR_IN_PROGRESS');
  if (workspace !== activeProjectLibraryHandle) throw new Error('PROJECT_LIBRARY_NOT_OPEN');
  if (designAgentPromise) return designAgentPromise;
  const settings = createAgentSettingsStore(app.getPath('userData'));
  const checkpoints = createAgentCheckpointStore(workspace);
  const exports = createAgentExportService({
    getDirectory: () => createExportDirectoryStore(app.getPath('userData')).resolve(),
    loadImage: (projectId, assetId) => createAssetStore(workspace).readAsset({ libraryId: workspace.library.libraryId, projectId, assetId }),
    saveReceipt: checkpoints.save, loadReceipt: checkpoints.load,
    encodePsd: (psd, signal) => encodePsdInWorker(psd, signal, join(__dirname, 'psd-writer.cjs')),
  });
  agentExportService = exports;
  const pending = getAgentTaskService().then((taskService) => createDesignAgentService({
    workspace, taskService, loadSettings: settings.load, onDiagnostic: logAgentDiagnostic, withDiagnosticContext: withTraceContext,
    onChanged: (run) => {
      if (workspace === activeProjectLibraryHandle) {
        publishAgentRunChanged(activeWindow, activeTrustedUrl, workspace.library.libraryId, run);
        void feishuLocalAgent?.onRunChanged(run).catch(() => undefined);
      }
    },
    getCredential: async (account) => credentialStore.getCredential?.(account) ?? null,
    nativeSearch: async ({ connectionId, query, signal }) => {
      const config = (await loadProviderConfigs(providerConfigPath()))[connectionId];
      const apiKey = await credentialStore.getCredential?.(providerCredentialAccount(connectionId, 'conversation')) ?? '';
      if (!config?.conversation?.models.conversation) throw new Error('PROVIDER_SEARCH_CONFIG_REQUIRED');
      if (config.nativeSearch?.status !== 'supported' || config.nativeSearch.model !== config.conversation.models.conversation) throw new Error('PROVIDER_SEARCH_UNVERIFIED');
      const result = await searchProviderWeb({ connectionId, baseUrl: config.conversation.baseUrl, apiKey, model: config.conversation.models.conversation, query, signal, timeoutMs: 90000, onProviderRequest: logProviderRequest, getDiagnosticContext: currentTraceContext });
      return result.status === 'supported' ? result.sources : [];
    },
    recognize: recognizeAgentText,
    resolveAdapter: resolveConversationAdapter, resolvePlanningContext: resolveConversationSession,

    exportImage: ({ run, step, assetId, format, signal }) => exports.export({ projectId: run.projectId, runId: run.id, stepId: step.id, assetId, format, signal }),
    verifyExport: ({ run, step, assetId, format, id, path }) => exports.verify({ projectId: run.projectId, runId: run.id, stepId: step.id, assetId, format, id, path }),
  })).then((agent) => { createdDesignAgents.add(agent); return agent; }).catch((error: unknown) => {
    if (designAgentPromise === pending) designAgentPromise = null;
    throw error;
  });
  designAgentPromise = pending;
  return pending;
};

if (!ownsSingleInstanceLock && !squirrelStartup) app.quit();
else app.on('second-instance', () => { if (!activeWindow) createWindow(); focusExistingWindow(activeWindow); });

if (ownsSingleInstanceLock) void app.whenReady().then(async () => {
  credentialStore = await createSystemCredentialStore();
  credentialBoundary = createCredentialBoundary(credentialStore);
  await migrateLegacyProviderCredential(credentialStore, 'openai-compatible');
  await migrateLegacyCredentialFile(join(app.getPath('userData'), 'secure'), credentialStore);
  protocol.handle(
    designerArtworkScheme,
    createDesignerArtworkProtocolHandler(
      () => activeProjectLibraryHandle,
      readDesignerArtwork,
    ),
  );
  if (storageSmokeResultPath) {
    void runStorageSmoke(storageSmokeResultPath).finally(() => app.quit());
    return;
  }
  createWindow();
  const projectLibrarySettings = createProjectLibrarySettingsStore(app.getPath('userData'));
  const profileStore = createProfileStore(app.getPath('userData'));
  const imageToolService = createImageToolService({ credentialStore, providerConfigPath: providerConfigPath(), generatedImageBytes: loadGeneratedImageBytes });
  const projectPackageService = createProjectPackageService({
    getWindow: () => activeWindow,
    showOpenDialog: (window, options) => dialog.showOpenDialog(window, options),
    importArchive: importProjectPackageArchive,
  });
  const imageToolHandlers = createImageToolIpcHandlers({
    window: { webContents: activeWindow!.webContents },
    trustedUrl: activeTrustedUrl!,
    getLibrary: () => activeProjectLibraryHandle,
    showDialog: (browserWindow, properties) => dialog.showOpenDialog(browserWindow, { properties: properties as Array<'openFile' | 'openDirectory' | 'multiSelections' | 'showHiddenFiles' | 'createDirectory' | 'promptToCreate' | 'noResolveAliases' | 'treatPackageAsDirectory'> }),
    openPath: (path) => shell.openPath(path),
    revealPath: (path) => shell.showItemInFolder(path),
    importAsset: imageToolService.importAsset,
    executeProvider: imageToolService.executeProvider,
  });
  const updates = initializeAppUpdates({
    version: app.getVersion(), packaged: app.isPackaged, gate: updateWorkGate,
    getWindow: () => activeWindow, getTrustedUrl: () => activeTrustedUrl,
    hasBackgroundWork: async () => imageToolHandlers.hasActiveWork() || [...createdTaskServices].some((service) => service.hasActiveWork()) || [...createdDesignAgents].some((agent) => agent.runtime.hasActiveWork()),
    flush: async () => {
      await Promise.all([...createdDesignAgents].map((agent) => agent.runtime.flush()));
      await Promise.all([...createdTaskServices].map((service) => service.flush()));
      await imageToolHandlers.flush();
    },
  });
  app.once('will-quit', updates.dispose);
  const agentSettings = createAgentSettingsStore(app.getPath('userData'));
  feishuLocalAgent = createFeishuLocalAgent({
    directory: app.getPath('userData'), credentials: credentialStore, getLibrary: () => activeProjectLibraryHandle,
    onDiagnostic: logAgentDiagnostic,
    routeMessage: createFeishuMessageRouter(resolveConversationAdapter),
    onProjectChanged: (change) => publishProjectChanged(activeWindow, activeTrustedUrl, activeProjectLibraryHandle?.library.libraryId, change),
    getRuntime: async (workspace) => {
      if (workspace !== activeProjectLibraryHandle || !(await agentSettings.load()).enabled) throw new Error('FEISHU_AGENT_UNAVAILABLE');
      const service = await getDesignAgentService(workspace);
      if (workspace !== activeProjectLibraryHandle) throw new Error('FEISHU_LIBRARY_CHANGED');
      return service.runtime;
    },
    openExternal: (url) => shell.openExternal(url),
    onChanged: (status) => {
      if (activeWindow && !activeWindow.isDestroyed() && activeTrustedUrl && activeWindow.webContents.mainFrame.url === activeTrustedUrl) activeWindow.webContents.send(feishuChannels.changed, status);
    },
    runGuarded: (operation) => updateWorkGate.run('feishu:message', () => healthMaintenance.run('feishu:message', operation)),
  });
  registerFeishuHandlers({ ipc: guardedIpc, getWindow: () => activeWindow, getTrustedUrl: () => activeTrustedUrl, connection: feishuLocalAgent.connection });
  void feishuLocalAgent.connection.restore().catch(() => undefined);
  const exportDirectory = createExportDirectoryStore(app.getPath('userData'));
  const chooseExportDirectory = async () => {
    const window = activeWindow;
    if (!window) return null;
    const chosen = await dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'], defaultPath: await exportDirectory.load().catch(() => null) ?? undefined });
    if (chosen.canceled || !chosen.filePaths[0]) return null;
    return exportDirectory.save(chosen.filePaths[0]);
  };
  const manualTargetPath = async (name: string, choose = false): Promise<string | null> => {
    if (!choose) return exportDirectory.targetPath(name);
    const window = activeWindow;
    if (!window) return null;
    const result = await dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'], defaultPath: await exportDirectory.load().catch(() => null) ?? undefined });
    if (result.canceled || !result.filePaths[0]) return null;
    const directory = await import('node:fs/promises').then(({ realpath }) => realpath(result.filePaths[0]));
    const status = await lstat(directory);
    if (!status.isDirectory() || status.isSymbolicLink()) throw new Error('AGENT_EXPORT_DIRECTORY_INVALID');
    const dot = name.lastIndexOf('.');
    return join(directory, `${name.slice(0, dot)}-${randomUUID()}${name.slice(dot)}`);
  };
  const sessionExports = new Set<string>();
  const exportKey = (workspace: ProjectLibraryHandle, projectId: string, path: string) => JSON.stringify([workspace.library.directory, workspace.library.libraryId, projectId, path]);
  registerExportPreferences({
    ipc: guardedIpc, getWindow: () => activeWindow, getTrustedUrl: () => activeTrustedUrl, getLibrary: () => activeProjectLibraryHandle,
    loadDirectory: exportDirectory.load, chooseDirectory: chooseExportDirectory,
    listActivities: listToolActivities,
    revealFile: async (path) => {
      const status = await lstat(path);
      if (!status.isFile() || status.isSymbolicLink()) return false;
      shell.showItemInFolder(path); return true;
    },
    copyFile: async (path) => {
      const status = await lstat(path);
      return status.isFile() && !status.isSymbolicLink() && await copyFileToClipboard(path);
    },
    copyImage: async (workspace, input) => {
      const design = (await createProjectStore(workspace).getProjectMetadata(input.projectId))?.designs?.find((entry) => entry.id === input.designId);
      if (!design) return false;
      const now = new Date().toISOString();
      return Boolean(await recordToolOperation(workspace, { id: `copy-${randomUUID()}`, projectId: input.projectId, designId: design.id, title: design.title, tool: 'copy-image', state: 'running', createdAt: now, updatedAt: now }, async () => {
        const bytes = await createAssetStore(workspace).readAsset({ ...input, assetId: design.assetId });
        if (!bytes) throw new Error('EXPORT_ASSET_MISSING');
        const image = nativeImage.createFromBuffer(Buffer.from(bytes));
        if (image.isEmpty()) throw new Error('IMAGE_CLIPBOARD_INVALID');
        await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' }) })]); return true;
      }));
    },
    canOpen: async (workspace, input) => {
      if (sessionExports.has(exportKey(workspace, input.projectId, input.path))) return true;
      const history = await loadWorkspaceExportHistory(workspace, input.libraryId, input.projectId).catch(() => []);
      if (history.some((record) => record.status === 'success' && record.targetPath === input.path)) return true;
      const activities = await listToolActivities(workspace, input.projectId).catch(() => []);
      if (activities.some((activity) => activity.state === 'completed' && activity.path === input.path)) return true;
      const runs = await createAgentRunStore(workspace).load();
      return runs.some((run) => run.libraryId === input.libraryId && run.projectId === input.projectId && run.artifacts.some((artifact) => artifact.projectId === input.projectId && artifact.kind === 'export' && artifact.exportId && artifact.title === input.path));
    },
    openFile: async (path) => {
      const status = await lstat(path);
      return status.isFile() && !status.isSymbolicLink() && await shell.openPath(path) === '';
    },
  });
  registerDesignAgentHandlers({
    ipc: guardedIpc, getWindow: () => activeWindow, getTrustedUrl: () => activeTrustedUrl,
    getLibrary: () => activeProjectLibraryHandle,
    projectExists: async (workspace, projectId) => Boolean(await createProjectStore(workspace).getProjectMetadata(projectId)),
    validateAssets: async (workspace, scope, assetIds) => {
      const assets = createAssetStore(workspace);
      return (await Promise.all(assetIds.map(async (assetId) => Boolean(await assets.readAsset({ ...scope, assetId, includeContextAssets: true }))))).every(Boolean);
    },
    validateCanvas: async (workspace, scope, canvas) => {
      const project = await createProjectStore(workspace).getProjectMetadata(scope.projectId);
      const designs = new Map(project?.designs?.map(design => [design.id, design]));
      if (!project || ![...canvas.selectedDesignIds, ...Object.keys(canvas.positions ?? {})].every(id => designs.has(id))) return false;
      if (!canvas.selection) return true;
      const design = designs.get(canvas.selection.designId);
      return Boolean(design && canvas.selection.regions.every(region =>
        region.x + region.width <= design.width && region.y + region.height <= design.height));
    },
    onDiagnostic: logAgentDiagnostic, withDiagnosticContext: withTraceContext,
    resolveService: getDesignAgentService, loadSettings: agentSettings.load, saveSettings: agentSettings.save,
    openExternal: (url) => shell.openExternal(url),
    chooseExport: async () => {
      const directory = await chooseExportDirectory();
      return directory ? { id: 'saved-export-directory', label: basename(directory) } : null;
    },
  });
  const createProjectLibraryHandlers = () => createProjectLibraryLifecycleHandlers({
    window: activeWindow!,
    trustedUrl: activeTrustedUrl!,
    loadDirectory: projectLibrarySettings.loadProjectLibraryDirectory,
    saveDirectory: projectLibrarySettings.saveProjectLibraryDirectory,
    showDirectoryDialog: (browserWindow) => dialog.showOpenDialog(browserWindow, { properties: ['openDirectory', 'createDirectory'] }),
    open: openProjectLibrary,
    initialize: initializeProjectLibrary,
    getActiveHandle: () => activeProjectLibraryHandle,
    activate: activateProjectLibrary,
  });
  registerProjectLibraryHandlers({
    ipc: guardedIpc,
    getWindow: () => activeWindow,
    getTrustedUrl: () => activeTrustedUrl,
    createHandlers: createProjectLibraryHandlers,
  });
  registerImageToolIpcHandlers({ ipc: guardedIpc, getWindow: () => activeWindow, handlers: imageToolHandlers as never });
  registerProfileHandlers({
    ipc: guardedIpc,
    getWindow: () => activeWindow,
    getTrustedUrl: () => activeTrustedUrl,
    store: profileStore,
    normalizeAvatar: normalizeProfileAvatar,
    hasActiveProjectLibrary: () => activeProjectLibraryHandle !== null,
  });
  registerProjectHandlers({
    ipc: guardedIpc,
    getWindow: () => activeWindow,
    getTrustedUrl: () => activeTrustedUrl,
    getLibrary: () => activeProjectLibraryHandle,
    listProjects: (workspace) => createProjectStore(workspace).listActiveProjects(),
    createProject: (workspace, input) => createProjectStore(workspace).createProjectContainer(input),
    duplicateProject: (workspace, input) => createProjectStore(workspace).duplicateProject(input),
    getMetadata: (workspace, projectId) => createProjectStore(workspace).getProjectMetadata(projectId),
    updateMetadata: (workspace, input) => createProjectStore(workspace).updateProjectMetadata(input),
    addDesigns: (workspace, input) => createProjectStore(workspace).addProjectDesigns(input),
    listDesigns: (workspace, input) => createProjectStore(workspace).listProjectDesigns(input),
    loadCanvasLayout: (workspace, input) => createProjectStore(workspace).loadProjectCanvasLayout(input),
    saveCanvasLayout: (workspace, input) => createProjectStore(workspace).saveProjectCanvasLayout(input),
    listTrashed: (workspace) => createProjectStore(workspace).listTrashedProjects(),
    moveToTrash: (workspace, input) => createProjectStore(workspace).moveProjectToTrash(input),
    restoreFromTrash: (workspace, input) => createProjectStore(workspace).restoreProjectFromTrash(input),
    purgeFromTrash: (workspace, input) => createProjectStore(workspace).purgeProjectFromTrash(input),
  });
  registerProjectPackageHandlers({
    ipc: guardedIpc,
    getWindow: () => activeWindow,
    getTrustedUrl: () => activeTrustedUrl,
    getLibrary: () => activeProjectLibraryHandle,
    importPackage: projectPackageService.importPackage,
  });
  registerContentHandlers({
    ipc: guardedIpc,
    getWindow: () => activeWindow,
    getTrustedUrl: () => activeTrustedUrl,
    getLibrary: () => activeProjectLibraryHandle,
    loadDesigner: loadDesignerState,
    saveDesigner: (workspace, state) => saveDesignerState(workspace, workspace.library.libraryId, state),
    readArtwork: readDesignerArtwork,
    listAssets: (workspace, input) => createAssetStore(workspace).listAssets(input),
    importAssets: (workspace, input) => createAssetStore(workspace).importAssets(input),
    readAsset: (workspace, input) => createAssetStore(workspace).readAsset(input),
  });
  registerCredentialHandlers({
    ipc: guardedIpc,
    getWindow: () => activeWindow,
    getTrustedUrl: () => activeTrustedUrl,
    boundary: credentialBoundary,
  });
  registerSettingsProviderHandlers({
    ipc: guardedIpc,
    getWindow: () => activeWindow,
    getTrustedUrl: () => activeTrustedUrl,
    getLibrary: () => activeProjectLibraryHandle,
    loadSettings: loadWorkspaceSettings,
    saveSettings: saveWorkspaceSettings,
    loadProviderConfigs: loadProviderConfigsWithContext,
    saveProviderConfig: async (saveInput) => {
      await updateProviderConfigs(providerConfigPath(), async current => {
      const profile = saveInput.config.conversation;
      const apiKey = await credentialStore.getCredential?.(providerCredentialAccount(saveInput.connectionId, 'conversation')) ?? '';
      const cached = modelContextDiscoveryCache.read({ connectionId: saveInput.connectionId, baseUrl: profile.baseUrl, apiKey });
      const existing = current[saveInput.connectionId]?.conversation;
      const limits = cached ?? profile.modelLimits ?? (existing?.baseUrl === profile.baseUrl ? existing.modelLimits : undefined);
      const modelLimitsScope = cached ? modelContextDiscoveryCache.scopeId({ connectionId: saveInput.connectionId, baseUrl: profile.baseUrl, apiKey }) : profile.modelLimitsScope;
      const config = limits === undefined ? saveInput.config : { ...saveInput.config, conversation: { ...profile, modelLimits: limits, modelLimitsScope } };
      return { ...current, [saveInput.connectionId]: config };
      });
      return true;
    },
    discoverProviderModels: async (connectionId, draft) => {
      const config = (await loadProviderConfigs(providerConfigPath()))[connectionId];
      const profile = draft?.profile ?? 'conversation';
      const apiKey = draft?.apiKey?.trim() || await credentialStore.getCredential?.(providerCredentialAccount(connectionId, profile)) || '';
      const baseUrl = draft?.baseUrl ?? config?.[profile].baseUrl;
      if (!baseUrl) throw new Error('PROVIDER_NOT_CONFIGURED');
      const catalog = await discoverProviderModelCatalog({ connectionId, baseUrl, apiKey });
      if (profile === 'conversation') {
        modelContextDiscoveryCache.remember({ connectionId, baseUrl, apiKey }, catalog.limits);
        await loadProviderConfigsWithContext();
      }
      return catalog.models;
    },
    probeProviderSearch: (connectionId) => withTraceContext({ purpose: 'connection-test', traceId: `search-test-${randomUUID()}` }, async () => {
      const config = (await loadProviderConfigs(providerConfigPath()))[connectionId];
      const apiKey = await credentialStore.getCredential?.(providerCredentialAccount(connectionId, 'conversation')) ?? '';
      if (!config?.conversation) throw new Error('PROVIDER_NOT_CONFIGURED');
      const result = await probeProviderNativeSearch({ connectionId, baseUrl: config.conversation.baseUrl, apiKey, model: config.conversation.models.conversation ?? '', onProviderRequest: logProviderRequest, getDiagnosticContext: currentTraceContext });
      return { status: result.status, sourceCount: result.sources.length, ...(result.reason ? { reason: result.reason } : {}) };
    }),
    loadProviderStatuses: () => loadProviderConnectionStatuses(join(app.getPath('userData'), 'provider-status.json')),
    saveProviderStatuses: (statuses) => saveProviderConnectionStatuses(join(app.getPath('userData'), 'provider-status.json'), statuses),
  });
  const environmentHealth = createEnvironmentHealthService({
    userData: app.getPath('userData'),
    getLibrary: () => activeProjectLibraryHandle,
    hasActiveWork: () => imageToolHandlers.hasActiveWork() || [...createdTaskServices].some((service) => service.hasActiveWork()) || [...createdDesignAgents].some((agent) => agent.runtime.hasActiveWork()),
    hasCredential: async (account) => Boolean(await credentialStore.getCredential?.(account)),
    checkDependencies: () => inspectHealthDependencies(join(__dirname, 'psd-writer.cjs')),
    prepareRepair: async () => {
      healthMaintenance.acquire();
      try {
        // Await existing service initialization, but never initialize a runtime just to inspect it.
        const agent = await designAgentPromise?.catch(() => undefined);
        const tasks = await taskServicePromise?.catch(() => undefined);
        if (imageToolHandlers.hasActiveWork() || agent?.runtime.hasActiveWork() || tasks?.hasActiveWork()) throw new Error('HEALTH_ACTIVE_WORK');
        if (agent) { await agent.runtime.shutdown(); createdDesignAgents.delete(agent); }
        if (tasks) { await tasks.shutdown(); createdTaskServices.delete(tasks); }
        designAgentPromise = null; taskServicePromise = null;
        agentExportService?.clear(); agentExportService = null;
      } catch (error) { healthMaintenance.release(); throw error; }
    },
    finishRepair: healthMaintenance.release,
  });
  registerEnvironmentHealthHandlers({
    ipc: guardedIpc, getWindow: () => activeWindow, getTrustedUrl: () => activeTrustedUrl,
    getLibrary: () => activeProjectLibraryHandle,
    run: (input) => input.repairIds ? environmentHealth.repair(input.libraryId, input.repairIds) : environmentHealth.scan(input.libraryId),
  });
  registerTaskHandlers({
    ipc: guardedIpc,
    getWindow: () => activeWindow,
    getTrustedUrl: () => activeTrustedUrl,
    getLibrary: () => activeProjectLibraryHandle,
    loadTasks: async (workspace) => {
      const service = await getAgentTaskService();
      if (workspace !== activeProjectLibraryHandle) throw new Error('PROJECT_LIBRARY_NOT_OPEN');
      return service.listTasks();
    },
    repairTasks: async (workspace, taskIds, action) => {
      // The initial scan reads persisted active records without triggering recovery writes.
      if (taskIds === undefined && !taskServicePromise) return {
        findings: inspectTaskHealth(await loadTaskState(workspace, workspace.library.libraryId), { includeActiveAsRecovered: true }),
        repairedTaskIds: [], deletedTaskIds: [], skippedTaskIds: [],
      };
      const service = await getAgentTaskService();
      if (workspace !== activeProjectLibraryHandle) throw new Error('PROJECT_LIBRARY_NOT_OPEN');
      return service.repairTasks(taskIds, undefined, action);
    },
  });
  registerPortfolioHandlers({
    ipc: guardedIpc,
    getWindow: () => activeWindow,
    getTrustedUrl: () => activeTrustedUrl,
    getLibrary: () => activeProjectLibraryHandle,
    chooseFiles: async (window) => {
      const result = await dialog.showOpenDialog(window, {
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Portfolio images or ZIP', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'zip'] }],
      });
      return result.canceled ? null : result.filePaths;
    },
    inspector: portfolioSourceInspector,
    submit: async (_workspace, portfolioInput) => {
      const service = await getAgentTaskService();
      return service.submitPortfolioAnalysis(portfolioInput);
    },
  });
  registerAgentHandlers({
    ipc: guardedIpc,
    getWindow: () => activeWindow,
    getTrustedUrl: () => activeTrustedUrl,
    getLibrary: () => activeProjectLibraryHandle,
    submitConversation: async (workspace, conversation) => {
      if (conversation.projectId) {
        const projectStore = createProjectStore(workspace);
        const metadata = await projectStore.getProjectMetadata(conversation.projectId);
        if (!metadata || metadata.workspaceId !== conversation.libraryId) throw new Error('PROJECT_NOT_FOUND');
        if (conversation.referencedAssetIds?.length) {
          const assetStore = createAssetStore(workspace);
        const assets = await assetStore.listAssets({ libraryId: conversation.libraryId, projectId: conversation.projectId, includeContextAssets: true });
          const available = new Set(assets.map((asset) => asset.id));
          if (conversation.referencedAssetIds.some((assetId) => !available.has(assetId))) throw new Error('CONTEXT_ASSET_MISSING');
        }
      }
      const service = await getAgentTaskService();
      return conversation.execution === 'drawing-agent'
        ? service.submitDrawingTurn({ ...conversation, projectId: conversation.projectId! })
        : service.submitConversation(conversation);
    },
    submitDesignGeneration: async (workspace, generationInput) => {
      const projectStore = createProjectStore(workspace);
      const metadata = await projectStore.getProjectMetadata(generationInput.projectId);
      if (!metadata || metadata.workspaceId !== generationInput.libraryId) throw new Error('PROJECT_NOT_FOUND');
      const service = await getAgentTaskService();
      return service.submitDesignGeneration(generationInput);
    },
    retryDesignGenerationSlot: async (workspace, retryInput) => {
      const service = await getAgentTaskService();
      const existing = service.getTask(retryInput.taskId);
      if (!existing || existing.source?.kind !== 'project') throw new Error('DESIGN_GENERATION_TASK_REQUIRED');
      const metadata = await createProjectStore(workspace).getProjectMetadata(existing.source.id);
      if (!metadata || metadata.workspaceId !== retryInput.libraryId) throw new Error('PROJECT_NOT_FOUND');
      return service.retryDesignGenerationSlot(retryInput);
    },
    testConversation: async (_workspace, testInput) => {
      const service = await getAgentTaskService();
      return withTraceContext({ purpose: 'connection-test', traceId: `test-${randomUUID()}`, libraryId: _workspace.library.libraryId }, () => service.testConversation(testInput));
    },
    submitImageGeneration: async (_workspace, imageInput) => {
      const service = await getAgentTaskService();
      return service.submitImageGeneration(imageInput);
    },
    testImageGeneration: async (_workspace, testInput) => {
      const service = await getAgentTaskService();
      const result = await withTraceContext({ purpose: 'connection-test', traceId: `test-${randomUUID()}`, libraryId: _workspace.library.libraryId }, () => service.testImageGeneration(testInput));
      if (!result.image.url) return result;
      const generated = await loadGeneratedImageBytes(result.image);
      return {
        image: { base64: Buffer.from(generated.bytes).toString('base64'), mimeType: generated.mimeType },
        cost: result.cost,
      };
    },
    submitDesignerArtworkGeneration: async (_workspace, artworkInput) => {
      const service = await getAgentTaskService();
      return service.submitDesignerArtworkGeneration(artworkInput);
    },
    submitImageEdit: async (_workspace, imageInput) => {
      const service = await getAgentTaskService();
      return service.submitImageEdit(imageInput);
    },
    detectWatermarks: async (workspace, detectionInput) => {
      const metadata = await createProjectStore(workspace).getProjectMetadata(detectionInput.projectId);
      if (!metadata || metadata.workspaceId !== detectionInput.libraryId) throw new Error('PROJECT_NOT_FOUND');
      const assets = await createAssetStore(workspace).listAssets({ libraryId: detectionInput.libraryId, projectId: detectionInput.projectId, includeContextAssets: true });
      if (!assets.some((asset) => asset.id === detectionInput.sourceAssetId)) throw new Error('SOURCE_ASSET_MISSING');
      const service = await getAgentTaskService();
      return service.detectWatermarks(detectionInput);
    },
    cancelTask: async (_workspace, taskId) => {
      const service = await getAgentTaskService();
      return Boolean(service.cancel(taskId));
    },
    retryTask: async (_workspace, taskId) => {
      const service = await getAgentTaskService();
      return service.retry(taskId);
    },
  });
  const psdExporter = createPsdExportService({
    compressionThresholdMb: async (input) => {
      const workspace = activeProjectLibraryHandle;
      if (!workspace || workspace.library.libraryId !== input.libraryId) throw new Error('PROJECT_NOT_FOUND');
      return loadProviderImageCompressionThresholdMb(workspace);
    },
    encodePsd: (psd, signal) => encodePsdInWorker(psd, signal, join(__dirname, 'psd-writer.cjs')),
    sourceTitle: async (input) => {
      const workspace = activeProjectLibraryHandle;
      if (!workspace || workspace.library.libraryId !== input.libraryId) throw new Error('PROJECT_NOT_FOUND');
      return (await createProjectStore(workspace).getProjectMetadata(input.projectId))?.designs?.find((design) => design.id === input.designId)?.title ?? input.designId;
    },
    choosePath: (designId, input) => manualTargetPath(`formelier-${designId}.psd`, input?.chooseDirectory),
    loadSource: async (input) => {
      const workspace = activeProjectLibraryHandle;
      if (!workspace || workspace.library.libraryId !== input.libraryId) throw new Error('PROJECT_NOT_FOUND');
      const metadata = await createProjectStore(workspace).getProjectMetadata(input.projectId);
      const design = metadata?.designs?.find((entry) => entry.id === input.designId);
      if (!design) throw new Error('EXPORT_ASSET_MISSING');
      const bytes = await createAssetStore(workspace).readAsset({ libraryId: input.libraryId, projectId: input.projectId, assetId: design.assetId });
      if (!bytes) throw new Error('EXPORT_ASSET_MISSING');
      return bytes;
    },
    resolveAdapter: async () => createProviderAdapterResolver({
      connectionId: 'openai-compatible', config: (await loadProviderConfigs(providerConfigPath()))['openai-compatible'],
      environment: { baseUrl: process.env.DESIGNHUB_PROVIDER_BASE_URL, apiKey: process.env.DESIGNHUB_PROVIDER_API_KEY },
      getCredential: async (account) => credentialStore.getCredential?.(account) ?? null,
      onImageResponse: logImageResponse, onProviderRequest: logProviderRequest,
    })(),
    generatedImageBytes: loadGeneratedImageBytes,
    recordExport: async (input, result) => {
      const workspace = activeProjectLibraryHandle;
      if (!workspace || workspace.library.libraryId !== input.libraryId) return;
      sessionExports.add(exportKey(workspace, input.projectId, result.path));
      if (workspace.library.openMode !== 'writable') return;
      await appendWorkspaceExportHistory(workspace, input.libraryId, { id: `export-${randomUUID()}`, projectId: input.projectId, designId: input.designId, revisionId: input.designId, format: 'psd', targetPath: result.path, sha256: result.sha256, status: 'success', archived: false, createdAt: new Date().toISOString() });
    },
  });
  registerExportHandlers({
    ipc: guardedIpc,
    getWindow: () => activeWindow,
    getTrustedUrl: () => activeTrustedUrl,
    getLibrary: () => activeProjectLibraryHandle,
    getPsdExportProgress: psdExporter.progress,
    listPsdExports: psdExporter.list,
    cancelPsdExport: psdExporter.cancel,
    dismissPsdExport: psdExporter.dismiss,
    exportProjectDesign: async (_workspace, exportInput) => {
      const design = (await createProjectStore(_workspace).getProjectMetadata(exportInput.projectId))?.designs?.find((entry) => entry.id === exportInput.designId);
      if (!design) throw new Error('EXPORT_ASSET_MISSING');
      const now = new Date().toISOString();
      return recordToolOperation(_workspace, { id: exportInput.requestId ?? `export-${randomUUID()}`, projectId: exportInput.projectId, designId: design.id, title: design.title, tool: exportInput.format === 'psd' ? 'export-psd' : 'export-image', format: exportInput.format, state: 'running', createdAt: now, updatedAt: now }, async () => {
        if (exportInput.format === 'psd') return psdExporter.export({ libraryId: exportInput.libraryId, projectId: exportInput.projectId, designId: exportInput.designId, requestId: exportInput.requestId!, chooseDirectory: exportInput.chooseDirectory });
        const extension = exportInput.format === 'jpeg' ? 'jpg' : exportInput.format;
        const targetPath = await manualTargetPath(`formelier-${exportInput.designId}.${extension}`, exportInput.chooseDirectory);
        if (!targetPath) return null;
        const result = { filePath: targetPath };
        try {
          const assetStore = createAssetStore(_workspace);
          const assetsById = new Map((await assetStore.listAssets({
            libraryId: exportInput.libraryId,
            projectId: exportInput.projectId,
            includeContextAssets: true,
          })).map((asset) => [asset.id, asset]));
          const exported = await exportSceneToFile({
            scene: exportInput.scene,
            format: exportInput.format,
            targetPath: result.filePath,
            background: exportInput.background,
            resolveImageAsset: async (assetId) => {
              const asset = assetsById.get(assetId);
              if (!asset?.managed) return null;
              const bytes = await assetStore.readAsset({
                libraryId: exportInput.libraryId,
                projectId: exportInput.projectId,
                assetId,
              });
              return bytes ? { bytes, mimeType: asset.mimeType } : null;
            },
            ...(exportInput.archiveCopy ? {
              archiveCopy: async ({ path }) => {
                if (_workspace.library.openMode !== 'writable') throw new Error('ARCHIVE_REQUIRES_WRITABLE');
                const projectDirectory = resolveProjectDirectory(_workspace, exportInput.projectId);
                if (!projectDirectory) throw new Error('PROJECT_NOT_FOUND');
                const archiveDirectory = join(projectDirectory, 'exports');
                await mkdir(archiveDirectory, { recursive: true });
                const archivePath = join(archiveDirectory, basename(path));
                await writeFile(archivePath, await readFile(path), { flag: 'wx' });
              },
            } : {}),
          });
          sessionExports.add(exportKey(_workspace, exportInput.projectId, exported.path));
          await appendWorkspaceExportHistory(_workspace, exportInput.libraryId, {
            id: `export-${randomUUID()}`,
            projectId: exportInput.projectId,
            designId: exportInput.designId,
            revisionId: exportInput.scene.id,
            format: exportInput.format,
            targetPath: exported.path,
            sha256: exported.sha256,
            status: 'success',
            archived: exported.archived,
            ...(exported.archiveError ? { errorCode: exported.archiveError } : {}),
            createdAt: new Date().toISOString(),
          }).catch(() => undefined);
          return { path: exported.path, sha256: exported.sha256, archived: exported.archived, ...(exported.archiveError ? { archiveError: exported.archiveError } : {}) };
        } catch (error) {
          await appendWorkspaceExportHistory(_workspace, exportInput.libraryId, {
            id: `export-${randomUUID()}`,
            projectId: exportInput.projectId,
            designId: exportInput.designId,
            revisionId: exportInput.scene.id,
            format: exportInput.format,
            targetPath: result.filePath,
            status: 'failed',
            archived: false,
            errorCode: error instanceof Error && error.message ? error.message : 'EXPORT_FAILED',
            createdAt: new Date().toISOString(),
          }).catch(() => undefined);
          throw error;
        }
      }, (result) => result.path);
    },
  });
  registerSupportHandlers({
    ipc: guardedIpc,
    getWindow: () => activeWindow,
    getTrustedUrl: () => activeTrustedUrl,
    getLibrary: () => activeProjectLibraryHandle,
    showDirectoryDialog: (window, properties) => dialog.showOpenDialog(window, {
      properties: properties as Array<'openDirectory' | 'createDirectory' | 'treatPackageAsDirectory'>,
    }),
    loadExportHistory: async (workspace, libraryId, projectId) => {
      const records = await loadWorkspaceExportHistory(workspace, libraryId, projectId);
      return Promise.all(records.map(async (record) => ({ ...record, targetAvailable: await access(record.targetPath).then(() => true).catch(() => false) })));
    },
    writeDiagnostics: async (diagnostic) => {
      const result = await dialog.showSaveDialog(activeWindow!, {
        defaultPath: 'formelier-diagnostics.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (result.canceled || !result.filePath) return null;
      await writeFile(result.filePath, JSON.stringify(diagnostic, null, 2), 'utf8');
      return result.filePath;
    },
    createBackup: (workspace, destinationParentDirectory) => createWorkspaceBackupStore(workspace).createBackup({ destinationParentDirectory }),
    restoreBackup: (restoreInput) => {
      if (!activeProjectLibraryHandle) return Promise.reject(new Error('PROJECT_LIBRARY_NOT_OPEN'));
      return createWorkspaceBackupStore(activeProjectLibraryHandle).restoreBackup(restoreInput);
    },
  });
  registerSearchHandlers({
    ipc: guardedIpc,
    getWindow: () => activeWindow,
    getTrustedUrl: () => activeTrustedUrl,
    getLibrary: () => activeProjectLibraryHandle,
    rebuild: async (workspace, records) => {
      const store = createSearchIndexStore(workspace);
      try { await store.replace(records); } finally { store.close(); }
    },
    search: async (workspace, options) => {
      const store = createSearchIndexStore(workspace);
      try { return await store.search(options); } finally { store.close(); }
    },
  });
});

if (ownsSingleInstanceLock) app.on('window-all-closed', () => {
  if (feishuLocalAgent?.connection.keepAlive()) return;
  void closeActiveProjectLibrary().catch(() => undefined);
  if (process.platform !== 'darwin') app.quit();
});

let quitDrained = false;
if (ownsSingleInstanceLock) app.on('before-quit', (event) => {
  if (quitDrained) return;
  event.preventDefault();
  void (async () => {
    try { await feishuLocalAgent?.shutdown(); } finally { await closeActiveProjectLibrary(); }
  })().finally(() => { quitDrained = true; app.quit(); }).catch(() => undefined);
});

if (ownsSingleInstanceLock) app.on('activate', () => {
  recreateWindowOnActivate(() => BrowserWindow.getAllWindows().length > 0, () => {
    createWindow();
  });
});
