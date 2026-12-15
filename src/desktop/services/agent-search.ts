import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import sharp from 'sharp';
import type { EvidenceSource } from '../../features/agent/evidence';
import { withDeadline } from '../../features/agent/execution-policy';

export type AgentSearchSettings = { enabled: boolean; baseUrl: string };
export const agentSearchCredentialAccount = 'tavily:search';
export const defaultAgentSearchSettings: AgentSearchSettings = { enabled: false, baseUrl: 'https://api.tavily.com' };
export type AgentSearchOptions = {
  settings: AgentSearchSettings;
  getCredential: (account: string) => Promise<string | null>;
  fetch?: typeof fetch;
  resolveHost?: (hostname: string) => Promise<string[]>;
  timeoutMs?: number;
  maxResponseBytes?: number;
};
const publicAddress = (address: string): boolean => {
  if (isIP(address) === 6) return /^[23][0-9a-f]{3}:/iu.test(address) && !address.toLowerCase().startsWith('2001:db8:');
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split('.').map(Number);
  return a !== 0 && a !== 10 && a !== 127 && a! < 224
    && !(a === 100 && b! >= 64 && b! <= 127) && !(a === 169 && b === 254) && !(a === 172 && b! >= 16 && b! <= 31)
    && !(a === 192 && (b === 168 || b === 0)) && !(a === 198 && (b === 18 || b === 19));
};
const publicUrl = async (source: string, resolve: (hostname: string) => Promise<string[]>): Promise<string> => {
  let url: URL;
  try { url = new URL(source); } catch { throw new Error('SEARCH_URL_NOT_PUBLIC'); }
  const hostname = url.hostname.replace(/^\[|\]$/gu, '').toLowerCase().replace(/\.$/u, '');
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port && !['80', '443'].includes(url.port)
    || !hostname.includes('.') && !isIP(hostname) || /(?:^|\.)(?:localhost|local|internal|test|invalid)$/u.test(hostname)) throw new Error('SEARCH_URL_NOT_PUBLIC');
  const addresses = isIP(hostname) ? [hostname] : await resolve(hostname);
  // Fake-IP proxies preserve the original HTTPS hostname for routing and certificate
  // verification. Never allow this exception for literal IPs, HTTP, or private LAN IPs.
  const proxyAddress = (address: string) => url.protocol === 'https:' && !isIP(hostname) && /^198\.(?:18|19)\./u.test(address) && isIP(address) === 4;
  if (!addresses.length || addresses.some((address) => !publicAddress(address) && !proxyAddress(address))) throw new Error('SEARCH_URL_NOT_PUBLIC');
  url.hash = '';
  return url.href;
};
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const readBytes = async (response: Response, maximum: number, signal: AbortSignal): Promise<Uint8Array> => {
  if (Number(response.headers.get('content-length')) > maximum) throw new Error('SEARCH_RESPONSE_TOO_LARGE');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('SEARCH_RESPONSE_INVALID');
  const cancel = () => { void reader.cancel(signal.reason).catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const result = await reader.read();
      signal.throwIfAborted();
      if (result.done) break;
      size += result.value.byteLength;
      if (size > maximum) throw new Error('SEARCH_RESPONSE_TOO_LARGE');
      chunks.push(result.value);
    }
  } finally { signal.removeEventListener('abort', cancel); await reader.cancel().catch(() => undefined); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
};
export const createAgentSearch = (options: AgentSearchOptions) => {
  const resolve = options.resolveHost ?? (async (hostname: string) => (await lookup(hostname, { all: true, verbatim: true })).map(({ address }) => address));
  const maximum = options.maxResponseBytes ?? 1024 * 1024;
  const request = async (endpoint: 'search' | 'extract', body: Record<string, unknown>, signal?: AbortSignal): Promise<EvidenceSource[]> => withDeadline(signal, options.timeoutMs ?? 30000, 'SEARCH_TIMEOUT', async (child) => {
    if (!options.settings.enabled) throw new Error('SEARCH_NOT_CONFIGURED');
    if (!Number.isSafeInteger(maximum) || maximum <= 0) throw new Error('SEARCH_CONFIG_INVALID');
    let base: URL;
    try { base = new URL(options.settings.baseUrl); } catch { throw new Error('SEARCH_CONFIG_INVALID'); }
    if (base.protocol !== 'https:' || base.search || base.hash) throw new Error('SEARCH_CONFIG_INVALID');
    await publicUrl(base.href, resolve);
    const key = await options.getCredential(agentSearchCredentialAccount);
    if (!key?.trim()) throw new Error('SEARCH_CREDENTIAL_REQUIRED');
    const requested = endpoint === 'extract' ? await Promise.all((body.urls as string[]).map((url) => publicUrl(url, resolve))) : undefined;
    const response = await (options.fetch ?? fetch)(`${base.href.replace(/\/$/u, '')}/${endpoint}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, ...(requested ? { urls: requested } : {}) }), signal: child, redirect: 'error' });
    if (!response.ok) throw new Error(`SEARCH_HTTP_${response.status}`);
    const bytes = await readBytes(response, maximum, child);
    let payload: unknown;
    try { payload = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new Error('SEARCH_RESPONSE_INVALID'); }
    if (!record(payload) || !Array.isArray(payload.results)) throw new Error('SEARCH_RESPONSE_INVALID');
    const sources: EvidenceSource[] = [];
    for (const result of payload.results.slice(0, 5)) {
      if (!record(result) || typeof result.url !== 'string' || result.url.includes(key)) continue;
      let url: string;
      try { url = await publicUrl(result.url, resolve); } catch { continue; }
      if (requested && !requested.includes(url) || sources.some((source) => source.url === url)) continue;
      const content = endpoint === 'extract' ? result.raw_content : result.content;
      if (typeof content !== 'string' || !content.trim()) continue;
      const redact = (text: string): string => text.replaceAll(key, '[redacted]');
      sources.push({ id: `source-${crypto.randomUUID()}`, title: redact(typeof result.title === 'string' && result.title.trim() ? result.title.slice(0, 500) : new URL(url).hostname), url, excerpt: redact(content.slice(0, 12000)), retrievedAt: new Date().toISOString(), trust: 'external-untrusted' });
    }
    child.throwIfAborted();
    return sources;
  }).catch((error: unknown) => {
    signal?.throwIfAborted();
    if (error instanceof Error && /^SEARCH_[A-Z0-9_]+$/u.test(error.message)) throw error;
    throw new Error('SEARCH_REQUEST_FAILED');
  });
  return {
    readImage: (url: string, signal?: AbortSignal): Promise<{ base64: string; mimeType: string }> => withDeadline(signal, options.timeoutMs ?? 30000, 'SEARCH_TIMEOUT', async (child) => {
      if (!options.settings.enabled) throw new Error('SEARCH_NOT_CONFIGURED');
      const checked = await publicUrl(url, resolve);
      const response = await (options.fetch ?? fetch)(checked, { signal: child, redirect: 'error' });
      if (!response.ok) throw new Error(`SEARCH_HTTP_${response.status}`);
      if (!/^image\/(?:png|jpeg|webp|gif|avif)(?:;|$)/iu.test(response.headers.get('content-type') ?? '')) throw new Error('SEARCH_IMAGE_INVALID');
      const bytes = await readBytes(response, 8 * 1024 * 1024, child);
      try {
        const output = await sharp(Buffer.from(bytes), { animated: false, limitInputPixels: 40_000_000 }).resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
        child.throwIfAborted();
        return { base64: output.toString('base64'), mimeType: 'image/png' };
      } catch (error) { child.throwIfAborted(); throw new Error('SEARCH_IMAGE_INVALID', { cause: error }); }
    }).catch((error: unknown) => {
      signal?.throwIfAborted();
      if (error instanceof Error && /^SEARCH_[A-Z0-9_]+$/u.test(error.message)) throw error;
      throw new Error('SEARCH_REQUEST_FAILED');
    }),
    search: async (query: string, signal?: AbortSignal): Promise<EvidenceSource[]> => {
      if (typeof query !== 'string' || !query.trim() || query.length > 2000) throw new Error('SEARCH_QUERY_INVALID');
      return request('search', { query: query.trim(), max_results: 5, search_depth: 'basic', include_answer: false, include_raw_content: false }, signal);
    },
    extract: async (urls: readonly string[], signal?: AbortSignal): Promise<EvidenceSource[]> => {
      if (!Array.isArray(urls) || !urls.length || urls.length > 5 || urls.some((url) => typeof url !== 'string' || url.length > 4096)) throw new Error('SEARCH_URLS_INVALID');
      return request('extract', { urls: [...urls], extract_depth: 'basic', format: 'text' }, signal);
    },
  };
};
