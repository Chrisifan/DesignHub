import type { BrowserWindow } from 'electron';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { isAgentIdentifier } from '../../features/agent/run-model';
import { isTrustedProjectLibraryRequest } from './workspace';

export const exportPreferenceChannels = { load: 'export:directory-load', choose: 'export:directory-choose', open: 'export:file-open', reveal: 'export:file-reveal', copy: 'export:file-copy', copyImage: 'export:image-copy', activities: 'export:activities' } as const;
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
  revealFile?: (path: string) => Promise<boolean>;
  copyFile?: (path: string) => Promise<boolean>;
  copyImage?: (library: ProjectLibraryHandle, input: { libraryId: string; projectId: string; designId: string }) => Promise<boolean>;
  listActivities?: (library: ProjectLibraryHandle, projectId: string) => Promise<import('../../features/delivery/tool-activity').ToolActivity[]>;
}) => {
  const trusted = (event: unknown) => {
    const window = options.getWindow(); const url = options.getTrustedUrl();
    return Boolean(window && url && isTrustedProjectLibraryRequest(event as never, window, url));
  };
  options.ipc.handle(exportPreferenceChannels.load, (event) => trusted(event) ? options.loadDirectory() : null);
  options.ipc.handle(exportPreferenceChannels.choose, (event) => trusted(event) ? options.chooseDirectory() : null);
  const fileAction = (action: ((path: string) => Promise<boolean>) | undefined) => async (event: unknown, input: unknown) => {
    const library = options.getLibrary();
    if (!trusted(event) || !library || !input || typeof input !== 'object' || Array.isArray(input)) return false;
    const value = input as FileScope;
    if (value.libraryId !== library.library.libraryId || !isAgentIdentifier(value.projectId) || typeof value.path !== 'string' || value.path.length > 4096 || /[\u0000-\u001f]/u.test(value.path) || !/\.(png|jpe?g|webp|pdf|psd)$/iu.test(value.path)) return false;
    try {
      if (!await options.canOpen(library, value) || options.getLibrary() !== library || !trusted(event)) return false;
      return await action?.(value.path) ?? false;
    } catch { return false; }
  };
  options.ipc.handle(exportPreferenceChannels.open, fileAction(options.openFile));
  options.ipc.handle(exportPreferenceChannels.reveal, fileAction(options.revealFile));
  options.ipc.handle(exportPreferenceChannels.copy, fileAction(options.copyFile));
  const scope = (event: unknown, input: unknown) => {
    const library = options.getLibrary();
    if (!trusted(event) || !library || !input || typeof input !== 'object' || Array.isArray(input)) return null;
    const value = input as Record<string, unknown>;
    return value.libraryId === library.library.libraryId && isAgentIdentifier(value.projectId) ? { library, value } : null;
  };
  options.ipc.handle(exportPreferenceChannels.activities, async (event, input) => {
    const context = scope(event, input);
    return context ? await options.listActivities?.(context.library, context.value.projectId as string) ?? [] : null;
  });
  options.ipc.handle(exportPreferenceChannels.copyImage, async (event, input) => {
    const context = scope(event, input);
    if (!context || !isAgentIdentifier(context.value.designId)) return false;
    return await options.copyImage?.(context.library, context.value as { libraryId: string; projectId: string; designId: string }) ?? false;
  });
};
