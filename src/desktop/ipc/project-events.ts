import type { BrowserWindow } from 'electron';
import type { ProjectChange } from '../../platform/contracts';
import { isTrustedProjectLibraryRequest } from './workspace';

export const projectChangedChannel = 'project:changed';

/** Only the active library's trusted renderer may receive project invalidations. */
export const publishProjectChanged = (window: BrowserWindow | null, trustedUrl: string | null, libraryId: string | undefined, change: ProjectChange): void => {
  if (!window || window.isDestroyed() || !trustedUrl || change.libraryId !== libraryId) return;
  const sender = window.webContents;
  if (sender.isDestroyed() || !isTrustedProjectLibraryRequest({ sender, senderFrame: sender.mainFrame }, window, trustedUrl)) return;
  sender.send(projectChangedChannel, change);
};
