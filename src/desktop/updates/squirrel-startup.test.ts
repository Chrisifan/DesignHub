import { expect, it, vi } from 'vitest';
import { handleSquirrelStartup } from './squirrel-startup';

it('handles Windows installer shortcut events without launching the application', () => {
  const launch = vi.fn();
  expect(handleSquirrelStartup('win32', ['app', '--squirrel-install'], 'C:\\Users\\Me\\App\\app-0.2.0\\DesignHub.exe', launch)).toBe(true);
  expect(launch).toHaveBeenCalledWith('C:\\Users\\Me\\App\\Update.exe', ['--createShortcut', 'DesignHub.exe']);
  expect(handleSquirrelStartup('win32', ['app', '--squirrel-obsolete'], 'app.exe', launch)).toBe(true);
  expect(handleSquirrelStartup('darwin', ['app', '--squirrel-install'], 'app', launch)).toBe(false);
  expect(handleSquirrelStartup('win32', ['app'], 'app', launch)).toBe(false);
});
