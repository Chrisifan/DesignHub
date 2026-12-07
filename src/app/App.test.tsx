import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { App } from './App';
import { psdExportStore } from './studio/psd-export-store';
import { getProviderProfileStatus, providerConfigFingerprint } from '../features/providers/status';

const library = {
  libraryId: 'library-1',
  directory: '/tmp/designhub-library',
  formatVersion: 1,
  openMode: 'writable' as const,
};

const completedProfile = {
  formatVersion: 1 as const,
  displayName: 'Sifan',
  avatarDataUrl: 'data:image/webp;base64,AA==',
  onboarding: { profileCompleted: true, modelStepCompleted: true },
};

const providerConfigs = {
  'openai-compatible': {
    conversation: { baseUrl: 'https://text.example.test/v1', models: { conversation: 'chat-model' } },
    image: { baseUrl: 'https://image.example.test/v1', imageTransport: 'images' as const, models: { 'image-generation': 'image-model' } },
  },
};

beforeEach(() => {
  localStorage.clear();
  Reflect.deleteProperty(window, 'designhub');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const revealSplash = async (): Promise<void> => {
  await act(async () => { await vi.advanceTimersByTimeAsync(2700); });
  vi.useRealTimers();
};

it.each([completedProfile, null])('only restores PSD notifications after entering the workspace (profile: %j)', async (profile) => {
  vi.useFakeTimers();
  const requestId = `startup-export-${profile ? 'studio' : 'onboarding'}`;
  const listPsdExports = vi.fn(async () => [{ libraryId: library.libraryId, projectId: 'project', requestId, designId: 'image', title: '旧导出', progress: { stage: 'cancelled' as const, completed: 0, total: 1 } }]);
  window.designhub = {
    loadProfile: async () => profile,
    getProjectLibraryStatus: async () => ({ state: 'ready', library }),
    listActiveProjects: async () => [],
    listPsdExports,
  } as never;
  const view = render(<App />);
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
    expect(screen.queryByRole('complementary', { name: 'PSD 后台任务' })).not.toBeInTheDocument();
    expect(listPsdExports).not.toHaveBeenCalled();
    await revealSplash();
    if (profile) expect(await screen.findByRole('complementary', { name: 'PSD 后台任务' })).toBeVisible();
    else {
      expect(screen.getByRole('heading', { name: '设置你的资料' })).toBeVisible();
      expect(listPsdExports).not.toHaveBeenCalled();
    }
  } finally {
    view.unmount();
    await psdExportStore.dismiss(requestId);
  }
});

it('tracks the pointer on the root application shell through an animation frame', () => {
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => { frame = callback; return 1; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
  render(<App />);
  const shell = screen.getByRole('main', { name: 'Design Hub' });

  fireEvent.pointerMove(shell, { clientX: 320, clientY: 240 });
  frame?.(0);
  expect(shell).toHaveAttribute('data-pointer-active', 'true');
  expect(shell.style.getPropertyValue('--pointer-x')).toBe('320px');
  expect(shell.style.getPropertyValue('--pointer-y')).toBe('240px');
});

it('shows the branded splash before first-launch onboarding', async () => {
  vi.useFakeTimers();
  window.designhub = {
    loadProfile: async () => null,
    getProjectLibraryStatus: async () => ({ state: 'unselected' }),
  } as never;
  render(<App />);

  expect(screen.getByRole('img', { name: 'Design Hub' })).toBeVisible();
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText('检查项目库').parentElement).toHaveClass('startup-splash__check--complete');
  expect(screen.getByText('读取本地配置')).toBeVisible();
  expect(screen.queryByRole('heading', { name: '设置你的资料' })).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  expect(screen.queryByRole('heading', { name: '设置你的资料' })).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  expect(screen.queryByRole('heading', { name: '设置你的资料' })).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(screen.getByRole('heading', { name: '设置你的资料' })).toBeVisible();
});

it('tests only the conversation model during startup and does not show an image generation check', async () => {
  vi.useFakeTimers();
  const testConversation = vi.fn(async () => ({ cost: null }));
  const testImageGeneration = vi.fn(async () => { throw new Error('offline'); });
  const saveProviderConnectionStatuses = vi.fn(async (statuses: import('../features/providers/status').ProviderConnectionStatusMap) => { void statuses; return true; });
  window.designhub = {
    loadProfile: async () => completedProfile,
    getProjectLibraryStatus: async () => ({ state: 'ready', library }),
    loadProviderConfigs: async () => providerConfigs,
    loadProviderConnectionStatuses: async () => { throw new Error('corrupt status'); },
    saveProviderConnectionStatuses,
    testConversation,
    testImageGeneration,
    listActiveProjects: async () => [],
  } as never;

  render(<App />);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(testConversation).toHaveBeenCalledWith({ libraryId: library.libraryId, connectionId: 'openai-compatible', model: 'chat-model', timeoutMs: 15_000 });
  expect(testImageGeneration).not.toHaveBeenCalled();
  expect(saveProviderConnectionStatuses).toHaveBeenCalledOnce();
  const saved = saveProviderConnectionStatuses.mock.calls[0]![0];
  expect(getProviderProfileStatus(saved, 'openai-compatible', 'conversation', providerConfigs)).toBe('connected');
  expect(getProviderProfileStatus(saved, 'openai-compatible', 'image', providerConfigs)).toBe('unknown');
  expect(screen.queryByText('测试图像模型')).toBeNull();
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');

  await revealSplash();
  expect(await screen.findByRole('textbox', { name: '设计需求' })).toBeVisible();
});

it('skips the startup conversation test when its matching successful result is less than 30 minutes old', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-08T12:00:00.000Z'));
  const testConversation = vi.fn();
  const testImageGeneration = vi.fn();
  window.designhub = {
    loadProfile: async () => completedProfile,
    getProjectLibraryStatus: async () => ({ state: 'ready', library }),
    loadProviderConfigs: async () => providerConfigs,
    loadProviderConnectionStatuses: async () => ({
      'openai-compatible': {
        conversation: {
          status: 'connected',
          testedAt: '2026-10-08T11:45:00.000Z',
          configFingerprint: providerConfigFingerprint(providerConfigs, 'conversation'),
        },
      },
    }),
    saveProviderConnectionStatuses: async () => true,
    testConversation,
    testImageGeneration,
    listActiveProjects: async () => [],
  } as never;

  render(<App />);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

  expect(testConversation).not.toHaveBeenCalled();
  expect(testImageGeneration).not.toHaveBeenCalled();
  expect(screen.getByText('测试对话模型').parentElement).toHaveClass('startup-splash__check--complete');
  expect(screen.queryByText('测试图像模型')).toBeNull();
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
});

it('does not run an image generation test even when its cached success has expired', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-08T12:00:00.000Z'));
  const testConversation = vi.fn();
  const testImageGeneration = vi.fn(async () => ({ image: { base64: 'preview' }, cost: null }));
  window.designhub = {
    loadProfile: async () => completedProfile,
    getProjectLibraryStatus: async () => ({ state: 'ready', library }),
    loadProviderConfigs: async () => providerConfigs,
    loadProviderConnectionStatuses: async () => ({
      'openai-compatible': {
        conversation: {
          status: 'connected',
          testedAt: '2026-10-08T11:45:00.000Z',
          configFingerprint: providerConfigFingerprint(providerConfigs, 'conversation'),
        },
      },
    }),
    saveProviderConnectionStatuses: async () => true,
    testConversation,
    testImageGeneration,
    listActiveProjects: async () => [],
  } as never;

  render(<App />);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

  expect(testConversation).not.toHaveBeenCalled();
  expect(testImageGeneration).not.toHaveBeenCalled();
});

it('reports progress from completed startup checks while the conversation test is still running', async () => {
  vi.useFakeTimers();
  let resolveConversationTest: ((result: { cost: null }) => void) | undefined;
  const conversationTest = new Promise<{ cost: null }>((resolve) => { resolveConversationTest = resolve; });
  window.designhub = {
    loadProfile: async () => completedProfile,
    getProjectLibraryStatus: async () => ({ state: 'ready', library }),
    loadProviderConfigs: async () => ({}),
    loadProviderConnectionStatuses: async () => ({}),
    saveProviderConnectionStatuses: async () => true,
    testConversation: async () => conversationTest,
    testImageGeneration: vi.fn(),
    listActiveProjects: async () => [],
  } as never;

  render(<App />);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(2200); });

  expect(screen.getAllByText('测试对话模型').find((element) => element.parentElement?.classList.contains('startup-splash__check'))?.parentElement).toHaveClass('startup-splash__check--active');
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');

  await act(async () => {
    resolveConversationTest?.({ cost: null });
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
});

it('completes first-launch onboarding without an uploaded avatar and uses the nickname initial', async () => {
  vi.useFakeTimers();
  const chooseProjectLibrary = vi.fn(async () => library);
  const saveProfile = vi.fn()
    .mockResolvedValueOnce({ ...completedProfile, avatarDataUrl: null, onboarding: { profileCompleted: true, modelStepCompleted: false } })
    .mockResolvedValue({ ...completedProfile, avatarDataUrl: null });
  window.designhub = {
    loadProfile: async () => null,
    getProjectLibraryStatus: async () => ({ state: 'unselected' }),
    chooseProjectLibrary,
    saveProfile,
    listActiveProjects: async () => [],
  } as never;
  render(<App />);
  await revealSplash();

  const continueButton = screen.getByRole('button', { name: '继续' });
  expect(continueButton).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox', { name: '昵称' }), { target: { value: 'Sifan' } });
  fireEvent.click(screen.getByRole('button', { name: '选择存储文件夹' }));
  await waitFor(() => expect(continueButton).toBeEnabled());
  fireEvent.click(continueButton);

  await screen.findByRole('heading', { name: '配置模型连接' });
  expect(saveProfile).toHaveBeenCalledWith({ displayName: 'Sifan', onboarding: { profileCompleted: true } });
  fireEvent.click(screen.getByRole('button', { name: '跳过，稍后设置' }));
  expect(await screen.findByRole('textbox', { name: '设计需求' })).toBeVisible();
  expect(screen.getByRole('button', { name: '打开用户菜单' }).querySelector('.operator-avatar')).toHaveTextContent('S');
  expect(screen.queryByRole('img', { name: '用户头像' })).toBeNull();
});

it('skipping model setup enters the project library home', async () => {
  vi.useFakeTimers();
  const saveProfile = vi.fn(async () => completedProfile);
  window.designhub = {
    loadProfile: async () => ({ ...completedProfile, onboarding: { profileCompleted: true, modelStepCompleted: false } }),
    getProjectLibraryStatus: async () => ({ state: 'ready', library }),
    saveProfile,
    listActiveProjects: async () => [],
  } as never;
  render(<App />);

  await revealSplash();
  await screen.findByRole('heading', { name: '配置模型连接' });
  fireEvent.click(screen.getByRole('button', { name: '跳过，稍后设置' }));
  await waitFor(() => expect(screen.getByRole('textbox', { name: '设计需求' })).toBeVisible());
  expect(saveProfile).toHaveBeenCalledWith({ onboarding: { modelStepCompleted: true } });
});

it('enters Studio directly after completed onboarding and restores the avatar', async () => {
  vi.useFakeTimers();
  window.designhub = {
    loadProfile: async () => completedProfile,
    getProjectLibraryStatus: async () => ({ state: 'ready', library }),
    listActiveProjects: async () => [],
  } as never;
  render(<App />);

  await revealSplash();
  expect(await screen.findByRole('img', { name: '用户头像' })).toHaveAttribute('src', completedProfile.avatarDataUrl);
  expect(screen.getByRole('textbox', { name: '设计需求' })).toBeVisible();
});

it('returns a completed profile to profile onboarding when its project library is unavailable', async () => {
  vi.useFakeTimers();
  window.designhub = {
    loadProfile: async () => completedProfile,
    getProjectLibraryStatus: async () => ({ state: 'needs-location', directory: '/missing/library', reason: 'missing' }),
  } as never;
  render(<App />);

  await revealSplash();
  expect(screen.getByRole('heading', { name: '设置你的资料' })).toBeVisible();
  expect(screen.getByRole('img', { name: '头像预览' })).toHaveAttribute('src', completedProfile.avatarDataUrl);
  expect(screen.queryByRole('button', { name: '选择项目库' })).toBeNull();
});

it('enters Studio directly after a completed profile recovers its project library', async () => {
  vi.useFakeTimers();
  const saveProfile = vi.fn(async () => completedProfile);
  window.designhub = {
    loadProfile: async () => completedProfile,
    getProjectLibraryStatus: async () => ({ state: 'needs-location', directory: '/missing/library', reason: 'missing' }),
    chooseProjectLibrary: vi.fn(async () => library),
    saveProfile,
    listActiveProjects: async () => [],
  } as never;
  render(<App />);

  await revealSplash();
  fireEvent.click(screen.getByRole('button', { name: '选择存储文件夹' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '继续' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: '继续' }));

  await waitFor(() => expect(screen.getByRole('textbox', { name: '设计需求' })).toBeVisible());
  expect(screen.queryByRole('heading', { name: '配置模型连接' })).toBeNull();
  expect(saveProfile).toHaveBeenCalledWith({
    displayName: 'Sifan',
    onboarding: { profileCompleted: true },
  });
});

it('keeps the profile step when project-library selection is cancelled', async () => {
  vi.useFakeTimers();
  window.designhub = {
    loadProfile: async () => null,
    getProjectLibraryStatus: async () => ({ state: 'unselected' }),
    chooseProjectLibrary: vi.fn(async () => null),
  } as never;
  render(<App />);
  await revealSplash();
  fireEvent.change(screen.getByRole('textbox', { name: '昵称' }), { target: { value: 'Sifan' } });
  fireEvent.click(screen.getByRole('button', { name: '选择存储文件夹' }));
  expect(screen.getByRole('textbox', { name: '昵称' })).toHaveValue('Sifan');
  expect(screen.getByText('尚未选择存储文件夹')).toBeVisible();
});

it('switches language and theme without leaving the active onboarding step', async () => {
  vi.useFakeTimers();
  window.designhub = { loadProfile: async () => null, getProjectLibraryStatus: async () => ({ state: 'unselected' }) } as never;
  render(<App />);
  await revealSplash();
  const title = screen.getByRole('heading', { name: '设置你的资料' });
  fireEvent.click(screen.getByRole('button', { name: '切换主题' }));
  expect(screen.getByRole('main')).toHaveAttribute('data-theme', 'dark');
  expect(screen.getByRole('heading', { name: '设置你的资料' })).toBe(title);
  fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
  expect(screen.getByRole('heading', { name: 'Set up your profile' })).toBeVisible();
});
