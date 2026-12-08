export type UpdateError = 'UPDATE_DISCOVERY_FAILED' | 'UPDATE_DOWNLOAD_FAILED' | 'UPDATE_SIZE_UNAVAILABLE' | 'UPDATE_WORK_ACTIVE' | 'UPDATE_SAVE_FAILED' | 'UPDATE_INSTALL_FAILED';
export type UpdateStatus = {
  channel?: 'stable' | 'test';
  state: 'unconfigured' | 'unsupported' | 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'error';
  currentVersion: string;
  version?: string;
  notes?: string;
  error?: UpdateError;
  progress?: number;
  transferred?: number;
  total?: number;
  downloadStage?: 'transfer' | 'verify';
};

export type UpdateRelease = { schemaVersion: 1; version: string; publishedAt: string; notes: string; releaseDirectory: string };

export const stableVersion = (value: unknown): value is string => typeof value === 'string'
  && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.test(value)
  && value.split('.').every((part) => Number.isSafeInteger(Number(part)));

export const newerVersion = (candidate: string, current: string): boolean => {
  if (!stableVersion(candidate) || !stableVersion(current)) return false;
  const parts = candidate.split('.').map(Number);
  const installed = current.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (parts[index] !== installed[index]) return parts[index] > installed[index];
  }
  return false;
};

export const updateBaseUrl = (value: string | undefined, channel: 'stable' | 'test' = 'stable'): string | null => {
  if (!value) return null;
  try {
    const url = new URL(value);
    const testHttp = channel === 'test' && url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]', '118.25.196.78'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !testHttp) || url.username || url.password || url.search || url.hash) return null;
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    return url.href;
  } catch { return null; }
};

export const parseUpdateRelease = (text: string): UpdateRelease => {
  if (text.length > 64 * 1024) throw new Error('INVALID_UPDATE_MANIFEST');
  const value = JSON.parse(text) as Partial<UpdateRelease> | null;
  if (!value || value.schemaVersion !== 1 || !stableVersion(value.version)
    || typeof value.publishedAt !== 'string' || !Number.isFinite(Date.parse(value.publishedAt))
    || typeof value.notes !== 'string' || value.notes.length > 16000
    || value.releaseDirectory !== `releases/${value.version}/`) throw new Error('INVALID_UPDATE_MANIFEST');
  return value as UpdateRelease;
};

export const validateNativeFeed = (text: string, platform: string, version: string, directory: string): void => {
  if (text.length > 256 * 1024) throw new Error('INVALID_NATIVE_FEED');
  if (platform === 'darwin') {
    const feed = JSON.parse(text);
    if (feed?.currentRelease !== version || !Array.isArray(feed.releases) || feed.releases.length !== 1) throw new Error('INVALID_NATIVE_FEED');
    const entry = feed.releases[0];
    const target = entry?.updateTo;
    if (entry?.version !== version || target?.version !== version || typeof target.url !== 'string') throw new Error('INVALID_NATIVE_FEED');
    const url = new URL(target.url);
    const file = url.href.slice(directory.length);
    if (!url.href.startsWith(directory) || !/^[A-Za-z0-9_.-]+\.zip$/u.test(file)) throw new Error('INVALID_NATIVE_FEED');
  } else {
    const rows = text.trim().split(/\r?\n/u);
    if (!rows.length || !rows.some((row) => row.split(/\s+/u)[1]?.endsWith(`-${version}-full.nupkg`))) throw new Error('INVALID_NATIVE_FEED');
    for (const row of rows) {
      const match = row.match(/^([a-f\d]{40}) ([A-Za-z0-9_.-]+) ([1-9]\d*)$/iu);
      if (!match || !Number.isSafeInteger(Number(match[3])) || !['full', 'delta'].some((kind) => match[2].endsWith(`-${version}-${kind}.nupkg`))) throw new Error('INVALID_NATIVE_FEED');
    }
  }
};
