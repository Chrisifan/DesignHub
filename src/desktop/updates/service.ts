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
  prepareInstall: () => Promise<boolean>;
  releaseInstall: () => void;
};

export const createUpdateService = (options: UpdateServiceOptions) => {
  const channel = options.channel ?? 'stable';
  const base = updateBaseUrl(options.baseUrl, channel);
  const supported = options.packaged && stableVersion(options.version) && ((options.platform === 'darwin' && ['arm64', 'x64'].includes(options.arch)) || (options.platform === 'win32' && options.arch === 'x64'));
  const root = base ? `${base}${channel}/${options.platform}/${options.arch}/` : '';
  let value: UpdateStatus = { channel, currentVersion: options.version, state: !supported ? 'unsupported' : !base ? 'unconfigured' : 'idle' };
  let release: UpdateRelease | undefined;
  let pending: Promise<UpdateStatus> | undefined;
  let disposed = false;
  let downloadPending = false;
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
  const onDownloaded = (): void => { if (downloadPending && !disposed) { finishDownload(); set({ state: 'downloaded' }); } };
  const onUnavailable = (): void => { if (downloadPending && !disposed) { finishDownload(); set({ state: 'error', error: 'UPDATE_DOWNLOAD_FAILED' }); } };
  const onError = (): void => {
    if (!disposed && value.state === 'installing') {
      options.releaseInstall();
      set({ state: 'downloaded', error: 'UPDATE_INSTALL_FAILED' });
      return;
    }
    if (!downloadPending || disposed) return;
    // Native requests have emitted their terminal event, so retry is now safe.
    finishDownload(); set({ state: 'error', error: 'UPDATE_DOWNLOAD_FAILED' });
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
  const download = (): Promise<UpdateStatus> => {
    if (!enabled() || downloadPending || ['downloaded', 'installing'].includes(value.state)) return Promise.resolve(status());
    return serial(async () => {
      if (!release || !newerVersion(release.version, options.version)) return status();
      set({ state: 'downloading' });
      try {
        const directory = `${root}${release.releaseDirectory}`;
        const url = `${directory}${options.platform === 'darwin' ? 'RELEASES.json' : 'RELEASES'}`;
        validateNativeFeed(await options.fetchText(url), options.platform, release.version, directory);
        if (disposed) return status();
        options.native.setFeedURL(options.platform === 'darwin' ? { url, serverType: 'json' } : { url: directory });
        downloadPending = true;
        options.native.checkForUpdates();
        // A timeout cannot cancel Squirrel. Keep the request in flight, preventing duplicate downloads.
        downloadTimer = setTimeout(() => { if (downloadPending) set({ error: 'UPDATE_DOWNLOAD_FAILED' }); }, 30 * 60 * 1000);
        downloadTimer.unref?.();
        return status();
      } catch { finishDownload(); return set({ state: 'error', error: 'UPDATE_DOWNLOAD_FAILED' }); }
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
    disposed = true; clearTimeout(downloadTimer);
    options.native.removeListener('update-downloaded', onDownloaded);
    options.native.removeListener('update-not-available', onUnavailable);
    options.native.removeListener('error', onError);
  };
  return { status, check, download, install, dispose };
};

export type UpdateService = ReturnType<typeof createUpdateService>;
