import { defaultAgentContext, type AgentSettings } from '../../platform/agent-contracts';
import { resolveModelContext, type ModelContextMetadata, type ModelContextResolution } from '../providers/model-context';
export type ResolvedAgentContext = Omit<ModelContextResolution, 'source'> & { source: ModelContextResolution['source'] | 'manual'; capacitySource: ModelContextResolution['source']; context: typeof defaultAgentContext };
export const agentContextMode = (settings: AgentSettings): 'auto' | 'manual' => settings.contextMode ?? (settings.context && Object.keys(defaultAgentContext).some(key => settings.context![key as keyof typeof defaultAgentContext] !== defaultAgentContext[key as keyof typeof defaultAgentContext]) ? 'manual' : 'auto');
export const resolveAgentContext = (settings: AgentSettings, model: { modelId: string; metadata?: ModelContextMetadata } = { modelId: '' }): ResolvedAgentContext => {
  const capacity = resolveModelContext(model);
  const manual = agentContextMode(settings) === 'manual';
  const configured = settings.context ?? defaultAgentContext;
  const providerLimit = capacity.source === 'provider';
  const modelContextTokens = manual ? Math.min(configured.modelContextTokens, providerLimit ? capacity.contextWindow! : configured.modelContextTokens) : capacity.contextWindow ?? defaultAgentContext.modelContextTokens;
  const reservedOutputTokens = Math.max(256, Math.min(manual ? configured.reservedOutputTokens : 4096, !manual || providerLimit ? capacity.maxOutputTokens ?? 2000000 : 2000000, manual ? modelContextTokens - 1024 : Math.floor(modelContextTokens / 4)));
  const safety = Math.min(2048, Math.max(256, Math.floor(modelContextTokens * 0.02)));
  const maxInputTokens = Math.max(256, Math.min(manual ? configured.maxInputTokens : capacity.contextWindow ? 64000 : defaultAgentContext.maxInputTokens, !manual || providerLimit ? capacity.maxInputTokens ?? 2000000 : 2000000, modelContextTokens - reservedOutputTokens - safety));
  return { ...capacity, source: manual ? 'manual' : capacity.source, capacitySource: capacity.source, context: { modelContextTokens, reservedOutputTokens, maxInputTokens } };
};
