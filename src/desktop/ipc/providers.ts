import { normalizeProviderConfig, normalizeProviderConfigSaveInput, providerConnectionIds, type ProviderConnectionId, type ProviderConfigMap, type ProviderConfigSaveInput, type ProviderSearchCapability } from '../../features/providers/config';
import type { ProviderConnectionStatusMap } from '../../features/providers/status';
import { isTrustedProjectLibraryRequest } from './workspace';

export const providerConfigLoadChannel = 'provider:config-load';
export const providerConfigSaveChannel = 'provider:config-save';
export const providerStatusLoadChannel = 'provider:status-load';
export const providerStatusSaveChannel = 'provider:status-save';
export const providerModelDiscoveryChannel = 'provider:model-discovery';
export const providerSearchProbeChannel = 'provider:search-probe';

type ProviderSender = { mainFrame: { url: string }; getURL: () => string };
type ProviderRequest = { sender: ProviderSender; senderFrame: { url: string } | null };
type ProviderWindow = { webContents: ProviderSender };

export const createProviderConfigLoadHandler = (
  window: ProviderWindow,
  trustedUrl: string,
  loadConfigs: () => Promise<ProviderConfigMap>,
) => async (event: ProviderRequest): Promise<ProviderConfigMap | null> => {
  if (!isTrustedProjectLibraryRequest(event, window, trustedUrl)) return null;
  return loadConfigs();
};

export const createProviderConfigSaveHandler = (
  window: ProviderWindow,
  trustedUrl: string,
  saveConfig: (input: ProviderConfigSaveInput) => Promise<boolean>,
) => async (event: ProviderRequest, input: unknown): Promise<boolean> => {
  if (!isTrustedProjectLibraryRequest(event, window, trustedUrl)) return false;
  const normalized = normalizeProviderConfigSaveInput(input);
  if (!normalized) return false;
  return saveConfig(normalized);
};

export const createProviderStatusLoadHandler = (
  window: ProviderWindow,
  trustedUrl: string,
  loadStatuses: () => Promise<ProviderConnectionStatusMap>,
) => async (event: ProviderRequest): Promise<ProviderConnectionStatusMap | null> => {
  if (!isTrustedProjectLibraryRequest(event, window, trustedUrl)) return null;
  return loadStatuses();
};

export const createProviderStatusSaveHandler = (
  window: ProviderWindow,
  trustedUrl: string,
  saveStatuses: (statuses: ProviderConnectionStatusMap) => Promise<boolean>,
) => async (event: ProviderRequest, statuses: unknown): Promise<boolean> => {
  if (!isTrustedProjectLibraryRequest(event, window, trustedUrl)) return false;
  if (!statuses || typeof statuses !== 'object' || Array.isArray(statuses)) return false;
  return saveStatuses(statuses as ProviderConnectionStatusMap);
};

export const createProviderModelDiscoveryHandler = (
  window: ProviderWindow,
  trustedUrl: string,
  discover: (connectionId: ProviderConnectionId, draft?: import('../../features/providers/config').ProviderDiscoveryDraft) => Promise<string[]>,
) => async (event: ProviderRequest, input: unknown): Promise<string[] | null> => {
  if (!isTrustedProjectLibraryRequest(event, window, trustedUrl) || !input || typeof input !== 'object' || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some((key) => !['connectionId', 'draft'].includes(key)) || typeof value.connectionId !== 'string' || !providerConnectionIds.includes(value.connectionId as ProviderConnectionId)) return null;
  if (value.draft === undefined) return discover(value.connectionId as ProviderConnectionId);
  if (!value.draft || typeof value.draft !== 'object' || Array.isArray(value.draft)) return null;
  const draft = value.draft as Record<string, unknown>;
  if (Object.keys(draft).some((key) => !['baseUrl', 'apiKey', 'profile'].includes(key)) || typeof draft.baseUrl !== 'string'
    || draft.apiKey !== undefined && (typeof draft.apiKey !== 'string' || draft.apiKey.length > 8192 || /[\r\n\u0000]/u.test(draft.apiKey))) return null;
  if (draft.profile !== undefined && draft.profile !== 'conversation' && draft.profile !== 'image') return null;
  const config = normalizeProviderConfig({ conversation: { baseUrl: draft.baseUrl, models: {} }, image: { baseUrl: '', imageTransport: 'images', models: {} } });
  if (!config?.conversation.baseUrl) return null;
  return discover(value.connectionId as ProviderConnectionId, { baseUrl: config.conversation.baseUrl, ...(draft.profile === 'conversation' || draft.profile === 'image' ? { profile: draft.profile } : {}), ...(typeof draft.apiKey === 'string' ? { apiKey: draft.apiKey } : {}) });
};

export const createProviderSearchProbeHandler = (
  window: ProviderWindow,
  trustedUrl: string,
  probe: (connectionId: ProviderConnectionId) => Promise<ProviderSearchCapability>,
) => async (event: ProviderRequest, input: unknown): Promise<ProviderSearchCapability | null> => {
  if (!isTrustedProjectLibraryRequest(event, window, trustedUrl) || !input || typeof input !== 'object' || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  if (Object.keys(value).length !== 1 || typeof value.connectionId !== 'string' || !providerConnectionIds.includes(value.connectionId as ProviderConnectionId) || value.connectionId === 'openai-compatible') return null;
  return probe(value.connectionId as ProviderConnectionId);
};
