import type { FeishuConnectionStatus } from '../../platform/feishu-contracts';
import { isTrustedProjectLibraryRequest } from './workspace';
import { feishuChannels } from './feishu-channels';

type Sender = { mainFrame: { url: string }; getURL: () => string };
type Options = {
  ipc: { handle: (channel: string, listener: (...args: unknown[]) => unknown) => unknown };
  getWindow: () => { webContents: Sender } | null;
  getTrustedUrl: () => string | null;
  connection: {
    getStatus: () => Promise<FeishuConnectionStatus>;
    startRegistration: () => Promise<FeishuConnectionStatus>;
    openRegistration: () => Promise<boolean>;
    connect: () => Promise<FeishuConnectionStatus>;
    disconnect: () => Promise<FeishuConnectionStatus>;
    forget: () => Promise<boolean>;
  };
};
export const registerFeishuHandlers = (options: Options) => {
  const trusted = (event: unknown) => {
    const window = options.getWindow(); const url = options.getTrustedUrl();
    return Boolean(window && url && isTrustedProjectLibraryRequest(event as never, window, url));
  };
  const register = (channel: string, action: () => Promise<unknown>, fallback: unknown = null) =>
    options.ipc.handle(channel, (event, ...args) => trusted(event) && args.length === 0 ? action() : fallback);
  register(feishuChannels.status, () => options.connection.getStatus());
  register(feishuChannels.register, () => options.connection.startRegistration());
  register(feishuChannels.open, () => options.connection.openRegistration(), false);
  register(feishuChannels.connect, () => options.connection.connect());
  register(feishuChannels.disconnect, () => options.connection.disconnect());
  register(feishuChannels.forget, () => options.connection.forget(), false);
};
