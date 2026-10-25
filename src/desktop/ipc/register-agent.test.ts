import {
  conversationSubmitChannel,
  conversationTestChannel,
  designGenerationSlotRetryChannel,
  designGenerationSubmitChannel,
  designerArtworkGenerationSubmitChannel,
  imageEditSubmitChannel,
  imageGenerationSubmitChannel,
  imageGenerationTestChannel,
  watermarkDetectionChannel,
  taskCancelChannel,
  taskRetryChannel,
} from './agent';
import { registerAgentHandlers } from './register-agent';

describe('registerAgentHandlers', () => {
  const options = () => ({
    ipc: {
      handle: (channel: string, listener: (...args: unknown[]) => unknown) => {
        registrations.set(channel, listener);
      },
    },
    getWindow: () => ({ webContents: {} } as never),
    getTrustedUrl: () => 'http://localhost:5173',
    getLibrary: () => null,
    submitConversation: vi.fn(),
    submitDesignGeneration: vi.fn(),
    retryDesignGenerationSlot: vi.fn(),
    testConversation: vi.fn(),
    submitImageGeneration: vi.fn(),
    testImageGeneration: vi.fn(),
    submitDesignerArtworkGeneration: vi.fn(),
    submitImageEdit: vi.fn(),
    detectWatermarks: vi.fn(),
    cancelTask: vi.fn(),
    retryTask: vi.fn(),
  });

  let registrations: Map<string, (...args: unknown[]) => unknown>;

  beforeEach(() => {
    registrations = new Map();
  });

  it('registers all agent channels', () => {
    registerAgentHandlers(options());

    expect([...registrations.keys()]).toEqual([
      conversationSubmitChannel,
      designGenerationSubmitChannel,
      designGenerationSlotRetryChannel,
      conversationTestChannel,
      imageGenerationSubmitChannel,
      imageGenerationTestChannel,
      designerArtworkGenerationSubmitChannel,
      imageEditSubmitChannel,
      watermarkDetectionChannel,
      taskCancelChannel,
      taskRetryChannel,
    ]);
  });

  it('returns the channel-specific empty value without trusted window context', async () => {
    registerAgentHandlers({ ...options(), getWindow: () => null, getTrustedUrl: () => null });
    const event = {};

    expect(await registrations.get(conversationSubmitChannel)?.(event, {})).toBeNull();
    expect(await registrations.get(taskCancelChannel)?.(event, {})).toBe(false);
  });

  it('registers watermark detection as a project-bound trusted action', async () => {
    const workspace = { library: { libraryId: 'library-1', openMode: 'writable' } } as never;
    const detectWatermarks = vi.fn(async () => [{ x: 0.1, y: 0.2, width: 0.2, height: 0.1 }]);
    const frame = { url: 'http://localhost:5173' };
    const sender = { mainFrame: frame, getURL: () => 'http://localhost:5173' };
    registerAgentHandlers({ ...options(), getLibrary: () => workspace, getWindow: () => ({ webContents: sender } as never), detectWatermarks });
    const event = { sender, senderFrame: frame };
    const input = { libraryId: 'library-1', projectId: 'project-1', sourceAssetId: 'asset-1', connectionId: 'provider-1' };

    await expect(registrations.get(watermarkDetectionChannel)?.(event, input)).resolves.toEqual([{ x: 0.1, y: 0.2, width: 0.2, height: 0.1 }]);
    expect(detectWatermarks).toHaveBeenCalledWith(workspace, input);
    expect(await registrations.get(watermarkDetectionChannel)?.(event, { ...input, sourceAssetId: '' })).toBeNull();
  });
});
