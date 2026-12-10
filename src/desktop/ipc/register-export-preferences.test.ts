import { registerExportPreferences, exportPreferenceChannels as channels } from './register-export-preferences';

it('loads and chooses folders only from the trusted main frame, without requiring a project', async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const mainFrame = { url: 'http://localhost:5173/' }; const sender = { mainFrame, getURL: () => mainFrame.url };
  const chooseDirectory = vi.fn(async () => '/Exports');
  registerExportPreferences({ ipc: { handle: (channel, handler) => handlers.set(channel, handler) }, getWindow: () => ({ webContents: sender }) as never, getTrustedUrl: () => mainFrame.url, getLibrary: () => null, loadDirectory: async () => '/Saved', chooseDirectory, canOpen: async () => false, openFile: async () => true });
  const event = { sender, senderFrame: mainFrame };
  expect(await handlers.get(channels.load)!(event)).toBe('/Saved');
  expect(await handlers.get(channels.choose)!(event)).toBe('/Exports');
  expect(await handlers.get(channels.choose)!({ ...event, senderFrame: { url: 'https://evil.test' } })).toBeNull();
  expect(chooseDirectory).toHaveBeenCalledOnce();
});

it('opens only recorded exports from the active project scope, including read-only libraries', async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const mainFrame = { url: 'http://localhost:5173/' }; const sender = { mainFrame, getURL: () => mainFrame.url };
  const library = { library: { libraryId: 'library', openMode: 'read-only' } } as never;
  const openFile = vi.fn(async () => true);
  registerExportPreferences({ ipc: { handle: (channel, handler) => handlers.set(channel, handler) }, getWindow: () => ({ webContents: sender }) as never, getTrustedUrl: () => mainFrame.url, getLibrary: () => library, loadDirectory: async () => null, chooseDirectory: async () => null, canOpen: async (_library, input) => input.projectId === 'project' && input.path === '/Exports/poster.png', openFile });
  const event = { sender, senderFrame: mainFrame }; const scope = { libraryId: 'library', projectId: 'project', path: '/Exports/poster.png' };
  const open = (input: unknown, request = event) => handlers.get(channels.open)!(request, input);
  expect(await open(scope)).toBe(true);
  expect(await open({ ...scope, libraryId: 'foreign' })).toBe(false);
  expect(await open({ ...scope, projectId: 'foreign' })).toBe(false);
  expect(await open({ ...scope, path: '/private/key.png' })).toBe(false);
  expect(await open({ ...scope, path: '/Exports/run.exe' })).toBe(false);
  expect(await open(scope, { ...event, senderFrame: { url: 'https://evil.test' } })).toBe(false);
  expect(openFile).toHaveBeenCalledExactlyOnceWith(scope.path);
});

it.each(['reveal', 'copy'] as const)('limits file %s to recorded exports and trusted project scopes', async (action) => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const mainFrame = { url: 'http://localhost:5173/' }; const sender = { mainFrame, getURL: () => mainFrame.url };
  const library = { library: { libraryId: 'library' } } as never;
  const perform = vi.fn(async () => true);
  registerExportPreferences({ ipc: { handle: (channel, handler) => handlers.set(channel, handler) }, getWindow: () => ({ webContents: sender }) as never, getTrustedUrl: () => mainFrame.url, getLibrary: () => library, loadDirectory: async () => null, chooseDirectory: async () => null, canOpen: async (_library, input) => input.projectId === 'project' && input.path === '/Exports/poster.psd', openFile: async () => true, revealFile: perform, copyFile: perform });
  const input = { libraryId: 'library', projectId: 'project', path: '/Exports/poster.psd' };
  const event = { sender, senderFrame: mainFrame };
  expect(await handlers.get(channels[action])!(event, input)).toBe(true);
  expect(await handlers.get(channels[action])!(event, { ...input, path: '/private/other.psd' })).toBe(false);
  expect(await handlers.get(channels[action])!(event, { ...input, libraryId: 'foreign' })).toBe(false);
  expect(await handlers.get(channels[action])!({ ...event, senderFrame: { url: 'https://evil.test' } }, input)).toBe(false);
  expect(perform).toHaveBeenCalledExactlyOnceWith('/Exports/poster.psd');
});
