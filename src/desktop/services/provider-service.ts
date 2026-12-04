import type { GeneratedImage } from '../../features/providers/adapter';
import { createProviderAdapterResolver } from '../provider-adapter-resolver';
import { loadProviderConfigs } from '../security/provider-config';
import type { SystemCredentialStore } from '../security/credentials';
import type { ProviderBatchRequest, ProviderBatchResponse } from '../../features/image-tools/worker';
import { abortable } from '../../features/tasks/cancellation';

export type ProviderServiceDependencies = {
  credentialStore: Pick<SystemCredentialStore, 'getCredential'>;
  providerConfigPath: string;
  generatedImageBytes: (image: GeneratedImage, signal?: AbortSignal) => Promise<{ bytes: Uint8Array; mimeType: string }>;
  environment?: { baseUrl?: string; apiKey?: string };
};

/** Main-process provider boundary used by image-tool workers. */
export const createProviderService = (dependencies: ProviderServiceDependencies) => ({
  executeImageTool: async (request: ProviderBatchRequest): Promise<ProviderBatchResponse> => {
    request.signal?.throwIfAborted();
    const executor = request.job.executor;
    if (!executor || executor.kind !== 'provider' || !executor.connectionId) throw new Error('CONNECTION_REQUIRED');
    const savedConfig = (await loadProviderConfigs(dependencies.providerConfigPath))[executor.connectionId as 'openai-compatible'];
    if (!savedConfig) throw new Error('PROVIDER_NOT_CONFIGURED');
    const adapter = await createProviderAdapterResolver({
      connectionId: executor.connectionId,
      config: savedConfig,
      environment: dependencies.environment ?? { baseUrl: process.env.DESIGNHUB_PROVIDER_BASE_URL, apiKey: process.env.DESIGNHUB_PROVIDER_API_KEY },
      getCredential: async (account) => dependencies.credentialStore.getCredential?.(account) ?? null,
    })();
    if (!adapter.editImage) throw new Error('IMAGE_CAPABILITY_UNAVAILABLE');
    const result = await abortable(request.signal, () => adapter.editImage!({
      prompt: `Batch ${request.job.tool}`,
      image: new Blob([new Uint8Array(request.sourceBytes).buffer as ArrayBuffer], { type: 'image/*' }),
      tool: request.job.tool as import('../../features/image-tools/target').ImageTool,
      toolParams: request.job.params,
      ...(executor.modelId ? { model: executor.modelId } : {}),
      requiresTransparency: request.job.tool === 'remove-background',
      bytes: request.sourceBytes.byteLength,
      ...(typeof request.job.params.width === 'number' ? { width: request.job.params.width } : {}),
      ...(typeof request.job.params.height === 'number' ? { height: request.job.params.height } : {}),
    }, request.signal));
    if (!result.images[0]) throw new Error('IMAGE_RESULT_EMPTY');
    const generated = await abortable(request.signal, () => dependencies.generatedImageBytes(result.images[0]!, request.signal));
    return {
      bytes: generated.bytes,
      ...(result.remoteRequestId ? { remoteRequestId: result.remoteRequestId } : {}),
      supportsRemoteCancellation: result.supportsRemoteCancellation === true,
      supportsStatusQuery: result.supportsStatusQuery === true,
      cost: result.cost,
    };
  },
});
