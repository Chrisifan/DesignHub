import { randomUUID } from 'node:crypto';
import type { EvidenceSource } from '../../features/agent/evidence';
import type { ProviderConnectionId, ProviderSearchReason } from '../../features/providers/config';
import type { ProviderRequestLog } from '../../features/providers/adapter';
import type { TraceContext } from '../../features/agent/diagnostics';
import { withDeadline } from '../../features/agent/execution-policy';

export type ProviderSearchProbeResult = { status: 'supported' | 'unsupported' | 'unverified'; sources: EvidenceSource[]; reason?: ProviderSearchReason };
type SearchOptions = { connectionId: ProviderConnectionId; baseUrl: string; apiKey: string; model: string; query: string; timeoutMs?: number; fetch?: typeof fetch; signal?: AbortSignal; onProviderRequest?: (record: ProviderRequestLog) => void | Promise<void>; getDiagnosticContext?: () => TraceContext };
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const supported = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !/^(?:localhost|.*\.(?:local|internal|test|invalid))$/iu.test(parsed.hostname) && !/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(parsed.hostname);
  } catch { return false; }
};
const textFrom = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value.flatMap((entry) => isRecord(entry) && typeof entry.text === 'string' ? [entry.text] : []).join('\n').slice(0, 12_000);
};
const source = (url: string, title: string, excerpt: string): EvidenceSource => ({ id: `source-${randomUUID()}`, title: title.slice(0, 500) || new URL(url).hostname, url, excerpt: excerpt.slice(0, 12_000) || 'Source returned by the provider native search tool.', retrievedAt: new Date().toISOString(), trust: 'external-untrusted' });
const openAiSources = (payload: Record<string, unknown>): EvidenceSource[] => {
  const output = Array.isArray(payload.output) ? payload.output : [];
  const summaries = output.flatMap((entry) => isRecord(entry) && Array.isArray(entry.content) ? entry.content.flatMap((part) => isRecord(part) && typeof part.text === 'string' ? [part.text] : []) : []).join('\n').slice(0, 12_000);
  const rows = output.flatMap((entry) => isRecord(entry) && Array.isArray(entry.content) ? entry.content : []);
  const found = rows.flatMap((part) => isRecord(part) && Array.isArray(part.annotations) ? part.annotations : []).flatMap((annotation) => {
    if (!isRecord(annotation) || annotation.type !== 'url_citation' || typeof annotation.url !== 'string') return [];
    return supported(annotation.url) ? [source(annotation.url, typeof annotation.title === 'string' ? annotation.title : '', summaries)] : [];
  });
  const searchSources = output.flatMap((entry) => isRecord(entry) && entry.type === 'web_search_call' && entry.status === 'completed' && isRecord(entry.action)
    ? [...(Array.isArray(entry.action.sources) ? entry.action.sources : []), ...(typeof entry.action.url === 'string' ? [{ url: entry.action.url }] : [])] : []);
  return unique([...found, ...searchSources.flatMap((item) => isRecord(item) && typeof item.url === 'string' && supported(item.url) ? [source(item.url, typeof item.title === 'string' ? item.title : '', summaries)] : [])]);
};
const anthropicSources = (payload: Record<string, unknown>): EvidenceSource[] => {
  const blocks = Array.isArray(payload.content) ? payload.content : [];
  const summaries = blocks.flatMap((block) => isRecord(block) && typeof block.text === 'string' ? [block.text] : []).join('\n').slice(0, 12_000);
  const rows = blocks.flatMap((block) => isRecord(block) && block.type === 'web_search_tool_result' && Array.isArray(block.content) ? block.content : []);
  return unique(rows.flatMap((row) => isRecord(row) && typeof row.url === 'string' && supported(row.url) ? [source(row.url, typeof row.title === 'string' ? row.title : '', summaries)] : []));
};
const geminiSources = (payload: Record<string, unknown>): EvidenceSource[] => {
  const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
  const first = isRecord(candidates[0]) ? candidates[0] : {};
  const metadata = isRecord(first.groundingMetadata) ? first.groundingMetadata : {};
  const content = isRecord(first.content) ? first.content : {};
  const excerpt = textFrom(content.parts);
  const chunks = Array.isArray(metadata.groundingChunks) ? metadata.groundingChunks : [];
  return unique(chunks.flatMap((chunk) => {
    const web = isRecord(chunk) && isRecord(chunk.web) ? chunk.web : {};
    return typeof web.uri === 'string' && supported(web.uri) ? [source(web.uri, typeof web.title === 'string' ? web.title : '', excerpt)] : [];
  }));
};
const unique = (sources: EvidenceSource[]): EvidenceSource[] => [...new Map(sources.map((item) => [item.url, item])).values()].slice(0, 5);

/** Calls a provider's native search surface. A 2xx response without citations is inconclusive, never proof of support. */
export const searchProviderWeb = (options: SearchOptions): Promise<ProviderSearchProbeResult> => withDeadline(options.signal, options.timeoutMs ?? 30_000, 'PROVIDER_SEARCH_TIMEOUT', async (signal) => {
  if (options.connectionId === 'openai-compatible') throw new Error('PROVIDER_SEARCH_UNSUPPORTED');
  if (!options.apiKey.trim() || !options.baseUrl.trim() || !options.model.trim()) throw new Error('PROVIDER_SEARCH_CONFIG_REQUIRED');
  const root = options.baseUrl.replace(/\/+$/u, '');
  const fetcher = options.fetch ?? fetch;
  const query = options.query.trim().slice(0, 1000);
  const requestId = randomUUID();
  const startedAt = Date.now();
  const context = options.getDiagnosticContext?.() ?? {};
  const redact = (value: string) => value.replaceAll(options.apiKey, '[redacted]').replaceAll(query || '\u0000', '[redacted]');
  let url: string;
  let headers: Record<string, string>;
  let body: Record<string, unknown>;
  if (options.connectionId === 'openai') {
    url = `${root}/responses`;
    headers = { authorization: `Bearer ${options.apiKey}`, 'content-type': 'application/json' };
    body = { model: options.model, input: query, tools: [{ type: 'web_search' }], tool_choice: { type: 'web_search' }, include: ['web_search_call.action.sources'], stream: false };
  } else if (options.connectionId === 'anthropic') {
    url = `${root}/messages`;
    headers = { 'content-type': 'application/json', 'x-api-key': options.apiKey, 'anthropic-version': '2023-06-01' };
    body = { model: options.model, max_tokens: 512, messages: [{ role: 'user', content: query }], tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 1 }] };
  } else {
    url = `${root}/models/${encodeURIComponent(options.model)}:generateContent`;
    headers = { 'content-type': 'application/json', 'x-goog-api-key': options.apiKey };
    body = { contents: [{ role: 'user', parts: [{ text: query }] }], tools: [{ google_search: {} }] };
  }
  const path = options.connectionId === 'openai' ? '/responses' : options.connectionId === 'anthropic' ? '/messages' : '/models/:model:generateContent';
  const log = async (details: Omit<ProviderRequestLog, 'requestId' | 'path' | 'capability' | 'durationMs'>): Promise<void> => {
    try {
      await options.onProviderRequest?.({ ...context, requestId, path, capability: 'web-search', model: redact(options.model), endpointHost: redact(new URL(url).hostname), durationMs: Math.max(0, Date.now() - startedAt), ...details });
    } catch { /* Diagnostic storage must not change a search result. */ }
  };
  await log({ outcome: 'started' });
  let failureLogged = false;
  try {
    const response = await fetcher(url, { method: 'POST', headers: { ...headers, 'x-client-request-id': requestId }, body: JSON.stringify(body), signal, redirect: 'error' });
    signal.throwIfAborted();
    const responseHeaders = Object.fromEntries(['content-type', 'x-request-id', 'request-id', 'cf-ray'].flatMap((name) => {
      const value = response.headers.get(name);
      return value && value.length <= 512 && !value.includes(options.apiKey) && (!query || !value.includes(query)) ? [[name, value]] : [];
    }));
    await log({ outcome: 'response_received', status: response.status, responseHeaders });
    let raw: unknown;
    let invalidJson = false;
    try { raw = await response.json(); } catch { invalidJson = true; }
    signal.throwIfAborted();
    const payload = isRecord(raw) ? raw : {};
    const knownKeys = new Set(['id', 'object', 'model', 'status', 'output', 'choices', 'error', 'content', 'candidates', 'usage', 'created']);
    const responseKeys = [...new Set(Object.keys(payload).map((key) => knownKeys.has(key) ? key : 'other'))].sort();
    if (!response.ok) {
      const message = JSON.stringify(payload).toLowerCase();
      const unsupportedTool = response.status === 400 && !/tool_choice|tool choice/u.test(message) && /unknown tool|unsupported tool|tool.{0,60}not supported|(?:web_search|google_search|google search).{0,60}(?:unsupported|not supported)/u.test(message);
      const code = unsupportedTool ? 'PROVIDER_SEARCH_UNSUPPORTED' : `PROVIDER_SEARCH_HTTP_${response.status}`;
      await log({ outcome: 'http_error', status: response.status, responseHeaders, responseKeys, error: { code, kind: 'http', status: response.status, requestId }, ...(unsupportedTool ? { searchStatus: 'unsupported' as const } : {}) });
      failureLogged = true;
      if (unsupportedTool) return { status: 'unsupported', sources: [] };
      throw new Error(code);
    }
    const output = options.connectionId === 'openai' ? payload.output : options.connectionId === 'anthropic' ? payload.content : payload.candidates;
    const rows = Array.isArray(output) ? output.filter(isRecord) : [];
    const knownTypes = new Set(['web_search_call', 'message', 'reasoning', 'function_call', 'server_tool_use', 'web_search_tool_result', 'text']);
    const responseOutputTypes = [...new Set(rows.flatMap((row) => typeof row.type === 'string' ? [knownTypes.has(row.type) ? row.type : 'other'] : []))];
    const grounding = isRecord(rows[0]?.groundingMetadata) ? rows[0].groundingMetadata : {};
    const searchEvents = options.connectionId === 'openai' ? rows.filter((row) => row.type === 'web_search_call')
      : options.connectionId === 'anthropic' ? rows.filter((row) => row.type === 'web_search_tool_result')
        : Array.isArray(grounding.webSearchQueries) && grounding.webSearchQueries.length || Array.isArray(grounding.groundingChunks) && grounding.groundingChunks.length ? [grounding] : [];
    const executed = options.connectionId !== 'openai' ? searchEvents.length > 0 : searchEvents.some((row) => row.status === 'completed');
    const searchEventStatuses = searchEvents.map((row) => options.connectionId !== 'openai' ? 'completed' : row.status === undefined ? 'missing' : ['completed', 'in_progress', 'failed', 'incomplete'].includes(String(row.status)) ? String(row.status) : 'other');
    const parsedSources = options.connectionId === 'openai' ? openAiSources(payload) : options.connectionId === 'anthropic' ? anthropicSources(payload) : geminiSources(payload);
    const sources = parsedSources.filter((item) => !item.url.includes(options.apiKey)).map((item) => ({ ...item, title: item.title.replaceAll(options.apiKey, '[redacted]'), excerpt: item.excerpt.replaceAll(options.apiKey, '[redacted]') }));
    const reason: ProviderSearchReason | undefined = invalidJson ? 'invalid-json' : !Array.isArray(output) ? 'unexpected-response' : !executed ? 'no-search-call' : !sources.length ? 'no-sources' : undefined;
    const result: ProviderSearchProbeResult = { status: reason ? 'unverified' : 'supported', sources, ...(reason ? { reason } : {}) };
    await log({ outcome: invalidJson || reason === 'unexpected-response' ? 'invalid_response' : 'success', status: response.status, responseHeaders, responseKeys, responseOutputTypes, searchEventCount: searchEvents.length, searchEventStatuses, searchSourceCount: sources.length, searchStatus: result.status, ...(reason ? { searchReason: reason } : {}) });
    return result;
  } catch (error) {
    const timedOut = signal.aborted && !options.signal?.aborted && signal.reason instanceof Error && signal.reason.message === 'PROVIDER_SEARCH_TIMEOUT';
    if (!failureLogged) await log({ outcome: signal.aborted && !timedOut ? 'cancelled' : 'network_error', error: { code: timedOut ? 'PROVIDER_SEARCH_TIMEOUT' : signal.aborted ? 'CANCELLED' : 'PROVIDER_SEARCH_REQUEST_FAILED', requestId } });
    signal.throwIfAborted();
    if (failureLogged) throw error;
    throw new Error('PROVIDER_SEARCH_REQUEST_FAILED');
  }
});

export const probeProviderNativeSearch = (options: Omit<SearchOptions, 'query'>): Promise<ProviderSearchProbeResult> => searchProviderWeb({ ...options, query: 'Use the native web search tool now to find one recent official software release note. Return one source URL with a citation. Do not answer from memory.' });
