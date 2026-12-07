// @vitest-environment node
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { createUpdateService } from './service';

const baseUrl = 'https://download.example.com/designhub/';
const release = { schemaVersion: 1, version: '0.2.0', publishedAt: '2026-12-03T00:00:00Z', notes: 'New tools', releaseDirectory: 'releases/0.2.0/' };
const feed = { currentRelease: '0.2.0', releases: [{ version: '0.2.0', updateTo: { version: '0.2.0', url: `${baseUrl}stable/darwin/arm64/releases/0.2.0/DesignHub.zip` } }] };
const setup = (overrides: Partial<Parameters<typeof createUpdateService>[0]> = {}) => {
  const native = Object.assign(new EventEmitter(), { setFeedURL: vi.fn(), checkForUpdates: vi.fn(), quitAndInstall: vi.fn() });
  const fetchText = vi.fn(async (url: string) => JSON.stringify(url.endsWith('latest.json') ? release : feed));
  const prepareInstall = vi.fn(async () => true);
  const releaseInstall = vi.fn();
  const service = createUpdateService({ baseUrl, version: '0.1.0', platform: 'darwin', arch: 'arm64', packaged: true, native, fetchText, prepareInstall, releaseInstall, ...overrides });
  return { service, native, fetchText, prepareInstall, releaseInstall };
};

describe('client update service', () => {
  it('uses a separate test feed and permits loopback HTTP in explicitly compiled test mode', async () => {
    const fetchText = vi.fn(async () => JSON.stringify(release));
    const { service } = setup({ channel: 'test', baseUrl: 'http://127.0.0.1:18765/', fetchText });
    expect((await service.check()).state).toBe('available');
    expect(fetchText).toHaveBeenCalledWith('http://127.0.0.1:18765/test/darwin/arm64/latest.json');
    const invalid = setup({ channel: 'test', baseUrl: 'http://example.com/' });
    expect((await invalid.service.check()).state).toBe('unconfigured');
  });
  it('discovers and downloads Windows test updates from the designated HTTP experiment server', async () => {
    const root = 'http://118.25.196.78/designhub/';
    const windowsFeed = `${'a'.repeat(40)} designhub_test-0.2.0-full.nupkg 1234`;
    const fetchText = vi.fn(async (url: string) => url.endsWith('latest.json') ? JSON.stringify(release) : windowsFeed);
    const { service, native } = setup({ channel: 'test', baseUrl: root, platform: 'win32', arch: 'x64', fetchText });
    expect((await service.check()).state).toBe('available');
    expect(fetchText).toHaveBeenCalledWith('http://118.25.196.78/designhub/test/win32/x64/latest.json');
    expect((await service.download()).state).toBe('downloading');
    expect(native.setFeedURL).toHaveBeenCalledWith({ url: 'http://118.25.196.78/designhub/test/win32/x64/releases/0.2.0/' });
    service.dispose();
  });
  it.each(['http://118.25.196.78/', 'http://118.25.196.78.evil.test/', 'http://118.25.196.79/'])('keeps stable HTTP disabled and restricts the test exception for %s', async (url) => {
    const stable = setup({ baseUrl: url });
    expect((await stable.service.check()).state).toBe('unconfigured');
    expect(stable.fetchText).not.toHaveBeenCalled();
    if (url !== 'http://118.25.196.78/') {
      const test = setup({ channel: 'test', baseUrl: url });
      expect((await test.service.check()).state).toBe('unconfigured');
      expect(test.fetchText).not.toHaveBeenCalled();
    }
  });
  it.each([undefined, '', 'http://example.com/', 'https://user:secret@example.com/', 'https://example.com/?token=secret'])('disables unsafe or missing update origin %s', async (baseUrl) => {
    const { service, fetchText } = setup({ baseUrl });
    expect((await service.check()).state).toBe('unconfigured');
    expect(fetchText).not.toHaveBeenCalled();
  });
  it('does not use the native updater in development or on an unsupported architecture', async () => {
    for (const options of [{ packaged: false }, { platform: 'linux' }, { platform: 'win32', arch: 'arm64' }]) {
      const { service, fetchText } = setup(options);
      expect((await service.check()).state).toBe('unsupported');
      expect(fetchText).not.toHaveBeenCalled();
    }
  });
  it('discovers a newer version without downloading and uses a version-pinned native feed only on request', async () => {
    const { service, native, fetchText } = setup();
    expect((await service.check()).state).toBe('available');
    expect(fetchText).toHaveBeenCalledWith(`${baseUrl}stable/darwin/arm64/latest.json`);
    expect(native.checkForUpdates).not.toHaveBeenCalled();
    expect((await service.download()).state).toBe('downloading');
    expect(native.setFeedURL).toHaveBeenCalledWith({ url: `${baseUrl}stable/darwin/arm64/releases/0.2.0/RELEASES.json`, serverType: 'json' });
    native.emit('update-downloaded');
    expect(service.status().state).toBe('downloaded');
    await service.install();
    expect(native.quitAndInstall).toHaveBeenCalledOnce();
  });
  it.each(['0.1.0', '0.0.9'])('never offers an equal or older version %s', async (version) => {
    const { service } = setup({ fetchText: async () => JSON.stringify({ ...release, version, releaseDirectory: `releases/${version}/` }) });
    expect((await service.check()).state).toBe('up-to-date');
  });
  it('compares semantic version numbers rather than strings', async () => {
    const { service } = setup({ version: '0.9.0', fetchText: async () => JSON.stringify({ ...release, version: '0.10.0', releaseDirectory: 'releases/0.10.0/' }) });
    expect((await service.check()).state).toBe('available');
  });
  it.each([{ version: '0.2.0-beta.1' }, { version: '00.2.0' }, { releaseDirectory: '../outside/' }, { releaseDirectory: 'https://evil.test/' }, { notes: 5 }, { schemaVersion: 2 }])('rejects malformed discovery metadata %j', async (patch) => {
    const { service } = setup({ fetchText: async () => JSON.stringify({ ...release, ...patch }) });
    expect((await service.check()).error).toBe('UPDATE_DISCOVERY_FAILED');
  });
  it('rejects a native feed pointing outside the selected release', async () => {
    const { service, native } = setup({ fetchText: async (url) => JSON.stringify(url.endsWith('latest.json') ? release : { ...feed, releases: [{ version: '0.2.0', updateTo: { version: '0.2.0', url: 'https://evil.test/app.zip' } }] }) });
    await service.check();
    expect((await service.download()).error).toBe('UPDATE_DOWNLOAD_FAILED');
    expect(native.checkForUpdates).not.toHaveBeenCalled();
  });
  it('serializes concurrent downloads and ignores repeated checks once downloaded', async () => {
    const { service, native } = setup();
    await service.check();
    await Promise.all([service.download(), service.download(), service.check()]);
    expect(native.checkForUpdates).toHaveBeenCalledOnce();
    native.emit('update-downloaded');
    await service.check();
    expect(service.status().state).toBe('downloaded');
  });
  it('keeps a staged update when work prevents restarting and allows a later attempt', async () => {
    const { service, native, prepareInstall } = setup();
    await service.check(); await service.download(); native.emit('update-downloaded');
    prepareInstall.mockResolvedValueOnce(false);
    expect((await service.install()).error).toBe('UPDATE_WORK_ACTIVE');
    expect(service.status().state).toBe('downloaded');
    expect(native.quitAndInstall).not.toHaveBeenCalled();
    await service.install();
    expect(native.quitAndInstall).toHaveBeenCalledOnce();
  });
  it('unfences and keeps the application open when preparation fails', async () => {
    const { service, native, prepareInstall, releaseInstall } = setup();
    await service.check(); await service.download(); native.emit('update-downloaded');
    prepareInstall.mockRejectedValueOnce(new Error('secret provider/path'));
    expect((await service.install()).error).toBe('UPDATE_SAVE_FAILED');
    expect(native.quitAndInstall).not.toHaveBeenCalled();
    expect(releaseInstall).toHaveBeenCalled();
    expect(JSON.stringify(service.status())).not.toContain('secret');
  });
  it('retains the available release after a native download error so retry works', async () => {
    const { service, native } = setup();
    await service.check(); await service.download();
    native.emit('error', new Error('secret/token'));
    expect(service.status().error).toBe('UPDATE_DOWNLOAD_FAILED');
    await service.download();
    expect(native.checkForUpdates).toHaveBeenCalledTimes(2);
  });
  it('unfences the application if the native installer emits an asynchronous error', async () => {
    const { service, native, releaseInstall } = setup();
    await service.check(); await service.download(); native.emit('update-downloaded');
    await service.install();
    native.emit('error', new Error('installer failed'));
    expect(service.status()).toMatchObject({ state: 'downloaded', error: 'UPDATE_INSTALL_FAILED' });
    expect(releaseInstall).toHaveBeenCalled();
  });
  it('supports Squirrel Windows feeds and rejects path traversal or wrong-version packages', async () => {
    const windowsFeed = `${'a'.repeat(40)} designhub-0.2.0-full.nupkg 1234`;
    const { service, native } = setup({ platform: 'win32', arch: 'x64', fetchText: async (url) => url.endsWith('latest.json') ? JSON.stringify(release) : windowsFeed });
    await service.check(); await service.download();
    expect(native.setFeedURL).toHaveBeenCalledWith({ url: `${baseUrl}stable/win32/x64/releases/0.2.0/` });
    for (const name of ['../designhub-0.2.0-full.nupkg', 'designhub-0.1.0-full.nupkg']) {
      const broken = setup({ platform: 'win32', arch: 'x64', fetchText: async (url) => url.endsWith('latest.json') ? JSON.stringify(release) : `${'a'.repeat(40)} ${name} 1234` });
      await broken.service.check();
      expect((await broken.service.download()).error).toBe('UPDATE_DOWNLOAD_FAILED');
    }
  });
});
