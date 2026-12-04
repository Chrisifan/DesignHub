import { expect, it, vi } from 'vitest';
import { registerUpdateHandlers } from './ipc';

it('allows trusted application-wide update actions without a project library and rejects subframes', async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const frame = { url: 'file:///app/index.html' };
  const sender = { mainFrame: frame, getURL: () => frame.url };
  const status = { state: 'idle' as const, currentVersion: '0.1.0' };
  const service = { status: () => status, check: vi.fn(async () => status), download: vi.fn(async () => status), install: vi.fn(async () => status), dispose: vi.fn() };
  registerUpdateHandlers({ ipc: { handle: (name, handler) => handlers.set(name, handler) }, getWindow: () => ({ webContents: sender }), getTrustedUrl: () => frame.url, service });
  expect(await handlers.get('app-update:check')!({ sender, senderFrame: frame })).toEqual(status);
  expect(await handlers.get('app-update:install')!({ sender, senderFrame: { ...frame } })).toBeNull();
  expect(await handlers.get('app-update:download')!({ sender: { ...sender }, senderFrame: frame })).toBeNull();
  expect(service.install).not.toHaveBeenCalled();
  expect(service.download).not.toHaveBeenCalled();
});
