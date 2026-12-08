import type { BrowserWindow } from 'electron';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { isAgentIdentifier } from '../../features/agent/run-model';
import { isTrustedProjectLibraryRequest } from './workspace';

export const exportPreferenceChannels = { load: 'export:directory-load', choose: 'export:directory-choose', open: 'export:file-open' } as const;
type FileScope = { libraryId: string; projectId: string; path: string };

export const registerExportPreferences = (options: {
  ipc: { handle: (channel: string, handler: (...args: unknown[]) => unknown) => unknown };
  getWindow: () => BrowserWindow | null;
  getTrustedUrl: () => string | null;
  getLibrary: () => ProjectLibraryHandle | null;
  loadDirectory: () => Promise<string | null>;
  chooseDirectory: () => Promise<string | null>;
  canOpen: (library: ProjectLibraryHandle, input: FileScope) => Promise<boolean>;
  openFile: (path: string) => Promise<boolean>;
}) => {
  const trusted = (event: unknown) => {
    const window = options.getWindow(); const url = options.getTrustedUrl();
    return Boolean(window && url && isTrustedProjectLibraryRequest(event as never, window, url));
  };
  options.ipc.handle(exportPreferenceChannels.load, (event) => trusted(event) ? options.loadDirectory() : null);
  options.ipc.handle(exportPreferenceChannels.choose, (event) => trusted(event) ? options.chooseDirectory() : null);
  options.ipc.handle(exportPreferenceChannels.open, async (event, input) => {
    const library = options.getLibrary();
    if (!trusted(event) || !library || !input || typeof input !== 'object' || Array.isArray(input)) return false;
    const value = input as FileScope;
    if (value.libraryId !== library.library.libraryId || !isAgentIdentifier(value.projectId) || typeof value.path !== 'string' || value.path.length > 4096 || /[\u0000-\u001f]/u.test(value.path) || !/\.(png|jpe?g|webp|pdf|psd)$/iu.test(value.path)) return false;
    try {
      if (!await options.canOpen(library, value) || options.getLibrary() !== library || !trusted(event)) return false;
      return await options.openFile(value.path);
    } catch { return false; }
  });
};
