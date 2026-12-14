import type { BrowserWindow } from 'electron';
import { loadSettingsHandler, saveSettingsHandler, settingsLoadChannel, settingsSaveChannel } from './settings';
import { createProviderConfigLoadHandler, createProviderConfigSaveHandler, createProviderModelDiscoveryHandler, createProviderSearchProbeHandler, createProviderStatusLoadHandler, createProviderStatusSaveHandler, providerConfigLoadChannel, providerConfigSaveChannel, providerModelDiscoveryChannel, providerSearchProbeChannel, providerStatusLoadChannel, providerStatusSaveChannel } from './providers';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import type { WorkspaceSettings } from '../../features/workspace/settings';
import type { ProviderConfigMap, ProviderConfigSaveInput, ProviderConnectionId, ProviderSearchCapability } from '../../features/providers/config';
import type { ProviderConnectionStatusMap } from '../../features/providers/status';

type IpcMainLike = {
  handle: (channel: string, listener: (...args: unknown[]) => unknown) => unknown;
};

export type RegisterSettingsProviderOptions = {
  ipc: IpcMainLike;
  getWindow: () => BrowserWindow | null;
  getTrustedUrl: () => string | null;
  getLibrary: () => ProjectLibraryHandle | null;
  loadSettings: (workspace: ProjectLibraryHandle, libraryId: string) => Promise<WorkspaceSettings | null>;
  saveSettings: (workspace: ProjectLibraryHandle, libraryId: string, settings: WorkspaceSettings) => Promise<boolean>;
  loadProviderConfigs: () => Promise<ProviderConfigMap>;
  saveProviderConfig: (input: ProviderConfigSaveInput) => Promise<boolean>;
  discoverProviderModels: (connectionId: ProviderConnectionId, draft?: import('../../features/providers/config').ProviderDiscoveryDraft) => Promise<string[]>;
  probeProviderSearch: (connectionId: ProviderConnectionId) => Promise<ProviderSearchCapability>;
  loadProviderStatuses?: () => Promise<ProviderConnectionStatusMap>;
  saveProviderStatuses?: (statuses: ProviderConnectionStatusMap) => Promise<boolean>;
};

export const registerSettingsProviderHandlers = ({
  ipc,
  getWindow,
  getTrustedUrl,
  getLibrary,
  loadSettings,
  saveSettings,
  loadProviderConfigs,
  saveProviderConfig,
  discoverProviderModels,
  probeProviderSearch,
  loadProviderStatuses,
  saveProviderStatuses,
}: RegisterSettingsProviderOptions): void => {
  const getContext = () => {
    const window = getWindow();
    const trustedUrl = getTrustedUrl();
    return window && trustedUrl ? { window, trustedUrl } : null;
  };

  ipc.handle(settingsLoadChannel, (event, libraryId) => {
    const context = getContext();
    return context
      ? loadSettingsHandler(context.window, context.trustedUrl, getLibrary, loadSettings)(event as never, libraryId)
      : null;
  });
  ipc.handle(settingsSaveChannel, (event, input) => {
    const context = getContext();
    return context
      ? saveSettingsHandler(context.window, context.trustedUrl, getLibrary, saveSettings)(event as never, input)
      : false;
  });
  ipc.handle(providerConfigLoadChannel, (event) => {
    const context = getContext();
    return context
      ? createProviderConfigLoadHandler(context.window, context.trustedUrl, loadProviderConfigs)(event as never)
      : null;
  });
  ipc.handle(providerConfigSaveChannel, (event, input) => {
    const context = getContext();
    return context
      ? createProviderConfigSaveHandler(context.window, context.trustedUrl, saveProviderConfig)(event as never, input)
      : false;
  });
  ipc.handle(providerModelDiscoveryChannel, (event, input) => {
    const context = getContext();
    return context ? createProviderModelDiscoveryHandler(context.window, context.trustedUrl, discoverProviderModels)(event as never, input) : null;
  });
  ipc.handle(providerSearchProbeChannel, (event, input) => {
    const context = getContext();
    return context ? createProviderSearchProbeHandler(context.window, context.trustedUrl, probeProviderSearch)(event as never, input) : null;
  });
  ipc.handle(providerStatusLoadChannel, (event) => {
    const context = getContext();
    return context && loadProviderStatuses
      ? createProviderStatusLoadHandler(context.window, context.trustedUrl, loadProviderStatuses)(event as never)
      : null;
  });
  ipc.handle(providerStatusSaveChannel, (event, statuses) => {
    const context = getContext();
    return context && saveProviderStatuses
      ? createProviderStatusSaveHandler(context.window, context.trustedUrl, saveProviderStatuses)(event as never, statuses)
      : false;
  });
};
