import type { ProviderConnectionId } from '../../features/providers/config';
import { withDeadline } from '../../features/agent/execution-policy';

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
export const discoverProviderModels = ({ connectionId, baseUrl, apiKey, fetch: fetcher = fetch }: Options): Promise<string[]> => withDeadline(undefined, 20_000, 'PROVIDER_MODEL_LIST_TIMEOUT', async (signal) => {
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
  return normalizeModels(payload, connectionId);
});
