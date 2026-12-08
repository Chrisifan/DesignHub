import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, open, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { validateNativeFeed } from '../../features/updates/model';

export type DownloadProgress = { transferred: number; total: number };
export type CachedUpdate = { url: string; dispose: () => Promise<void> };
export type PrepareDownloadRequest = {
  platform: string; channel: 'test' | 'stable'; version: string; directory: string; feed: string;
  signal: AbortSignal; onProgress: (progress: DownloadProgress) => void;
};
type CacheUpdateOptions = PrepareDownloadRequest & {
  cacheRoot: string;
  fetch: (url: string, options: RequestInit) => Promise<Response>;
};

// Squirrel performs native verification/staging from this private local feed. Only
// this transfer contacts the remote server, so progress measures real received bytes.
export const cacheUpdateDownload = async (options: CacheUpdateOptions): Promise<CachedUpdate> => {
  options.signal.throwIfAborted();
  validateNativeFeed(options.feed, options.platform, options.version, options.directory);
  let name: string; let url: string; let expectedSize: number | undefined; let expectedHash: string | undefined;
  if (options.platform === 'win32') {
    name = `formelier-${options.version}-full.nupkg`;
    const row = options.feed.trim().split(/\r?\n/u).map((line) => line.split(' ')).find((row) => row[1] === name);
    if (!row) throw new Error('WRONG_UPDATE_APPLICATION');
    expectedHash = row[0].toLowerCase(); expectedSize = Number(row[2]); url = new URL(name, options.directory).href;
  } else {
    url = JSON.parse(options.feed).releases[0].updateTo.url; name = url.slice(options.directory.length);
  }
  const response = await options.fetch(url, { redirect: 'error', cache: 'no-store', signal: options.signal });
  const sizeHeader = response.headers.get('content-length');
  const total = expectedSize ?? Number(sizeHeader);
  if (expectedSize === undefined && (!sizeHeader || !/^[1-9]\d*$/u.test(sizeHeader))) {
    await response.body?.cancel(); throw new Error('UPDATE_SIZE_UNAVAILABLE');
  }
  if (response.status !== 200 || !response.body || !Number.isSafeInteger(total) || total <= 0 || total > 4 * 1024 ** 3
    || sizeHeader !== null && Number(sizeHeader) !== total || response.headers.get('content-encoding') && response.headers.get('content-encoding') !== 'identity') {
    await response.body?.cancel(); throw new Error('INVALID_UPDATE_RESPONSE');
  }
  let cache: string;
  try {
    await mkdir(options.cacheRoot, { recursive: true });
    cache = await mkdtemp(join(options.cacheRoot, 'download-'));
  } catch (error) { await response.body.cancel().catch(() => undefined); throw error; }
  const packagePath = join(cache, name);
  const server = createServer();
  let cleanup: Promise<void> | undefined;
  const dispose = (): Promise<void> => {
    cleanup ??= (async () => {
      if (server.listening) await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
      await rm(cache, { recursive: true, force: true });
    })();
    return cleanup;
  };
  try {
    const file = await open(packagePath, 'wx', 0o600);
    const reader = response.body.getReader();
    let transferred = 0;
    const hash = createHash('sha1');
    const abort = (): void => { void reader.cancel().catch(() => undefined); };
    options.signal.addEventListener('abort', abort, { once: true });
    try {
      options.onProgress({ transferred, total });
      for (;;) {
        options.signal.throwIfAborted();
        const chunk = await reader.read();
        if (chunk.done) break;
        transferred += chunk.value.byteLength;
        if (transferred > total) throw new Error('UPDATE_SIZE_MISMATCH');
        await file.writeFile(chunk.value); hash.update(chunk.value);
        options.onProgress({ transferred, total });
      }
      options.signal.throwIfAborted();
      if (transferred !== total || expectedHash && hash.digest('hex') !== expectedHash) throw new Error('UPDATE_INTEGRITY_FAILED');
    } finally { options.signal.removeEventListener('abort', abort); await reader.cancel().catch(() => undefined); await file.close(); }
    const prefix = `/${randomUUID()}/`;
    let localFeed = options.platform === 'win32' ? `${expectedHash} ${name} ${total}\n` : '';
    server.on('request', (request, result) => {
      if (!['GET', 'HEAD'].includes(request.method ?? '')) { result.writeHead(405).end(); return; }
      // Squirrel may add architecture/version query parameters to its feed request.
      const path = request.url?.split('?')[0];
      const feedName = options.platform === 'win32' ? 'RELEASES' : 'RELEASES.json';
      if (path === prefix + feedName) {
        result.writeHead(200, { 'Content-Type': options.platform === 'win32' ? 'text/plain' : 'application/json', 'Content-Length': Buffer.byteLength(localFeed), 'Cache-Control': 'no-store' });
        result.end(request.method === 'HEAD' ? undefined : localFeed); return;
      }
      if (path !== prefix + name) { result.writeHead(404).end(); return; }
      result.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': total, 'Cache-Control': 'no-store' });
      if (request.method === 'HEAD') result.end();
      else void pipeline(createReadStream(packagePath), result).catch(() => result.destroy());
    });
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    options.signal.throwIfAborted();
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('UPDATE_CACHE_UNAVAILABLE');
    const localUrl = `http://127.0.0.1:${address.port}${prefix}`;
    if (options.platform !== 'win32') {
      const feed = JSON.parse(options.feed); feed.releases[0].updateTo.url = localUrl + name; localFeed = JSON.stringify(feed);
    }
    return { url: options.platform === 'win32' ? localUrl : localUrl + 'RELEASES.json', dispose };
  } catch (error) { await response.body.cancel().catch(() => undefined); await dispose(); throw error; }
};
