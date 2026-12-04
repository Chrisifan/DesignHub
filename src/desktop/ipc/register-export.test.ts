import { exportProjectDesignChannel, psdExportCancelChannel, psdExportProgressChannel, psdExportListChannel, psdExportDismissChannel } from './export';
import { registerExportHandlers } from './register-export';

describe('registerExportHandlers', () => {
  it('registers the document export channel', () => {
    const registrations = new Map<string, (...args: unknown[]) => unknown>();
    registerExportHandlers({
      ipc: { handle: (channel, listener) => { registrations.set(channel, listener as (...args: unknown[]) => unknown); } },
      getWindow: () => ({ webContents: {} } as never),
      getTrustedUrl: () => 'http://localhost:5173',
      getLibrary: () => null,
      exportProjectDesign: vi.fn(),
    });

    expect([...registrations.keys()]).toEqual([exportProjectDesignChannel, psdExportProgressChannel, psdExportCancelChannel, psdExportDismissChannel, psdExportListChannel]);
  });
  it('restricts PSD status and cancellation to trusted requests from the active library', () => {
    const registrations = new Map<string, (...args: unknown[]) => unknown>();
    const url = 'http://localhost:5173';
    const mainFrame = { url }; const sender = { mainFrame, getURL: () => url };
    const progress = vi.fn(() => ({ stage: 'analysis' as const, completed: 0, total: 1 })); const cancel = vi.fn(() => true);
    registerExportHandlers({ ipc: { handle: (channel, listener) => { registrations.set(channel, listener); } }, getWindow: () => ({ webContents: sender } as never), getTrustedUrl: () => url, getLibrary: () => ({ library: { libraryId: 'library' } } as never), getPsdExportProgress: progress, cancelPsdExport: cancel });
    const event = { sender, senderFrame: mainFrame }; const input = { libraryId: 'library', projectId: 'project', requestId: 'job' };
    expect(registrations.get(psdExportProgressChannel)!(event, input)).toMatchObject({ stage: 'analysis' });
    expect(registrations.get(psdExportCancelChannel)!(event, input)).toBe(true);
    expect(registrations.get(psdExportProgressChannel)!(event, { ...input, libraryId: 'other' })).toBeNull();
    expect(registrations.get(psdExportCancelChannel)!({ ...event, senderFrame: { url: 'https://evil.test' } }, input)).toBe(false);
    expect(registrations.get(psdExportCancelChannel)!(event, { ...input, requestId: '' })).toBe(false);
    expect(cancel).toHaveBeenCalledOnce();
    expect(registrations.get(psdExportListChannel)!(event, 'library')).toEqual([]);
    expect(registrations.get(psdExportListChannel)!(event, 'other')).toBeNull();
    expect(registrations.get(psdExportListChannel)!({ ...event, senderFrame: { url: 'https://evil.test' } }, 'library')).toBeNull();
  });
  it('allows dismissal only for a trusted scoped request from the active library', () => {
    const registrations = new Map<string, (...args: unknown[]) => unknown>();
    const url = 'http://localhost:5173';
    const mainFrame = { url }; const sender = { mainFrame, getURL: () => url };
    const dismiss = vi.fn(() => true);
    registerExportHandlers({ ipc: { handle: (channel, listener) => { registrations.set(channel, listener); } }, getWindow: () => ({ webContents: sender } as never), getTrustedUrl: () => url, getLibrary: () => ({ library: { libraryId: 'library' } } as never), dismissPsdExport: dismiss });
    const event = { sender, senderFrame: mainFrame }; const input = { libraryId: 'library', projectId: 'project', requestId: 'job' };
    const handler = registrations.get(psdExportDismissChannel)!;
    expect(handler(event, { ...input, libraryId: 'other' })).toBe(false);
    expect(handler({ ...event, senderFrame: { url: 'https://evil.test' } }, input)).toBe(false);
    expect(handler(event, { ...input, requestId: '' })).toBe(false);
    expect(dismiss).not.toHaveBeenCalled();
    expect(handler(event, input)).toBe(true);
    expect(dismiss).toHaveBeenCalledExactlyOnceWith(input);
  });
});
