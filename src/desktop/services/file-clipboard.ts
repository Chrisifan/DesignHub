import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Copy a file reference, so Finder/Explorer and other apps can paste the actual file. */
export const copyFileToClipboard = async (path: string): Promise<boolean> => {
  if (process.platform === 'darwin') {
    await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', 'ObjC.import("AppKit"); function run(argv) { const board = $.NSPasteboard.generalPasteboard; board.clearContents; if (!board.writeObjects($.NSArray.arrayWithObject($.NSURL.fileURLWithPath(argv[0])))) throw new Error("FILE_CLIPBOARD_FAILED"); }', path]);
  } else if (process.platform === 'win32') {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; $files = New-Object System.Collections.Specialized.StringCollection; [void]$files.Add($env:FORMELIER_CLIPBOARD_FILE); [System.Windows.Forms.Clipboard]::SetFileDropList($files)'], {
      env: { ...process.env, FORMELIER_CLIPBOARD_FILE: path }, windowsHide: true,
    });
  } else { throw new Error('FILE_CLIPBOARD_UNAVAILABLE'); }
  return true;
};
