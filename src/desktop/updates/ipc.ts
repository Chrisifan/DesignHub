import { isTrustedProjectLibraryRequest } from '../ipc/workspace';
import type { UpdateService } from './service';

type UpdateWindow = Parameters<typeof isTrustedProjectLibraryRequest>[1];
export const registerUpdateHandlers = (options: {
  ipc: { handle: (channel: string, handler: (...args: unknown[]) => unknown) => unknown };
  getWindow: () => UpdateWindow | null;
  getTrustedUrl: () => string | null;
  service: UpdateService;
}): void => {
  for (const action of ['status', 'check', 'download', 'install'] as const) {
    options.ipc.handle(`app-update:${action}`, (event) => {
      const window = options.getWindow(); const url = options.getTrustedUrl();
      if (!window || !url || !isTrustedProjectLibraryRequest(event as never, window, url)) return null;
      return options.service[action]();
    });
  }
};
