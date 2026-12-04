import { win32 } from 'node:path';

export const handleSquirrelStartup = (platform: string, argv: string[], executable: string, launch: (path: string, args: string[]) => void): boolean => {
  if (platform !== 'win32') return false;
  const event = argv.find((value) => ['--squirrel-install', '--squirrel-updated', '--squirrel-uninstall', '--squirrel-obsolete'].includes(value));
  if (!event) return false;
  if (event !== '--squirrel-obsolete') launch(win32.resolve(win32.dirname(executable), '..', 'Update.exe'), [event === '--squirrel-uninstall' ? '--removeShortcut' : '--createShortcut', win32.basename(executable)]);
  return true;
};
