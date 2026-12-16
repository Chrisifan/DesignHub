import { normalizeProviderConfig, type ImageTransport, type ProviderCapability, type ProviderConfig, type ProviderModelConfig, type ProviderProfile } from './config';

export const modelCapabilities: readonly { id: ProviderCapability; zh: string; en: string }[] = [
  { id: 'conversation', zh: '规划模型', en: 'Planning' },
  { id: 'vision-analysis', zh: '视觉分析模型', en: 'Vision analysis' },
  { id: 'image-generation', zh: '图片生成', en: 'Image generation' },
  { id: 'image-editing', zh: '图片编辑', en: 'Image editing' },
];
export type ModelPurpose = Exclude<ProviderCapability, 'image-editing'>;
export const modelPurposes: readonly { id: ModelPurpose; zh: string; en: string }[] = modelCapabilities.filter(({ id }) => id !== 'image-editing').map(item => item.id === 'image-generation' ? { id: 'image-generation', zh: '图像生成与编辑', en: 'Image generation & editing' } : item) as readonly { id: ModelPurpose; zh: string; en: string }[];
export const modelPurposeProfile = (purpose: ProviderCapability): ProviderProfile => purpose.startsWith('image-') ? 'image' : 'conversation';
export const profilePurposes = (profile: ProviderProfile) => modelCapabilities.filter(({ id }) => modelPurposeProfile(id) === profile);
export const configurationModels = (config: ProviderConfig | undefined, profile: ProviderProfile): string[] => [...new Set([
  ...(config?.[profile].availableModels ?? []), ...Object.values(config?.[profile].models ?? {}),
])];

type ProfileDraft = { baseUrl: string; catalog: readonly string[]; assignments: ProviderModelConfig; imageTransport?: ImageTransport; keyChanged?: boolean };
/** Update one credential scope without replacing the other scope's endpoint/models. */
export const updateModelProfile = (previous: ProviderConfig | undefined, profile: ProviderProfile, draft: ProfileDraft): ProviderConfig => {
  const config: ProviderConfig = previous ?? { conversation: { baseUrl: '', models: {} }, image: { baseUrl: '', imageTransport: 'images', models: {} } };
  const assignments = Object.fromEntries(profilePurposes(profile).flatMap(({ id }) => draft.assignments[id] ? [[id, draft.assignments[id]]] : []));
  const next: ProviderConfig = profile === 'image'
    ? { ...config, image: { baseUrl: draft.baseUrl, imageTransport: draft.imageTransport ?? config.image.imageTransport, models: assignments, availableModels: draft.catalog,
      ...(!draft.keyChanged && draft.baseUrl.trim().replace(/\/+$/u, '') === config.image.baseUrl && config.image.modelCapabilities
        && (draft.imageTransport ?? config.image.imageTransport) === config.image.imageTransport ? { modelCapabilities: config.image.modelCapabilities } : {}),
    } }
    : { ...config, conversation: { baseUrl: draft.baseUrl, models: assignments, availableModels: draft.catalog,
      ...(config.conversation.modelLimits === undefined ? {} : { modelLimits: !draft.keyChanged && draft.baseUrl.trim().replace(/\/+$/u, '') === config.conversation.baseUrl ? config.conversation.modelLimits : {} }),
      ...(!draft.keyChanged && draft.baseUrl.trim().replace(/\/+$/u, '') === config.conversation.baseUrl && config.conversation.modelLimitsScope ? { modelLimitsScope: config.conversation.modelLimitsScope } : {}),
    } };
  if (profile === 'conversation' && (draft.keyChanged || draft.baseUrl.trim().replace(/\/+$/u, '') !== config.conversation.baseUrl || draft.assignments.conversation !== config.conversation.models.conversation)) delete next.nativeSearch;
  const normalized = normalizeProviderConfig(next);
  if (!normalized) throw new Error('INVALID_PROVIDER_CONFIG');
  return normalized;
};


/** A purpose changes only its own assignment; provider credentials/endpoints remain shared. */
export const updateModelPurpose = (previous: ProviderConfig | undefined, purpose: ModelPurpose, draft: ProfileDraft): ProviderConfig => {
  if (purpose === 'image-generation') return updateModelProfile(previous, 'image', draft);
  return updateModelProfile(previous, 'conversation', { ...draft, assignments: { ...previous?.conversation.models, [purpose]: draft.assignments[purpose] } });
};

export const removeModelPurpose = (previous: ProviderConfig, purpose: ModelPurpose): ProviderConfig => {
  if (purpose === 'image-generation') return { ...previous, image: { baseUrl: '', imageTransport: previous.image.imageTransport, models: {} } };
  const models = { ...previous.conversation.models };
  const removed = models[purpose];
  delete models[purpose];
  const catalog = configurationModels(previous, 'conversation').filter(model => model !== removed || Object.values(models).includes(model));
  const next: ProviderConfig = { ...previous, conversation: Object.keys(models).length ? { ...previous.conversation, models, ...(catalog.length ? { availableModels: catalog } : {}) } : { baseUrl: '', models: {} } };
  if (purpose === 'conversation') delete next.nativeSearch;
  return next;
};
