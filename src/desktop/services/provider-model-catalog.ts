import type { ProviderConnectionId } from '../../features/providers/config';
import { withDeadline } from '../../features/agent/execution-policy';
import { normalizeModelContextMetadata, type ModelContextMetadata } from '../../features/providers/model-context';

type Options = { connectionId: ProviderConnectionId; baseUrl: string; apiKey: string; fetch?: typeof fetch };
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const normalizeModels = (payload: Record<string, unknown>, connectionId: ProviderConnectionId): string[] => {
  const rows = connectionId === 'gemini' ? payload.models : payload.data;
  if (!Array.isArray(rows)) throw new Error('PROVIDER_MODEL_LIST_INVALID');
  return [...new Set(rows.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' && typeof entry.name !== 'string') return [];
    if (connectionId === 'gemini' && Array.isArray(entry.supportedGenerationMethods) && !entry.supportedGenerationMethods.includes('generateContent')) return [];
    const id = typeof entry.id === 'string' ? entry.id : String(entry.name).replace(/^models\//u, '');
    return id.length > 0 && id.length <= 200 ? [id] : [];
  }))].slice(0, 500);
};

/** Fetches a public model catalog for a selected provider; manual model entry remains the UI fallback. */
export const discoverProviderModelCatalog = ({ connectionId, baseUrl, apiKey, fetch: fetcher = fetch }: Options): Promise<{ models: string[]; limits: Record<string, ModelContextMetadata> }> => withDeadline(undefined, 20_000, 'PROVIDER_MODEL_LIST_TIMEOUT', async (signal) => {
  if (!baseUrl.trim() || !apiKey.trim()) throw new Error(!apiKey.trim() ? 'PROVIDER_API_KEY_REQUIRED' : 'PROVIDER_BASE_URL_REQUIRED');
  const root = baseUrl.replace(/\/+$/u, '');
  let url: string;
  const headers: Record<string, string> = {};
  if (connectionId === 'anthropic') {
    url = `${root}/models?limit=100`;
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
  } else if (connectionId === 'gemini') {
    url = `${root}/models?pageSize=100`;
    headers['x-goog-api-key'] = apiKey;
  } else {
    url = `${root}/models`;
    headers.authorization = `Bearer ${apiKey}`;
  }
  const response = await fetcher(url, { method: 'GET', headers, redirect: 'error', signal });
  if (!response.ok) throw new Error(`PROVIDER_MODEL_LIST_HTTP_${response.status}`);
  let payload: unknown;
  try { payload = await response.json(); } catch { throw new Error('PROVIDER_MODEL_LIST_INVALID'); }
  if (!isRecord(payload)) throw new Error('PROVIDER_MODEL_LIST_INVALID');
  const models = normalizeModels(payload, connectionId);
  const accepted = new Set(models);
  const rows = connectionId === 'gemini' ? payload.models : payload.data;
  const limits = new Map<string, ModelContextMetadata>();
  const tokenLimit = (...values: unknown[]) => values.flatMap(value => {
    const numeric = typeof value === 'string' && /^\d{3,7}$/u.test(value) ? Number(value) : value;
    return Number.isSafeInteger(numeric) && Number(numeric) >= 256 && Number(numeric) <= 2000000 ? [Number(numeric)] : [];
  })[0];
  for (const entry of rows as unknown[]) {
    if (!isRecord(entry) || limits.size >= 200) continue;
    const id = typeof entry.id === 'string' ? entry.id : typeof entry.name === 'string' ? entry.name.replace(/^models\//u, '') : '';
    if (!accepted.has(id) || limits.has(id)) continue;
    const top = isRecord(entry.top_provider) ? entry.top_provider : {};
    const properties = isRecord(entry.limits) ? entry.limits : {};
    const contextWindow = tokenLimit(entry.context_length, entry.context_window, entry.contextWindow, entry.max_context_tokens, entry.max_model_len, entry.inputTokenLimit, entry.max_input_tokens, top.context_length, properties.context_window);
    const maxInputTokens = tokenLimit(entry.max_input_tokens, entry.maxInputTokens, entry.inputTokenLimit, properties.max_input_tokens);
    const maxOutputTokens = tokenLimit(entry.max_output_tokens, entry.maxOutputTokens, entry.outputTokenLimit, entry.max_completion_tokens, top.max_completion_tokens, properties.max_output_tokens);
    const metadata = normalizeModelContextMetadata({ modelId: id, contextWindow, ...(maxInputTokens === undefined ? {} : { maxInputTokens }), ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }), fetchedAt: new Date().toISOString() });
    if (metadata) limits.set(id, metadata);
  }
  return { models, limits: Object.fromEntries(limits) };
});

export const discoverProviderModels = (options: Options): Promise<string[]> => discoverProviderModelCatalog(options).then(catalog => catalog.models);
