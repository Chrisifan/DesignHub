import type { BrowserWindow } from 'electron';
import { exportProjectDesignChannel, exportProjectDesignHandler, isPsdExportScope, psdExportProgressChannel, psdExportCancelChannel, psdExportListChannel, psdExportDismissChannel, type ExportBridgeInput, type ExportBridgeResult } from './export';
import type { PsdExportJob, PsdExportProgress, PsdExportScope } from '../../features/delivery/psd-export';
import { isTrustedProjectLibraryRequest } from './workspace';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';

type IpcMainLike = {
  handle: (channel: string, listener: (...args: unknown[]) => unknown) => unknown;
};

export type RegisterExportOptions = {
  [key: string]: unknown;
  ipc: IpcMainLike;
  getWindow: () => BrowserWindow | null;
  getTrustedUrl: () => string | null;
  getLibrary: () => ProjectLibraryHandle | null;
  exportProjectDesign?: (workspace: ProjectLibraryHandle, input: ExportBridgeInput) => Promise<ExportBridgeResult | null>;
  getPsdExportProgress?: (input: PsdExportScope) => PsdExportProgress | null;
  cancelPsdExport?: (input: PsdExportScope) => boolean;
  dismissPsdExport?: (input: PsdExportScope) => boolean;
  listPsdExports?: (libraryId: string) => PsdExportJob[];
};

export const registerExportHandlers = ({
  ipc,
  getWindow,
  getTrustedUrl,
  getLibrary,
  exportProjectDesign,
  getPsdExportProgress,
  cancelPsdExport,
  dismissPsdExport,
  listPsdExports,
}: RegisterExportOptions): void => {
  ipc.handle(exportProjectDesignChannel, (event, input) => {
    const window = getWindow();
    const trustedUrl = getTrustedUrl();
    if (!window || !trustedUrl) return null;
    return exportProjectDesignHandler(window, trustedUrl, getLibrary, exportProjectDesign ?? (async () => null))(event as never, input);
  });
  const scoped = (event: unknown, input: unknown): input is PsdExportScope => {
    const window = getWindow(); const url = getTrustedUrl();
    return Boolean(window && url && isTrustedProjectLibraryRequest(event as never, window, url) && isPsdExportScope(input) && getLibrary()?.library.libraryId === input.libraryId);
  };
  ipc.handle(psdExportProgressChannel, (event, input) => scoped(event, input) ? getPsdExportProgress?.(input) ?? null : null);
  ipc.handle(psdExportCancelChannel, (event, input) => scoped(event, input) ? cancelPsdExport?.(input) ?? false : false);
  ipc.handle(psdExportDismissChannel, (event, input) => scoped(event, input) ? dismissPsdExport?.(input) ?? false : false);
  ipc.handle(psdExportListChannel, (event, libraryId) => {
    const window = getWindow(); const url = getTrustedUrl();
    if (!window || !url || !isTrustedProjectLibraryRequest(event as never, window, url) || typeof libraryId !== 'string' || getLibrary()?.library.libraryId !== libraryId) return null;
    return listPsdExports?.(libraryId) ?? [];
  });
};
