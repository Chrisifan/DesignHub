import { expect, it, vi } from 'vitest';
import type { AgentRun } from '../../features/agent/run-model';
import { publishAgentRunChanged } from './agent-run-events';

it('sends updates only to the trusted current library renderer', () => {
  const send = vi.fn();
  const sender = { mainFrame: { url: 'http://localhost:5173/' }, isDestroyed: () => false, send };
  const window = { isDestroyed: () => false, webContents: sender };
  const run = { id: 'run', libraryId: 'library' } as AgentRun;
  publishAgentRunChanged(window as never, sender.mainFrame.url, 'other', run);
  publishAgentRunChanged(window as never, 'https://untrusted.test', 'library', run);
  expect(send).not.toHaveBeenCalled();
  publishAgentRunChanged(window as never, sender.mainFrame.url, 'library', run);
  expect(send).toHaveBeenCalledWith('design-agent:changed', run);
});
