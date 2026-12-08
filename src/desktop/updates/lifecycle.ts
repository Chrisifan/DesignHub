import { randomUUID } from 'node:crypto';
import { app, autoUpdater, ipcMain, net, type BrowserWindow } from 'electron';
import { join } from 'node:path';
import { rm } from 'node:fs/promises';
import { cacheUpdateDownload } from './download-cache';
import { isTrustedProjectLibraryRequest } from '../ipc/workspace';
import { createInstallReadiness } from './readiness';
import { createUpdateService } from './service';
import { registerUpdateHandlers } from './ipc';
import type { createUpdateWorkGate } from './work-gate';

declare const DESIGNHUB_UPDATE_BASE_URL: string | undefined;
declare const DESIGNHUB_UPDATE_CHANNEL: string | undefined;

export const initializeAppUpdates = (options: {
  version: string;
  packaged: boolean;
  gate: ReturnType<typeof createUpdateWorkGate>;
  getWindow: () => BrowserWindow | null;
  getTrustedUrl: () => string | null;
  hasBackgroundWork: () => Promise<boolean>;
  flush: () => Promise<void>;
}) => {
  const release = (): void => {
    options.gate.release();
    const window = options.getWindow();
    if (window && !window.isDestroyed()) window.webContents.send('app-update:release');
  };
  const prepareRenderer = async (): Promise<void> => {
    const window = options.getWindow(); const url = options.getTrustedUrl();
    if (!window || !url) throw new Error('RENDERER_UNAVAILABLE');
    await new Promise<void>((resolve, reject) => {
      const token = randomUUID();
      const finish = (success: boolean): void => {
        clearTimeout(timer); ipcMain.removeListener('app-update:prepared', listener);
        if (success) resolve(); else reject(new Error('RENDERER_SAVE_FAILED'));
      };
      const listener = (event: Electron.IpcMainEvent, reply: unknown, success: unknown): void => {
        if (reply === token && isTrustedProjectLibraryRequest(event, window, url)) finish(success === true);
      };
      const timer = setTimeout(() => finish(false), 15000);
      ipcMain.on('app-update:prepared', listener);
      window.webContents.send('app-update:prepare', token);
    });
  };
  const readiness = createInstallReadiness({ ...options, prepareRenderer });
  const cacheRoot = join(app.getPath('userData'), 'update-download-cache');
  let clearedCache: Promise<void> | undefined;
  const service = createUpdateService({
    channel: typeof DESIGNHUB_UPDATE_CHANNEL !== 'undefined' && DESIGNHUB_UPDATE_CHANNEL === 'test' ? 'test' : 'stable',
    baseUrl: typeof DESIGNHUB_UPDATE_BASE_URL === 'undefined' ? undefined : DESIGNHUB_UPDATE_BASE_URL,
    version: options.version, packaged: options.packaged, platform: process.platform, arch: process.arch,
    native: {
      on: (event, listener) => {
        switch (event) {
          case 'error': return autoUpdater.on('error', listener);
          case 'update-downloaded': return autoUpdater.on('update-downloaded', listener);
          case 'update-not-available': return autoUpdater.on('update-not-available', listener);
        }
      },
      removeListener: (event, listener) => {
        switch (event) {
          case 'error': return autoUpdater.removeListener('error', listener);
          case 'update-downloaded': return autoUpdater.removeListener('update-downloaded', listener);
          case 'update-not-available': return autoUpdater.removeListener('update-not-available', listener);
        }
      },
      setFeedURL: (feed) => autoUpdater.setFeedURL(feed),
      checkForUpdates: () => autoUpdater.checkForUpdates(),
      quitAndInstall: () => autoUpdater.quitAndInstall(),
    },
    fetchText: async (url) => {
      const response = await net.fetch(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('UPDATE_HTTP_FAILED');
      const reader = response.body?.getReader();
      if (!reader) throw new Error('UPDATE_EMPTY_RESPONSE');
      let length = 0;
      const chunks: Uint8Array[] = [];
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          length += chunk.value.byteLength;
          if (length > 256 * 1024) throw new Error('UPDATE_RESPONSE_TOO_LARGE');
          chunks.push(chunk.value);
        }
        return Buffer.concat(chunks).toString('utf8');
      } finally { await reader.cancel().catch(() => undefined); }
    },
    prepareDownload: async (request) => {
      clearedCache ??= rm(cacheRoot, { recursive: true, force: true });
      await clearedCache;
      return cacheUpdateDownload({ ...request, cacheRoot,
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(30 * 60 * 1000)]),
        fetch: (url, init) => net.fetch(url, init),
      });
    },
    prepareInstall: readiness.prepare, releaseInstall: release,
  });
  registerUpdateHandlers({ ipc: ipcMain, getWindow: options.getWindow, getTrustedUrl: options.getTrustedUrl, service });
  // Squirrel's first-run installer lock is released before this check.
  const timer = setTimeout(() => { void service.check(); }, 30000);
  timer.unref();
  const interval = setInterval(() => { void service.check(); }, 30 * 60 * 1000);
  interval.unref();
  return { dispose: () => { clearTimeout(timer); clearInterval(interval); service.dispose(); release(); } };
};
