import type { BrowserWindow } from 'electron';
import type { HealthApi, HealthRequest } from '../../features/health/model';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { isTrustedProjectLibraryRequest } from './workspace';
export const environmentHealthChannel = 'environment:health';
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,399}$/u.test(value);
export const registerEnvironmentHealthHandlers = (options: {
  ipc: { handle: (channel: string, handler: (...args: unknown[]) => unknown) => unknown };
  getWindow: () => BrowserWindow | null;
  getTrustedUrl: () => string | null;
  getLibrary: () => ProjectLibraryHandle | null;
  run: HealthApi;
}) => {
  options.ipc.handle(environmentHealthChannel, async (event, input) => {
    const window = options.getWindow(); const url = options.getTrustedUrl();
    if (!window || !url || !isTrustedProjectLibraryRequest(event as never, window, url) || !input || typeof input !== 'object' || Array.isArray(input)) return null;
    const value = input as Record<string, unknown>;
    if (!identifier(value.libraryId) || Object.keys(value).some((key) => !['libraryId', 'repairIds'].includes(key))
      || value.repairIds !== undefined && (!Array.isArray(value.repairIds) || !value.repairIds.length || value.repairIds.length > 500 || !value.repairIds.every(identifier))) return null;
    const library = options.getLibrary();
    if (!library || library.library.libraryId !== value.libraryId || value.repairIds !== undefined && library.library.openMode !== 'writable') return null;
    const request: HealthRequest = { libraryId: value.libraryId, ...(value.repairIds ? { repairIds: [...new Set(value.repairIds as string[])] } : {}) };
    return options.run(request);
  });
};
