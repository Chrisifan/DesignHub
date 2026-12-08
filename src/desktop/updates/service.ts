import type { CachedUpdate, PrepareDownloadRequest } from './download-cache';
import { newerVersion, parseUpdateRelease, stableVersion, updateBaseUrl, validateNativeFeed, type UpdateRelease, type UpdateStatus } from '../../features/updates/model';

type NativeEvent = 'error' | 'update-downloaded' | 'update-not-available';
type NativeUpdater = {
  on: (event: NativeEvent, listener: () => void) => unknown;
  removeListener: (event: NativeEvent, listener: () => void) => unknown;
  setFeedURL: (options: { url: string; serverType?: 'json' }) => void;
  checkForUpdates: () => void;
  quitAndInstall: () => void;
};

export type UpdateServiceOptions = {
  channel?: 'stable' | 'test';
  baseUrl?: string;
  version: string;
  platform: string;
  arch: string;
  packaged: boolean;
  native: NativeUpdater;
  fetchText: (url: string) => Promise<string>;
  prepareDownload?: (request: PrepareDownloadRequest) => Promise<CachedUpdate>;
  prepareInstall: () => Promise<boolean>;
  releaseInstall: () => void;
};

export const createUpdateService = (options: UpdateServiceOptions) => {
  const channel = options.channel ?? 'stable';
  const base = updateBaseUrl(options.baseUrl, channel);
  const supported = options.packaged && stableVersion(options.version) && ((options.platform === 'darwin' && ['arm64', 'x64'].includes(options.arch)) || (options.platform === 'win32' && options.arch === 'x64'));
  const root = base ? `${base}${options.platform}/${options.arch}/` : '';
  let value: UpdateStatus = { channel, currentVersion: options.version, state: !supported ? 'unsupported' : !base ? 'unconfigured' : 'idle' };
  let release: UpdateRelease | undefined;
  let pending: Promise<UpdateStatus> | undefined;
  let disposed = false;
  let downloadPending = false;
  let installAfterDownload = false;
  let controller: AbortController | undefined;
  let cached: CachedUpdate | undefined;
  let downloadTimer: ReturnType<typeof setTimeout> | undefined;
  const set = (patch: Partial<UpdateStatus>): UpdateStatus => { value = { ...value, error: undefined, ...patch }; return { ...value }; };
  const status = (): UpdateStatus => ({ ...value });
  const enabled = (): boolean => !disposed && supported && Boolean(base);
  const serial = (operation: () => Promise<UpdateStatus>): Promise<UpdateStatus> => {
    if (pending) return pending;
    pending = operation().finally(() => { pending = undefined; });
    return pending;
  };
  const finishDownload = (): void => { downloadPending = false; clearTimeout(downloadTimer); };
  const cleanCache = (): void => { const previous = cached; cached = undefined; void previous?.dispose().catch(() => undefined); };
  const failDownload = (error?: unknown): void => {
    controller?.abort(); finishDownload(); cleanCache(); installAfterDownload = false;
    set({ state: 'error', error: error instanceof Error && error.message === 'UPDATE_SIZE_UNAVAILABLE' ? 'UPDATE_SIZE_UNAVAILABLE' : 'UPDATE_DOWNLOAD_FAILED', progress: undefined, transferred: undefined, total: undefined, downloadStage: undefined });
  };
  const onDownloaded = (): void => {
    if (!downloadPending || disposed) return;
    finishDownload(); cleanCache(); set({ state: 'downloaded', downloadStage: undefined });
    const autoInstall = installAfterDownload; installAfterDownload = false;
    // Native events can arrive before download() releases the serialized operation.
    if (autoInstall) void Promise.resolve(pending).then(() => { if (!disposed) return install(); });
  };
  const onUnavailable = (): void => { if (downloadPending && !disposed) { failDownload(); } };
  const onError = (): void => {
    if (!disposed && value.state === 'installing') {
      options.releaseInstall();
      set({ state: 'downloaded', error: 'UPDATE_INSTALL_FAILED' });
      return;
    }
    if (!downloadPending || disposed) return;
    // Native requests have emitted their terminal event, so retry is now safe.
    failDownload();
  };
  options.native.on('update-downloaded', onDownloaded);
  options.native.on('update-not-available', onUnavailable);
  options.native.on('error', onError);
  const check = (): Promise<UpdateStatus> => {
    if (!enabled() || ['downloading', 'downloaded', 'installing'].includes(value.state)) return Promise.resolve(status());
    return serial(async () => {
      set({ state: 'checking' });
      try {
        const next = parseUpdateRelease(await options.fetchText(`${root}latest.json`));
        if (disposed) return status();
        release = next;
        return set({ state: newerVersion(next.version, options.version) ? 'available' : 'up-to-date', version: next.version, notes: next.notes });
      } catch { return set({ state: 'error', error: 'UPDATE_DISCOVERY_FAILED' }); }
    });
  };
  const download = (autoInstall = false): Promise<UpdateStatus> => {
    if (!enabled() || downloadPending || ['downloaded', 'installing'].includes(value.state)) return Promise.resolve(status());
    return serial(async () => {
      if (!release || !newerVersion(release.version, options.version)) return status();
      installAfterDownload = autoInstall;
      set({ state: 'downloading', progress: undefined, transferred: undefined, total: undefined, downloadStage: 'transfer' });
      try {
        const selected = release;
        const directory = `${root}${selected.releaseDirectory}`;
        const url = `${directory}${options.platform === 'darwin' ? 'RELEASES.json' : 'RELEASES'}`;
        const feed = await options.fetchText(url);
        validateNativeFeed(feed, options.platform, selected.version, directory);
        if (disposed) return status();
        downloadPending = true;
        controller = new AbortController();
        const current = controller;
        const stage = async (): Promise<void> => {
          try {
            let nativeUrl = url;
            if (options.prepareDownload) {
              const prepared = await options.prepareDownload({ platform: options.platform, channel, version: selected.version, directory, feed,
                signal: current.signal, onProgress: ({ transferred, total }) => {
                  if (disposed || current.signal.aborted) return;
                  if (Number.isSafeInteger(total) && total > 0 && Number.isSafeInteger(transferred) && transferred >= 0 && transferred <= total) {
                    set({ transferred, total, progress: Math.floor(transferred / total * 100), downloadStage: 'transfer' });
                  }
                },
              });
              if (disposed || current.signal.aborted) { await prepared.dispose(); return; }
              cached = prepared; nativeUrl = prepared.url;
              set({ progress: 100, downloadStage: 'verify' });
            }
            if (disposed) return;
            options.native.setFeedURL(options.platform === 'darwin' ? { url: nativeUrl, serverType: 'json' } : { url: cached ? nativeUrl : directory });
            // A native timeout cannot cancel Squirrel; retain its feed until the terminal event.
            downloadTimer = setTimeout(() => { if (downloadPending) set({ error: 'UPDATE_DOWNLOAD_FAILED' }); }, 30 * 60 * 1000);
            downloadTimer.unref?.();
            options.native.checkForUpdates();
          } catch (error) { if (!disposed) failDownload(error); }
        };
        if (options.prepareDownload) void stage();
        else await stage();
        return status();
      } catch (error) { if (!disposed) failDownload(error); return status(); }
    });
  };
  const install = (): Promise<UpdateStatus> => {
    if (!enabled() || value.state !== 'downloaded') return Promise.resolve(status());
    return serial(async () => {
      set({ state: 'installing' });
      try {
        if (!await options.prepareInstall()) {
          options.releaseInstall();
          return set({ state: 'downloaded', error: 'UPDATE_WORK_ACTIVE' });
        }
      } catch {
        options.releaseInstall();
        return set({ state: 'downloaded', error: 'UPDATE_SAVE_FAILED' });
      }
      try { options.native.quitAndInstall(); return status(); }
      catch { options.releaseInstall(); return set({ state: 'downloaded', error: 'UPDATE_INSTALL_FAILED' }); }
    });
  };
  const dispose = (): void => {
    disposed = true; controller?.abort(); clearTimeout(downloadTimer); cleanCache();
    options.native.removeListener('update-downloaded', onDownloaded);
    options.native.removeListener('update-not-available', onUnavailable);
    options.native.removeListener('error', onError);
  };
  return { status, check, download, install, dispose };
};

export type UpdateService = ReturnType<typeof createUpdateService>;
