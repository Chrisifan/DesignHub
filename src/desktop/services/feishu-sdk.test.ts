// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import type { RegisterAppOptions } from '@larksuite/channel';
import { registerFeishuApp, registrationQrDataUrl } from './feishu-sdk';

const { register, makeChannel } = vi.hoisted(() => ({ register: vi.fn(), makeChannel: vi.fn() }));
vi.mock('@larksuite/channel', async (original) => ({ ...await original<typeof import('@larksuite/channel')>(), registerApp: register, createLarkChannel: makeChannel }));
afterEach(() => { vi.resetAllMocks(); });

it('rejects cancellation before the SDK finishes its initial network request and ignores its late QR', async () => {
  let options!: RegisterAppOptions;
  register.mockImplementation((input: RegisterAppOptions) => { options = input; return new Promise(() => undefined); });
  const controller = new AbortController();
  const ready = vi.fn(async () => undefined);
  const pending = registerFeishuApp({ signal: controller.signal, onQRCodeReady: ready });
  controller.abort();
  await expect(pending).rejects.toThrow('FEISHU_REGISTRATION_ABORTED');
  options.onQRCodeReady({ url: 'https://open.feishu.cn/page/launcher?user_code=OLD-CODE', expireIn: 600 });
  expect(ready).not.toHaveBeenCalled();
});

it('does not start a network request for an already cancelled registration', async () => {
  const controller = new AbortController(); controller.abort();
  await expect(registerFeishuApp({ signal: controller.signal, onQRCodeReady: async () => undefined })).rejects.toThrow('FEISHU_REGISTRATION_ABORTED');
  expect(register).not.toHaveBeenCalled();
});

it('creates a real server-side PNG QR without requiring a document or canvas', async () => {
  const data = await registrationQrDataUrl('https://open.feishu.cn/page/launcher?user_code=TEST-ONLY');
  const bytes = Buffer.from(data.split(',')[1]!, 'base64');
  expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  expect(bytes.readUInt32BE(16)).toBe(320);
  expect(bytes.readUInt32BE(20)).toBe(320);
});

it('preserves quote, thread and forwarded-message metadata at the SDK boundary', async () => {
  const { toFeishuInboundMessage } = await import('./feishu-sdk');
  expect(toFeishuInboundMessage({ messageId: 'message', chatId: 'chat', chatType: 'p2p', senderId: 'owner', senderType: 'user', content: '<forwarded_messages>Customer wants a blue poster</forwarded_messages>', resources: [], rawContentType: 'merge_forward', rootId: 'root', threadId: 'thread', replyToMessageId: 'quoted' } as never)).toMatchObject({ rawContentType: 'merge_forward', rootId: 'root', threadId: 'thread', replyToMessageId: 'quoted', content: expect.stringContaining('Customer wants') });
});


it('transports reply IDs and quoted content while delegating concurrency to the app project queues', async () => {
  const { createFeishuSdkTransport } = await import('./feishu-sdk');
  let listeners!: { message: (message: unknown) => Promise<void> };
  const normalized = { messageId: 'quoted', chatId: 'chat', chatType: 'p2p', senderId: 'owner', senderType: 'user', content: 'Original customer requirements', rawContentType: 'merge_forward', resources: [], threadId: 'thread' };
  const fetchRawMessage = vi.fn(async () => [{ message_id: 'quoted', chat_id: 'chat', msg_type: 'merge_forward', sender: { id: 'owner' }, body: { content: '{}' } }, { message_id: 'child', upper_message_id: 'quoted', msg_type: 'text', body: { content: JSON.stringify({ text: 'Original customer requirements' }) } }]);
  makeChannel.mockReturnValue({ on: (value: typeof listeners) => { listeners = value; return () => undefined; }, fetchRawMessage, send: async () => ({ messageId: 'bot-response' }) });
  const onMessage = vi.fn(async () => undefined);
  const transport = createFeishuSdkTransport({ credentials: { appId: 'test', appSecret: 'secret' }, onMessage, onReconnecting: () => undefined, onReconnected: () => undefined, onError: () => undefined });
  await listeners.message({ ...normalized, messageId: 'followup', replyToMessageId: 'quoted' });
  expect(onMessage).toHaveBeenCalledWith(expect.objectContaining({ replyToMessageId: 'quoted', threadId: 'thread', rawContentType: 'merge_forward' }));
  await expect(transport.readMessage!('quoted')).resolves.toMatchObject({ chatId: 'chat', content: expect.stringContaining('Original customer requirements'), rawContentType: 'merge_forward' });
  expect(fetchRawMessage).toHaveBeenCalledWith('quoted');
  await expect(transport.sendText('chat', 'Accepted')).resolves.toBe('bot-response');
  expect(makeChannel.mock.calls[0]![0].safety.chatQueue.enabled).toBe(false);
});

it('restores the API-verified chat ID when the SDK fetchMessage normalizer drops it', async () => {
  const { createFeishuSdkTransport } = await import('./feishu-sdk');
  makeChannel.mockReturnValue({
    on: () => () => undefined,
    fetchMessage: async () => ({ messageId: 'quote', chatId: '', chatType: 'group', senderId: 'owner', content: 'Customer requires a blue poster', rawContentType: 'text', resources: [] }),
    fetchRawMessage: async () => [{ message_id: 'quote', chat_id: 'chat', msg_type: 'text', sender: { id: 'owner' }, body: { content: JSON.stringify({ text: 'Customer requires a blue poster' }) } }],
  });
  const transport = createFeishuSdkTransport({ credentials: { appId: 'test', appSecret: 'secret' }, onMessage: async () => undefined, onReconnecting: () => undefined, onReconnected: () => undefined, onError: () => undefined });
  await expect(transport.readMessage!('quote')).resolves.toMatchObject({ chatId: 'chat', messageId: 'quote', content: expect.stringContaining('blue poster') });
});

it.each([
  { items: [{ message_id: 'quote', msg_type: 'text', body: { content: '{"text":"Unverified"}' } }] },
  { items: [{ message_id: 'different', chat_id: 'chat', msg_type: 'text', body: { content: '{"text":"Wrong message"}' } }] },
  { items: [] },
])('refuses fetched records without both the requested message and an API conversation ID: %j', async ({ items }) => {
  const { createFeishuSdkTransport } = await import('./feishu-sdk');
  makeChannel.mockReturnValue({ on: () => () => undefined, fetchRawMessage: async () => items });
  const transport = createFeishuSdkTransport({ credentials: { appId: 'test', appSecret: 'secret' }, onMessage: async () => undefined, onReconnecting: () => undefined, onReconnected: () => undefined, onError: () => undefined });
  await expect(transport.readMessage!('quote')).resolves.toBeUndefined();
});
