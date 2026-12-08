// @vitest-environment node
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { cacheUpdateDownload } from '../../src/desktop/updates/download-cache';
import { createUpdateService } from '../../src/desktop/updates/service';

it('downloads once from the remote feed, reports byte progress, and stages the verified cache before a safe restart', async () => {
  const bytes = Buffer.from('1234567890');
  const name = 'formelier-0.2.0-full.nupkg';
  const feed = `${createHash('sha1').update(bytes).digest('hex')} ${name} ${bytes.length}\n`;
  let releaseTail!: () => void; let requests = 0;
  const remote = createServer((request, response) => {
    if (request.url?.endsWith('/latest.json')) { response.end(JSON.stringify({ schemaVersion: 1, version: '0.2.0', publishedAt: '2026-12-08T00:00:00Z', notes: 'Stream', releaseDirectory: 'releases/0.2.0/' })); return; }
    if (request.url?.endsWith('/RELEASES')) { response.end(feed); return; }
    if (request.url?.endsWith('/' + name)) {
      requests++; response.writeHead(200, { 'content-length': bytes.length }); response.write(bytes.subarray(0, 4));
      const finish = () => response.end(bytes.subarray(4)); releaseTail = finish; return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => remote.listen(0, '127.0.0.1', resolve));
  const address = remote.address(); if (!address || typeof address === 'string') throw new Error('Server address');
  const root = await mkdtemp(join(tmpdir(), 'update-streaming-'));
  let nativeFeed = ''; let installed = false; let verified = false;
  const native = Object.assign(new EventEmitter(), {
    setFeedURL: ({ url }: { url: string }) => { nativeFeed = url; },
    checkForUpdates: () => { void (async () => {
      expect(new URL(nativeFeed).hostname).toBe('127.0.0.1');
      expect(await (await fetch(nativeFeed + 'RELEASES?arch=amd64')).text()).toBe(feed);
      expect(Buffer.from(await (await fetch(nativeFeed + name)).arrayBuffer())).toEqual(bytes);
      verified = true; native.emit('update-downloaded');
    })().catch((error) => native.emit('error', error)); },
    quitAndInstall: () => { if (!verified) throw new Error('Not staged'); installed = true; },
  });
  const service = createUpdateService({ channel: 'test', baseUrl: `http://127.0.0.1:${address.port}/designhub/`, version: '0.1.0', platform: 'win32', arch: 'x64', packaged: true, native,
    fetchText: async (url) => (await fetch(url)).text(),
    prepareDownload: (request) => cacheUpdateDownload({ ...request, cacheRoot: root, fetch }), prepareInstall: async () => true, releaseInstall: () => {},
  });
  try {
    expect((await service.check()).state).toBe('available'); expect(requests).toBe(0);
    await service.download(true);
    await expect.poll(() => service.status().progress).toBe(40);
    expect(service.status()).toMatchObject({ transferred: 4, total: 10, state: 'downloading' });
    expect(nativeFeed).toBe(''); expect(installed).toBe(false);
    releaseTail();
    await expect.poll(() => installed).toBe(true);
    expect(service.status().state).toBe('installing'); expect(requests).toBe(1);
  } finally {
    releaseTail?.(); service.dispose(); remote.closeAllConnections();
    await new Promise<void>((resolve) => remote.close(() => resolve())); await rm(root, { recursive: true, force: true });
  }
});
