// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import type { RegisterAppOptions } from '@larksuite/channel';
import { registerFeishuApp, registrationQrDataUrl } from './feishu-sdk';

const { register } = vi.hoisted(() => ({ register: vi.fn() }));
vi.mock('@larksuite/channel', async (original) => ({ ...await original<typeof import('@larksuite/channel')>(), registerApp: register }));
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
