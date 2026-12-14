import { createLarkChannel, registerApp } from '@larksuite/channel';
import { toDataURL } from 'qrcode/lib/server.js';
import type { FeishuRegistrationOptions, FeishuTransport, FeishuTransportOptions } from './feishu-connection';

const ignore = () => undefined;
const silentLogger = { fatal: ignore, error: ignore, warn: ignore, info: ignore, debug: ignore, trace: ignore };

export const registrationQrDataUrl = (url: string) => toDataURL(url, { width: 320 });

export const registerFeishuApp = ({ signal, onQRCodeReady }: FeishuRegistrationOptions) => {
  const renderAbort = new AbortController();
  return new Promise<{ appId: string; appSecret: string }>((resolve, reject) => {
    let render = Promise.resolve();
    const aborted = () => { reject(new Error('FEISHU_REGISTRATION_ABORTED')); renderAbort.abort(); };
    if (signal.aborted) { aborted(); return; }
    signal.addEventListener('abort', aborted, { once: true });
    void registerApp({
      signal: AbortSignal.any([signal, renderAbort.signal]),
      appPreset: { name: 'Formelier' },
      onQRCodeReady: ({ url, expireIn }) => {
        if (signal.aborted) return;
        render = onQRCodeReady(url, expireIn);
        void render.catch((error: unknown) => {
          reject(error);
          renderAbort.abort();
        });
      },
    }).then(async ({ client_id, client_secret }) => {
      await render;
      return { appId: client_id, appSecret: client_secret };
    }).then(resolve, reject).finally(() => { signal.removeEventListener('abort', aborted); });
  });
};

export const createFeishuSdkTransport = (options: FeishuTransportOptions): FeishuTransport => {
  let stopped = false;
  let recoveryFailed = false;
  let recoveryTimer: NodeJS.Timeout | undefined;
  const clearRecovery = () => {
    clearInterval(recoveryTimer);
    recoveryTimer = undefined;
    recoveryFailed = false;
  };
  const recovered = () => {
    if (stopped) return;
    clearRecovery();
    options.onReconnected();
  };
  const reportError = () => {
    if (stopped || recoveryFailed) return;
    recoveryFailed = true;
    options.onError();
  };
  const observeRecovery = () => {
    if (recoveryTimer || stopped) return;
    // A fresh socket created by the SDK watchdog does not emit a reconnect event.
    recoveryTimer = setInterval(() => {
      const state = channel.getConnectionStatus()?.state;
      if (state === 'connected') recovered();
      if (state === 'failed') reportError();
    }, 1_000).unref();
  };
  const channel = createLarkChannel({
    ...options.credentials,
    transport: 'websocket',
    logger: silentLogger,
    handshakeTimeoutMs: 8_000,
    safety: {
      chatQueue: { enabled: true, mergeWhileBusy: false },
      batch: { text: { delayMs: 0, longDelayMs: 0, maxMessages: 1 }, media: { delayMs: 0, maxItems: 1 } },
    },
    keepalive: { enabled: true, onUnrecoverable: () => { observeRecovery(); reportError(); } },
  });
  const unsubscribe = channel.on({
    message: async (message) => {
      if (message.chatType !== 'p2p' || message.senderType !== 'user' || message.senderIsBot) return;
      await options.onMessage({
        messageId: message.messageId,
        chatId: message.chatId,
        chatType: message.chatType,
        senderId: message.senderId,
        senderType: message.senderType,
        senderIsBot: message.senderIsBot,
        content: message.content,
        resources: message.resources.map(({ type, fileKey, fileName }) => ({ type, fileKey, fileName })),
      });
    },
    reconnecting: () => {
      if (stopped) return;
      options.onReconnecting();
      observeRecovery();
    },
    reconnected: recovered,
  });

  return {
    connect: () => channel.connect(),
    disconnect: async () => {
      stopped = true;
      clearRecovery();
      unsubscribe();
      // The channel's disconnect is a no-op until its first handshake succeeds.
      try { channel.rawWsClient?.close({ force: true }); }
      finally { await channel.disconnect(); }
    },
    sendText: async (chatId, text) => { await channel.send(chatId, { text }); },
    sendImage: async (chatId, bytes) => { await channel.send(chatId, { image: { source: Buffer.from(bytes) } }); },
    downloadImage: (messageId, fileKey) => channel.downloadResource(messageId, fileKey, 'image'),
  };
};
