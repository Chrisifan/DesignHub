// @vitest-environment node
import { expect, it } from 'vitest';
import { registerFeishuHandlers } from './register-feishu';
import { feishuChannels } from './feishu-channels';

it('accepts only no-argument calls from the current trusted main frame', async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const url = 'file:///formelier/index.html';
  const sender = { mainFrame: { url }, getURL: () => url };
  const event = { sender, senderFrame: sender.mainFrame };
  const status = { state: 'disconnected' as const, bound: false, enabled: false };
  let registrations = 0; let removed = false;
  registerFeishuHandlers({
    ipc: { handle: (channel, handler) => { handlers.set(channel, handler); } },
    getWindow: () => ({ webContents: sender }), getTrustedUrl: () => url,
    connection: {
      getStatus: async () => status,
      startRegistration: async () => { ++registrations; return { ...status, state: 'registering' }; },
      openRegistration: async () => true, connect: async () => status, disconnect: async () => status,
      forget: async () => { removed = true; return true; },
    },
  });
  expect(await handlers.get(feishuChannels.status)!(event)).toEqual(status);
  expect(await handlers.get(feishuChannels.register)!({ ...event, senderFrame: { url } })).toBeNull();
  expect(await handlers.get(feishuChannels.register)!(event, { appId: 'attacker' })).toBeNull();
  expect(await handlers.get(feishuChannels.register)!(event)).toMatchObject({ state: 'registering' });
  expect(registrations).toBe(1);
  expect(await handlers.get(feishuChannels.forget)!({ ...event, sender: { ...sender } })).toBe(false);
  expect(removed).toBe(false);
  expect(await handlers.get(feishuChannels.forget)!(event)).toBe(true); expect(removed).toBe(true);
});
