// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createInMemoryCredentialStore } from '../security/credentials';
import { createFeishuStateStore } from '../storage/feishu-state';
import { createFeishuConnection, feishuCredentialAccount, type FeishuRegistrationOptions, type FeishuTransportOptions } from './feishu-connection';

const roots: string[] = [];
afterEach(async () => { vi.useRealTimers(); await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};
const setup = async (override: (dependencies: Pick<Parameters<typeof createFeishuConnection>[0], 'store' | 'credentials'>) => Partial<Parameters<typeof createFeishuConnection>[0]> = () => ({})) => {
  const root = await mkdtemp(join(tmpdir(), 'feishu-connect-')); roots.push(root);
  const store = createFeishuStateStore(root); const credentials = createInMemoryCredentialStore();
  let registerOptions: FeishuRegistrationOptions | undefined; let transportOptions: FeishuTransportOptions | undefined;
  let resolveRegistration!: (value: { appId: string; appSecret: string }) => void;
  let connected = 0; let disconnected = 0; let opened = '';
  const changes: unknown[] = [];
  const dependencies = {
    store, credentials,
    register: (options: FeishuRegistrationOptions) => { registerOptions = options; return new Promise<{ appId: string; appSecret: string }>((resolve) => { resolveRegistration = resolve; }); },
    createQrDataUrl: async () => 'data:image/png;base64,local-qr',
    createTransport: (options: FeishuTransportOptions) => {
      transportOptions = options;
      return { connect: async () => { ++connected; }, disconnect: async () => { ++disconnected; }, sendText: async () => undefined, sendImage: async () => undefined, downloadImage: async () => Buffer.from('image') };
    },
    onChanged: (status: unknown) => { changes.push(status); },
    onMessage: async () => undefined,
    openExternal: async (url: string) => { opened = url; },
  };
  return { service: createFeishuConnection({ ...dependencies, ...override({ store, credentials }) }), dependencies, credentials, store, options: () => registerOptions!, transportOptions: () => transportOptions!, finish: (value = { appId: 'cli_test', appSecret: 'super-private-secret' }) => resolveRegistration(value), changes, connected: () => connected, disconnected: () => disconnected, opened: () => opened };
};

it('onboards with a local QR, stores credentials securely and exposes only safe connection and pairing state', async () => {
  const f = await setup();
  expect((await f.service.startRegistration()).state).toBe('registering');
  expect(f.service.keepAlive()).toBe(true);
  await f.options().onQRCodeReady('https://open.feishu.cn/page/launcher?user_code=TEST-CODE');
  expect(await f.service.openRegistration()).toBe(true);
  expect(f.opened()).toContain('https://open.feishu.cn/page/launcher?');
  f.finish();
  await vi.waitFor(async () => { expect((await f.service.getStatus()).state).toBe('connected'); });
  expect(f.connected()).toBe(1);
  expect(await f.credentials.getCredential(feishuCredentialAccount)).toContain('super-private-secret');
  expect((await f.service.getStatus()).pairingCode).toMatch(/^[a-f0-9]{24}$/u);
  expect(JSON.stringify(f.changes)).not.toContain('super-private-secret');
  await f.service.disconnect();
});

it('ignores late registration completion after cancellation and never installs its credentials', async () => {
  const f = await setup(); await f.service.startRegistration();
  await f.service.disconnect(); expect(f.options().signal.aborted).toBe(true);
  expect(f.service.keepAlive()).toBe(false);
  f.finish(); await new Promise((resolve) => setImmediate(resolve));
  expect((await f.service.getStatus()).state).toBe('disconnected');
  expect(await f.credentials.getCredential(feishuCredentialAccount)).toBeNull(); expect(f.connected()).toBe(0);
});

it('rejects an untrusted registration URL before opening or rendering it', async () => {
  const f = await setup(); await f.service.startRegistration();
  await expect(f.options().onQRCodeReady('https://evil.example/page/launcher?user_code=secret')).rejects.toThrow('FEISHU_REGISTRATION_URL_INVALID');
  expect(await f.service.openRegistration()).toBe(false); expect(f.opened()).toBe('');
  await f.service.disconnect(); f.finish();
});

it('reconnects a saved application, handles reconnect status and forgets its owner and credentials', async () => {
  const f = await setup();
  await f.credentials.setCredential(feishuCredentialAccount, JSON.stringify({ appId: 'cli_saved', appSecret: 'saved-secret' }));
  await f.store.update((state) => { state.appId = 'cli_saved'; state.ownerId = 'owner'; state.enabled = true; });
  expect((await f.service.connect()).bound).toBe(true);
  expect((await f.service.getStatus()).pairingCode).toBeUndefined();
  f.transportOptions().onReconnecting(); expect((await f.service.getStatus()).state).toBe('connecting');
  f.transportOptions().onReconnected(); expect((await f.service.getStatus()).state).toBe('connected');
  expect(await f.service.forget()).toBe(true);
  expect(await f.credentials.getCredential(feishuCredentialAccount)).toBeNull();
  expect(await f.store.load()).toMatchObject({ enabled: false, bindings: [], receipts: [] });
  expect((await f.service.getStatus()).appId).toBeUndefined();
});

it('fails closed when saved credentials do not match the configured application', async () => {
  const f = await setup();
  await f.store.update((state) => { state.appId = 'cli_saved'; });
  await f.credentials.setCredential(feishuCredentialAccount, JSON.stringify({ appId: 'cli_other', appSecret: 'wrong-app-secret' }));
  expect((await f.service.connect()).state).toBe('error'); expect(f.connected()).toBe(0);
  expect(JSON.stringify(await f.service.getStatus())).not.toContain('wrong-app-secret');
});

it('closes a transport whose handshake finishes after disconnect', async () => {
  const handshake = deferred<void>();
  const started = deferred<FeishuTransportOptions>();
  let online = false;
  const f = await setup(() => ({
    createTransport: (options) => ({
      connect: async () => {
        started.resolve(options);
        await handshake.promise;
        online = true;
      },
      disconnect: async () => { online = false; },
      sendText: async () => undefined,
      sendImage: async () => undefined,
      downloadImage: async () => Buffer.alloc(0),
    }),
  }));
  await f.store.update((state) => { state.appId = 'cli_saved'; });
  await f.credentials.setCredential(feishuCredentialAccount, JSON.stringify({ appId: 'cli_saved', appSecret: 'saved-secret' }));
  const connecting = f.service.connect();
  const options = await started.promise;
  expect((await f.service.disconnect()).state).toBe('disconnected');
  handshake.resolve();
  await connecting;
  options.onReconnected();
  expect(online).toBe(false);
  expect((await f.service.getStatus()).state).toBe('disconnected');
  expect((await f.store.load()).enabled).toBe(false);
});

it('restores the previous credentials when a replacement is cancelled during key storage', async () => {
  const saved = deferred<void>();
  const write = deferred<void>();
  const f = await setup(({ credentials }) => ({
    credentials: {
      ...credentials,
      setCredential: async (account, value) => {
        if (value.includes('cli_test')) {
          saved.resolve();
          await write.promise;
        }
        await credentials.setCredential(account, value);
      },
    },
  }));
  const previous = JSON.stringify({ appId: 'cli_saved', appSecret: 'saved-secret' });
  await f.store.update((state) => { state.appId = 'cli_saved'; state.ownerId = 'owner'; });
  await f.credentials.setCredential(feishuCredentialAccount, previous);
  await f.service.startRegistration();
  f.finish();
  await saved.promise;
  const disconnecting = f.service.disconnect();
  write.resolve();
  expect((await disconnecting).state).toBe('disconnected');
  expect(await f.credentials.getCredential(feishuCredentialAccount)).toBe(previous);
  expect(await f.store.load()).toMatchObject({ appId: 'cli_saved', ownerId: 'owner', enabled: false });
});

it('reports key storage failure without opening a channel or changing the configured app', async () => {
  const f = await setup(({ credentials }) => ({
    credentials: {
      ...credentials,
      setCredential: async () => { throw new Error('super-private-secret'); },
    },
  }));
  await f.service.startRegistration();
  f.finish();
  await vi.waitFor(async () => { expect((await f.service.getStatus()).state).toBe('error'); });
  expect(f.connected()).toBe(0);
  expect((await f.store.load()).appId).toBeUndefined();
  expect(JSON.stringify(f.changes)).not.toContain('super-private-secret');
});

it('restores an enabled connection on startup and leaves it enabled on shutdown', async () => {
  const f = await setup();
  await f.store.update((state) => { state.appId = 'cli_saved'; state.enabled = true; });
  await f.credentials.setCredential(feishuCredentialAccount, JSON.stringify({ appId: 'cli_saved', appSecret: 'saved-secret' }));
  const restarted = createFeishuConnection(f.dependencies);
  await restarted.restore();
  expect(restarted.isConnected()).toBe(true);
  await restarted.shutdown();
  expect(restarted.transport()).toBeNull();
  expect(f.disconnected()).toBe(1);
  expect((await f.store.load()).enabled).toBe(true);
});

it('times out stalled QR preparation, aborts the SDK, ignores late callbacks and permits a fresh retry', async () => {
  const f = await setup(); vi.useFakeTimers();
  await f.service.startRegistration();
  const expired = f.options();
  await vi.advanceTimersByTimeAsync(15000);
  expect(await f.service.getStatus()).toMatchObject({ state: 'error', errorCode: 'FEISHU_REGISTRATION_TIMEOUT' });
  expect(expired.signal.aborted).toBe(true);
  await expired.onQRCodeReady('https://open.feishu.cn/page/launcher?user_code=OLD-CODE');
  f.finish(); await vi.advanceTimersByTimeAsync(0);
  expect(f.connected()).toBe(0); expect((await f.service.getStatus()).registrationUrl).toBeUndefined();
  await f.service.startRegistration();
  await f.options().onQRCodeReady('https://open.feishu.cn/page/launcher?user_code=NEW-CODE');
  expect(await f.service.getStatus()).toMatchObject({ state: 'registering', qrDataUrl: 'data:image/png;base64,local-qr' });
  await f.service.disconnect(); f.finish();
});

it('replaces the preparation timeout with an authorization deadline once the QR is ready', async () => {
  const f = await setup(); vi.useFakeTimers();
  await f.service.startRegistration();
  await f.options().onQRCodeReady('https://open.feishu.cn/page/launcher?user_code=TEST-CODE', 60);
  await vi.advanceTimersByTimeAsync(15000);
  expect((await f.service.getStatus()).state).toBe('registering');
  await vi.advanceTimersByTimeAsync(45000);
  expect(await f.service.getStatus()).toMatchObject({ state: 'error', errorCode: 'FEISHU_REGISTRATION_EXPIRED' });
  expect(f.options().signal.aborted).toBe(true);
  expect(await f.service.openRegistration()).toBe(false);
  f.finish();
});

it('publishes an official browser link even when local QR rendering fails', async () => {
  const f = await setup(() => ({ createQrDataUrl: async () => { throw new Error('canvas unavailable'); } }));
  await f.service.startRegistration();
  await f.options().onQRCodeReady('https://open.feishu.cn/page/launcher?user_code=TEST-CODE');
  expect(await f.service.getStatus()).toMatchObject({ state: 'registering', registrationUrl: 'https://open.feishu.cn/page/launcher?user_code=TEST-CODE' });
  expect(await f.service.openRegistration()).toBe(true);
  await f.service.disconnect(); f.finish();
});
