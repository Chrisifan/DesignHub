import { currentTraceContext } from './agent-diagnostics';
import { createOpenAICompatibleAdapter, providerCapabilities, type ChatStreamEvent, type ImageResponseLog, type MainOnlyAdapterOptions, type OpenAICompatibleAdapter, type ProviderRequestLog } from '../features/providers/adapter';
import { defaultProviderToolCapabilities, type NativeProviderType, type ProviderConfig, type ProviderConnectionId, type ProviderProfile } from '../features/providers/config';
import { createNativeChatAdapter } from '../features/providers/native-adapters';
import { resolveProviderCredential } from './security/keyring-credentials';

export type ProviderAdapterResolverOptions = {
  connectionId: ProviderConnectionId | string;
  config?: ProviderConfig;
  environment?: { baseUrl?: string; apiKey?: string };
  getCredential: (account: string) => Promise<string | null>;
  fetch?: typeof fetch;
  createAdapter?: (options: MainOnlyAdapterOptions) => OpenAICompatibleAdapter;
  onImageResponse?: (record: ImageResponseLog) => void | Promise<void>;
  onProviderRequest?: (record: ProviderRequestLog) => void | Promise<void>;
};

const profileConfig = (config: ProviderConfig | undefined, profile: ProviderProfile) => profile === 'conversation' ? config?.conversation : config?.image;

const forwardConversationStream = (adapterPromise: Promise<OpenAICompatibleAdapter>, request: Parameters<OpenAICompatibleAdapter['streamChat']>[0], signal?: AbortSignal): AsyncIterable<ChatStreamEvent> => ({
  [Symbol.asyncIterator]: () => {
    let iteratorPromise: Promise<AsyncIterator<ChatStreamEvent>> | undefined;
    const getIterator = (): Promise<AsyncIterator<ChatStreamEvent>> => {
      iteratorPromise ??= adapterPromise.then((adapter) => adapter.streamChat(request, signal)[Symbol.asyncIterator]());
      return iteratorPromise;
    };
    return { next: () => getIterator().then((iterator) => iterator.next()), return: async () => {
      if (iteratorPromise) await (await iteratorPromise).return?.();
      return { done: true, value: undefined };
    } };
  },
});

export const createProviderAdapterResolver = (options: ProviderAdapterResolverOptions): (() => Promise<OpenAICompatibleAdapter>) => {
  const createAdapter = options.createAdapter ?? createOpenAICompatibleAdapter;
  let conversationPromise: Promise<OpenAICompatibleAdapter> | undefined;
  let imagePromise: Promise<OpenAICompatibleAdapter> | undefined;

  const createProfileAdapter = async (profile: ProviderProfile): Promise<OpenAICompatibleAdapter> => {
    const configured = profileConfig(options.config, profile);
    const apiKey = await resolveProviderCredential({ getCredential: options.getCredential }, options.connectionId, profile)
      ?? options.environment?.apiKey
      ?? '';
    const adapterOptions: MainOnlyAdapterOptions = {
      baseUrl: configured?.baseUrl || options.environment?.baseUrl || '',
      apiKey,
      models: configured?.models,
      toolCapabilities: options.config?.toolCapabilities,
      ...(profile === 'image' && options.config?.image.modelCapabilities ? { imageModelCapabilities: options.config.image.modelCapabilities } : {}),
      ...(profile === 'image' && options.onImageResponse ? { onImageResponse: options.onImageResponse } : {}),
      getDiagnosticContext: currentTraceContext,
      ...(options.onProviderRequest ? { onProviderRequest: options.onProviderRequest } : {}),
      ...(options.fetch ? { fetch: options.fetch } : {}),
      ...(profile === 'image' ? { imageTransport: configured && 'imageTransport' in configured ? configured.imageTransport : 'images' } : {}),
    };
    if (profile === 'conversation' && ['openai', 'anthropic', 'gemini'].includes(options.connectionId)) {
      const native = createNativeChatAdapter({ provider: options.connectionId as Exclude<NativeProviderType, 'openai-compatible'>, baseUrl: adapterOptions.baseUrl, apiKey, models: configured?.models, onProviderRequest: options.onProviderRequest, getDiagnosticContext: currentTraceContext, ...(options.fetch ? { fetch: options.fetch } : {}) });
      const unavailable = async (): Promise<never> => { throw new Error('PROVIDER_CAPABILITY_UNAVAILABLE'); };
      return {
        capabilities: providerCapabilities,
        toolCapabilities: options.config?.toolCapabilities ?? defaultProviderToolCapabilities,
        ...native,
        generateImage: unavailable,
        editImage: unavailable,
      };
    }
    return createAdapter(adapterOptions);
  };

  const getProfileAdapter = (profile: ProviderProfile): Promise<OpenAICompatibleAdapter> => {
    if (profile === 'conversation') {
      if (!conversationPromise) {
        const retryable = createProfileAdapter(profile).catch((error: unknown) => {
          if (conversationPromise === retryable) conversationPromise = undefined;
          throw error;
        });
        conversationPromise = retryable;
      }
      return conversationPromise;
    }
    if (!imagePromise) {
      const retryable = createProfileAdapter(profile).catch((error: unknown) => {
        if (imagePromise === retryable) imagePromise = undefined;
        throw error;
      });
      imagePromise = retryable;
    }
    return imagePromise;
  };

  return async () => ({
    capabilities: providerCapabilities,
    toolCapabilities: options.config?.toolCapabilities ?? defaultProviderToolCapabilities,
    chat: (request, signal) => getProfileAdapter('conversation').then((adapter) => adapter.chat(request, signal)),
    streamChat: (request, signal) => forwardConversationStream(getProfileAdapter('conversation'), request, signal),
    analyzeVision: (request, signal) => getProfileAdapter('conversation').then((adapter) => adapter.analyzeVision(request, signal)),
    generateImage: (request, signal) => getProfileAdapter('image').then((adapter) => adapter.generateImage(request, signal)),
    editImage: (request, signal) => getProfileAdapter('image').then((adapter) => adapter.editImage(request, signal)),
    resolveImageOperations: async (capability, model) => (await getProfileAdapter('image')).resolveImageOperations?.(capability, model),
  });
};
