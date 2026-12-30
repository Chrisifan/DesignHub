import { useEffect, useRef, useState } from 'react';

import type { Locale } from '../../app/i18n';
import { Badge, Button, Field, IconButton, Modal, Select, t } from '../../app/studio/ui';
import { OverlayPresence, PopoverPresence } from '../../app/studio/overlay';
import { normalizeProviderConfig, providerCredentialAccount, type ImageTransport, type ProviderCapability, type ProviderConfig, type ProviderConfigMap, type ProviderProfile, type ProviderSearchCapability } from './config';
import type { GeneratedImage } from './adapter';
import type { ConversationTestResult, ImageGenerationTestResult } from '../agent/task-service';
import type { ProviderConnection } from './connection';
import { ProviderModelManager } from './ProviderModelManager';
import { providerSearchFeedback } from './search-feedback';
import type { ProviderDiscoveryDraft } from './config';

export type ProviderSettingsProps = {
  locale: Locale;
  connections: readonly ProviderConnection[];
  onStoreCredential: (connectionId: string, secret: string) => Promise<boolean>;
  onDeleteCredential: (connectionId: string) => Promise<boolean>;
  onCheckCredential?: (connectionId: string) => Promise<boolean>;
  configs?: ProviderConfigMap;
  onSaveProviderConfig?: (connectionId: string, config: ProviderConfig) => Promise<boolean>;
  onTestConversation?: (connectionId: string, input: { model?: string }) => Promise<ConversationTestResult | null>;
  onTestImageGeneration?: (connectionId: string, input: { prompt: string; model?: string; size?: string }) => Promise<ImageGenerationTestResult | null>;
  defaultProviderId?: string;
  onSetDefaultProvider?: (connectionId: string) => Promise<boolean>;
  onRemoveProvider?: (connectionId: string, profile?: ProviderProfile, purpose?: import('./model-configuration').ModelPurpose) => Promise<boolean>;
  onDiscoverModels?: (connectionId: string, draft?: ProviderDiscoveryDraft) => Promise<string[] | null>;
  onTestNativeSearch?: (connectionId: string) => Promise<ProviderSearchCapability | null>;
  activeProfile?: ProviderProfile;
  conversationOnly?: boolean;
  modelManagementMode?: boolean;
  onActiveProfileChange?: (profile: ProviderProfile) => void;
  onActionsChange?: (actions: ProviderSettingsActions | null) => void;
};

export type ProviderSettingsActions = {
  saveConfig: () => Promise<void>;
  canSaveConfig: boolean;
  testConversation: () => void;
  showTestConversation: boolean;
  canTestConversation: boolean;
  testImageGeneration: () => void;
  testBusy: boolean;
  showTestImage: boolean;
  canTestImage: boolean;
};

type ConversationDraft = {
  baseUrl: string;
  models: Record<'conversation' | 'vision-analysis', string>;
  availableModels: string[];
};

type ImageDraft = {
  baseUrl: string;
  imageTransport: ImageTransport;
  models: Record<'image-generation' | 'image-editing', string>;
};

type ProviderConfigDraft = {
  conversation: ConversationDraft;
  image: ImageDraft;
};

const emptyProviderConfigs: ProviderConfigMap = {};
const providerSelectionStorageKey = 'designhub.provider-selection.conversation';
const readStoredProviderSelection = (): string | undefined => {
  try { return localStorage.getItem(providerSelectionStorageKey) ?? undefined; } catch { return undefined; }
};
const profiles: readonly ProviderProfile[] = ['conversation', 'image'];
const maskedSecret = '********';
const connectionTestPrompts = [
  'A clean editorial poster with a single orange chair on a pale blue background',
  'A warm still life of a ceramic vase, folded paper and a green leaf in soft daylight',
  'A geometric abstract composition in cobalt blue, vermilion and cream with crisp edges',
];

const emptyConfigDraft = (): ProviderConfigDraft => ({
  conversation: { baseUrl: '', models: { conversation: '', 'vision-analysis': '' }, availableModels: [] },
  image: { baseUrl: '', imageTransport: 'images', models: { 'image-generation': '', 'image-editing': '' } },
});

const providerBaseUrls: Partial<Record<string, string>> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
};

const configDraftFrom = (config: ProviderConfig | undefined, connectionId: string): ProviderConfigDraft => {
  const normalized = config ? normalizeProviderConfig(config) : null;
  const defaultBaseUrl = providerBaseUrls[connectionId] ?? '';
  return {
    conversation: {
      baseUrl: normalized?.conversation.baseUrl || defaultBaseUrl,
      models: {
        conversation: normalized?.conversation.models.conversation ?? '',
        'vision-analysis': normalized?.conversation.models['vision-analysis'] ?? '',
      },
      availableModels: normalized?.conversation.availableModels ? [...normalized.conversation.availableModels] : [],
    },
    image: {
      baseUrl: normalized?.image.baseUrl ?? '',
      imageTransport: normalized?.image.imageTransport ?? 'images',
      models: {
        'image-generation': normalized?.image.models['image-generation'] ?? '',
        'image-editing': normalized?.image.models['image-editing'] ?? '',
      },
    },
  };
};

const modelLabel = (locale: Locale, capability: ProviderCapability): string => {
  if (capability === 'conversation') return t(locale, '对话模型', 'Conversation model');
  if (capability === 'vision-analysis') return t(locale, '视觉模型', 'Vision model');
  if (capability === 'image-generation') return t(locale, '生成模型', 'Image generation model');
  return t(locale, '编辑模型', 'Image editing model');
};

const profileTitle = (locale: Locale, profile: ProviderProfile): string => profile === 'conversation'
  ? t(locale, '对话与视觉', 'Conversation and vision')
  : t(locale, '图片生成与编辑', 'Image generation and editing');

const testErrorMessage = (locale: Locale, error: unknown, profile: ProviderProfile): string => {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const message = raw.replace(/[\r\n\t]+/gu, ' ').trim().slice(0, 320);
  const tlsCode = message.match(/\b(?:DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|ERR_TLS_CERT_ALTNAME_INVALID|CERT_HAS_EXPIRED|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|UNABLE_TO_VERIFY_LEAF_SIGNATURE)\b/u)?.[0];
  if (message.includes('PROVIDER_TLS_ERROR') || tlsCode || /(?:certificate|self[- ]signed|TLS|SSL)/iu.test(message)) {
    return t(
      locale,
      `TLS 证书校验失败，请求尚未发送到服务端的 HTTP 接口。${tlsCode ? `证书错误：${tlsCode}。` : ''}`,
      `TLS certificate validation failed before an HTTP request was sent.${tlsCode ? ` Certificate error: ${tlsCode}.` : ''}`,
    );
  }
  if (message.includes('PROVIDER_API_KEY_REQUIRED')) {
    return t(locale, '未找到已保存的 API 密钥，请求尚未发出。请重新保存密钥后再试。', 'No saved API key was available. The request was not sent. Save the key again and retry.');
  }
  if (message.includes('SYSTEM_CREDENTIAL_STORE_READ_FAILED')) {
    return t(locale, '无法从系统安全存储读取 API 密钥，请求尚未发出。请重新保存密钥。', 'The API key could not be read from secure storage. The request was not sent. Save the key again.');
  }
  if (message.includes('PROVIDER_BASE_URL_REQUIRED') || message.includes('INVALID_PROVIDER_CONFIG')) {
    return t(locale, '连接地址配置无效，请求尚未发出。请保存当前配置后重试。', 'The connection URL configuration is invalid. The request was not sent. Save the current configuration and retry.');
  }
  if (message.includes('PROVIDER_CONFIG_SAVE_FAILED')) {
    return t(locale, '当前连接配置未能保存，因此未执行测试。', 'The current connection configuration could not be saved, so the test was not run.');
  }
  if (message.includes('PROVIDER_TEST_TIMEOUT')) {
    return t(locale, '连接测试超时，请检查网络或服务状态。', 'The connection test timed out. Check the network or provider status.');
  }
  const label = profile === 'conversation'
    ? t(locale, '对话连接测试失败', 'Conversation connection test failed')
    : t(locale, '图片生成连接测试失败', 'Image generation connection test failed');
  return message ? `${label}: ${message}` : `${label}。`;
};

const ProviderSettingsForm = ({
  locale,
  connections,
  onStoreCredential,
  onDeleteCredential,
  onCheckCredential,
  configs = emptyProviderConfigs,
  onSaveProviderConfig,
  onTestConversation,
  onTestImageGeneration,
  defaultProviderId,
  onSetDefaultProvider,
  onRemoveProvider,
  onDiscoverModels,
  onTestNativeSearch,
  activeProfile,
  conversationOnly = false,
  modelManagementMode = false,
  onActionsChange,
}: ProviderSettingsProps) => {
  const [selectedId, setSelectedId] = useState(() => readStoredProviderSelection() ?? defaultProviderId ?? connections[0]?.id ?? '');
  const [configured, setConfigured] = useState<Record<ProviderProfile, boolean>>({ conversation: false, image: false });
  const [secrets, setSecrets] = useState<Record<ProviderProfile, string>>({ conversation: '', image: '' });
  const [message, setMessage] = useState('');
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState<ImageGenerationTestResult | null>(null);
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
  const [discoveringModels, setDiscoveringModels] = useState(false);
  const [nativeSearchStatus, setNativeSearchStatus] = useState<ProviderSearchCapability['status']>();
  const [testingNativeSearch, setTestingNativeSearch] = useState(false);
  const [keyRevealed, setKeyRevealed] = useState(false);
  const [providerQuery, setProviderQuery] = useState('');
  const [providerDetailOpen, setProviderDetailOpen] = useState(() => connections.length <= 1 || activeProfile !== undefined);
  const [addProviderMode, setAddProviderMode] = useState<'catalog' | 'custom'>('catalog');
  const [addingProvider, setAddingProvider] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<ProviderConnection>();
  const [removingProvider, setRemovingProvider] = useState(false);
  const [manualModel, setManualModel] = useState('');
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [configDraft, setConfigDraft] = useState<ProviderConfigDraft>(() => emptyConfigDraft());
  const credentialRevision = useRef(0);
  const defaultProviderIdRef = useRef(defaultProviderId ?? connections[0]?.id ?? '');
  const providerSelectionTouched = useRef(false);
  useEffect(() => {
    if (!providerSelectionTouched.current && !readStoredProviderSelection() && defaultProviderId) {
      defaultProviderIdRef.current = defaultProviderId;
      setSelectedId(defaultProviderId);
    }
  }, [defaultProviderId]);
  useEffect(() => {
    if (connections.some((connection) => connection.id === selectedId)) return;
    const fallback = connections.find((connection) => connection.id === (activeProfile === 'image' ? 'openai-compatible' : defaultProviderId)) ?? connections[0];
    if (fallback) setSelectedId(fallback.id);
  }, [activeProfile, connections, defaultProviderId, selectedId]);
  const effectiveSelectedId = activeProfile === 'image' ? 'openai-compatible' : selectedId;
  const activeSelected = connections.find((connection) => connection.id === effectiveSelectedId)
    ?? connections.find((connection) => connection.id === (activeProfile === 'image' ? 'openai-compatible' : defaultProviderId))
    ?? connections[0];
  const currentSelectedId = activeSelected?.id ?? effectiveSelectedId;
  const currentProvider = useRef(currentSelectedId);
  currentProvider.current = currentSelectedId;
  const availableProfiles = conversationOnly || activeSelected && ['openai', 'anthropic', 'gemini'].includes(activeSelected.id) ? ['conversation'] as const : profiles;
  const selectedConfig = configs[currentSelectedId as keyof ProviderConfigMap];
  const visibleProfiles: readonly ProviderProfile[] = activeProfile ? (activeProfile === 'image' ? ['image'] : activeSelected && ['openai', 'anthropic', 'gemini'].includes(activeSelected.id) ? ['conversation'] : [activeProfile]) : availableProfiles;
  const applyConfigured = (next: Record<ProviderProfile, boolean>): void => {
    setConfigured(next);
    setSecrets((current) => {
      const updated = { ...current };
      profiles.forEach((profile) => {
        if (!next[profile]) updated[profile] = '';
        else if (!updated[profile]) updated[profile] = maskedSecret;
      });
      return updated;
    });
  };

  useEffect(() => {
    if (!currentSelectedId) return undefined;
    if (!onCheckCredential) {
      const fallback = activeSelected?.status === 'connected';
      applyConfigured({ conversation: fallback, image: fallback });
      return undefined;
    }
    applyConfigured({ conversation: false, image: false });
    const revision = credentialRevision.current;
    let cancelled = false;
    void Promise.all(profiles.map(async (profile) => [profile, await onCheckCredential(providerCredentialAccount(currentSelectedId, profile))] as const))
      .then((entries) => {
        if (cancelled || revision !== credentialRevision.current) return;
        applyConfigured(Object.fromEntries(entries) as Record<ProviderProfile, boolean>);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [onCheckCredential, currentSelectedId]);

  useEffect(() => {
    setConfigDraft(configDraftFrom(selectedConfig, currentSelectedId));
    setTestResult(null);
    setNativeSearchStatus(selectedConfig?.nativeSearch?.model === selectedConfig?.conversation.models.conversation ? selectedConfig?.nativeSearch?.status : undefined);
    setMessage('');
  }, [selectedConfig, currentSelectedId]);
  useEffect(() => { setDiscoveredModels([]); }, [currentSelectedId]);
  useEffect(() => {
    setProviderDetailOpen(activeProfile !== undefined || connections.length <= 1);
    setProviderQuery('');
    setManualModel('');
    setModelMenuOpen(false);
  }, [activeProfile, connections.length]);

  const configFromDraft = (): ProviderConfig | null => {
    const conversationModels: ProviderConfig['conversation']['models'] = {};
    (['conversation', 'vision-analysis'] as const).forEach((capability) => {
      const model = configDraft.conversation.models[capability].trim();
      if (model) conversationModels[capability] = model;
    });
    const imageModels: ProviderConfig['image']['models'] = {};
    (['image-generation', 'image-editing'] as const).forEach((capability) => {
      const model = configDraft.image.models[capability].trim();
      if (model) imageModels[capability] = model;
    });
    const previous = configs[currentSelectedId as keyof ProviderConfigMap]?.nativeSearch;
    const conversationBaseUrl = configDraft.conversation.baseUrl;
    const conversationModel = conversationModels.conversation;
    const preserveNativeSearch = previous && previous.model === conversationModel && configs[currentSelectedId as keyof ProviderConfigMap]?.conversation.baseUrl === conversationBaseUrl
      ? { nativeSearch: previous }
      : {};
    return normalizeProviderConfig({
      conversation: { baseUrl: configDraft.conversation.baseUrl, models: conversationModels, ...(configDraft.conversation.availableModels.length ? { availableModels: [...new Set(configDraft.conversation.availableModels)] } : {}) },
      image: { baseUrl: configDraft.image.baseUrl, imageTransport: configDraft.image.imageTransport, models: imageModels },
      ...preserveNativeSearch,
      ...(selectedConfig?.displayName ? { displayName: selectedConfig.displayName } : {}),
      ...(selectedConfig?.toolCapabilities ? { toolCapabilities: selectedConfig.toolCapabilities } : {}),
    });
  };

  const addManualModel = (value: string): void => {
    const model = value.trim();
    if (!model || configDraft.conversation.availableModels.includes(model)) return;
    setConfigDraft((current) => ({
      ...current,
      conversation: {
        ...current.conversation,
        models: { ...current.conversation.models, conversation: current.conversation.models.conversation || model },
        availableModels: [...current.conversation.availableModels, model],
      },
    }));
    setManualModel('');
    setMessage(t(locale, `已添加 ${model}`, `Added ${model}`));
  };

  const persistConfig = async (config: ProviderConfig): Promise<boolean> => {
    if (!activeSelected || !onSaveProviderConfig) return false;
    const saved = await onSaveProviderConfig(activeSelected.id, config).catch(() => false);
    if (saved) setMessage(t(locale, '连接配置已保存。', 'Connection configuration saved.'));
    return saved;
  };

  const saveConfig = async () => {
    if (!activeSelected || !onSaveProviderConfig) return;
    const config = configFromDraft();
    if (!config) {
      setMessage(t(locale, '请填写有效服务地址。', 'Enter valid service URLs.'));
      return;
    }
    if (activeProfile !== 'image' && secrets.conversation && secrets.conversation !== maskedSecret) {
      const stored = await onStoreCredential(providerCredentialAccount(activeSelected.id, 'conversation'), secrets.conversation).catch(() => false);
      if (!stored) {
        setMessage(t(locale, '密钥未能保存到系统安全存储。', 'The API key could not be saved to secure storage.'));
        return;
      }
      setConfigured((current) => ({ ...current, conversation: true }));
      setSecrets((current) => ({ ...current, conversation: maskedSecret }));
    }
    const saved = await persistConfig(config);
    if (saved && addingProvider) { setAddingProvider(false); setProviderDetailOpen(false); }
    setMessage(saved ? t(locale, '连接配置已保存。', 'Connection configuration saved.') : t(locale, '无法保存连接配置，请重试。', 'Connection configuration could not be saved. Try again.'));
  };

  const submitCredential = async (profile: ProviderProfile) => {
    if (!activeSelected || !secrets[profile] || secrets[profile] === maskedSecret) return;
    const account = providerCredentialAccount(activeSelected.id, profile);
    const stored = await onStoreCredential(account, secrets[profile]);
    credentialRevision.current += 1;
    setSecrets((current) => ({ ...current, [profile]: stored || configured[profile] ? maskedSecret : '' }));
    if (stored) setConfigured((current) => ({ ...current, [profile]: true }));
    setMessage(
      stored
        ? t(locale, '凭据已保存到系统安全存储。', 'Credential saved to system secure storage.')
        : t(locale, '无法保存凭据，请检查系统安全存储。', 'Credential could not be saved. Check system secure storage.'),
    );
  };

  const removeCredential = async (profile: ProviderProfile) => {
    if (!activeSelected) return;
    const deleted = await onDeleteCredential(providerCredentialAccount(activeSelected.id, profile));
    credentialRevision.current += 1;
    if (deleted) {
      setConfigured((current) => ({ ...current, [profile]: false }));
      setSecrets((current) => ({ ...current, [profile]: '' }));
    }
    setMessage(
      deleted
        ? t(locale, '凭据已删除。', 'Credential deleted.')
        : t(locale, '无法删除凭据，请重试。', 'Credential could not be deleted. Try again.'),
    );
  };

  const discoverModels = async (): Promise<void> => {
    if (!activeSelected || !onDiscoverModels || !configured.conversation) return;
    const providerId = activeSelected.id;
    setDiscoveringModels(true);
    setMessage('');
    try {
      const config = configFromDraft();
      if (!config || !await persistConfig(config)) throw new Error('PROVIDER_CONFIG_SAVE_FAILED');
      const models = await onDiscoverModels(providerId);
      if (currentProvider.current !== providerId) return;
      if (!models) throw new Error('PROVIDER_MODEL_LIST_FAILED');
      setDiscoveredModels(models);
      setMessage(models.length ? t(locale, `已读取 ${models.length} 个模型，可从列表选择或手动输入。`, `Loaded ${models.length} models. Choose one or enter a model ID.`) : t(locale, '服务商没有返回模型；仍可手动填写模型 ID。', 'The provider returned no models. You can still enter model IDs manually.'));
    } catch { setMessage(t(locale, '读取模型列表失败；请检查服务地址、密钥或手动填写模型 ID。', 'Could not load models. Check the endpoint or key, or enter model IDs manually.')); }
    finally { setDiscoveringModels(false); }
  };

  const testNativeSearch = async (): Promise<void> => {
    if (!activeSelected || !onTestNativeSearch) return;
    const providerId = activeSelected.id;
    setTestingNativeSearch(true);
    setMessage('');
    try {
      const config = configFromDraft();
      const model = config?.conversation.models.conversation;
      if (!config || !model || !await persistConfig(config)) throw new Error('PROVIDER_CONFIG_SAVE_FAILED');
      const result = await onTestNativeSearch(providerId);
      if (currentProvider.current !== providerId) return;
      if (!result) throw new Error('PROVIDER_SEARCH_PROBE_FAILED');
      const verified = { ...config, nativeSearch: { model, status: result.status, testedAt: new Date().toISOString(), ...(result.reason ? { reason: result.reason } : {}) } };
      if (!await persistConfig(verified)) throw new Error('PROVIDER_CONFIG_SAVE_FAILED');
      setNativeSearchStatus(result.status);
      setMessage(providerSearchFeedback(locale, result));
    } catch { setMessage(t(locale, '原生搜索测试失败；请检查服务商、模型和密钥。', 'Native search test failed. Check the provider, model and key.')); }
    finally { setTestingNativeSearch(false); }
  };

  const testConversation = async (): Promise<void> => {
    if (!activeSelected || !onTestConversation || !configured.conversation || !configDraft.conversation.baseUrl.trim()) return;
    setTestBusy(true);
    try {
      if (onSaveProviderConfig) {
        const config = configFromDraft();
        if (!config || !await onSaveProviderConfig(activeSelected.id, config).catch(() => false)) throw new Error('PROVIDER_CONFIG_SAVE_FAILED');
      }
      const model = configDraft.conversation.models.conversation.trim();
      const result = await onTestConversation(activeSelected.id, model ? { model } : {});
      if (!result) throw new Error('CONVERSATION_TEST_FAILED');
      setMessage(t(locale, '对话连接测试成功。', 'Conversation connection test succeeded.'));
    } catch (error) {
      setMessage(testErrorMessage(locale, error, 'conversation'));
    } finally {
      setTestBusy(false);
    }
  };

  const testImageGeneration = async (): Promise<void> => {
    if (!activeSelected || !onTestImageGeneration || !configured.image || !configDraft.image.baseUrl.trim()) return;
    setTestBusy(true);
    setTestResult(null);
    const prompt = connectionTestPrompts[Math.floor(Math.random() * connectionTestPrompts.length)] ?? connectionTestPrompts[0];
    try {
      if (onSaveProviderConfig) {
        const config = configFromDraft();
        if (!config || !await onSaveProviderConfig(activeSelected.id, config).catch(() => false)) throw new Error('PROVIDER_CONFIG_SAVE_FAILED');
      }
      const result = await onTestImageGeneration(activeSelected.id, {
        prompt,
        ...(configDraft.image.models['image-generation'].trim() ? { model: configDraft.image.models['image-generation'].trim() } : {}),
        size: '1024x1024',
      });
      if (!result?.image) throw new Error('IMAGE_RESULT_EMPTY');
      setTestResult(result);
      setMessage(t(locale, '图片生成连接测试成功。', 'Image generation connection test succeeded.'));
    } catch (error) {
      setMessage(testErrorMessage(locale, error, 'image'));
    } finally {
      setTestBusy(false);
    }
  };

  const saveConfigRef = useRef(saveConfig);
  const testConversationRef = useRef(testConversation);
  const testImageGenerationRef = useRef(testImageGeneration);
  saveConfigRef.current = saveConfig;
  testConversationRef.current = testConversation;
  testImageGenerationRef.current = testImageGeneration;
  const canSaveConfig = Boolean(onSaveProviderConfig);
  const showTestConversation = activeProfile === 'conversation' && Boolean(onTestConversation);
  const canTestConversation = Boolean(showTestConversation && configured.conversation && configDraft.conversation.baseUrl.trim());
  const showTestImage = activeProfile === 'image' && Boolean(onTestImageGeneration);
  const canTestImage = Boolean(showTestImage && configured.image && configDraft.image.baseUrl.trim());

  useEffect(() => {
    onActionsChange?.({
      saveConfig: () => saveConfigRef.current(),
      canSaveConfig,
      testConversation: () => { void testConversationRef.current(); },
      showTestConversation,
      canTestConversation,
      testImageGeneration: () => { void testImageGenerationRef.current(); },
      testBusy,
      showTestImage,
      canTestImage,
    });
  }, [canSaveConfig, canTestConversation, canTestImage, onActionsChange, showTestConversation, showTestImage, testBusy]);
  useEffect(() => () => onActionsChange?.(null), [onActionsChange]);

  const testImageSource = (image: GeneratedImage): string | undefined => {
    if (image.base64) return image.base64.startsWith('data:') ? image.base64 : `data:${image.mimeType ?? 'image/png'};base64,${image.base64}`;
    return image.url;
  };

  const renderProfile = (profile: ProviderProfile) => {
    const isImage = profile === 'image';
    const profileDraft = configDraft[profile];
    const modelCapabilities = isImage ? (['image-generation', 'image-editing'] as const) : (['vision-analysis'] as const);
    return (
      <section key={profile} className="provider-profile-section" aria-labelledby={`provider-${profile}-title`}>
        {!modelManagementMode && <div className="provider-profile-heading">
          <div className="provider-profile-title-row">
            <h3 id={`provider-${profile}-title`}>{profileTitle(locale, profile)}</h3>
            <Badge tone={configured[profile] && (activeSelected?.profileStatuses?.[profile] ?? 'connected') === 'connected' ? 'success' : activeSelected?.profileStatuses?.[profile] === 'error' ? 'error' : ''}>
              {configured[profile]
                ? activeSelected?.profileStatuses?.[profile] === 'error'
                  ? t(locale, '连接失败', 'Connection failed')
                  : activeSelected?.profileStatuses?.[profile] === 'unknown'
                    ? t(locale, '待测试', 'Not tested')
                    : t(locale, '已连接', 'Connected')
                : t(locale, '未配置', 'Not configured')}
            </Badge>
          </div>
          <span className="provider-profile-capabilities">{isImage ? t(locale, '图片生成、图片编辑', 'Image generation and editing') : t(locale, '对话、视觉分析', 'Conversation and vision analysis')}</span>
        </div>}
        {!isImage && <section className="provider-model-catalog" aria-label={t(locale, '模型列表', 'Models')}>
          {modelManagementMode && <>
            <div className="provider-add-mode" role="tablist" aria-label={t(locale, '添加方式', 'Add method')}>
              <button type="button" role="tab" aria-selected={addProviderMode === 'catalog'} disabled={!addingProvider} onClick={() => { setAddProviderMode('catalog'); if (currentSelectedId === 'openai-compatible') setSelectedId('openai'); }}>{t(locale, '第三方服务', 'Third-party provider')}</button>
              <button type="button" role="tab" aria-selected={addProviderMode === 'custom'} disabled={!addingProvider} onClick={() => { setAddProviderMode('custom'); setSelectedId('openai-compatible'); }}>{t(locale, '自定义 API', 'Custom model API')}</button>
            </div>
            <div className="provider-settings-legacy-picker"><Field label={t(locale, '服务商', 'Provider')}><Select ariaLabel={t(locale, '服务商', 'Provider')} disabled={!addingProvider || discoveringModels} value={currentSelectedId} onChange={setSelectedId} options={connections.filter((connection) => addProviderMode === 'custom' ? connection.id === 'openai-compatible' : connection.id !== 'openai-compatible').map((connection) => ({ value: connection.id, label: connection.label }))} /></Field></div>
          </>}
          <div className="provider-model-catalog-heading"><strong>{t(locale, '模型列表', 'Models')}</strong><span>{configDraft.conversation.availableModels.length}</span>
            {onDiscoverModels && <Button type="button" variant="secondary" busy={discoveringModels} disabled={discoveringModels || !configured.conversation && !secrets.conversation.trim() || !profileDraft.baseUrl.trim()} onClick={() => { void discoverModels(); }}>{discoveringModels ? t(locale, '正在获取…', 'Fetching…') : t(locale, '获取可用模型', 'Fetch available models')}</Button>}
          </div>
          <div className="provider-model-combobox-row">
            <Field label={t(locale, '输入模型 ID', 'Enter a model ID')}>
              <input aria-label={t(locale, '输入模型 ID', 'Enter a model ID')} role="combobox" aria-expanded={modelMenuOpen} aria-controls={`provider-model-options-${currentSelectedId}`} value={manualModel} onFocus={() => setModelMenuOpen(true)} onChange={(event) => { setManualModel(event.target.value); setModelMenuOpen(true); }} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addManualModel(manualModel); } if (event.key === 'Escape' && modelMenuOpen) { event.preventDefault(); event.stopPropagation(); setModelMenuOpen(false); } }} placeholder={t(locale, '选择或输入模型 ID', 'Choose or enter a model ID')} autoComplete="off" />
              <PopoverPresence>{modelMenuOpen && <div id={`provider-model-options-${currentSelectedId}`} className="provider-model-options" role="listbox" aria-label={t(locale, '可用模型', 'Available models')}>
                {discoveredModels.filter((model) => !manualModel.trim() || model.toLowerCase().includes(manualModel.trim().toLowerCase())).map((model) => <button type="button" role="option" aria-selected="false" aria-disabled={configDraft.conversation.availableModels.includes(model)} key={model} disabled={configDraft.conversation.availableModels.includes(model)} onClick={() => { addManualModel(model); setModelMenuOpen(false); }}><span>{model}</span>{configDraft.conversation.availableModels.includes(model) ? <small>{t(locale, '已添加', 'Added')}</small> : null}</button>)}
                {!discoveredModels.length && <p>{t(locale, '获取模型后可在此选择；也可以直接输入模型 ID。', 'Fetch models to choose here, or type a model ID.')}</p>}
              </div>}</PopoverPresence>
            </Field>
            <Button type="button" variant="secondary" disabled={!manualModel.trim() || configDraft.conversation.availableModels.includes(manualModel.trim())} onClick={() => {
              addManualModel(manualModel);
            }}>{t(locale, '添加模型', 'Add model')}</Button>
          </div>
          {discoveredModels.length > 0 && <small role="status">{t(locale, `读取到 ${discoveredModels.length} 个模型。`, `Found ${discoveredModels.length} models.`)}</small>}
          {new Set([...configDraft.conversation.availableModels, configDraft.conversation.models.conversation].filter(Boolean)).size ? <fieldset className="provider-configured-model-list"><legend>{t(locale, '已添加的模型', 'Added models')}</legend>
            {[...new Set([...configDraft.conversation.availableModels, configDraft.conversation.models.conversation].filter(Boolean))].map((model) => <div className="provider-configured-model-row" key={model}><label><input type="radio" name={`default-model-${currentSelectedId}`} checked={configDraft.conversation.models.conversation === model} onChange={() => { setConfigDraft((current) => ({ ...current, conversation: { ...current.conversation, models: { ...current.conversation.models, conversation: model } } })); setNativeSearchStatus(undefined); }} /><code>{model}</code><span>{configDraft.conversation.models.conversation === model ? t(locale, '默认模型', 'Default model') : ''}</span></label><IconButton name="trash-2" label={t(locale, `移除 ${model}`, `Remove ${model}`)} onClick={() => setConfigDraft((current) => {
              const availableModels = current.conversation.availableModels.filter((item) => item !== model);
              const { conversation, ...otherModels } = current.conversation.models;
              const models = { ...otherModels, conversation: current.conversation.models.conversation === model ? availableModels[0] ?? '' : conversation ?? '' };
              return { ...current, conversation: { ...current.conversation, availableModels, models } };
            })} /></div>)}
          </fieldset> : <p className="provider-model-empty">{t(locale, '还没有模型。可以手动添加，或从服务读取。', 'No models yet. Add one manually or fetch from the provider.')}</p>}
        </section>}
        {(!modelManagementMode || addingProvider && addProviderMode === 'custom') && <Field label={isImage ? t(locale, '图片服务地址', 'Image base URL') : t(locale, '对话服务地址', 'Conversation base URL')} helpLabel={t(locale, '服务地址说明', 'About the service URL')} help={t(locale, '仅支持 HTTPS，或本机 HTTP 服务。', 'HTTPS is required except for a local HTTP service.')}>
          <input id={isImage ? 'provider-image-base-url' : undefined} aria-label={isImage ? t(locale, '图片服务地址', 'Image base URL') : t(locale, '对话服务地址', 'Conversation base URL')} type="url" autoComplete="off" placeholder="https://api.example.com/v1" value={profileDraft.baseUrl} onChange={(event) => { setConfigDraft((current) => ({ ...current, [profile]: { ...current[profile], baseUrl: event.target.value } })); if (!isImage && event.target.value !== selectedConfig?.conversation.baseUrl) setNativeSearchStatus(undefined); }} />
        </Field>}
        {isImage && locale === 'zh-CN' && <label className="sr-only" aria-hidden="true" htmlFor="provider-image-base-url">Image base URL</label>}
        {isImage && <Field label={t(locale, '图片传输模式', 'Image transport')}>
          <Select ariaLabel={t(locale, '图片传输模式', 'Image transport')} value={configDraft.image.imageTransport} onChange={(value) => setConfigDraft((current) => ({ ...current, image: { ...current.image, imageTransport: value as ImageTransport } }))} options={[{ value: 'images', label: t(locale, '图片 API', 'Images API') }, { value: 'responses', label: t(locale, 'Responses 图像工具', 'Responses image tool') }]} />
        </Field>}
        {!modelManagementMode && <div className="provider-model-grid">
          {modelCapabilities.map((capability) => {
            const value = isImage
              ? configDraft.image.models[capability as 'image-generation' | 'image-editing']
              : configDraft.conversation.models[capability as 'conversation' | 'vision-analysis'];
            return (
              <Field key={capability} label={modelLabel(locale, capability)}>
                <input aria-label={modelLabel(locale, capability)} autoComplete="off" value={value} onChange={(event) => {
                  setConfigDraft((current) => ({
                  ...current,
                  [profile]: {
                    ...current[profile],
                    models: { ...current[profile].models, [capability]: event.target.value },
                  },
                  }));
                  setMessage('');
                }} />
              </Field>
            );
          })}
        </div>}
        {modelManagementMode && <details className="provider-model-custom-settings"><summary>{t(locale, '自定义设置', 'Custom settings')}</summary>
          <Field label={t(locale, '服务地址', 'API address')}><input aria-label={t(locale, '服务地址', 'API address')} type="url" autoComplete="url" spellCheck={false} placeholder="https://api.example.com/v1" value={profileDraft.baseUrl} onChange={(event) => setConfigDraft((current) => ({ ...current, conversation: { ...current.conversation, baseUrl: event.target.value } }))} /></Field>
          <Field label={t(locale, '视觉模型', 'Vision model')}><input aria-label={t(locale, '视觉模型', 'Vision model')} value={configDraft.conversation.models['vision-analysis']} onChange={(event) => setConfigDraft((current) => ({ ...current, conversation: { ...current.conversation, models: { ...current.conversation.models, 'vision-analysis': event.target.value } } }))} /></Field>
        </details>}
        <form onSubmit={(event) => { event.preventDefault(); void submitCredential(profile); }}>
          <Field label={<span className="provider-key-label">
            {modelManagementMode ? t(locale, 'API 密钥', 'API key') : t(locale, 'API 密钥', 'API key')}
            <Badge tone={configured[profile] ? 'success' : ''}>{configured[profile] ? t(locale, '密钥已保存', 'Key saved') : t(locale, '未保存密钥', 'No key saved')}</Badge>
          </span>} helpLabel={t(locale, 'API 密钥说明', 'About the API key')} help={t(locale, '输入后仅发送到桌面主进程并立即清空。', 'Sent to the desktop host and cleared immediately after saving.')}>
            <div className="provider-key-row">
              <input
                aria-label={`${profileTitle(locale, profile)} ${t(locale, 'API 密钥', 'API key')}`}
                type={modelManagementMode && keyRevealed ? 'text' : 'password'}
                autoComplete="off"
                placeholder={modelManagementMode && configured[profile] ? t(locale, '留空以继续使用已保存的密钥', 'Leave blank to keep the saved key') : configured[profile] ? t(locale, '输入新密钥以替换已保存密钥', 'Enter a new key to replace the saved key') : t(locale, '输入 API 密钥', 'Enter your API key')}
                value={secrets[profile]}
                onFocus={() => { if (secrets[profile] === maskedSecret) setSecrets((current) => ({ ...current, [profile]: '' })); }}
                onChange={(event) => setSecrets((current) => ({ ...current, [profile]: event.target.value }))}
                onBlur={() => { if (configured[profile] && !secrets[profile]) setSecrets((current) => ({ ...current, [profile]: maskedSecret })); }}
              />
              <div data-testid={`${profile}-key-actions`} className="provider-key-actions">
                {modelManagementMode ? <IconButton type="button" name={keyRevealed ? 'eye-off' : 'eye'} label={t(locale, keyRevealed ? '隐藏密钥' : '显示密钥', keyRevealed ? 'Hide key' : 'Show key')} onClick={() => setKeyRevealed((value) => !value)} /> : <>
                  <IconButton type="submit" name="save" label={t(locale, '保存密钥', 'Save key')} disabled={!secrets[profile] || secrets[profile] === maskedSecret} />
                  <IconButton type="button" name="trash-2" label={t(locale, '删除密钥', 'Delete key')} onClick={() => { void removeCredential(profile); }} />
                </>}
              </div>
            </div>
          </Field>
        </form>
        {modelManagementMode && <section className="provider-data-sharing-note"><strong>{t(locale, '对话数据发送范围', 'Conversation sharing scope')}</strong><p>{t(locale, `接收方：${activeSelected?.label ?? ''}`, `Recipient: ${activeSelected?.label ?? ''}`)}</p><code>{configDraft.conversation.baseUrl || t(locale, '服务地址', 'API address')}</code><p>{t(locale, '发送消息后，所选服务会收到你在所有项目中提交的想法、对话内容和附件；不会自动读取项目文件。', 'The selected provider receives the ideas, messages and attachments you submit across projects. Project files are not read automatically.')}</p></section>}
        {isImage && testResult && testImageSource(testResult.image) && <div className="provider-test-result">
          <img src={testImageSource(testResult.image)} alt={t(locale, '连接测试结果', 'Connection test result')} />
          <small>{t(locale, '临时预览', 'Temporary preview')}</small>
        </div>}
        {(!onActionsChange && ((!isImage && onTestConversation) || (isImage && onTestImageGeneration) || onSaveProviderConfig)) ? <div className="provider-profile-actions-row">
          {!isImage && onTestConversation && <Button type="button" variant="ai" icon="plug" disabled={testBusy || !configured.conversation || !configDraft.conversation.baseUrl.trim()} onClick={() => { void testConversation(); }}>
            {testBusy ? t(locale, '测试中…', 'Testing…') : t(locale, '测试连接', 'Test connection')}
          </Button>}
          {isImage && onTestImageGeneration && <div className="provider-test-actions">
            <Button type="button" variant="ai" icon="image" disabled={testBusy || !configured.image || !configDraft.image.baseUrl.trim()} onClick={() => { void testImageGeneration(); }}>
              {testBusy ? t(locale, '测试中…', 'Testing…') : t(locale, '测试生成', 'Test generation')}
            </Button>
            <small>{t(locale, '使用随机提示词生成一张临时预览，不会写入任务或素材库。', 'Generates one temporary preview with a random prompt; nothing is added to tasks or assets.')}</small>
          </div>}
          {onSaveProviderConfig && <div className="provider-config-actions"><Button type="button" variant="secondary" icon="save" onClick={() => { void saveConfig(); }}>{modelManagementMode ? t(locale, '同意并保存', 'Agree and save') : t(locale, '保存配置', 'Save config')}</Button></div>}
        </div> : null}
        {!isImage && activeSelected && onSetDefaultProvider && <div className="provider-profile-actions-row">
          {defaultProviderId === activeSelected.id
            ? <Badge tone="success">{t(locale, '默认对话服务商', 'Default conversation provider')}</Badge>
            : <Button type="button" variant="secondary" onClick={() => { void onSetDefaultProvider(activeSelected.id).then((saved) => { if (saved) { setSelectedId(activeSelected.id); setMessage(t(locale, '默认服务商已更新。', 'Default provider updated.')); } }); }}>{t(locale, '设为默认对话服务商', 'Set as default conversation provider')}</Button>}
        </div>}
        {!isImage && activeSelected && onTestNativeSearch && activeSelected.id !== 'openai-compatible' && <div className="provider-profile-actions-row">
          <Button type="button" variant="secondary" disabled={testingNativeSearch || !configured.conversation || !configDraft.conversation.models.conversation.trim()} onClick={() => { void testNativeSearch(); }}>
            {testingNativeSearch ? t(locale, '搜索测试中…', 'Testing search…') : t(locale, '测试联网搜索', 'Test web search')}
          </Button>
          {nativeSearchStatus && <Badge tone={nativeSearchStatus === 'supported' ? 'success' : nativeSearchStatus === 'unsupported' ? 'error' : ''}>{nativeSearchStatus === 'supported' ? t(locale, '已验证', 'Verified') : nativeSearchStatus === 'unsupported' ? t(locale, '不支持', 'Unsupported') : t(locale, '未验证', 'Unverified')}</Badge>}
          <small>{t(locale, '这会额外发送一次固定查询，服务商可能计费。', 'Sends one additional fixed query; provider usage charges may apply.')}</small>
        </div>}
      </section>
    );
  };

  const visibleConnections = connections.filter((connection) => {
    if (activeProfile === 'image' && connection.id !== 'openai-compatible') return false;
    const query = providerQuery.trim().toLowerCase();
    return !query || connection.label.toLowerCase().includes(query) || connection.id.toLowerCase().includes(query);
  });

  const providerRows = visibleConnections.map((connection) => {
    const configured = connection.profileStatuses?.conversation === 'connected' || connection.status === 'connected';
    const failed = connection.profileStatuses?.conversation === 'error' || connection.status === 'error';
    const providerConfig = configs[connection.id as keyof ProviderConfigMap];
    const providerModels = [...new Set([...(providerConfig?.conversation.availableModels ?? []), providerConfig?.conversation.models.conversation, providerConfig?.conversation.models['vision-analysis']].filter((model): model is string => Boolean(model)))];
    const selectProvider = () => {
      providerSelectionTouched.current = true;
      setAddingProvider(false);
      setSelectedId(connection.id);
      setProviderDetailOpen(true);
    };
    const isDefault = defaultProviderId === connection.id;
    return <div key={connection.id} className="provider-settings-row-shell">
      <button type="button" className={`provider-settings-row${currentSelectedId === connection.id ? ' is-selected' : ''}`} onClick={selectProvider}>
        <span className="provider-settings-row-copy"><strong>{connection.label}</strong><small>{providerModels.length ? `${providerModels[0]} · ${t(locale, `${providerModels.length} 个模型`, `${providerModels.length} models`)}` : t(locale, '尚无模型', 'No models')}</small></span>
        <span className={`provider-settings-key-dot${configured ? ' is-connected' : failed ? ' is-error' : ''}`} role="img" aria-label={configured ? t(locale, '密钥已保存', 'Key saved') : failed ? t(locale, '连接失败', 'Connection failed') : t(locale, '未配置', 'Not configured')} />
      </button>
      <div className="provider-settings-row-actions">
        {isDefault ? <span className="provider-settings-default" role="img" aria-label={t(locale, '默认服务商', 'Default provider')} title={t(locale, '默认服务商', 'Default provider')}>★</span> : <IconButton name="star" label={t(locale, '设为默认服务商', 'Make default provider')} disabled={!configured || !onSetDefaultProvider} onClick={() => { void onSetDefaultProvider?.(connection.id).then((saved) => { if (saved) setMessage(t(locale, '默认服务商已更新。', 'Default provider updated.')); }); }} />}
        <Button type="button" variant="secondary" onClick={selectProvider}>{t(locale, '编辑', 'Edit')}</Button>
        {onRemoveProvider && <IconButton name="trash-2" label={t(locale, `移除 ${connection.label}`, `Remove ${connection.label}`)} onClick={() => setRemoveTarget(connection)} />}
      </div>
    </div>;
  });

  return (
    <section className={`provider-settings${providerDetailOpen ? ' is-detail' : ' is-list'}`}>
      {connections.length === 0 ? (
        <p>{t(locale, '暂无可用连接适配器。', 'No connection adapters are available.')}</p>
      ) : !providerDetailOpen && activeProfile !== 'image' ? (
        <>
          {!modelManagementMode && <div className="provider-settings-toolbar">
            <label className="provider-settings-search"><span className="sr-only">{t(locale, '搜索服务商', 'Search providers')}</span><input type="search" aria-label={t(locale, '搜索服务商', 'Search providers')} value={providerQuery} onChange={(event) => setProviderQuery(event.target.value)} placeholder={t(locale, '搜索服务商', 'Search providers')} /></label>
            <Button type="button" variant="primary" onClick={() => { setAddingProvider(true); setProviderDetailOpen(true); setSelectedId(addProviderMode === 'custom' ? 'openai-compatible' : 'openai'); }}>{t(locale, '添加模型服务商', 'Add model provider')}</Button>
          </div>}
          <div className="provider-settings-group">{!modelManagementMode && <h3>{t(locale, '模型服务商', 'Model providers')} <span>{visibleConnections.length}</span></h3>}<div className="provider-settings-card">{providerRows}{modelManagementMode && <button type="button" className="provider-settings-add" onClick={() => { setAddingProvider(true); setProviderDetailOpen(true); setSelectedId(addProviderMode === 'custom' ? 'openai-compatible' : 'openai'); }}>＋ <span>{t(locale, '添加模型提供商', 'Add model provider')}</span></button>}</div></div>
        </>
      ) : (
        <>
          {connections.length > 1 && <div className="provider-settings-detail-head"><Button type="button" variant="ghost" onClick={() => { setProviderDetailOpen(false); setAddingProvider(false); }}>{t(locale, '返回服务商', 'Back to providers')}</Button><h2>{addingProvider ? t(locale, '添加模型服务商', 'Add model provider') : activeSelected?.label ?? t(locale, '服务商配置', 'Provider configuration')}</h2></div>}
          {addingProvider && <>
            <div className="provider-add-mode" role="tablist" aria-label={t(locale, '添加方式', 'Add method')}>
              <button type="button" role="tab" aria-selected={addProviderMode === 'catalog'} onClick={() => { setAddProviderMode('catalog'); if (currentSelectedId === 'openai-compatible') setSelectedId('openai'); }}>{t(locale, '第三方服务', 'Third-party provider')}</button>
              <button type="button" role="tab" aria-selected={addProviderMode === 'custom'} onClick={() => { setAddProviderMode('custom'); setSelectedId('openai-compatible'); }}>{t(locale, '自定义 API', 'Custom model API')}</button>
            </div>
            <div className="provider-settings-legacy-picker"><Field label={t(locale, '服务商', 'Provider')}><Select ariaLabel={t(locale, '服务商', 'Provider')} disabled={testBusy || discoveringModels || testingNativeSearch} value={currentSelectedId} onChange={(id) => { providerSelectionTouched.current = true; setSelectedId(id); }} options={connections.filter((connection) => addProviderMode === 'custom' ? connection.id === 'openai-compatible' : connection.id !== 'openai-compatible').map((connection) => ({ value: connection.id, label: connection.label }))} /></Field></div>
          </>}
          {activeSelected && <>
            {visibleProfiles.map(renderProfile)}
            {message && <p role="status">{message}</p>}
          </>}
        </>
      )}
      <OverlayPresence>{removeTarget && <Modal size="compact" title={t(locale, `移除 ${removeTarget.label}`, `Remove ${removeTarget.label}`)} locale={locale} onClose={() => { if (!removingProvider) setRemoveTarget(undefined); }} footer={<div className="dialog-actions"><Button type="button" variant="ghost" disabled={removingProvider} onClick={() => setRemoveTarget(undefined)}>{t(locale, '取消', 'Cancel')}</Button><Button type="button" busy={removingProvider} disabled={removingProvider} onClick={() => { setRemovingProvider(true); void onRemoveProvider?.(removeTarget.id).then((removed) => { if (removed) { setRemoveTarget(undefined); setProviderDetailOpen(false); } }).finally(() => setRemovingProvider(false)); }}>{t(locale, '移除', 'Remove')}</Button></div>}>
        <p>{t(locale, '移除后会删除此服务商已保存的密钥和对话模型配置。', 'This removes the saved key and conversation model configuration for this provider.')}</p>
      </Modal>}</OverlayPresence>
    </section>
  );
};

export const ProviderSettings = (props: ProviderSettingsProps) => props.modelManagementMode
  ? <ProviderModelManager {...props} />
  : <ProviderSettingsForm {...props} />;
