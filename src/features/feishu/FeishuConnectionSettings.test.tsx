import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DesktopApi } from '../../platform/contracts';
import type { FeishuConnectionStatus, FeishuDesktopApi } from '../../platform/feishu-contracts';
import { FeishuConnectionSettings } from './FeishuConnectionSettings';

const originalApi = window.designhub;
afterEach(() => { vi.useRealTimers(); window.designhub = originalApi; });

const disconnected: FeishuConnectionStatus = { state: 'disconnected', enabled: false, bound: false };
const paired: FeishuConnectionStatus = { state: 'connected', enabled: true, appId: 'cli_app', bound: true };
const qrDataUrl = 'data:image/png;base64,qr-image';
const registering: FeishuConnectionStatus = {
  state: 'registering', enabled: false, bound: false,
  registrationUrl: 'https://open.feishu.cn/launcher', qrDataUrl,
};

const setup = (initial = disconnected) => {
  const listeners = new Set<(status: FeishuConnectionStatus) => void>();
  const api = {
    getFeishuStatus: vi.fn(async (): Promise<FeishuConnectionStatus | null> => initial),
    startFeishuRegistration: vi.fn(async (): Promise<FeishuConnectionStatus | null> => registering),
    openFeishuRegistration: vi.fn(async () => true),
    connectFeishu: vi.fn(async (): Promise<FeishuConnectionStatus | null> => paired),
    disconnectFeishu: vi.fn(async (): Promise<FeishuConnectionStatus | null> => ({ ...paired, state: 'disconnected', enabled: false })),
    forgetFeishu: vi.fn(async () => true),
    onFeishuStatusChanged: (listener: (status: FeishuConnectionStatus) => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  } satisfies FeishuDesktopApi;
  window.designhub = api as DesktopApi & FeishuDesktopApi;
  const publish = (status: FeishuConnectionStatus) => act(() => { listeners.forEach((listener) => listener(status)); });
  return { api, listeners, publish };
};

it('offers setup without a permanent prerequisite paragraph in the footer', async () => {
  setup();
  render(<FeishuConnectionSettings locale="en" />);

  expect(await screen.findByRole('button', { name: 'Set up Feishu' })).toBeEnabled();
  expect(screen.getByRole('status')).toHaveTextContent(/^Not connected$/);
  expect(screen.queryByText(/online and awake/i)).toBeNull();
  expect(screen.queryByText(/open a writable local project library/i)).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('shows a specific timeout message with retry instead of retaining the preparation spinner', async () => {
  const { api } = setup({ ...disconnected, state: 'error', errorCode: 'FEISHU_REGISTRATION_TIMEOUT' });
  render(<FeishuConnectionSettings locale="zh-CN" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('获取二维码超时');
  expect(screen.queryByText('正在准备飞书授权。')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^重试$/ }));
  expect(await screen.findByRole('img', { name: '飞书连接二维码' })).toBeVisible();
  expect(api.startFeishuRegistration).toHaveBeenCalledOnce();
});

it('recovers the QR from status polling when its live event was missed', async () => {
  const { api } = setup({ ...disconnected, state: 'registering' });
  vi.useFakeTimers();
  render(<FeishuConnectionSettings locale="en" />);
  await act(async () => {});
  expect(screen.getByText('Preparing Feishu setup.')).toBeVisible();
  api.getFeishuStatus.mockResolvedValue(registering);
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(screen.getByRole('img', { name: 'Feishu setup QR code' })).toBeVisible();
});

it('renders the local QR, offers the browser fallback, and keeps waiting for authorization', async () => {
  const { api } = setup();
  render(<FeishuConnectionSettings locale="en" />);

  fireEvent.click(await screen.findByRole('button', { name: 'Set up Feishu' }));
  expect(await screen.findByRole('img', { name: 'Feishu setup QR code' })).toHaveAttribute('src', qrDataUrl);
  expect(screen.getByRole('status')).toHaveTextContent(/waiting for feishu authorization/i);
  fireEvent.click(screen.getByRole('button', { name: 'Open in browser' }));
  expect(api.openFeishuRegistration).toHaveBeenCalledOnce();
  await act(async () => {});
  expect(screen.getByRole('img', { name: 'Feishu setup QR code' })).toBeInTheDocument();
});

it('replaces signup with the private chat command, then clears the code when binding succeeds', async () => {
  const { publish } = setup(registering);
  render(<FeishuConnectionSettings locale="zh-CN" libraryId="local-library" />);
  await screen.findByRole('img', { name: '飞书连接二维码' });

  publish({ ...paired, bound: false, pairingCode: 'ABC123' });
  expect(screen.queryByRole('img', { name: '飞书连接二维码' })).toBeNull();
  expect(screen.getByText('绑定 ABC123')).toBeInTheDocument();
  expect(screen.getByText(/私聊发送/)).toBeInTheDocument();

  publish(paired);
  expect(screen.getByRole('status')).toHaveTextContent('已绑定');
  expect(screen.queryByText('绑定 ABC123')).toBeNull();
});

it('preserves a newer live status over a late initial request and unsubscribes on unmount', async () => {
  const { api, listeners, publish } = setup();
  let resolveInitial!: (status: FeishuConnectionStatus) => void;
  api.getFeishuStatus.mockImplementationOnce(() => new Promise((resolve) => { resolveInitial = resolve; }));
  const view = render(<FeishuConnectionSettings locale="en" />);

  publish(paired);
  await act(async () => { resolveInitial(disconnected); });
  expect(screen.getByRole('status')).toHaveTextContent(/connected.*paired/i);

  view.unmount();
  expect(listeners.size).toBe(0);
});

it('recovers a failed status load without displaying the underlying error', async () => {
  const { api } = setup();
  api.getFeishuStatus.mockRejectedValueOnce(new Error('private diagnostic'));
  render(<FeishuConnectionSettings locale="en" />);

  expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i);
  expect(screen.queryByText(/private diagnostic/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('button', { name: 'Set up Feishu' })).toBeEnabled();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps browser setup available when opening Feishu fails', async () => {
  const { api } = setup({ ...registering, qrDataUrl: undefined });
  api.openFeishuRegistration.mockResolvedValueOnce(false);
  render(<FeishuConnectionSettings locale="en" />);

  fireEvent.click(await screen.findByRole('button', { name: 'Open in browser' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/could not open/i);
  expect(screen.getByRole('button', { name: 'Open in browser' })).toBeEnabled();
});

it('offers reconnection on a saved connection error and can disconnect a recovered connection', async () => {
  setup({ ...paired, state: 'error', errorCode: 'private_code' });
  render(<FeishuConnectionSettings locale="en" libraryId="local-library" />);

  expect(await screen.findByRole('alert')).toHaveTextContent(/connection failed/i);
  expect(screen.queryByText(/private_code/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
  expect(await screen.findByRole('button', { name: 'Reconnect' })).toBeEnabled();
  expect(screen.getByRole('status')).toHaveTextContent(/disconnected/i);
});

it('waits for confirmation before removing the connection and returns to setup', async () => {
  const { api } = setup(paired);
  render(<FeishuConnectionSettings locale="en" />);

  fireEvent.click(await screen.findByRole('button', { name: 'Remove connection' }));
  expect(screen.getByText(/projects stay in your library/i)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(api.forgetFeishu).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Remove connection' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove Feishu connection' }));
  expect(await screen.findByRole('button', { name: 'Set up Feishu' })).toBeEnabled();
  expect(api.forgetFeishu).toHaveBeenCalledOnce();
});
