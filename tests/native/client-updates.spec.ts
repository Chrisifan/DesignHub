import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DesktopApi } from '../../src/platform/contracts';
import { _electron, expect, test } from 'playwright/test';

test('exposes update status without a project library and disables native updates in development', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'designhub-update-native-'));
  const app = await _electron.launch({ args: ['.'], env: { ...process.env, DESIGNHUB_TEST_USER_DATA: userData } });
  try {
    const window = await app.firstWindow();
    const status = await window.evaluate(async () => (window as unknown as { designhub: DesktopApi }).designhub.getAppUpdateStatus?.());
    expect(status?.state).toBe('unsupported');
    const checked = await window.evaluate(async () => (window as unknown as { designhub: DesktopApi }).designhub.checkAppUpdate?.());
    expect(checked?.state).toBe('unsupported');
    const installed = await window.evaluate(async () => (window as unknown as { designhub: DesktopApi }).designhub.installAppUpdate?.());
    expect(installed?.state).toBe('unsupported');
    expect(app.windows()).toHaveLength(1);
  } finally { await app.close(); await rm(userData, { recursive: true, force: true }); }
});
