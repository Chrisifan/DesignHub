import { expect, it } from 'vitest';

import { createWindowOptions } from './window-options';

it('keeps all renderer security flags enabled and uses a non-transparent window', () => {
  const options = createWindowOptions('darwin');

  expect(options.transparent).not.toBe(true);
  expect(options.webPreferences).toMatchObject({ nodeIntegration: false, contextIsolation: true, sandbox: true });
  expect(options.titleBarStyle).toBe('hiddenInset');
});

it('requests native platform material while retaining a solid background fallback', () => {
  const windowsOptions = createWindowOptions('win32');

  expect(windowsOptions.backgroundMaterial).toBe('mica');
  expect(windowsOptions.backgroundColor).toBe('#141414');
  expect(windowsOptions.titleBarOverlay).toBe(true);
});

it('lets the macOS sidebar material show through the unpainted sidebar without a transparent window', () => {
  const options = createWindowOptions('darwin');
  expect(options.backgroundColor).toBe('#00000000');
  expect(options.vibrancy).toBe('sidebar');
  expect(options.transparent).not.toBe(true);
});
