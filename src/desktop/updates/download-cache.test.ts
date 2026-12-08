// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { cacheUpdateDownload } from './download-cache';

const bytes = Buffer.from('a verified update');
const name = 'formelier-0.2.0-full.nupkg';
const feed = `${createHash('sha1').update(bytes).digest('hex')} ${name} ${bytes.length}\n`;
const directory = 'http://118.25.196.78/designhub/win32/x64/releases/0.2.0/';
it('reports bytes written and exposes only the verified package through a private local feed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'update-cache-test-'));
  const progress: number[] = [];
  const cached = await cacheUpdateDownload({ platform: 'win32', channel: 'test', version: '0.2.0', directory, feed, cacheRoot: root, signal: new AbortController().signal,
    fetch: async (url, options) => {
      expect(url).toBe(directory + name); expect(options.redirect).toBe('error');
      return new Response(new ReadableStream({ start: (controller) => { controller.enqueue(bytes.subarray(0, 4)); controller.enqueue(bytes.subarray(4)); controller.close(); } }), { headers: { 'content-length': String(bytes.length) } });
    }, onProgress: (value) => progress.push(value.transferred),
  });
  try {
    expect(progress).toEqual([0, 4, bytes.length]);
    expect(await (await fetch(cached.url + 'RELEASES')).text()).toBe(feed);
    expect(Buffer.from(await (await fetch(cached.url + name)).arrayBuffer())).toEqual(bytes);
    expect((await fetch(cached.url + 'package.json')).status).toBe(404);
    expect((await fetch(cached.url + 'RELEASES', { method: 'POST' })).status).toBe(405);
    expect((await fetch(new URL('/RELEASES', cached.url))).status).toBe(404);
  } finally { await cached.dispose(); }
  expect(await readdir(root)).toEqual([]);
  await rm(root, { recursive: true });
});
it.each(['corrupt', 'truncated', 'oversized', 'redirect', 'aborted', 'wrong-length'])('rejects %s downloads without retaining partial files', async (failure) => {
  const root = await mkdtemp(join(tmpdir(), 'update-cache-test-')); const abort = new AbortController();
  if (failure === 'aborted') abort.abort();
  await expect(cacheUpdateDownload({ platform: 'win32', channel: 'test', version: '0.2.0', directory, feed, cacheRoot: root, signal: abort.signal, onProgress: () => {},
    fetch: async () => failure === 'redirect' ? new Response(null, { status: 302 }) : new Response(failure === 'truncated' ? bytes.subarray(0, 4) : failure === 'oversized' ? Buffer.concat([bytes, bytes]) : Buffer.alloc(bytes.length), { headers: failure === 'wrong-length' ? { 'content-length': '100' } : {} }),
  })).rejects.toThrow();
  expect(await readdir(root)).toEqual([]); await rm(root, { recursive: true });
});
it('rejects packages for another application before requesting the body', async () => {
  let fetched = false;
  await expect(cacheUpdateDownload({ platform: 'win32', channel: 'test', version: '0.2.0', directory, feed: feed.replace('formelier', 'other_app'), cacheRoot: tmpdir(), signal: new AbortController().signal, onProgress: () => {}, fetch: async () => { fetched = true; return new Response(bytes); } })).rejects.toThrow();
  expect(fetched).toBe(false);
});
it('requires a size for ZIP progress and rewrites a verified macOS feed to the cache', async () => {
  const root = await mkdtemp(join(tmpdir(), 'update-cache-test-'));
  const macFeed = JSON.stringify({ currentRelease: '0.2.0', releases: [{ version: '0.2.0', updateTo: { version: '0.2.0', url: directory + 'DesignHub.zip' } }] });
  const options = { platform: 'darwin', channel: 'stable' as const, version: '0.2.0', directory, feed: macFeed, cacheRoot: root, signal: new AbortController().signal, onProgress: () => {} };
  await expect(cacheUpdateDownload({ ...options, fetch: async () => new Response(bytes) })).rejects.toThrow();
  const cached = await cacheUpdateDownload({ ...options, fetch: async () => new Response(bytes, { headers: { 'content-length': String(bytes.length) } }) });
  try {
    const localFeed = await (await fetch(cached.url)).json();
    const url = localFeed.releases[0].updateTo.url;
    expect(new URL(url).hostname).toBe('127.0.0.1');
    expect(Buffer.from(await (await fetch(url)).arrayBuffer())).toEqual(bytes);
  } finally { await cached.dispose(); await rm(root, { recursive: true }); }
});
it('aborts a stalled response and removes the bytes already written', async () => {
  const root = await mkdtemp(join(tmpdir(), 'update-cache-test-')); const abort = new AbortController();
  let received!: () => void;
  const firstChunk = new Promise<void>((resolve) => { received = resolve; });
  const transfer = cacheUpdateDownload({ platform: 'win32', channel: 'test', version: '0.2.0', directory, feed, cacheRoot: root, signal: abort.signal,
    fetch: async () => new Response(new ReadableStream({ start: (controller) => { controller.enqueue(bytes.subarray(0, 4)); } })),
    onProgress: ({ transferred }) => { if (transferred === 4) received(); },
  });
  const rejected = expect(transfer).rejects.toThrow();
  await firstChunk; abort.abort(); await rejected;
  expect(await readdir(root)).toEqual([]); await rm(root, { recursive: true });
});
