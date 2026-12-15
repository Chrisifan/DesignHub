import { randomBytes } from 'node:crypto';
import type { FeishuConnectionStatus } from '../../platform/feishu-contracts';
import type { SystemCredentialStore } from '../security/credentials';
import type { FeishuState, FeishuStateStore } from '../storage/feishu-state';
import type { FeishuInboundMessage } from './feishu-agent-bridge';
import { createFeishuSdkTransport, registerFeishuApp, registrationQrDataUrl } from './feishu-sdk';

type FeishuCredentials = { appId: string; appSecret: string };
export type FeishuRegistrationOptions = {
  signal: AbortSignal;
  onQRCodeReady: (url: string, expiresInSeconds?: number) => Promise<void>;
};
export type FeishuTransportOptions = {
  credentials: FeishuCredentials;
  onMessage: (message: FeishuInboundMessage) => Promise<void>;
  onReconnecting: () => void;
  onReconnected: () => void;
  onError: () => void;
};
export type FeishuTransport = {
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  sendText: (chatId: string, text: string) => Promise<string | void>;
  sendImage: (chatId: string, bytes: Uint8Array) => Promise<string | void>;
  readMessage?: (messageId: string) => Promise<FeishuInboundMessage | undefined>;
  downloadImage: (messageId: string, fileKey: string) => Promise<Buffer>;
};
type Options = {
  store: FeishuStateStore;
  credentials: SystemCredentialStore;
  openExternal: (url: string) => Promise<void>;
  onMessage: FeishuTransportOptions['onMessage'];
  onChanged?: (status: FeishuConnectionStatus) => void;
  onConnected?: () => void | Promise<void>;
  register?: (options: FeishuRegistrationOptions) => Promise<FeishuCredentials>;
  createQrDataUrl?: (url: string) => Promise<string>;
  createTransport?: (options: FeishuTransportOptions) => FeishuTransport;
};

export const feishuCredentialAccount = 'feishu-local-agent';

const parseCredentials = (value: unknown): FeishuCredentials | null => {
  if (!value || typeof value !== 'object' || !('appId' in value) || !('appSecret' in value)) return null;
  const { appId, appSecret } = value;
  if (typeof appId !== 'string' || appId.length > 240 || !/^cli_[a-z0-9_-]+$/iu.test(appId)) return null;
  if (typeof appSecret !== 'string' || appSecret.length === 0) return null;
  return { appId, appSecret };
};

const officialLauncher = (value: string) => {
  const url = URL.parse(value);
  if (url?.origin !== 'https://open.feishu.cn' || url.pathname !== '/page/launcher' || url.username || url.password) {
    throw new Error('FEISHU_REGISTRATION_URL_INVALID');
  }
  return url.href;
};

export const createFeishuConnection = (options: Options) => {
  const { store, credentials, register = registerFeishuApp, createQrDataUrl = registrationQrDataUrl, createTransport = createFeishuSdkTransport } = options;
  let status: FeishuConnectionStatus = { state: 'disconnected', enabled: false, bound: false };
  let epoch = 0;
  let registration: AbortController | undefined;
  let registrationTimer: ReturnType<typeof setTimeout> | undefined;
  let active: FeishuTransport | null = null;
  let mutations: Promise<unknown> = Promise.resolve();
  let shuttingDown = false;

  const snapshot = () => ({ ...status });
  const publish = (change: Partial<FeishuConnectionStatus>) => {
    status = { ...status, ...change };
    try { options.onChanged?.(snapshot()); } catch { /* The renderer can close during a status update. */ }
  };
  const savedStatus = ({ appId, enabled, ownerId }: FeishuState) => ({ appId, enabled, bound: Boolean(ownerId) });
  const initialize = store.load().then((saved) => {
    if (epoch === 0) status = { ...status, ...savedStatus(saved) };
  }, () => {
    if (epoch === 0) status = { ...status, state: 'error', errorCode: 'FEISHU_STATE_UNAVAILABLE' };
  });
  const isCurrent = (id: number) => id === epoch && !shuttingDown;
  const isConnected = () => status.state === 'connected' && active !== null;
  const clearTransient = { errorCode: undefined, registrationUrl: undefined, qrDataUrl: undefined, pairingCode: undefined };
  const fail = (id: number, errorCode: string) => {
    if (isCurrent(id)) publish({ ...clearTransient, state: 'error', errorCode });
  };
  const serialize = <T>(change: () => Promise<T>): Promise<T> => {
    const next = mutations.then(change, change);
    mutations = next;
    return next;
  };
  const close = async (transport: FeishuTransport | null) => {
    try { await transport?.disconnect(); } catch { /* The retired transport can no longer dispatch messages. */ }
  };
  const clearRegistrationTimer = () => { clearTimeout(registrationTimer); registrationTimer = undefined; };
  const registrationDeadline = (id: number, controller: AbortController, duration: number, errorCode: string) => {
    clearRegistrationTimer();
    registrationTimer = setTimeout(() => {
      if (!isCurrent(id) || registration !== controller) return;
      registration = undefined;
      ++epoch;
      clearRegistrationTimer();
      publish({ ...clearTransient, state: 'error', errorCode });
      controller.abort();
    }, duration);
    registrationTimer.unref?.();
  };
  const retire = () => {
    const id = ++epoch;
    clearRegistrationTimer();
    registration?.abort();
    registration = undefined;
    const transport = active;
    active = null;
    return { id, closed: close(transport) };
  };
  const readCredential = () => {
    if (!credentials.getCredential) throw new Error('FEISHU_CREDENTIALS_UNAVAILABLE');
    return credentials.getCredential(feishuCredentialAccount);
  };
  const restoreCredential = (previous: string | null) => previous === null
    ? credentials.deleteCredential(feishuCredentialAccount)
    : credentials.setCredential(feishuCredentialAccount, previous);

  const online = (id: number) => {
    const changed = !isConnected();
    publish({ state: 'connected', errorCode: undefined, pairingCode: status.bound ? undefined : status.pairingCode ?? randomBytes(12).toString('hex') });
    if (changed) void Promise.resolve().then(() => {
      if (isCurrent(id) && isConnected()) return options.onConnected?.();
    }).catch(() => undefined);
  };
  const connectTransport = async (id: number, keys: FeishuCredentials) => {
    if (!isCurrent(id)) return;
    let candidate: FeishuTransport | null = null;
    const ownsTransport = () => isCurrent(id) && candidate !== null && active === candidate;
    try {
      candidate = createTransport({
        credentials: keys,
        onMessage: async (message) => {
          if (ownsTransport() && isConnected()) await options.onMessage(message);
        },
        onReconnecting: () => {
          if (ownsTransport()) publish({ state: 'connecting', errorCode: undefined });
        },
        onReconnected: () => { if (ownsTransport()) online(id); },
        onError: () => { if (ownsTransport()) fail(id, 'FEISHU_CONNECTION_FAILED'); },
      });
      active = candidate;
      await candidate.connect();
      if (ownsTransport()) online(id);
      else await close(candidate);
    } catch {
      if (isCurrent(id)) {
        active = null;
        fail(id, 'FEISHU_CONNECTION_FAILED');
      }
      await close(candidate);
    }
  };

  const installCredentials = (id: number, keys: FeishuCredentials) => serialize(async () => {
    if (!isCurrent(id)) return;
    const previousKey = await readCredential();
    if (!isCurrent(id)) return;

    let previousState: FeishuState | undefined;
    try {
      await credentials.setCredential(feishuCredentialAccount, JSON.stringify(keys));
      if (isCurrent(id)) {
        const saved = await store.update((state) => {
          if (!isCurrent(id)) return;
          previousState = structuredClone(state);
          if (state.appId !== keys.appId) {
            delete state.ownerId;
            state.bindings = [];
            state.receipts = [];
          }
          state.appId = keys.appId;
          state.enabled = true;
        });
        if (isCurrent(id)) return saved;
      }
    } catch (error) {
      await restoreCredential(previousKey);
      throw error;
    }
    try {
      if (previousState) {
        const previous = previousState;
        await store.update((state) => {
          delete state.appId;
          delete state.ownerId;
          Object.assign(state, previous);
        });
      }
    } finally {
      await restoreCredential(previousKey);
    }
  });

  const registerAndConnect = async (id: number, controller: AbortController, closed: Promise<void>) => {
    let received: FeishuCredentials;
    try {
      const result = await register({
        signal: controller.signal,
        onQRCodeReady: async (value, expiresInSeconds = 600) => {
          if (!isCurrent(id)) return;
          const url = officialLauncher(value);
          const seconds = Number.isFinite(expiresInSeconds) && expiresInSeconds > 0 ? Math.min(expiresInSeconds, 600) : 600;
          registrationDeadline(id, controller, seconds * 1000, 'FEISHU_REGISTRATION_EXPIRED');
          publish({ registrationUrl: url });
          try {
            const qrDataUrl = await createQrDataUrl(url);
            if (isCurrent(id) && registration === controller) publish({ qrDataUrl });
          } catch { /* The official browser link remains usable without a QR image. */ }
        },
      });
      const parsed = parseCredentials(result);
      if (!parsed) throw new Error('FEISHU_REGISTRATION_FAILED');
      received = parsed;
    } catch {
      fail(id, 'FEISHU_REGISTRATION_FAILED');
      return;
    } finally {
      if (registration === controller) { clearRegistrationTimer(); registration = undefined; }
    }
    if (!isCurrent(id)) return;
    publish({ ...clearTransient, state: 'connecting' });
    try {
      await closed;
      const saved = await installCredentials(id, received);
      if (saved && isCurrent(id)) {
        publish(savedStatus(saved));
        await connectTransport(id, received);
      }
    } catch {
      fail(id, 'FEISHU_CREDENTIALS_UNAVAILABLE');
    }
  };

  const getStatus = async () => {
    await initialize;
    return snapshot();
  };
  const startRegistration = async () => {
    if (shuttingDown || status.state === 'registering') return snapshot();
    const { id, closed } = retire();
    const controller = new AbortController();
    registration = controller;
    publish({ ...clearTransient, state: 'registering' });
    registrationDeadline(id, controller, 15000, 'FEISHU_REGISTRATION_TIMEOUT');
    void registerAndConnect(id, controller, closed);
    return snapshot();
  };
  const openRegistration = async () => {
    const url = status.registrationUrl;
    if (!url || !registration) return false;
    try {
      await options.openExternal(officialLauncher(url));
      return true;
    } catch {
      return false;
    }
  };
  const connect = async () => {
    if (shuttingDown || isConnected()) return snapshot();
    const { id, closed } = retire();
    publish({ ...clearTransient, state: 'connecting' });
    try {
      const keys = await serialize(async () => {
        if (!isCurrent(id)) return null;
        const saved = await store.load();
        if (!isCurrent(id)) return null;
        publish(savedStatus(saved));
        const raw = await readCredential();
        const parsed = raw === null ? null : parseCredentials(JSON.parse(raw));
        if (!parsed || parsed.appId !== saved.appId) throw new Error('FEISHU_CREDENTIALS_UNAVAILABLE');
        const enabled = await store.update((state) => { if (isCurrent(id)) state.enabled = true; });
        if (!isCurrent(id)) return null;
        publish(savedStatus(enabled));
        return parsed;
      });
      await closed;
      if (keys) await connectTransport(id, keys);
    } catch {
      fail(id, 'FEISHU_CREDENTIALS_UNAVAILABLE');
    }
    return snapshot();
  };

  const stop = async (forget: boolean) => {
    if (shuttingDown) return false;
    const { id, closed } = retire();
    publish({ ...clearTransient, state: 'disconnected', enabled: false });
    const pending = serialize(async () => {
      if (!forget) return store.update((state) => { state.enabled = false; });
      const previous = await readCredential();
      try {
        await credentials.deleteCredential(feishuCredentialAccount);
        return await store.update((state) => {
          state.enabled = false;
          delete state.appId;
          delete state.ownerId;
          state.bindings = [];
          state.receipts = [];
        });
      } catch (error) {
        await restoreCredential(previous);
        throw error;
      }
    });
    try {
      const [saved] = await Promise.all([pending, closed]);
      if (isCurrent(id)) publish(savedStatus(saved));
      return true;
    } catch {
      fail(id, forget ? 'FEISHU_FORGET_FAILED' : 'FEISHU_STATE_UNAVAILABLE');
      return false;
    }
  };
  return {
    getStatus,
    startRegistration,
    openRegistration,
    connect,
    disconnect: async () => { await stop(false); return snapshot(); },
    forget: () => stop(true),
    isConnected,
    keepAlive: () => !shuttingDown && (status.enabled || status.state === 'registering' || status.state === 'connecting'),
    pairingCode: () => isConnected() ? status.pairingCode : undefined,
    ownerBound: () => { if (active) publish({ bound: true, pairingCode: undefined }); },
    transport: () => isConnected() ? active : null,
    shutdown: async () => {
      shuttingDown = true;
      const { closed } = retire();
      publish({ ...clearTransient, state: 'disconnected' });
      await Promise.allSettled([closed, mutations]);
    },
    restore: async () => {
      await initialize;
      if (epoch === 0 && status.enabled) await connect();
    },
  };
};
