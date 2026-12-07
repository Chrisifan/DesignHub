import type { BrowserWindow } from 'electron';
import type { AgentRun } from '../../features/agent/run-model';
import { designAgentChannels } from './design-agent-channels';
import { isTrustedProjectLibraryRequest } from './workspace';

export const publishAgentRunChanged = (window: BrowserWindow | null, trustedUrl: string | null, libraryId: string | undefined, run: AgentRun): void => {
  if (!window || window.isDestroyed() || !trustedUrl || run.libraryId !== libraryId) return;
  const sender = window.webContents;
  if (sender.isDestroyed() || !isTrustedProjectLibraryRequest({ sender, senderFrame: sender.mainFrame }, window, trustedUrl)) return;
  sender.send(designAgentChannels.changed, run);
};
