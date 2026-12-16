import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

import type { Locale } from '../i18n';
import { LibraryPages } from './LibraryPages';
import type { Theme, View } from './types';
import type { TaskRecord } from '../../features/tasks/state';
import { previewAssets } from '../../../tests/fixtures/libraries';
import { personaProfiles } from '../../../tests/fixtures/personas';
import { PageToolbarHost, PageToolbarProvider } from './PageToolbar';

beforeEach(() => localStorage.clear());

const Harness = ({
  initialView = 'designers',
  libraryId,
  projectId,
  onAssetAction,
  onDesignerProfilesChange,
}: {
  initialView?: Exclude<View, 'projects'>;
  libraryId?: string;
  projectId?: string;
  onAssetAction?: (input: { assetId: string; mode: 'place' | 'reference' | 'replace'; projectId?: string }) => void;
  onDesignerProfilesChange?: (profiles: typeof personaProfiles) => void;
}) => {
  const [view, setView] = useState<View>(initialView);
  const [theme, setTheme] = useState<Theme>('system');
  const [locale, setLocale] = useState<Locale>('zh-CN');
  const [notice, setNotice] = useState('');
  return (
    <>
      <output aria-label="current-view">{view}</output>
      <output aria-label="current-theme">{theme}</output>
      <output aria-label="current-locale">{locale}</output>
      <output aria-label="notice">{notice}</output>
      {view === 'projects' ? (
        <p>projects destination</p>
      ) : (
        <LibraryPages
          view={view}
          locale={locale}
          theme={theme}
          notify={setNotice}
          navigate={setView}
          onThemeChange={setTheme}
          onLocaleChange={setLocale}
          libraryId={libraryId}
          projectId={projectId}
          onAssetAction={onAssetAction}
          preview
          initialAssets={previewAssets as never}
          initialProfiles={personaProfiles}
          onDesignerProfilesChange={onDesignerProfilesChange}
        />
      )}
    </>
  );
};

const taskRecord = (overrides: Partial<TaskRecord> = {}): TaskRecord => ({
  id: 'task-1',
  requestId: 'request-1',
  state: 'completed',
  cancelRequested: false,
  attempt: 1,
  ...overrides,
});

const TaskHarness = ({ libraryId = 'workspace-1' }: { libraryId?: string }) => (
  <PageToolbarProvider>
    <PageToolbarHost />
    <Harness initialView="tasks" libraryId={libraryId} />
  </PageToolbarProvider>
);

it('exposes portfolio analysis as the only new-designer flow', () => {
  render(<Harness />);
  expect(document.querySelector('.designer-library-page')).toHaveClass('designer-library-page--plain');
  fireEvent.click(screen.getByRole('button', { name: '新建档案' }));
  const dialog = screen.getByRole('dialog', { name: '导入作品集分析 · 生成 AI 设计师档案' });
  expect(within(dialog).queryByRole('textbox', { name: '作品集链接' })).not.toBeInTheDocument();
  expect(within(dialog).queryByRole('button', { name: '选择图片' })).not.toBeInTheDocument();
  expect(within(dialog).queryByRole('button', { name: '选择 ZIP' })).not.toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: '上传作品集文件' })).toBeInTheDocument();
  expect(within(dialog).queryByRole('textbox', { name: '名称' })).not.toBeInTheDocument();
});

it('keeps a profile edit draft when the same profile is reopened', () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: /纸感排版/ }));
  fireEvent.click(screen.getByRole('button', { name: '编辑' }));
  fireEvent.change(
    within(screen.getByRole('dialog', { name: '编辑设计师' })).getByRole(
      'textbox',
      { name: '名称' },
    ),
    { target: { value: '纸感排版编辑版' } },
  );
  fireEvent.click(screen.getByRole('button', { name: '保留' }));
  fireEvent.click(screen.getByRole('button', { name: '编辑' }));
  expect(
    within(screen.getByRole('dialog', { name: '编辑设计师' })).getByRole(
      'textbox',
      { name: '名称' },
    ),
  ).toHaveValue('纸感排版编辑版');
});

it('notifies the home profile source when a designer is archived', async () => {
  const onDesignerProfilesChange = vi.fn<(profiles: typeof personaProfiles) => void>();
  render(<Harness onDesignerProfilesChange={onDesignerProfilesChange} />);

  fireEvent.click(screen.getByRole('button', { name: /纸感排版/ }));
  fireEvent.click(screen.getByRole('button', { name: '删除' }));

  await waitFor(() => expect(onDesignerProfilesChange).toHaveBeenCalled());
  const updatedProfiles = onDesignerProfilesChange.mock.lastCall?.[0];
  expect(updatedProfiles?.find((profile) => profile.id === 'paper-type')?.status).toBe('archived');
});

it('filters assets and opens the selected asset details in a drawer', () => {
  render(<Harness initialView="assets" />);
  fireEvent.click(screen.getByRole('button', { name: '标志' }));
  expect(screen.getByRole('button', { name: /春间标志/ })).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: /市集原图/ }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /春间标志/ }));
  const details = screen.getByRole('dialog', { name: '素材详情' });
  expect(details).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '春间标志' })).toBeInTheDocument();
  expect(within(details).getByText('SVG · 640 × 240')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '关闭' }));
  expect(screen.queryByRole('dialog', { name: '素材详情' })).not.toBeInTheDocument();
});

it('wraps an empty asset search result in the page-level empty-state region', () => {
  render(<Harness initialView="assets" />);
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索素材' }), {
    target: { value: '不存在的素材' },
  });

  expect(
    screen.getByRole('heading', { name: '没有匹配素材' }).closest('.page-empty-state'),
  ).not.toBeNull();
  expect(
    screen.getByRole('heading', { name: '没有匹配素材' }).closest('.asset-collection'),
  ).toHaveClass('asset-collection--empty');
});

it('hydrates managed assets for the active workspace project', async () => {
  const listAssets = vi.fn(async () => [{
    id: 'asset-1234567890abcdef', name: '品牌原图', format: 'PNG' as const,
    mimeType: 'image/png', contentHash: '1234567890abcdef'.padEnd(64, '0'), managed: true,
  }]);
  window.designhub = {  listAssets };
  render(<Harness initialView="assets" libraryId="workspace-1" projectId="project-1" />);

  expect(await screen.findByRole('button', { name: /品牌原图/ })).toBeInTheDocument();
  expect(listAssets).toHaveBeenCalledWith({ libraryId: 'workspace-1', projectId: 'project-1' });
});

it('shows an empty asset state instead of example assets for an empty workspace project', async () => {
  const listAssets = vi.fn(async () => []);
  window.designhub = {  listAssets };
  render(<Harness initialView="assets" libraryId="workspace-empty" projectId="project-empty" />);
  await waitFor(() => expect(listAssets).toHaveBeenCalledWith({ libraryId: 'workspace-empty', projectId: 'project-empty' }));
  expect(await screen.findByText('暂无素材')).toBeInTheDocument();
  expect(screen.queryByText('市集原图')).not.toBeInTheDocument();
});

it('shows an asset load failure instead of an empty example state', async () => {
  const listAssets = vi.fn(async () => { throw new Error('ASSET_LOAD_FAILED'); });
  window.designhub = {  listAssets };
  render(<Harness initialView="assets" libraryId="workspace-failed" projectId="project-failed" />);
  expect(await screen.findByRole('heading', { name: '素材读取失败' })).toBeInTheDocument();
  expect(screen.queryByText('市集原图')).not.toBeInTheDocument();
});

it('keeps external asset references visibly unmanaged in project details', async () => {
  window.designhub = {  listAssets: vi.fn(async () => [{
    id: 'asset-external', name: '参考链接', format: 'PNG' as const, mimeType: 'image/png',
    contentHash: 'abcdef'.padEnd(64, '0'), managed: false, externalReference: 'https://example.com/ref.png',
  }]) };
  render(<Harness initialView="assets" libraryId="workspace-1" projectId="project-1" />);

  fireEvent.click(await screen.findByRole('button', { name: /参考链接/ }));
  const details = screen.getByRole('dialog', { name: '素材详情' });
  expect(within(details).getAllByText('外部引用').length).toBeGreaterThan(0);
  expect(within(details).queryByText('受管副本')).not.toBeInTheDocument();
});

it('exposes explicit asset placement actions from project details', async () => {
  const onAssetAction = vi.fn();
  window.designhub = {  listAssets: vi.fn(async () => [{
    id: 'asset-action', name: '可用原图', format: 'PNG' as const, mimeType: 'image/png', contentHash: 'a'.repeat(64), managed: true,
  }]) };
  render(<Harness initialView="assets" libraryId="workspace-1" projectId="project-1" onAssetAction={onAssetAction} />);
  fireEvent.click(await screen.findByRole('button', { name: /可用原图/ }));
  const details = await screen.findByRole('dialog', { name: '素材详情' });
  expect(details.querySelector('.asset-detail-actions')?.closest('.ui-drawer__footer')).toBeInTheDocument();
  fireEvent.click(within(details).getByRole('button', { name: '放入画布' }));
  expect(onAssetAction).toHaveBeenCalledWith({ assetId: 'asset-action', mode: 'place', projectId: 'project-1' });
  fireEvent.click(within(details).getByRole('button', { name: '作为参考' }));
  expect(onAssetAction).toHaveBeenCalledWith({ assetId: 'asset-action', mode: 'reference', projectId: 'project-1' });
  fireEvent.click(within(details).getByRole('button', { name: '替换选中图像' }));
  expect(onAssetAction).toHaveBeenCalledWith({ assetId: 'asset-action', mode: 'replace', projectId: 'project-1' });
});

it('loads managed asset bytes for the selected workspace preview', async () => {
  const readAsset = vi.fn(async () => new Uint8Array([137, 80, 78, 71]));
  window.designhub = {  listAssets: vi.fn(async () => [{ id: 'asset-managed', name: '原图', format: 'PNG' as const, mimeType: 'image/png', contentHash: 'a'.repeat(64), managed: true }]), readAsset };
  render(<Harness initialView="assets" libraryId="workspace-1" projectId="project-1" />);
  await waitFor(() => expect(readAsset).toHaveBeenCalledWith({ libraryId: 'workspace-1', projectId: 'project-1', assetId: 'asset-managed' }));
});

it('hides internal conversation and project cover assets from the material library', async () => {
  window.designhub = {  listAssets: vi.fn(async () => [
    { id: 'asset-visible', name: '公开素材', format: 'PNG' as const, mimeType: 'image/png', contentHash: 'a'.repeat(64), managed: true },
    { id: 'asset-conversation', name: '对话附件', format: 'PNG' as const, mimeType: 'image/png', contentHash: 'b'.repeat(64), managed: true, metadata: { purpose: 'conversation-reference' } },
    { id: 'asset-cover', name: '项目封面文件', format: 'PNG' as const, mimeType: 'image/png', contentHash: 'c'.repeat(64), managed: true, metadata: { purpose: 'project-cover' } },
  ]) };
  render(<Harness initialView="assets" libraryId="workspace-1" projectId="project-1" />);

  expect(await screen.findByRole('button', { name: /公开素材/ })).toBeInTheDocument();
  expect(screen.queryByText('对话附件')).not.toBeInTheDocument();
  expect(screen.queryByText('项目封面文件')).not.toBeInTheDocument();
});

it('imports dropped files for a workspace project', async () => {
  const importAssets = vi.fn(async () => [{ status: 'success' as const, asset: { id: 'asset-drop', name: 'drop.png', format: 'PNG' as const, mimeType: 'image/png', contentHash: 'd'.repeat(64), managed: true } }]);
  window.designhub = {  listAssets: vi.fn(async () => []), importAssets };
  render(<Harness initialView="assets" libraryId="workspace-1" projectId="project-1" />);
  const file = new File(['png'], 'drop.png', { type: 'image/png' });
  fireEvent.drop(screen.getByLabelText('素材导入区域'), { dataTransfer: { files: [file] } });
  await waitFor(() => expect(importAssets).toHaveBeenCalledWith(expect.objectContaining({ libraryId: 'workspace-1', projectId: 'project-1', items: [expect.objectContaining({ name: 'drop.png', mimeType: 'image/png' })] })));
});

it('imports an image pasted from the clipboard for a workspace project', async () => {
  const importAssets = vi.fn(async () => [{ status: 'success' as const, asset: { id: 'asset-paste', name: 'clipboard.png', format: 'PNG' as const, mimeType: 'image/png', contentHash: 'p'.repeat(64), managed: true } }]);
  window.designhub = {  listAssets: vi.fn(async () => []), importAssets };
  render(<Harness initialView="assets" libraryId="workspace-1" projectId="project-1" />);
  const file = new File(['png'], '', { type: 'image/png' });
  fireEvent.paste(screen.getByLabelText('素材导入区域'), { clipboardData: { files: [file] } });
  await waitFor(() => expect(importAssets).toHaveBeenCalledWith(expect.objectContaining({ items: [expect.objectContaining({ name: 'clipboard.png', mimeType: 'image/png' })] })));
});

it('shows an honest unavailable state for connections', () => {
  render(<Harness initialView="connections" />);
  expect(screen.getByText('尚未连接模型')).toBeInTheDocument();
  expect(screen.queryByLabelText('对话与视觉 API 密钥')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '对话与视觉' }));
  const dialog = screen.getByRole('dialog', { name: '连接配置' });
  expect(dialog).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: '保存配置' }).closest('.ui-drawer__footer')).toBeInTheDocument();
  expect(screen.getByLabelText('对话与视觉 API 密钥')).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: /检测/ }),
  ).not.toBeInTheDocument();
});

it('shows a connected state and lets the model groups switch profile configuration', async () => {
  const hasCredential = vi.fn(async (account: string) => account === 'openai-compatible:conversation');
  const loadProviderConfigs = vi.fn(async () => ({
    'openai-compatible': {
      conversation: { baseUrl: 'https://text.example/v1', models: { conversation: 'chat-model' } },
      image: { baseUrl: 'https://image.example/v1', imageTransport: 'images' as const, models: { 'image-generation': 'image-model' } },
    },
  }));
  window.designhub = {  hasCredential, loadProviderConfigs };
  render(<Harness initialView="connections" />);

  await waitFor(() => expect(screen.getByText('模型已连接')).toBeInTheDocument());
  expect(screen.queryByText('尚未连接模型')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '对话与视觉' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '图片生成与编辑' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '对话与视觉' }));
  const dialog = screen.getByRole('dialog', { name: '连接配置' });
  expect(dialog).toBeInTheDocument();
  expect(dialog).toHaveClass('provider-connection-dialog');
  expect(screen.getByRole('heading', { name: '对话与视觉' })).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: '图片生成与编辑' }));
  expect(screen.getByRole('heading', { name: '图片生成与编辑' })).toBeInTheDocument();
  expect(screen.getByLabelText('Image base URL')).toHaveValue('https://image.example/v1');
});

it('keeps a saved image credential stable after publishing drawer actions', async () => {
  const hasCredential = vi.fn(async (account: string) => account === 'openai-compatible:image');
  window.designhub = {

    hasCredential,
    loadProviderConfigs: async () => ({
      'openai-compatible': {
        conversation: { baseUrl: '', models: {} },
        image: { baseUrl: 'https://image.example/v1', imageTransport: 'images' as const, models: { 'image-generation': 'image-model' } },
      },
    }),
    testImageGeneration: async () => null,
  };
  render(<Harness initialView="connections" libraryId="workspace-1" />);

  await waitFor(() => expect(screen.getByRole('button', { name: '图片生成与编辑' })).toHaveTextContent('已连接'));
  fireEvent.click(screen.getByRole('button', { name: '图片生成与编辑' }));
  const dialog = screen.getByRole('dialog', { name: '连接配置' });

  const keyStatus = await within(dialog).findByText('密钥已保存');
  expect(keyStatus.parentElement).toHaveClass('provider-key-label');
  expect(keyStatus.parentElement).toHaveTextContent('API 密钥');
  expect(within(dialog).getByText('已连接')).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: '测试生成' }).closest('.provider-profile-actions-row')).toHaveClass('provider-profile-actions-row--compact');
  expect(hasCredential).toHaveBeenCalledWith('openai-compatible:image');
});

it('hydrates and saves the non-secret provider connection configuration', async () => {
  const loadProviderConfigs = vi.fn(async () => ({
    'openai-compatible': {
      conversation: { baseUrl: 'https://text.example.test/v1', models: { conversation: 'chat-old' } },
      image: { baseUrl: 'https://image.example.test/v1', imageTransport: 'images' as const, models: {} },
    },
  }));
  const saveProviderConfig = vi.fn(async () => true);
  window.designhub = {  loadProviderConfigs, saveProviderConfig };
  render(<Harness initialView="connections" />);

  fireEvent.click(screen.getByRole('button', { name: '对话与视觉' }));
  await waitFor(() => expect(screen.getByLabelText('对话服务地址')).toHaveValue('https://text.example.test/v1'));
  fireEvent.change(screen.getByRole('combobox', { name: '输入模型 ID' }), { target: { value: 'chat-new' } });
  fireEvent.click(screen.getByRole('button', { name: '添加模型' }));
  fireEvent.click(screen.getByRole('radio', { name: /chat-new/ }));
  fireEvent.click(screen.getAllByRole('button', { name: '保存配置' })[0]!);
  await waitFor(() => expect(saveProviderConfig).toHaveBeenCalledWith({
    connectionId: 'openai-compatible',
    config: {
      conversation: { baseUrl: 'https://text.example.test/v1', models: { conversation: 'chat-new' }, availableModels: ['chat-new'] },
      image: { baseUrl: 'https://image.example.test/v1', imageTransport: 'images', models: {} },
    },
  }));
});

it('keeps a configured service address focused when clearing and replacing its value', async () => {
  window.designhub = {
    hasCredential: async () => true,
    loadProviderConfigs: async () => ({ 'openai-compatible': {
      conversation: { baseUrl: 'https://text.example.test/v1', models: { conversation: 'chat-old' } },
      image: { baseUrl: 'https://image.example.test/v1', imageTransport: 'images', models: {} },
    } }),
  };
  render(<Harness initialView="connections" libraryId="workspace-1" />);
  await screen.findByText('模型已连接');
  fireEvent.click(screen.getByRole('button', { name: '对话与视觉' }));
  const input = screen.getByRole('textbox', { name: '对话服务地址' });
  await waitFor(() => expect(input).toHaveValue('https://text.example.test/v1'));
  input.focus();
  fireEvent.change(input, { target: { value: '' } });
  expect(input).toHaveFocus();
  fireEvent.change(input, { target: { value: 'https://new.example.test/v1' } });
  expect(input).toHaveFocus();
  expect(input).toHaveValue('https://new.example.test/v1');
});

it('changes theme and locale through the settings controls', () => {
  render(<Harness initialView="settings" />);
  fireEvent.click(screen.getByRole('button', { name: '外观' }));
  expect(screen.getByRole('heading', { name: '外观' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: '深色' }));
  expect(screen.getByLabelText('current-theme')).toHaveTextContent('dark');
  fireEvent.change(screen.getByRole('combobox', { name: '语言' }), {
    target: { value: 'en' },
  });
  expect(screen.getByLabelText('current-locale')).toHaveTextContent('en');
  fireEvent.click(screen.getByRole('button', { name: 'General' }));
  expect(screen.queryByRole('radio', { name: '深色' })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
});

it('reports configured models in settings when a provider credential exists', async () => {
  const hasCredential = vi.fn(async (account: string) => account === 'openai-compatible:conversation');
  window.designhub = {
    hasCredential,
    loadProviderConfigs: async () => ({ 'openai-compatible': {
      conversation: { baseUrl: 'https://text.example.test/v1', models: { conversation: 'chat-model' } },
      image: { baseUrl: '', imageTransport: 'images', models: {} },
    } }),
  };
  render(<Harness initialView="settings" />);

  await waitFor(() => expect(hasCredential).toHaveBeenCalledWith('openai-compatible:image'));
  const provider = await screen.findByRole('region', { name: /OpenAI 兼容接口.*规划模型/ });
  expect(within(provider).getByText('chat-model')).toBeVisible();
  expect(await within(provider).findByRole('img', { name: '密钥已保存' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '常规' }));
  const connection = screen.getByText('模型连接').closest<HTMLElement>('.settings-row')!;
  await waitFor(() => expect(connection).toHaveTextContent('已配置'));
  expect(within(connection).getByRole('button', { name: '详细配置' })).toBeEnabled();
});

it('keeps model setup on the connections page without a redundant settings action', () => {
  render(<Harness initialView="connections" />);
  expect(screen.queryByRole('button', { name: '查看设置' })).not.toBeInTheDocument();
  expect(screen.getByLabelText('current-view')).toHaveTextContent('connections');
  expect(document.querySelector('.connection-layout')).toHaveClass('connection-layout--status-first');
});

it('loads workspace trash entries and restores them through the desktop bridge', async () => {
  const listTrashedProjects = vi.fn(async () => [{ projectId: 'project-1', originalRelativePath: 'projects/project-1', deletedAt: '2026-09-12T00:00:00.000Z' }]);
  const restoreProjectFromTrash = vi.fn(async () => ({ projectId: 'project-1', restoredRelativePath: 'projects/project-1' }));
  window.designhub = {  listTrashedProjects, restoreProjectFromTrash };
  render(<Harness initialView="storage" libraryId="workspace-1" />);

  expect(await screen.findByText('project-1')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '恢复' }));
  await waitFor(() => expect(restoreProjectFromTrash).toHaveBeenCalledWith({ libraryId: 'workspace-1', projectId: 'project-1' }));
  expect(await screen.findByText('废纸篓为空')).toBeInTheDocument();
});

it('persists backup destination and schedule per workspace', async () => {
  const createWorkspaceBackup = vi.fn(async () => ({ directory: '/Volumes/Backups/workspace-1-2026.designhub-backup', libraryId: 'workspace-1', createdAt: '2026-09-13T12:00:00.000Z' }));
  localStorage.setItem('designhub.backup.workspace-1', JSON.stringify({ destinationParentDirectory: '/Volumes/Backups', schedule: 'daily', lastRunAt: null, lastArtifactPath: null }));
  window.designhub = {  createWorkspaceBackup };
  render(<Harness initialView="storage" libraryId="workspace-1" />);
  fireEvent.click(screen.getByRole('button', { name: '备份' }));
  expect(screen.getByRole('combobox', { name: '备份周期' })).toHaveValue('daily');
  expect(screen.getByText('/Volumes/Backups')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox', { name: '备份周期' }), { target: { value: 'weekly' } });
  expect(JSON.parse(localStorage.getItem('designhub.backup.workspace-1') ?? '{}')).toMatchObject({ schedule: 'weekly' });
  fireEvent.click(screen.getByRole('button', { name: '创建备份' }));
  await waitFor(() => expect(createWorkspaceBackup).toHaveBeenCalledWith('workspace-1', '/Volumes/Backups'));
});

it('chooses and persists a backup destination from the backup page', async () => {
  const chooseWorkspaceBackupDirectory = vi.fn(async () => '/Volumes/DesignHub Backups');
  const saveWorkspaceSettings = vi.fn(async () => true);
  window.designhub = {
    chooseWorkspaceBackupDirectory,
    loadWorkspaceSettings: vi.fn(async () => null),
    saveWorkspaceSettings,
  };
  render(<Harness initialView="storage" libraryId="workspace-1" />);

  fireEvent.click(screen.getByRole('button', { name: '备份' }));
  fireEvent.click(screen.getByRole('button', { name: '选择备份位置' }));

  expect(await screen.findByText('/Volumes/DesignHub Backups')).toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem('designhub.backup.workspace-1') ?? '{}')).toMatchObject({
    destinationParentDirectory: '/Volumes/DesignHub Backups',
  });
  await waitFor(() => expect(saveWorkspaceSettings).toHaveBeenCalledWith(
    'workspace-1',
    expect.objectContaining({
      backup: expect.objectContaining({ destinationParentDirectory: '/Volumes/DesignHub Backups' }),
    }),
  ));
  expect(chooseWorkspaceBackupDirectory).toHaveBeenCalledWith('destination');
});

it('restores a selected backup into a newly selected parent directory', async () => {
  const chooseWorkspaceBackupDirectory = vi.fn(async (kind: 'source' | 'destination') => (
    kind === 'source' ? '/Volumes/Backups/workspace.designhub-backup' : '/Volumes/Restored Workspaces'
  ));
  const restoreWorkspaceBackup = vi.fn(async () => ({
    directory: '/Volumes/Restored Workspaces/DesignHub-restored-1',
    libraryId: 'workspace-restored',
  }));
  window.designhub = { chooseWorkspaceBackupDirectory, restoreWorkspaceBackup };
  render(<Harness initialView="storage" libraryId="workspace-1" />);

  fireEvent.click(screen.getByRole('button', { name: '备份' }));
  fireEvent.click(screen.getByRole('button', { name: '恢复备份' }));

  await waitFor(() => expect(restoreWorkspaceBackup).toHaveBeenCalledWith({
    backupDirectory: '/Volumes/Backups/workspace.designhub-backup',
    destinationParentDirectory: '/Volumes/Restored Workspaces',
  }));
  expect(screen.getByLabelText('notice')).toHaveTextContent('备份已恢复到 /Volumes/Restored Workspaces/DesignHub-restored-1');
  expect(chooseWorkspaceBackupDirectory).toHaveBeenNthCalledWith(1, 'source');
  expect(chooseWorkspaceBackupDirectory).toHaveBeenNthCalledWith(2, 'destination');
});

it('hydrates backup preferences from workspace storage and writes updates through the bridge', async () => {
  const loadWorkspaceSettings = vi.fn(async () => ({
    formatVersion: 1 as const,
    backup: {
      destinationParentDirectory: '/WorkspaceBackups',
      schedule: 'weekly' as const,
      lastRunAt: '2026-09-12T00:00:00.000Z',
      lastArtifactPath: '/WorkspaceBackups/latest',
    },
  }));
  const saveWorkspaceSettings = vi.fn(async () => true);
  window.designhub = {  loadWorkspaceSettings, saveWorkspaceSettings };
  render(<Harness initialView="storage" libraryId="workspace-1" />);
  fireEvent.click(screen.getByRole('button', { name: '备份' }));
  expect(await screen.findByText('/WorkspaceBackups')).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: '备份周期' })).toHaveValue('weekly');
  fireEvent.change(screen.getByRole('combobox', { name: '备份周期' }), { target: { value: 'daily' } });
  await waitFor(() => expect(saveWorkspaceSettings).toHaveBeenCalledWith('workspace-1', expect.objectContaining({ formatVersion: 1, backup: expect.objectContaining({ schedule: 'daily' }) })));
});

const backupPageProps = (libraryId: string) => ({
  libraryId,
  locale: 'zh-CN' as const,
  theme: 'system' as const,
  navigate: vi.fn(),
  notify: vi.fn(),
  onThemeChange: vi.fn(),
  onLocaleChange: vi.fn(),
});

it('checks overdue backups at startup even while the storage destination is hidden', async () => {
  const libraryId = 'backup-hidden-startup';
  const createWorkspaceBackup = vi.fn(async () => ({ directory: '/Backups/startup', libraryId, createdAt: new Date().toISOString() }));
  localStorage.setItem(`designhub.backup.${libraryId}`, JSON.stringify({ destinationParentDirectory: '/Backups', schedule: 'daily', lastRunAt: 'invalid', lastArtifactPath: null }));
  window.designhub = { createWorkspaceBackup };
  render(<LibraryPages {...backupPageProps(libraryId)} view="storage" active={false} />);

  await waitFor(() => expect(createWorkspaceBackup).toHaveBeenCalledTimes(1));
  expect(createWorkspaceBackup).toHaveBeenCalledWith(libraryId, '/Backups');
});

it('waits for workspace settings before running an overdue cached schedule', async () => {
  const libraryId = 'backup-settings-hydration';
  let load!: (settings: { formatVersion: 1; backup: { destinationParentDirectory: string; schedule: 'manual'; lastRunAt: null; lastArtifactPath: null } }) => void;
  const createWorkspaceBackup = vi.fn(async () => null);
  localStorage.setItem(`designhub.backup.${libraryId}`, JSON.stringify({ destinationParentDirectory: '/Stale', schedule: 'daily', lastRunAt: null, lastArtifactPath: null }));
  window.designhub = { createWorkspaceBackup, loadWorkspaceSettings: () => new Promise((resolve) => { load = resolve; }) };
  render(<LibraryPages {...backupPageProps(libraryId)} view="storage" active={false} />);
  expect(createWorkspaceBackup).not.toHaveBeenCalled();

  await act(async () => { load({ formatVersion: 1, backup: { destinationParentDirectory: '/Current', schedule: 'manual', lastRunAt: null, lastArtifactPath: null } }); });
  expect(createWorkspaceBackup).not.toHaveBeenCalled();
});

it('does not immediately retry a failed backup after rerenders or remounts', async () => {
  const libraryId = 'backup-failed-remount';
  const createWorkspaceBackup = vi.fn(async () => { throw new Error('Disk unavailable'); });
  localStorage.setItem(`designhub.backup.${libraryId}`, JSON.stringify({ destinationParentDirectory: '/Backups', schedule: 'weekly', lastRunAt: null, lastArtifactPath: null }));
  window.designhub = { createWorkspaceBackup };
  const props = backupPageProps(libraryId);
  const page = render(<LibraryPages {...props} view="storage" active={false} />);
  await act(async () => {});
  expect(createWorkspaceBackup).toHaveBeenCalledTimes(1);
  page.rerender(<LibraryPages {...props} view="storage" active />);
  await act(async () => {});
  page.unmount();
  render(<LibraryPages {...props} view="storage" active />);
  await act(async () => {});
  expect(createWorkspaceBackup).toHaveBeenCalledTimes(1);
});

it.each(['storage', 'settings'] as const)('checks a newly overdue backup when entering %s', async (view) => {
  const libraryId = `backup-enter-${view}`;
  const startedAt = Date.parse('2026-09-13T12:00:00.000Z');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(startedAt);
  const createWorkspaceBackup = vi.fn(async () => ({ directory: '/Backups/entry', libraryId, createdAt: new Date(Date.now()).toISOString() }));
  localStorage.setItem(`designhub.backup.${libraryId}`, JSON.stringify({ destinationParentDirectory: '/Backups', schedule: 'daily', lastRunAt: new Date(startedAt - 86_400_000 + 1).toISOString(), lastArtifactPath: null }));
  window.designhub = { createWorkspaceBackup };
  const props = backupPageProps(libraryId);
  const pages = (active: boolean) => <>
    <LibraryPages {...props} view="storage" active={view === 'storage' && active} />
    {view === 'settings' && <LibraryPages {...props} view="settings" active={active} />}
  </>;
  try {
    const page = render(pages(false));
    await act(async () => {});
    expect(createWorkspaceBackup).not.toHaveBeenCalled();
    clock.mockReturnValue(startedAt + 1);
    page.rerender(pages(true));
    await act(async () => {});
    expect(createWorkspaceBackup).toHaveBeenCalledTimes(1);
  } finally {
    clock.mockRestore();
  }
});

it('checks backups each minute only while the application destination is mounted', async () => {
  const libraryId = 'backup-minute-runtime';
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-13T12:00:00.000Z'));
  const createWorkspaceBackup = vi.fn(async () => ({ directory: '/Backups/minute', libraryId, createdAt: new Date().toISOString() }));
  localStorage.setItem(`designhub.backup.${libraryId}`, JSON.stringify({ destinationParentDirectory: '/Backups', schedule: 'daily', lastRunAt: new Date(Date.now() - 86_400_000 + 60_000).toISOString(), lastArtifactPath: null }));
  window.designhub = { createWorkspaceBackup };
  try {
    const page = render(<LibraryPages {...backupPageProps(libraryId)} view="storage" active={false} />);
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(59_999); });
    expect(createWorkspaceBackup).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(createWorkspaceBackup).toHaveBeenCalledTimes(1);
    page.unmount();
    await vi.advanceTimersByTimeAsync(86_400_000);
    expect(createWorkspaceBackup).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it('never runs automatic backups for a read-only workspace', async () => {
  const libraryId = 'backup-read-only';
  const createWorkspaceBackup = vi.fn(async () => null);
  localStorage.setItem(`designhub.backup.${libraryId}`, JSON.stringify({ destinationParentDirectory: '/Backups', schedule: 'daily', lastRunAt: null, lastArtifactPath: null }));
  window.designhub = { createWorkspaceBackup };
  render(<LibraryPages {...backupPageProps(libraryId)} view="storage" readOnly />);
  await act(async () => {});
  expect(createWorkspaceBackup).not.toHaveBeenCalled();
});

it.each([false, true])('preserves new destination and schedule when a backup from the previous mount completes (cache writes fail: %s)', async (cacheWritesFail) => {
  const libraryId = `backup-pending-remount-${cacheWritesFail}`;
  let finish!: (artifact: { directory: string; libraryId: string; createdAt: string }) => void;
  const createWorkspaceBackup = vi.fn(() => new Promise<{ directory: string; libraryId: string; createdAt: string }>((resolve) => { finish = resolve; }));
  const saveWorkspaceSettings = vi.fn(async () => true);
  const chooseWorkspaceBackupDirectory = vi.fn(async () => '/Destination-B');
  localStorage.setItem(`designhub.backup.${libraryId}`, JSON.stringify({ destinationParentDirectory: '/Destination-A', schedule: 'daily', lastRunAt: null, lastArtifactPath: null }));
  const setItem = cacheWritesFail ? vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Cache full'); }) : null;
  try {
    window.designhub = { createWorkspaceBackup, saveWorkspaceSettings, chooseWorkspaceBackupDirectory };
    const props = backupPageProps(libraryId);
    const firstMount = render(<LibraryPages {...props} view="storage" />);
    await act(async () => {});
    expect(createWorkspaceBackup).toHaveBeenCalledWith(libraryId, '/Destination-A');
    firstMount.unmount();
    render(<LibraryPages {...props} view="storage" />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: '备份' }));
    fireEvent.click(screen.getByRole('button', { name: '选择备份位置' }));
    await act(async () => {});
    fireEvent.change(screen.getByRole('combobox', { name: '备份周期' }), { target: { value: 'weekly' } });
    const artifact = { directory: '/Destination-A/completed', libraryId, createdAt: new Date().toISOString() };
    await act(async () => { finish(artifact); });

    expect(saveWorkspaceSettings).toHaveBeenLastCalledWith(libraryId, { formatVersion: 1, backup: {
      destinationParentDirectory: '/Destination-B', schedule: 'weekly', lastRunAt: artifact.createdAt, lastArtifactPath: artifact.directory,
    } });
    expect(createWorkspaceBackup).toHaveBeenCalledTimes(1);
  } finally {
    setItem?.mockRestore();
  }
});

it.each([false, true])('runs hydrated schedules when cache writes fail (cache reads unavailable: %s)', async (readsUnavailable) => {
  const libraryId = `backup-unavailable-cache-${readsUnavailable}`;
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Cache full'); });
  const getItem = readsUnavailable ? vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Cache unavailable'); }) : null;
  const createWorkspaceBackup = vi.fn(async () => ({ directory: '/DiskBackups/completed', libraryId, createdAt: new Date().toISOString() }));
  window.designhub = {
    createWorkspaceBackup,
    loadWorkspaceSettings: async () => ({ formatVersion: 1, backup: { destinationParentDirectory: '/DiskBackups', schedule: 'daily', lastRunAt: null, lastArtifactPath: null } }),
  };
  try {
    render(<LibraryPages {...backupPageProps(libraryId)} view="storage" active={false} />);
    await act(async () => {});
    expect(createWorkspaceBackup).toHaveBeenCalledWith(libraryId, '/DiskBackups');
    expect(createWorkspaceBackup).toHaveBeenCalledTimes(1);
  } finally {
    setItem.mockRestore();
    getItem?.mockRestore();
  }
});

it('exports a redacted diagnostics preview through the desktop bridge', async () => {
  const exportDiagnostics = vi.fn(async () => '/tmp/designhub-diagnostics.json');
  window.designhub = {  exportDiagnostics };
  render(<Harness initialView="settings" />);
  fireEvent.click(screen.getByRole('button', { name: '常规' }));
  fireEvent.click(screen.getByRole('button', { name: '导出' }));
  await waitFor(() => expect(exportDiagnostics).toHaveBeenCalledWith({ runtime: 'Electron', errorCode: null }));
});

it('edits the local operator display name without creating an account', () => {
  const onOperatorNameChange = vi.fn();
  render(<LibraryPages view="settings" locale="zh-CN" theme="system" navigate={() => undefined} onThemeChange={() => undefined} onLocaleChange={() => undefined} notify={() => undefined} operatorName="Sifan" onOperatorNameChange={onOperatorNameChange} />);
  fireEvent.click(screen.getByRole('button', { name: '常规' }));
  const input = screen.getByRole('textbox', { name: '本机操作者' });
  fireEvent.change(input, { target: { value: 'Sifan Chen' } });
  expect(onOperatorNameChange).toHaveBeenCalledWith('Sifan Chen');
});

it('hydrates persisted model tasks in the task view', async () => {
  const listTasks = vi.fn(async () => [{
    id: 'task-1', requestId: 'request-1', state: 'running' as const, cancelRequested: false, attempt: 1,
    source: { kind: 'project' as const, id: 'project-1' },
    capability: 'image-generation', result: { imageCount: 2, cost: 0.04 },
  }]);
  window.designhub = {  listTasks };
  render(<Harness initialView="tasks" libraryId="workspace-1" />);
  expect((await screen.findAllByText('处理中')).length).toBeGreaterThan(0);
  expect(screen.getAllByText('1')).toHaveLength(2);
  expect(listTasks).toHaveBeenCalledWith('workspace-1');
  expect(screen.getByText('2 张图')).toHaveClass('task-row__result');
  expect(screen.getByText('2 张图')).toHaveAttribute('title', '2 张图 · 费用 0.04');
});

it('shows a stable task-load error and retries without hiding the stored history', async () => {
  let shouldFail = true;
  const storedTask = taskRecord({ id: 'task-recovered', requestText: 'Recovered history' });
  const listTasks = vi.fn(async () => {
    if (shouldFail) throw new Error("Error invoking remote method 'task:list': Error: INVALID_TASK_STATE");
    return [storedTask];
  });
  window.designhub = { listTasks };
  render(<TaskHarness />);

  expect(await screen.findByRole('heading', { name: '任务读取失败' })).toBeInTheDocument();
  expect(screen.getByText(/INVALID_TASK_STATE/u)).toBeInTheDocument();
  shouldFail = false;
  fireEvent.click(screen.getByRole('button', { name: '重试读取' }));

  expect(await screen.findByRole('article', { name: 'task-recovered' })).toBeInTheDocument();
  expect(screen.getByText('Recovered history')).toBeInTheDocument();
});

it('sorts model tasks newest first and formats time for the active locale and local time zone', async () => {
  const olderTime = '2026-10-12T06:30:00.000Z';
  const newerTime = '2026-10-13T06:30:00.000Z';
  const listTasks = vi.fn(async () => [
    taskRecord({ id: 'task-old', createdAt: olderTime, updatedAt: olderTime }),
    taskRecord({ id: 'task-new', createdAt: newerTime, updatedAt: newerTime }),
  ]);
  window.designhub = { listTasks };
  render(<TaskHarness />);

  const taskList = await screen.findByRole('list', { name: '任务列表' });
  await waitFor(() => expect(within(taskList).getAllByRole('article')).toHaveLength(2));
  expect(within(taskList).getAllByRole('article').map((row) => row.getAttribute('aria-label'))).toEqual([
    'task-new',
    'task-old',
  ]);

  const expectedTime = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(newerTime));
  expect(screen.getByText(expectedTime)).toHaveClass('task-row__time');
  expect(screen.queryByText(newerTime)).not.toBeInTheDocument();
});

it('localizes known model task types and preserves unknown capability labels', async () => {
  const capabilities = [
    ['task-conversation', 'conversation'],
    ['task-design', 'design-generation'],
    ['task-image-generation', 'image-generation'],
    ['task-image-editing', 'image-editing'],
    ['task-local-transform', 'local-transform'],
    ['task-vision', 'vision-analysis'],
    ['task-future', 'future-capability'],
  ] as const;
  const listTasks = vi.fn(async () => capabilities.map(([id, capability]) => taskRecord({ id, capability })));
  window.designhub = { listTasks };
  render(<TaskHarness />);

  await screen.findByText('对话');
  for (const label of ['设计生成', '图片生成', '图片编辑', '本地转换', '作品集分析', 'future-capability']) {
    expect(screen.getByText(label)).toHaveClass('task-row__type');
  }
  expect(screen.queryByText('design-generation')).not.toBeInTheDocument();
});

it('shows candidate progress as one result button without inline details', async () => {
  const listTasks = vi.fn(async () => [taskRecord({
    id: 'design-result',
    capability: 'design-generation',
    source: { kind: 'project', id: 'project-1' },
    generationSlots: [
      { id: 'primary', direction: 'primary', state: 'completed', attempt: 1, assetId: 'asset-primary', candidateId: 'candidate-primary' },
    ],
    result: {
      imageCount: 1,
      candidates: [{
        id: 'candidate-primary',
        baseRevisionId: null,
        assetIds: ['asset-primary'],
        createdAt: '2026-10-13T06:30:00.000Z',
      }],
    },
  })]);
  window.designhub = { listTasks };
  render(<TaskHarness />);

  const resultButton = await screen.findByRole('button', { name: '候选 1/1' });
  expect(resultButton).toHaveClass('task-result-button');
  expect(screen.queryByText('查看候选详情')).not.toBeInTheDocument();
  expect(document.querySelector('.task-generation-details')).toBeNull();
  fireEvent.click(resultButton);
  expect(screen.getByRole('dialog', { name: '任务结果' })).toBeInTheDocument();
});

it('derives an inspectable image result count from persisted asset ids', async () => {
  const listTasks = vi.fn(async () => [taskRecord({
    id: 'image-result',
    capability: 'image-generation',
    source: { kind: 'project', id: 'project-1' },
    result: { assetIds: ['asset-1', 'asset-2'] },
  })]);
  window.designhub = { listTasks };
  render(<TaskHarness />);

  expect(await screen.findByRole('button', { name: '2 张图' })).toHaveClass('task-result-button');
});

it('filters model tasks from the breadcrumb toolbar and keeps rows compact', async () => {
  const longRequest = '这是一段很长的模型任务请求，用于验证任务列表不会因为内容过长而换行显示';
  const listTasks = vi.fn(async () => [
    taskRecord({ id: 'task-queued', state: 'queued' }),
    taskRecord({ id: 'task-running', state: 'running' }),
    taskRecord({ id: 'task-completed', requestText: longRequest, result: { imageCount: 2, cost: 0.04 } }),
    taskRecord({ id: 'task-failed', state: 'failed', requestText: '失败请求', errorCode: 'PROVIDER_UNAVAILABLE' }),
    taskRecord({ id: 'task-cancelled', state: 'cancelled' }),
  ]);
  window.designhub = {  listTasks };
  render(<TaskHarness />);

  const toolbar = await screen.findByRole('group', { name: '任务状态' });
  expect(within(toolbar).getByRole('button', { name: '全部5' })).toBeInTheDocument();
  expect(within(toolbar).getByRole('button', { name: '排队1' })).toBeInTheDocument();
  expect(within(toolbar).getByRole('button', { name: '处理中1' })).toBeInTheDocument();
  expect(within(toolbar).getByRole('button', { name: '已完成1' })).toBeInTheDocument();
  expect(within(toolbar).getByRole('button', { name: '失败2' })).toBeInTheDocument();
  expect(document.querySelector('.task-summary')).toBeNull();
  expect(screen.queryByText('本次会话')).not.toBeInTheDocument();

  fireEvent.click(within(toolbar).getByRole('button', { name: '失败2' }));
  const failedTask = screen.getByRole('article', { name: 'task-failed' });
  const cancelledTask = screen.getByRole('article', { name: 'task-cancelled' });
  expect(failedTask).toBeInTheDocument();
  expect(cancelledTask).toBeInTheDocument();
  expect(within(failedTask).getByText('失败')).toHaveClass('badge--error');
  expect(within(cancelledTask).getByText('已取消')).toHaveClass('badge--warning');
  expect(screen.queryByRole('article', { name: 'task-completed' })).not.toBeInTheDocument();
  expect(screen.getByText('失败请求 · 模型服务不可用（PROVIDER_UNAVAILABLE）')).toHaveClass('task-row__summary');

  fireEvent.click(within(toolbar).getByRole('button', { name: '全部5' }));
  expect(screen.getByText(longRequest)).toHaveClass('task-row__summary');
  expect(screen.getByText(longRequest)).toHaveAttribute('title', longRequest);
  const taskList = screen.getByRole('list', { name: '任务列表' });
  expect(within(taskList).getByRole('listitem', { name: '表头' })).toHaveTextContent('任务类型状态任务摘要结果时间操作');
  expect(taskList.lastElementChild).toHaveClass('task-row');
});

it('shows an empty state when a task category has no matches', async () => {
  const listTasks = vi.fn(async () => [taskRecord({ id: 'task-completed', state: 'completed' })]);
  window.designhub = {  listTasks };
  render(<TaskHarness />);
  const toolbar = await screen.findByRole('group', { name: '任务状态' });
  fireEvent.click(within(toolbar).getByRole('button', { name: '排队0' }));
  expect(screen.getByRole('heading', { name: '没有匹配任务' })).toBeInTheDocument();
  expect(within(toolbar).getByRole('button', { name: '排队0' })).toHaveAttribute('aria-pressed', 'true');
});

it('lets a running task be stopped through the desktop bridge', async () => {
  let stopping = false;
  const listTasks = vi.fn(async () => [{
    id: 'task-1', requestId: 'request-1', state: 'running' as const, cancelRequested: stopping, attempt: 1,
    source: { kind: 'project' as const, id: 'project-1' },
  }]);
  const cancelTask = vi.fn(async () => { stopping = true; return true; });
  window.designhub = {  listTasks, cancelTask };
  render(<Harness initialView="tasks" libraryId="workspace-1" />);
  await screen.findByText('处理中');
  fireEvent.click(screen.getByRole('button', { name: '停止' }));
  await waitFor(() => expect(cancelTask).toHaveBeenCalledWith('workspace-1', 'task-1'));
  expect(await screen.findByText('正在停止')).toBeInTheDocument();
  expect(screen.queryByText('已取消')).not.toBeInTheDocument();
});

it('lets a failed task create a new retry attempt through the desktop bridge', async () => {
  const listTasks = vi.fn(async () => [{
    id: 'task-1', requestId: 'request-1', state: 'failed' as const, cancelRequested: false, attempt: 1,
    source: { kind: 'project' as const, id: 'project-1' }, requestText: '调整标题', errorCode: 'PROVIDER_UNAVAILABLE',
  }]);
  const retryTask = vi.fn(async () => ({
    id: 'task-1-retry', requestId: 'request-1', state: 'running' as const, cancelRequested: false, attempt: 2,
    source: { kind: 'project' as const, id: 'project-1' }, requestText: '调整标题',
  }));
  window.designhub = {  listTasks, retryTask };
  render(<Harness initialView="tasks" libraryId="workspace-1" />);
  const failedTask = await screen.findByRole('article', { name: 'task-1' });
  expect(within(failedTask).getByText('失败')).toHaveClass('badge--error');
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() => expect(retryTask).toHaveBeenCalledWith('workspace-1', 'task-1'));
  expect((await screen.findAllByText('处理中')).length).toBeGreaterThan(0);
  expect(screen.getByText('2')).toBeInTheDocument();
});

it('shows generation batch progress in one compact result control', async () => {
  const batch = taskRecord({
    id: 'design-1',
    capability: 'design-generation',
    source: { kind: 'project', id: 'project-1' },
    generationSlots: [
      { id: 'primary', direction: 'primary', state: 'completed', attempt: 1, assetId: 'asset-primary', candidateId: 'candidate-primary' },
      { id: 'composition', direction: 'composition', state: 'failed', attempt: 1, errorCode: 'PROVIDER_REQUEST_FAILED' },
      { id: 'expressive', direction: 'expressive', state: 'completed', attempt: 1, assetId: 'asset-expressive', candidateId: 'candidate-expressive' },
    ],
    result: { imageCount: 2, candidates: [] },
  });
  const listTasks = vi.fn(async () => [batch]);
  const retryTask = vi.fn(async () => null);
  window.designhub = { listTasks, retryTask };
  render(<TaskHarness />);

  expect(await screen.findByRole('button', { name: '候选 2/3' })).toHaveClass('task-result-button');
  expect(screen.queryByText('查看候选详情')).not.toBeInTheDocument();
  expect(document.querySelector('.task-generation-details')).toBeNull();
  expect(retryTask).not.toHaveBeenCalled();
});

it('does not offer an implicit retry for portfolio vision tasks without retained images', async () => {
  const listTasks = vi.fn(async () => [{
    id: 'task-portfolio', requestId: 'request-portfolio', state: 'failed' as const, cancelRequested: false, attempt: 1,
    source: { kind: 'designer-draft' as const, id: 'designer-draft-1' }, capability: 'vision-analysis',
    requestText: 'Portfolio analysis: source-a', errorCode: 'http',
    providerFailure: { kind: 'http' as const, status: 400, providerCode: 'invalid_image_format' },
  }]);
  const retryTask = vi.fn(async () => null);
  window.designhub = {  listTasks, retryTask };
  render(<Harness initialView="tasks" libraryId="workspace-1" />);
  await screen.findByText('失败');
  expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument();
  expect(screen.getByTitle('Portfolio analysis: source-a · 服务请求被拒绝（HTTP 400，invalid_image_format） · 请重新选择作品集来源')).toBeInTheDocument();
  expect(retryTask).not.toHaveBeenCalled();
});

it('does not offer an implicit retry for image edits without a recoverable source', async () => {
  const listTasks = vi.fn(async () => [{
    id: 'task-edit', requestId: 'request-edit', state: 'failed' as const, cancelRequested: false, attempt: 1,
    source: { kind: 'project' as const, id: 'project-1' }, capability: 'image-editing',
    requestText: '去除背景', errorCode: 'PROVIDER_REQUEST_FAILED',
  }]);
  const retryTask = vi.fn(async () => null);
  window.designhub = {  listTasks, retryTask };
  render(<Harness initialView="tasks" libraryId="workspace-1" />);
  await screen.findByText('失败');
  expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument();
  expect(screen.getByTitle('去除背景 · 模型请求失败（PROVIDER_REQUEST_FAILED） · 请重新选择原图')).toBeInTheDocument();
  expect(retryTask).not.toHaveBeenCalled();
});
