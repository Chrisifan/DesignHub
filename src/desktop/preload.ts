import { environmentHealthChannel } from './ipc/environment-health';
import { feishuChannels } from './ipc/feishu-channels';
import type { FeishuConnectionStatus } from '../platform/feishu-contracts';
import { contextBridge, ipcRenderer } from 'electron';
import { designAgentChannels } from './ipc/design-agent-channels';
import { exportPreferenceChannels } from './ipc/register-export-preferences';
import { providerStatusLoadChannel, providerStatusSaveChannel } from './ipc/providers';

import { projectChangedChannel } from './ipc/project-events';
import type { DesktopApi, ProjectChange } from '../platform/contracts';
import type { AgentRun } from '../features/agent/run-model';
import { credentialDeleteChannel, credentialStatusChannel, credentialStoreChannel } from './ipc/credentials';
import { designerArtworkReadChannel, designerLoadChannel, designerSaveChannel } from './ipc/designers';
import { assetImportChannel, assetListChannel, assetReadChannel } from './ipc/assets';
import { repairTasksChannel, taskListChannel } from './ipc/tasks';
import { conversationSubmitChannel, conversationTestChannel, designGenerationSlotRetryChannel, designGenerationSubmitChannel, designerArtworkGenerationSubmitChannel, imageEditSubmitChannel, imageGenerationSubmitChannel, imageGenerationTestChannel, taskCancelChannel, taskRetryChannel, watermarkDetectionChannel } from './ipc/agent';
import { portfolioDiscardChannel, portfolioInspectChannel, portfolioSelectChannel } from './ipc/portfolio';
import { exportProjectDesignChannel, psdExportProgressChannel, psdExportCancelChannel, psdExportListChannel, psdExportDismissChannel } from './ipc/export';
import { diagnosticsExportChannel } from './ipc/diagnostics';
import { backupChooseDirectoryChannel, backupCreateChannel, backupRestoreChannel } from './ipc/backup';
import { projectCanvasLayoutLoadChannel, projectCanvasLayoutSaveChannel, projectDesignsAddChannel, projectDesignsListChannel, projectListTrashChannel, projectTrashChannel, projectRestoreTrashChannel, projectPurgeTrashChannel } from './ipc/projects';
import { projectPackageImportChannel } from './ipc/package';
import { settingsLoadChannel, settingsSaveChannel } from './ipc/settings';
import { searchQueryChannel, searchRebuildChannel } from './ipc/search';
import { exportHistoryListChannel } from './ipc/export-history';
import { providerConfigLoadChannel, providerConfigSaveChannel, providerModelDiscoveryChannel, providerSearchProbeChannel } from './ipc/providers';
import { projectLibraryChooseChannel, projectLibraryStatusChannel } from './ipc/project-library';
import { profileLoadChannel, profileSaveChannel } from './ipc/profile';
import { imageToolCancelChannel, imageToolCancelItemChannel, imageToolChooseInputChannel, imageToolChooseOutputChannel, imageToolCreateChannel, imageToolGetChannel, imageToolImportResultChannel, imageToolListChannel, imageToolOpenOutputChannel, imageToolOpenResultChannel, imageToolPauseChannel, imageToolQueryChannel, imageToolReadResultChannel, imageToolResumeChannel, imageToolRetryChannel, imageToolRevealResultChannel, imageToolScanChannel } from './ipc/image-tools-channels';

const api: DesktopApi = {
  getFeishuStatus: () => ipcRenderer.invoke(feishuChannels.status),
  startFeishuRegistration: () => ipcRenderer.invoke(feishuChannels.register),
  openFeishuRegistration: () => ipcRenderer.invoke(feishuChannels.open),
  connectFeishu: () => ipcRenderer.invoke(feishuChannels.connect),
  disconnectFeishu: () => ipcRenderer.invoke(feishuChannels.disconnect),
  forgetFeishu: () => ipcRenderer.invoke(feishuChannels.forget),
  onFeishuStatusChanged: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, status: FeishuConnectionStatus) => listener(status);
    ipcRenderer.on(feishuChannels.changed, receive);
    return () => { ipcRenderer.removeListener(feishuChannels.changed, receive); };
  },
  onAgentRunChanged: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, run: AgentRun) => listener(run);
    ipcRenderer.on(designAgentChannels.changed, receive);
    const unsubscribe = () => { ipcRenderer.removeListener(designAgentChannels.changed, receive); };
    return unsubscribe;
  },
  recordAgentDiagnostic: (input) => ipcRenderer.invoke(designAgentChannels.diagnostic, input),
  listAgentRunActivity: (libraryId) => ipcRenderer.invoke(designAgentChannels.listActivity, libraryId),
  listAgentRuns: (input) => ipcRenderer.invoke(designAgentChannels.list, input),
  submitAgentRun: (input) => ipcRenderer.invoke(designAgentChannels.submit, input),
  sendAgentMessage: (input) => ipcRenderer.invoke(designAgentChannels.message, input),
  controlAgentRun: (input) => ipcRenderer.invoke(designAgentChannels.control, input),
  listAgentMemory: (input) => ipcRenderer.invoke(designAgentChannels.memoryList, input),
  updateAgentMemory: (input) => ipcRenderer.invoke(designAgentChannels.memoryUpdate, input),
  listAgentEvidence: (input) => ipcRenderer.invoke(designAgentChannels.evidence, input),
  openAgentEvidence: (input) => ipcRenderer.invoke(designAgentChannels.evidenceOpen, input),
  loadAgentSettings: () => ipcRenderer.invoke(designAgentChannels.settingsLoad),
  saveAgentSettings: (input) => ipcRenderer.invoke(designAgentChannels.settingsSave, input).then(saved => { if (saved === true) window.dispatchEvent(new Event('designhub:provider-config-changed')); return saved; }),
  chooseAgentExportDirectory: (input) => ipcRenderer.invoke(designAgentChannels.chooseExport, input),
  loadExportDirectory: () => ipcRenderer.invoke(exportPreferenceChannels.load),
  chooseExportDirectory: () => ipcRenderer.invoke(exportPreferenceChannels.choose),
  openExportedFile: (input) => ipcRenderer.invoke(exportPreferenceChannels.open, input),
  revealExportedFile: (input) => ipcRenderer.invoke(exportPreferenceChannels.reveal, input),
  copyExportedFile: (input) => ipcRenderer.invoke(exportPreferenceChannels.copy, input),
  copyProjectImage: (input) => ipcRenderer.invoke(exportPreferenceChannels.copyImage, input),
  listToolActivities: (input) => ipcRenderer.invoke(exportPreferenceChannels.activities, input),
  getAppUpdateStatus: () => ipcRenderer.invoke('app-update:status'),
  checkAppUpdate: () => ipcRenderer.invoke('app-update:check'),
  downloadAppUpdate: (installAfterDownload) => ipcRenderer.invoke('app-update:download', installAfterDownload === true),
  installAppUpdate: () => ipcRenderer.invoke('app-update:install'),
  onPrepareAppUpdate: (prepare, release) => {
    const listener = (_event: unknown, token: string) => {
      if (typeof token !== 'string') return;
      void Promise.resolve().then(prepare).then(
        () => ipcRenderer.send('app-update:prepared', token, true),
        () => { release(); ipcRenderer.send('app-update:prepared', token, false); },
      );
    };
    const released = () => release();
    ipcRenderer.on('app-update:prepare', listener);
    ipcRenderer.on('app-update:release', released);
    return () => { ipcRenderer.removeListener('app-update:prepare', listener); ipcRenderer.removeListener('app-update:release', released); };
  },
  loadProfile: () => ipcRenderer.invoke(profileLoadChannel),
  saveProfile: (input) => ipcRenderer.invoke(profileSaveChannel, input),
  getProjectLibraryStatus: () => ipcRenderer.invoke(projectLibraryStatusChannel),
  chooseProjectLibrary: () => ipcRenderer.invoke(projectLibraryChooseChannel),
  onProjectsChanged: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, change: ProjectChange) => listener(change);
    ipcRenderer.on(projectChangedChannel, receive);
    return () => { ipcRenderer.removeListener(projectChangedChannel, receive); };
  },
  listActiveProjects: (libraryId) => ipcRenderer.invoke('project:list-active', libraryId),
  createProjectContainer: (input) => ipcRenderer.invoke('project:create', input),
  duplicateProject: (input) => ipcRenderer.invoke('project:duplicate', input),
  importProjectPackage: (input) => ipcRenderer.invoke(projectPackageImportChannel, input),
  getProjectMetadata: (libraryId, projectId) => ipcRenderer.invoke('project:get-metadata', { libraryId, projectId }),
  updateProjectMetadata: (input) => ipcRenderer.invoke('project:update-metadata', input),
  addProjectDesigns: (input) => ipcRenderer.invoke(projectDesignsAddChannel, input),
  listProjectDesigns: (input) => ipcRenderer.invoke(projectDesignsListChannel, input),
  loadProjectCanvasLayout: (input) => ipcRenderer.invoke(projectCanvasLayoutLoadChannel, input),
  saveProjectCanvasLayout: (input) => ipcRenderer.invoke(projectCanvasLayoutSaveChannel, input),
  listTrashedProjects: (libraryId) => ipcRenderer.invoke(projectListTrashChannel, libraryId),
  moveProjectToTrash: (input) => ipcRenderer.invoke(projectTrashChannel, input),
  restoreProjectFromTrash: (input) => ipcRenderer.invoke(projectRestoreTrashChannel, input),
  purgeProjectFromTrash: (input) => ipcRenderer.invoke(projectPurgeTrashChannel, input),
  chooseWorkspaceBackupDirectory: (kind) => ipcRenderer.invoke(backupChooseDirectoryChannel, kind),
  createWorkspaceBackup: (libraryId, destinationParentDirectory) => ipcRenderer.invoke(backupCreateChannel, { libraryId, destinationParentDirectory }),
  restoreWorkspaceBackup: (input) => ipcRenderer.invoke(backupRestoreChannel, input),
  loadWorkspaceSettings: (libraryId) => ipcRenderer.invoke(settingsLoadChannel, libraryId),
  saveWorkspaceSettings: (libraryId, settings) => ipcRenderer.invoke(settingsSaveChannel, { libraryId, settings }),
  rebuildSearchIndex: (libraryId, records) => ipcRenderer.invoke(searchRebuildChannel, { libraryId, records }),
  searchProjects: (options) => ipcRenderer.invoke(searchQueryChannel, options),
  loadDesignerState: (libraryId) => ipcRenderer.invoke(designerLoadChannel, libraryId),
  saveDesignerState: (libraryId, state) => ipcRenderer.invoke(designerSaveChannel, { libraryId, state }),
  readDesignerArtwork: (input) => ipcRenderer.invoke(designerArtworkReadChannel, input),
  listAssets: (input) => ipcRenderer.invoke(assetListChannel, input),
  importAssets: (input) => ipcRenderer.invoke(assetImportChannel, input),
  readAsset: (input) => ipcRenderer.invoke(assetReadChannel, input),
  storeCredential: (connectionId, secret) => ipcRenderer.invoke(credentialStoreChannel, connectionId, secret),
  deleteCredential: (connectionId) => ipcRenderer.invoke(credentialDeleteChannel, connectionId),
  hasCredential: (connectionId) => ipcRenderer.invoke(credentialStatusChannel, connectionId),
  loadProviderConfigs: () => ipcRenderer.invoke(providerConfigLoadChannel),
  saveProviderConfig: (input) => ipcRenderer.invoke(providerConfigSaveChannel, input).then(saved => { if (saved === true) window.dispatchEvent(new Event('designhub:provider-config-changed')); return saved; }),
  discoverProviderModels: (connectionId, draft) => ipcRenderer.invoke(providerModelDiscoveryChannel, { connectionId, ...(draft ? { draft } : {}) }),
  probeProviderSearch: (connectionId) => ipcRenderer.invoke(providerSearchProbeChannel, { connectionId }),
  loadProviderConnectionStatuses: () => ipcRenderer.invoke(providerStatusLoadChannel),
  saveProviderConnectionStatuses: (statuses) => ipcRenderer.invoke(providerStatusSaveChannel, statuses),
  listTasks: (libraryId) => ipcRenderer.invoke(taskListChannel, libraryId),
  inspectEnvironment: (input) => ipcRenderer.invoke(environmentHealthChannel, input),
  repairTasks: (libraryId, repairTaskIds, action) => ipcRenderer.invoke(repairTasksChannel, { libraryId, repairTaskIds, action }),
  submitConversation: (input) => ipcRenderer.invoke(conversationSubmitChannel, input),
  submitDesignGeneration: (input) => ipcRenderer.invoke(designGenerationSubmitChannel, input),
  retryDesignGenerationSlot: (input) => ipcRenderer.invoke(designGenerationSlotRetryChannel, input),
  testConversation: (input) => ipcRenderer.invoke(conversationTestChannel, input),
  inspectPortfolioSources: (input) => ipcRenderer.invoke(portfolioInspectChannel, input),
  submitPortfolioSelection: (input) => ipcRenderer.invoke(portfolioSelectChannel, input),
  discardPortfolioInspection: (input) => ipcRenderer.invoke(portfolioDiscardChannel, input),
  submitImageGeneration: (input) => ipcRenderer.invoke(imageGenerationSubmitChannel, input),
  testImageGeneration: (input) => ipcRenderer.invoke(imageGenerationTestChannel, input),
  submitDesignerArtworkGeneration: (input) => ipcRenderer.invoke(designerArtworkGenerationSubmitChannel, input),
  submitImageEdit: (input) => ipcRenderer.invoke(imageEditSubmitChannel, input),
  detectWatermarks: (input) => ipcRenderer.invoke(watermarkDetectionChannel, input),
  cancelTask: (libraryId, taskId) => ipcRenderer.invoke(taskCancelChannel, { libraryId, taskId }),
  retryTask: (libraryId, taskId) => ipcRenderer.invoke(taskRetryChannel, { libraryId, taskId }),
  exportProjectDesign: (input) => ipcRenderer.invoke(exportProjectDesignChannel, input),
  getPsdExportProgress: (input) => ipcRenderer.invoke(psdExportProgressChannel, input),
  cancelPsdExport: (input) => ipcRenderer.invoke(psdExportCancelChannel, input),
  dismissPsdExport: (input) => ipcRenderer.invoke(psdExportDismissChannel, input),
  listPsdExports: (libraryId) => ipcRenderer.invoke(psdExportListChannel, libraryId),
  listExportHistory: (libraryId, projectId) => ipcRenderer.invoke(exportHistoryListChannel, { libraryId, projectId }),
  exportDiagnostics: (input) => ipcRenderer.invoke(diagnosticsExportChannel, input),
  chooseImageToolInput: () => ipcRenderer.invoke(imageToolChooseInputChannel),
  chooseImageToolOutput: () => ipcRenderer.invoke(imageToolChooseOutputChannel),
  scanImageToolSources: (input) => ipcRenderer.invoke(imageToolScanChannel, input),
  createImageToolJob: (input) => ipcRenderer.invoke(imageToolCreateChannel, input),
  listImageToolJobs: (libraryId) => ipcRenderer.invoke(imageToolListChannel, libraryId),
  getImageToolJob: (input) => ipcRenderer.invoke(imageToolGetChannel, input),
  pauseImageToolJob: (input) => ipcRenderer.invoke(imageToolPauseChannel, input),
  resumeImageToolJob: (input) => ipcRenderer.invoke(imageToolResumeChannel, input),
  cancelImageToolJob: (input) => ipcRenderer.invoke(imageToolCancelChannel, input),
  retryImageToolItem: (input) => ipcRenderer.invoke(imageToolRetryChannel, input),
  queryImageToolItem: (input) => ipcRenderer.invoke(imageToolQueryChannel, input),
  cancelImageToolItem: (input) => ipcRenderer.invoke(imageToolCancelItemChannel, input),
  readImageToolResult: (input) => ipcRenderer.invoke(imageToolReadResultChannel, input),
  openImageToolResult: (input) => ipcRenderer.invoke(imageToolOpenResultChannel, input),
  revealImageToolResult: (input) => ipcRenderer.invoke(imageToolRevealResultChannel, input),
  openImageToolOutput: (input) => ipcRenderer.invoke(imageToolOpenOutputChannel, input),
  importImageToolResult: (input) => ipcRenderer.invoke(imageToolImportResultChannel, input),
};

contextBridge.exposeInMainWorld('designhub', api);
