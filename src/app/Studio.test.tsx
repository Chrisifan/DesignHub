import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Studio } from './studio/Studio';
import { HomeProjectPanel } from './studio/HomeProjectPanel';
import { personaProfiles } from '../../tests/fixtures/personas';
import { exampleProjects } from '../../tests/fixtures/examples';
import { createProjectMetadata, type ProjectDesign, type ProjectMetadata } from '../features/projects/metadata';
import type { UpdateProjectMetadataInput } from '../features/workspace/project-store';
import { previewAssets } from '../../tests/fixtures/libraries';


const persistedProfileIds = {
  'paper-type': 'user-paper',
  'clear-commerce': 'user-commerce',
  'natural-story': 'user-story',
} as const;
const persistedProfiles = personaProfiles
  .filter((profile): profile is typeof personaProfiles[number] => profile.id in persistedProfileIds)
  .map((profile) => ({
    ...profile,
    id: persistedProfileIds[profile.id as keyof typeof persistedProfileIds],
    status: 'published' as const,
  }));

beforeEach(() => {
  localStorage.clear();
  Reflect.deleteProperty(window, 'designhub');
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  vi.unstubAllGlobals();
});
const enter = (projects = exampleProjects) => {
  render(<Studio locale="zh-CN" theme="system" onLocaleChange={() => undefined} onThemeChange={() => undefined} onExit={() => undefined} initialProjects={projects} initialDesignerOptions={personaProfiles} initialAssets={previewAssets as never} />);
};

const navigateFromUserMenu = (label: string): void => {
  fireEvent.click(screen.getByRole('button', { name: '打开用户菜单' }));
  fireEvent.click(screen.getByRole('menuitem', { name: label }));
};

const navigateFromSidebar = (label: '设计师' | '素材库'): void => {
  const navigation = within(screen.getByRole('navigation', { name: '项目导航' }));
  const expand = navigation.queryByRole('button', { name: '展开侧栏' });
  if (expand) fireEvent.click(expand);
  fireEvent.click(within(navigation.getByRole('group', { name: '主导航' })).getByRole('button', { name: label }));
};

it('opens the repair dialog from the user menu without leaving the current page', async () => {
  enter();
  navigateFromUserMenu('检查并修复');
  const dialog = await screen.findByRole('dialog', { name: '检查并修复' });
  expect(within(dialog).getByRole('alert')).toHaveTextContent('请先打开项目库');
  expect(screen.getByRole('heading', { name: '欢迎使用 Formelier' })).toBeInTheDocument();
});

it('opens model connection settings as a dialog without leaving the current page', async () => {
  enter();
  navigateFromUserMenu('设置');
  const dialog = within(screen.getByRole('dialog', { name: '设置' }));
  expect(dialog.getByRole('heading', { name: '模型设置' })).toBeVisible();
  expect(screen.getByRole('heading', { name: '欢迎使用 Formelier' })).toBeInTheDocument();
  const add = dialog.getByRole('button', { name: '添加模型配置' });
  await waitFor(() => expect(add).toBeEnabled());
  fireEvent.click(add);
  fireEvent.click(dialog.getByRole('combobox', { name: '模型用途' }));
  fireEvent.click(screen.getByRole('option', { name: '图像生成与编辑' }));
  expect(dialog.getByLabelText('API 地址')).toBeEnabled();
  expect(dialog.getByRole('combobox', { name: '图片传输模式' })).toBeEnabled();
  fireEvent.change(dialog.getByRole('combobox', { name: '输入模型 ID' }), { target: { value: 'poster-model' } });
  fireEvent.click(dialog.getByRole('button', { name: '添加模型' }));
  expect(dialog.getByRole('radio', { name: /poster-model.*生图/ })).toBeChecked();
  expect(dialog.getByRole('checkbox', { name: 'poster-model 用于图片编辑' })).toBeChecked();
  expect(screen.queryByRole('heading', { name: '模型连接' })).not.toBeInTheDocument();
  expect(screen.queryByText('已保存到本地')).not.toBeInTheDocument();
});

it('opens the designer library and its creation flow from project navigation', async () => {
  enter();
  navigateFromSidebar('设计师');

  expect(await screen.findByRole('heading', { name: '设计师', level: 1 })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '新建档案' }));
  expect(await screen.findByRole('dialog', { name: '导入作品集分析 · 生成 AI 设计师档案' })).toBeInTheDocument();
});

it('explains why designer creation cannot open in a read-only workspace', async () => {
  window.designhub = {
    listActiveProjects: vi.fn(async () => []),
    loadDesignerState: vi.fn(async () => ({ profiles: persistedProfiles, defaultId: '', drafts: {} })),
  };
  render(
    <Studio
      locale="zh-CN"
      theme="system"
      library={{ libraryId: 'workspace-read-only', name: 'Read only', directory: '/tmp/read-only', formatVersion: 1, openMode: 'read-only' }}
      onLocaleChange={() => undefined}
      onThemeChange={() => undefined}
      onExit={() => undefined}
    />,
  );

  navigateFromSidebar('设计师');

  expect(await screen.findByRole('status')).toHaveTextContent('当前工作区为只读模式，无法创建设计师档案。');
  expect(screen.queryByRole('dialog', { name: '导入作品集分析 · 生成 AI 设计师档案' })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '设计师', level: 1 })).toBeInTheDocument();
});

it('does not seed an unscoped studio with example projects or designers', async () => {
  render(
    <Studio
      locale="zh-CN"
      theme="system"
      onLocaleChange={() => undefined}
      onThemeChange={() => undefined}
      onExit={() => undefined}
    />,
  );

  expect(screen.getByRole('heading', { name: '欢迎使用 Formelier' })).toBeInTheDocument();
  expect(screen.queryByRole('complementary', { name: '项目列表' })).toBeNull();
  navigateFromSidebar('设计师');
  await waitFor(() => expect(screen.queryByRole('button', { name: /纸感排版/ })).not.toBeInTheDocument());
});

it('hides the project panel when the workspace has no projects', () => {
  render(
    <Studio
      locale="zh-CN"
      theme="system"
      onLocaleChange={() => undefined}
      onThemeChange={() => undefined}
      onExit={() => undefined}
    />,
  );

  expect(screen.queryByRole('complementary', { name: '项目列表' })).toBeNull();
});

it('keeps projects in the sidebar without a duplicate home list', async () => {
  enter();
  const project = await screen.findByRole('button', { name: '打开项目 春间市集' });
  expect(project.querySelector('.studio-sidebar__cover')).toBeInTheDocument();
  expect(project).not.toHaveTextContent('份设计稿');
  expect(screen.queryByRole('complementary', { name: '项目列表' })).not.toBeInTheDocument();
});

it('uses the first design asset as the project list cover', async () => {
  const readAsset = vi.fn(async () => new Uint8Array([1, 2, 3]));
  window.designhub = { readAsset };
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:first-design'), revokeObjectURL: vi.fn() });
  const project = {
    ...exampleProjects[0]!,
    libraryId: 'workspace-1',
    coverAssetId: 'asset-custom-cover',
    designs: [{
      id: 'design-first',
      assetId: 'asset-first-design',
      sourceTaskId: 'task-1',
      width: 1080,
      height: 1440,
      title: '第一张设计稿',
      createdAt: '2026-09-20T00:00:00.000Z',
    }],
  };
  render(
    <HomeProjectPanel
      locale="zh-CN"
      allProjects={[project]}
      projects={[project]}
      filter="all"
      query=""
      loadFailed={false}
      onFilterChange={() => undefined}
      onQueryChange={() => undefined}
      onOpenProject={() => undefined}
      onRetry={() => undefined}
    />,
  );

  const projectRow = screen.getByRole('button', { name: '春间市集' });
  await waitFor(() => expect(projectRow.querySelector('.project-cover__image')).toHaveAttribute('src', 'blob:first-design'));
  expect(readAsset).toHaveBeenCalledWith({ libraryId: 'workspace-1', projectId: 'spring', assetId: 'asset-first-design' });
});

it('keeps long project names in one compact row without rendering briefs', () => {
  const baseProject = exampleProjects[0]!;
  const longDescription = '这是一段足够长的项目简介，用于验证项目卡片在内容超出两行之后仍然保持固定的信息区高度并显示省略号。';
  render(
    <Studio
      locale="zh-CN"
      theme="system"
      onLocaleChange={() => undefined}
      onThemeChange={() => undefined}
      onExit={() => undefined}
      initialProjects={[
        { ...baseProject, id: 'empty-brief', name: '空简介项目', enName: 'Empty brief', description: '', enDescription: '' },
        { ...baseProject, id: 'long-brief', name: '长简介项目', enName: 'Long brief', description: longDescription, enDescription: longDescription },
      ]}
      initialDesignerOptions={personaProfiles}
    />,
  );

  expect(screen.getByRole('button', { name: '打开项目 空简介项目' }).querySelector('.studio-sidebar__project-copy')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '打开项目 长简介项目' })).not.toHaveTextContent(longDescription);
});

it('keeps project creation on home and omits redundant avatar-menu entries', () => {
  enter();
  expect(screen.queryByRole('banner', { name: '工作区工具栏' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '新建项目' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '打开用户菜单' }));
  expect(screen.queryByRole('menuitem', { name: '首页' })).not.toBeInTheDocument();
  expect(screen.queryByRole('menuitem', { name: '新建项目' })).not.toBeInTheDocument();
  expect(screen.getByRole('menuitem', { name: '导入项目包' })).toBeInTheDocument();
});

it('creates a project directly from the home composer using its selected designer', async () => {
  const createProjectContainer = vi.fn(async () => ({ projectId: 'project-direct' }));
  const submitConversation = vi.fn(async () => null);
  window.designhub = {
    listActiveProjects: vi.fn(async () => []),
    loadDesignerState: vi.fn(async () => ({ profiles: persistedProfiles, defaultId: '', drafts: {} })),
    hasCredential: vi.fn(async () => false),
    createProjectContainer,
    submitConversation,
  };
  render(
    <Studio
      locale="zh-CN"
      theme="system"
      library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }}
      onLocaleChange={() => undefined}
      onThemeChange={() => undefined}
      onExit={() => undefined}
    />,
  );

  const designerSelect = await screen.findByRole('combobox', { name: '设计师' });
  await waitFor(() => expect(designerSelect).not.toBeDisabled());
  fireEvent.click(designerSelect);
  fireEvent.click(screen.getByRole('option', { name: /纸感排版/ }));
  fireEvent.click(screen.getByRole('button', { name: '新建项目' }));

  await waitFor(() => expect(createProjectContainer).toHaveBeenCalledWith(expect.objectContaining({
    libraryId: 'workspace-1',
    activeDesignerVersionId: 'user-paper',
    designerSnapshot: expect.objectContaining({ id: 'user-paper' }),
    designs: [],
  })));
  expect(screen.queryByRole('dialog', { name: '新建项目' })).not.toBeInTheDocument();
  expect(submitConversation).not.toHaveBeenCalled();
});

it('removes the global top bar while keeping the home composer', () => {
  const { container } = render(<Studio locale="zh-CN" theme="system" onLocaleChange={vi.fn()} onThemeChange={vi.fn()} initialProjects={exampleProjects} />);
  expect(container.querySelector('.window-bar')).not.toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: '设计需求' })).toBeInTheDocument();
});



it('orders asset controls in the workspace toolbar', () => {
  enter();
  navigateFromSidebar('素材库');
  const toolbar = screen.getByRole('banner', { name: '工作区工具栏' });

  expect(document.querySelectorAll('.destination--active')).toHaveLength(1);
  expect(document.querySelector('.destination--active')).toHaveClass('studio-view-enter-forward');
  expect(within(toolbar).getByRole('button', { name: '返回项目' })).toBeInTheDocument();
  expect(within(toolbar).getByText('素材库', { selector: '.toolbar-page-title' })).toBeInTheDocument();
  expect(within(toolbar).getByRole('group', { name: '类型' })).toBeInTheDocument();
  expect(within(toolbar).getByRole('searchbox', { name: '搜索素材' })).toBeInTheDocument();
  expect(within(toolbar).getByRole('group', { name: '视图' })).toBeInTheDocument();
  expect(document.querySelector('.asset-toolbar')).not.toBeInTheDocument();
});

it('reverses the page transition when returning to the project home', () => {
  enter();
  navigateFromSidebar('素材库');
  fireEvent.click(screen.getByRole('button', { name: '返回项目' }));

  expect(document.querySelector('.studio-home')).toHaveClass('studio-view-enter-backward');
});

it('keeps the project home ready for the shared page entrance transition', () => {
  enter();
  expect(document.querySelector('.studio-home')).toHaveClass('studio-view-enter');
});

it('returns to the same home draft after closing settings', () => {
  enter();
  fireEvent.change(screen.getByRole('textbox', { name: '设计需求' }), { target: { value: '春季海报' } });
  navigateFromUserMenu('设置');
  const dialog = screen.getByRole('dialog', { name: '设置' });
  fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }));
  expect(dialog).not.toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: '设计需求' })).toHaveValue('春季海报');
  expect(screen.getByRole('heading', { name: '欢迎使用 Formelier' })).toBeInTheDocument();
});

it('keeps sidebar project navigation when returning from another destination', () => {
  enter();
  navigateFromSidebar('素材库');
  fireEvent.click(screen.getByRole('button', { name: '返回项目' }));
  expect(screen.getByRole('button', { name: '打开项目 春间市集' })).toBeInTheDocument();
  expect(screen.queryByRole('searchbox', { name: '搜索项目' })).not.toBeInTheDocument();
});





it('hydrates persisted workspace projects and creates through the desktop API', async () => {
  const listActiveProjects = vi.fn(async () => [{ projectId: 'project-1', name: 'Persisted project' }]);
  const createProjectContainer = vi.fn(async () => ({ projectId: 'project-2' }));
  window.designhub = { listActiveProjects, createProjectContainer };
  render(
    <Studio
      locale="zh-CN"
      theme="system"
      library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }}
      onLocaleChange={() => undefined}
      onThemeChange={() => undefined}
      onExit={() => undefined}
    />,
  );
  await waitFor(() => expect(screen.getByRole('button', { name: '打开项目 Persisted project' })).toBeInTheDocument());
  expect(listActiveProjects).toHaveBeenCalledWith('workspace-1');
  fireEvent.click(screen.getByRole('button', { name: '新建项目' }));
  await waitFor(() => expect(createProjectContainer).toHaveBeenCalledWith(expect.objectContaining({ libraryId: 'workspace-1', name: '未命名项目', automaticNamePending: true })));
  expect(screen.getByTestId('project-canvas')).toBeInTheDocument();
});

it('keeps the home designer rail stable while loading the workspace designer state', async () => {
  let releaseDesignerState!: (value: { profiles: typeof persistedProfiles; defaultId: string; drafts: Record<string, never> }) => void;
  const loadDesignerState = vi.fn(() => new Promise<{ profiles: typeof persistedProfiles; defaultId: string; drafts: Record<string, never> }>((resolve) => {
    releaseDesignerState = resolve;
  }));
  window.designhub = {
    listActiveProjects: vi.fn(async () => []),
    loadDesignerState,
  };
  render(
    <Studio
      locale="zh-CN"
      theme="system"
      library={{ libraryId: 'workspace-loading', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }}
      onLocaleChange={() => undefined}
      onThemeChange={() => undefined}
      onExit={() => undefined}
      initialDesignerOptions={personaProfiles}
    />,
  );

  expect(screen.getByRole('region', { name: '设计师灵感' })).toBeInTheDocument();
  await waitFor(() => expect(loadDesignerState).toHaveBeenCalledWith('workspace-loading'));
  expect(screen.getByRole('region', { name: '设计师灵感' })).toBeInTheDocument();
  releaseDesignerState({ profiles: persistedProfiles, defaultId: '', drafts: {} });
});

it('keeps an empty real workspace free of example projects and designers', async () => {
  const listActiveProjects = vi.fn(async () => []);
  const loadDesignerState = vi.fn(async () => ({ profiles: [], defaultId: '', drafts: {} }));
  window.designhub = { listActiveProjects, loadDesignerState };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-empty', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={() => undefined} onThemeChange={() => undefined} onExit={() => undefined} />);
  await waitFor(() => expect(listActiveProjects).toHaveBeenCalledWith('workspace-empty'));
  expect(screen.getByRole('heading', { name: '欢迎使用 Formelier' })).toBeInTheDocument();
  expect(screen.queryByRole('complementary', { name: '项目列表' })).toBeNull();
  expect(screen.queryByRole('button', { name: '打开项目 春间市集' })).not.toBeInTheDocument();
  navigateFromSidebar('设计师');
  await waitFor(() => expect(screen.queryByRole('button', { name: /纸感排版/ })).not.toBeInTheDocument());
});

it('reports a connected conversation model in the home composer', async () => {
  const listActiveProjects = vi.fn(async () => []);
  const hasCredential = vi.fn(async (account: string) => account === 'openai-compatible:image');
  window.designhub = { listActiveProjects, hasCredential };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-connected', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={() => undefined} onThemeChange={() => undefined} onExit={() => undefined} />);

  await waitFor(() => expect(hasCredential).toHaveBeenCalledWith('openai-compatible:conversation'));
  expect(screen.queryByText('最近连接测试通过')).not.toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: '设计需求' })).toBeEnabled();
  expect(document.querySelector('.studio-status')).not.toBeInTheDocument();
});

it('shows a project load failure without falling back to example projects', async () => {
  const listActiveProjects = vi.fn(async () => { throw new Error('PROJECT_LOAD_FAILED'); });
  window.designhub = { listActiveProjects };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-failed', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={() => undefined} onThemeChange={() => undefined} onExit={() => undefined} />);
  expect(await screen.findByText('项目加载失败。')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '打开项目 春间市集' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(listActiveProjects).toHaveBeenCalledTimes(2);
});



it('imports a project package and refreshes the persisted project list', async () => {
  const listActiveProjects = vi.fn()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{
      projectId: 'project-imported',
      name: 'Imported project',
      activeDesignerVersionId: 'user-paper',
      contributorDesignerVersionIds: ['user-paper', 'user-story'],
      designerSnapshot: { name: { zh: '纸感排版', en: 'Paper & Type' }, version: 'v1.4' },
    }]);
  const importProjectPackage = vi.fn(async () => ({ projectId: 'project-imported' }));
  const loadDesignerState = vi.fn(async () => ({ profiles: persistedProfiles, defaultId: 'user-paper', drafts: {} }));
  window.designhub = { listActiveProjects, importProjectPackage, loadDesignerState };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={() => undefined} onThemeChange={() => undefined} onExit={() => undefined} />);
  await screen.findByRole('textbox', { name: '设计需求' });
  navigateFromUserMenu('导入项目包');
  await waitFor(() => expect(importProjectPackage).toHaveBeenCalledWith({ libraryId: 'workspace-1' }));
  const imported = await screen.findByRole('button', { name: '打开项目 Imported project' });
  fireEvent.click(imported);
  expect(screen.getByTestId('project-canvas')).toBeInTheDocument();
});

it('renames, categorizes and duplicates a persisted project from its detail view', async () => {
  let persisted: ProjectMetadata[] = [createProjectMetadata({ projectId: 'project-1', libraryId: 'workspace-1', name: 'Persisted project' })];
  const listActiveProjects = vi.fn(async () => persisted);
  const updateProjectMetadata = vi.fn(async ({ patch }: UpdateProjectMetadataInput) => {
    const { category, ...rest } = patch;
    persisted = persisted.map((project) => ({ ...project, ...rest, ...(category === undefined || category === null ? {} : { category }) }));
    return persisted[0];
  });
  const duplicateProject = vi.fn(async () => {
    persisted = [...persisted, { ...persisted[0], projectId: 'project-2', name: `${persisted[0].name} copy` }];
    return { projectId: 'project-2' };
  });
  window.designhub = { listActiveProjects, updateProjectMetadata, duplicateProject };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={() => undefined} onThemeChange={() => undefined} onExit={() => undefined} />);
  await waitFor(() => expect(screen.getByRole('button', { name: '打开项目 Persisted project' })).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: '打开项目 Persisted project' }));
  if (screen.getByRole('button', { name: '项目操作' }).getAttribute('aria-expanded') !== 'true') fireEvent.click(screen.getByRole('button', { name: '项目操作' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '重命名项目' }));
  fireEvent.change(screen.getByRole('textbox', { name: '项目名称' }), { target: { value: 'Renamed project' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(updateProjectMetadata).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-1', patch: { name: 'Renamed project' } })));
  if (screen.getByRole('button', { name: '项目操作' }).getAttribute('aria-expanded') !== 'true') fireEvent.click(screen.getByRole('button', { name: '项目操作' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '复制项目' }));
  await waitFor(() => expect(duplicateProject).toHaveBeenCalledWith(expect.objectContaining({ sourceProjectId: 'project-1' })));
  if (screen.getByRole('button', { name: '项目操作' }).getAttribute('aria-expanded') !== 'true') fireEvent.click(screen.getByRole('button', { name: '项目操作' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '设置分类' }));
  fireEvent.change(screen.getByRole('textbox', { name: '筛选或新建分类' }), { target: { value: '活动' } });
  fireEvent.click(screen.getByRole('button', { name: '新建并设置' }));
  await waitFor(() => expect(updateProjectMetadata).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-1', patch: { category: '活动' } })));
  if (screen.getByRole('button', { name: '项目操作' }).getAttribute('aria-expanded') !== 'true') fireEvent.click(screen.getByRole('button', { name: '项目操作' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '返回首页' }));
  expect(await screen.findByRole('button', { name: '打开项目 Renamed project copy' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '打开项目 Renamed project' }));
  if (screen.getByRole('button', { name: '项目操作' }).getAttribute('aria-expanded') !== 'true') fireEvent.click(screen.getByRole('button', { name: '项目操作' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '设置分类' }));
  expect(screen.getByRole('option', { name: '活动' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('option', { name: '活动' }));
  await waitFor(() => expect(updateProjectMetadata).toHaveBeenLastCalledWith(expect.objectContaining({ projectId: 'project-1', patch: { category: '活动' } })));
  if (screen.getByRole('button', { name: '项目操作' }).getAttribute('aria-expanded') !== 'true') fireEvent.click(screen.getByRole('button', { name: '项目操作' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '设置分类' }));
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: '设置分类' })).not.toBeInTheDocument();
  if (screen.getByRole('button', { name: '项目操作' }).getAttribute('aria-expanded') !== 'true') fireEvent.click(screen.getByRole('button', { name: '项目操作' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '设置分类' }));
  fireEvent.click(screen.getByRole('option', { name: '未分类' }));
  await waitFor(() => expect(updateProjectMetadata).toHaveBeenLastCalledWith(expect.objectContaining({ projectId: 'project-1', patch: { category: null } })));
});

it('submits project conversation through the project Agent bridge', async () => {
  const listActiveProjects = vi.fn(async () => [{ projectId: 'project-1', name: 'Persisted project', designs: [] }]);
  const sendAgentMessage = vi.fn(async () => null);
  const hasCredential = vi.fn(async (account: string) => account === 'openai-compatible:image');
  window.designhub = { listActiveProjects, sendAgentMessage, listAgentRuns: async () => [], hasCredential };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={() => undefined} onThemeChange={() => undefined} onExit={() => undefined} />);
  await waitFor(() => expect(screen.getByRole('button', { name: '打开项目 Persisted project' })).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: '打开项目 Persisted project' }));
  await act(async () => {});
  fireEvent.change(screen.getByRole('textbox', { name: '设计需求' }), { target: { value: '调整标题' } });
  fireEvent.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() => expect(sendAgentMessage).toHaveBeenCalledWith(expect.objectContaining({ libraryId: 'workspace-1', projectId: 'project-1', message: '调整标题' })));
});

it('keeps the project draft when Agent message submission fails', async () => {
  const listActiveProjects = vi.fn(async () => [{ projectId: 'project-1', name: 'Persisted project', designs: [] }]);
  const sendAgentMessage = vi.fn(async () => {
    throw new Error('INVALID_TASK_STATE');
  });
  const hasCredential = vi.fn(async (account: string) => account === 'openai-compatible:image');
  window.designhub = { listActiveProjects, sendAgentMessage, listAgentRuns: async () => [], hasCredential };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={() => undefined} onThemeChange={() => undefined} onExit={() => undefined} />);

  fireEvent.click(await screen.findByRole('button', { name: '打开项目 Persisted project' }));
  await act(async () => {});
  fireEvent.change(screen.getByRole('textbox', { name: '设计需求' }), { target: { value: '调整标题' } });
  fireEvent.click(screen.getByRole('button', { name: '发送' }));

  expect(await screen.findByText(/消息未发送，请重试/)).toBeVisible();
  expect(screen.getByRole('textbox', { name: '设计需求' })).toHaveValue('调整标题');
});

it('runs background removal from a project image', async () => {
  const design = {
    id: 'design-image-only',
    projectId: 'project-image-only',
    assetId: 'asset-image-only',
    sourceTaskId: 'generation-image-only',
    width: 800,
    height: 600,
    title: '商品图',
    createdAt: '2026-10-10T00:00:00.000Z',
  };
  const submitImageEdit = vi.fn(async (input: Record<string, unknown>) => {
    void input;
    return {
    id: 'task-remove-background',
    requestId: 'request-remove-background',
    state: 'queued' as const,
    cancelRequested: false,
    attempt: 1,
    };
  });
  const readAsset = vi.fn(async () => new Uint8Array([137, 80, 78, 71]));
  window.designhub = {
    listActiveProjects: async () => [{ projectId: 'project-image-only', name: '图片项目', designs: [design] }],
    listProjectDesigns: async () => [design],
    loadProjectCanvasLayout: async () => null,
    listTasks: async () => [],
    readAsset,
    hasCredential: async (account: string) => account === 'openai-compatible:image',
    loadProviderConfigs: async () => ({
      'openai-compatible': {
        conversation: { baseUrl: 'https://text.example.test/v1', models: {} },
        image: { baseUrl: 'https://image.example.test/v1', imageTransport: 'images' as const, models: { 'image-editing': 'image-edit-model' } },
      },
    }),
    submitImageEdit,
  };

  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={vi.fn()} onThemeChange={vi.fn()} onExit={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '打开项目 图片项目' }));
  fireEvent.click(await screen.findByRole('button', { name: '设计稿 商品图' }));
  fireEvent.contextMenu(screen.getByRole('button', { name: '设计稿 商品图' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '去除背景' }));
  readAsset.mockClear();
  fireEvent.click(within(screen.getByRole('dialog', { name: '去除背景' })).getByRole('button', { name: '执行' }));

  await waitFor(() => expect(submitImageEdit).toHaveBeenCalledWith(expect.objectContaining({
    projectId: 'project-image-only',
    sourceAssetId: 'asset-image-only',
    tool: 'remove-background',
    projectDesign: expect.objectContaining({
      sourceTaskId: 'generation-image-only',
      width: 800,
      height: 600,
      title: '商品图（去除背景）',
    }),
  })));
  expect(submitImageEdit.mock.calls[0]?.[0]).not.toHaveProperty('image');
  expect(readAsset).not.toHaveBeenCalled();
});

it.skip('submits one image when the saved provider uses the Responses image transport', async () => {
  const listActiveProjects = vi.fn(async () => [{ projectId: 'project-1', name: 'Persisted project', designs: [] }]);
  const loadProviderConfigs = vi.fn(async () => ({
    'openai-compatible': {
      conversation: { baseUrl: 'https://text.example.test/v1', models: {} },
      image: { baseUrl: 'https://image.example.test/v1', imageTransport: 'responses' as const, models: {} },
    },
  }));
  const submitImageGeneration = vi.fn(async () => ({ id: 'task-image-1', requestId: 'request-image-1', state: 'running' as const, cancelRequested: false, attempt: 1 }));
  const hasCredential = vi.fn(async (account: string) => account === 'openai-compatible:image');
  window.designhub = { listActiveProjects, loadProviderConfigs, submitImageGeneration, hasCredential };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={() => undefined} onThemeChange={() => undefined} onExit={() => undefined} />);

  await screen.findByRole('button', { name: '打开项目 Persisted project' });
  fireEvent.click(screen.getByRole('button', { name: '打开项目 Persisted project' }));
  fireEvent.change(screen.getByRole('textbox', { name: '设计需求' }), { target: { value: '生成项目主视觉' } });
  fireEvent.click(screen.getByRole('button', { name: '生成' }));

  await waitFor(() => expect(submitImageGeneration).toHaveBeenCalledWith(expect.objectContaining({
    libraryId: 'workspace-1',
    projectId: 'project-1',
    connectionId: 'openai-compatible',
    prompt: '生成项目主视觉',
    count: 1,
  })));
});

it.skip('keeps two-image generation when no provider transport is saved', async () => {
  const listActiveProjects = vi.fn(async () => [{ projectId: 'project-1', name: 'Persisted project', designs: [] }]);
  const submitImageGeneration = vi.fn(async () => ({ id: 'task-image-1', requestId: 'request-image-1', state: 'running' as const, cancelRequested: false, attempt: 1 }));
  const hasCredential = vi.fn(async (account: string) => account === 'openai-compatible:image');
  window.designhub = { listActiveProjects, submitImageGeneration, hasCredential };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={() => undefined} onThemeChange={() => undefined} onExit={() => undefined} />);

  await screen.findByRole('button', { name: '打开项目 Persisted project' });
  fireEvent.click(screen.getByRole('button', { name: '打开项目 Persisted project' }));
  fireEvent.change(screen.getByRole('textbox', { name: '设计需求' }), { target: { value: '生成项目主视觉' } });
  fireEvent.click(screen.getByRole('button', { name: '生成' }));

  await waitFor(() => expect(submitImageGeneration).toHaveBeenCalledWith(expect.objectContaining({
    libraryId: 'workspace-1',
    projectId: 'project-1',
    connectionId: 'openai-compatible',
    prompt: '生成项目主视觉',
    count: 2,
  })));
});

it.skip('keeps a configured image connection usable when its latest health check failed', async () => {
  const listActiveProjects = vi.fn(async () => [{ projectId: 'project-1', name: 'Persisted project', designs: [] }]);
  const providerConfigs = {
    'openai-compatible': {
      conversation: { baseUrl: 'https://text.example.test/v1', models: {} },
      image: { baseUrl: 'https://image.example.test/v1', imageTransport: 'images' as const, models: { 'image-generation': 'image-model' } },
    },
  };
  const submitImageGeneration = vi.fn(async () => ({ id: 'task-image-1', requestId: 'request-image-1', state: 'running' as const, cancelRequested: false, attempt: 1 }));
  const hasCredential = vi.fn(async (account: string) => account === 'openai-compatible:image');
  window.designhub = {
    listActiveProjects,
    loadProviderConfigs: async () => providerConfigs,
    loadProviderConnectionStatuses: async () => ({
      'openai-compatible': {
        image: {
          status: 'error' as const,
          testedAt: '2026-10-08T00:00:00.000Z',
          configFingerprint: JSON.stringify(providerConfigs['openai-compatible'].image),
        },
      },
    }),
    submitImageGeneration,
    hasCredential,
  };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={() => undefined} onThemeChange={() => undefined} onExit={() => undefined} />);

  fireEvent.click(await screen.findByRole('button', { name: '打开项目 Persisted project' }));
  fireEvent.change(screen.getByRole('textbox', { name: '设计需求' }), { target: { value: '再次尝试生成主视觉' } });
  fireEvent.click(screen.getByRole('button', { name: '生成' }));

  await waitFor(() => expect(submitImageGeneration).toHaveBeenCalledWith(expect.objectContaining({
    connectionId: 'openai-compatible',
    model: 'image-model',
    prompt: '再次尝试生成主视觉',
  })));
  expect(screen.queryByText('请先配置图片生成连接。')).not.toBeInTheDocument();
});

it('uses the persisted designer version without embedding project editor controls', async () => {
  const listActiveProjects = vi.fn(async () => [{ projectId: 'project-1', name: 'Persisted project', activeDesignerVersionId: 'user-paper', designerSnapshot: { name: { zh: '纸感排版', en: 'Paper & Type' }, version: 'v1.4' } }]);
  const loadDesignerState = vi.fn(async () => ({ profiles: persistedProfiles.filter((profile) => ['user-paper', 'user-commerce'].includes(profile.id)), defaultId: 'user-paper' }));
  window.designhub = { listActiveProjects, loadDesignerState };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={() => undefined} onThemeChange={() => undefined} onExit={() => undefined} />);
  await waitFor(() => expect(screen.getByRole('button', { name: '打开项目 Persisted project' })).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: '打开项目 Persisted project' }));
  expect(screen.getByTestId('project-canvas')).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: '设计师' })).toBeInTheDocument();
});

it('shows every project contributor in the card and detail view', async () => {
  const listActiveProjects = vi.fn(async () => [{
    projectId: 'project-team',
    name: '协作项目',
    activeDesignerVersionId: 'user-paper',
    contributorDesignerVersionIds: ['user-paper', 'user-story'],
    designerSnapshot: { name: { zh: '纸感排版', en: 'Paper & Type' }, version: 'v1.4' },
  }]);
  const loadDesignerState = vi.fn(async () => ({ profiles: persistedProfiles.filter((profile) => ['user-paper', 'user-story'].includes(profile.id)), defaultId: 'user-paper' }));
  window.designhub = { listActiveProjects, loadDesignerState };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'read-only' }} onLocaleChange={() => undefined} onThemeChange={() => undefined} onExit={() => undefined} />);
  const card = await screen.findByRole('button', { name: '打开项目 协作项目' });
  expect(screen.getByRole('button', { name: '新建项目' })).toBeDisabled();
  fireEvent.click(screen.getByRole('group', { name: '主导航' }).querySelector('button[title="项目"]')!);
  expect(screen.getByRole('button', { name: '新建空白项目' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '导入项目' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '打开用户菜单' }));
  expect(screen.queryByRole('menuitem', { name: '新建项目' })).not.toBeInTheDocument();
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.click(card);
  expect(screen.getByTestId('project-canvas')).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: '设计师' })).toBeInTheDocument();
});

it.each([{ mode: 'place', button: '放入画布' }, { mode: 'reference', button: '作为参考' }] as const)('persists asset $mode from the library into the project canvas', async ({ mode, button }) => {
  const listActiveProjects = vi.fn(async () => [{ projectId: 'project-assets', name: '素材项目', designs: [] }]);
  const listAssets = vi.fn(async () => [{ id: 'asset-action', name: '原图', format: 'PNG' as const, mimeType: 'image/png', contentHash: 'a'.repeat(64), managed: true, decode: { width: 600, height: 800 } }]);
  const addProjectDesigns = vi.fn<NonNullable<NonNullable<typeof window.designhub>['addProjectDesigns']>>(async ({ designs }) => designs);
  window.designhub = { listActiveProjects, listAssets, addProjectDesigns };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={() => undefined} onThemeChange={() => undefined} onExit={() => undefined} />);
  await screen.findByRole('button', { name: '打开项目 素材项目' });
  navigateFromSidebar('素材库');
  fireEvent.click(await screen.findByRole('button', { name: /^原图 ·/ }));
  const details = screen.getByRole('dialog', { name: '素材详情' });
  fireEvent.click(within(details).getByRole('button', { name: button }));
  await screen.findByRole('region', { name: '设计画布' });
  expect(addProjectDesigns).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    projectId: 'project-assets', designs: [expect.objectContaining({ assetId: 'asset-action', width: 600, height: 800, ...(mode === 'reference' ? { kind: 'reference' } : {}) })],
    canvasLayout: expect.objectContaining({ selectedDesignIds: [expect.any(String)] }),
  }));
  expect(screen.getByRole('button', { name: mode === 'reference' ? '参考图 原图' : '设计稿 原图' })).toHaveAttribute('aria-pressed', 'true');
});

it('keeps conversation and direct project creation on home', async () => {
  const listActiveProjects = vi.fn(async () => []);
  window.designhub = { listActiveProjects };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={() => undefined} onThemeChange={() => undefined} onExit={() => undefined} />);
  expect(await screen.findByRole('textbox', { name: '设计需求' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '新建项目' })).toBeInTheDocument();
  expect(screen.getByRole('navigation', { name: '项目导航' })).toBeInTheDocument();
  expect(document.querySelector('.studio-status')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '打开用户菜单' }));
  expect(screen.queryByRole('menuitem', { name: '新建项目' })).not.toBeInTheDocument();
});

it('creates a localized project and places the first home prompt’s attachments on its canvas', async () => {
  const listActiveProjects = vi.fn(async () => []);
  const createProjectContainer = vi.fn(async (input: unknown) => { void input; return { projectId: 'project-home' }; });
  const sendAgentMessage = vi.fn(async () => ({ id: 'project-run' }) as never);
  const hasCredential = vi.fn(async (account: string) => account === 'openai-compatible:image');
  const importAssets = vi.fn(async () => [{ status: 'success' as const, asset: { id: 'asset-home-reference', name: '海报参考.png', format: 'PNG' as const, mimeType: 'image/png', contentHash: 'a'.repeat(64), managed: true } }]);
  const addProjectDesigns = vi.fn(async ({ designs }: { designs: ProjectDesign[] }) => designs);
  window.designhub = { listActiveProjects, createProjectContainer, sendAgentMessage, hasCredential, importAssets, addProjectDesigns };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={vi.fn()} onThemeChange={vi.fn()} onExit={vi.fn()} />);

  await waitFor(() => expect(window.designhub!.hasCredential).toHaveBeenCalledWith('openai-compatible:conversation'));
  const input = await screen.findByRole('textbox', { name: '设计需求' });
  fireEvent.change(input, { target: { value: '设计一张发布海报' } });
  fireEvent.paste(input, { clipboardData: { files: [new File(['png'], '海报参考.png', { type: 'image/png' })] } });
  await screen.findByRole('button', { name: '预览 海报参考.png' });
  fireEvent.click(screen.getByRole('button', { name: '发送并创建项目' }));

  await waitFor(() => expect(createProjectContainer).toHaveBeenCalledWith(expect.objectContaining({
    libraryId: 'workspace-1',
    name: '未命名项目',
    designs: [],
  })));
  const automaticInput = createProjectContainer.mock.calls[0]![0];
  expect(automaticInput).not.toHaveProperty('activeDesignerVersionId');
  expect(automaticInput).not.toHaveProperty('designerSnapshot');
  await waitFor(() => expect(sendAgentMessage).toHaveBeenCalledWith(expect.objectContaining({
    projectId: 'project-home', message: '设计一张发布海报 @[海报参考.png]', assetIds: ['asset-home-reference'],
  })));
  expect(addProjectDesigns).toHaveBeenCalledWith(expect.objectContaining({
    projectId: 'project-home', designs: [expect.objectContaining({ kind: 'reference', assetId: 'asset-home-reference' })],
  }));
  expect(addProjectDesigns.mock.invocationCallOrder[0]).toBeLessThan(sendAgentMessage.mock.invocationCallOrder[0]!);
  expect(screen.getByRole('region', { name: '设计画布' })).toBeInTheDocument();
});

it('submits with configured credentials even when the latest connection test failed', async () => {
  const providerConfigs = {
    'openai-compatible': {
      conversation: { baseUrl: 'https://text.example.test/v1', models: { conversation: 'chat-model' } },
      image: { baseUrl: 'https://image.example.test/v1', imageTransport: 'images' as const, models: { 'image-generation': 'image-model' } },
    },
  };
  const createProjectContainer = vi.fn(async () => ({ projectId: 'project-retry' }));
  const sendAgentMessage = vi.fn(async () => ({ id: 'project-run' }) as never);
  window.designhub = {
    listActiveProjects: vi.fn(async () => []),
    createProjectContainer,
    sendAgentMessage,
    loadProviderConfigs: async () => providerConfigs,
    loadProviderConnectionStatuses: async () => ({
      'openai-compatible': {
        conversation: {
          status: 'error' as const,
          testedAt: '2026-10-12T00:00:00.000Z',
          configFingerprint: JSON.stringify(providerConfigs['openai-compatible'].conversation),
        },
      },
    }),
    hasCredential: vi.fn(async (account: string) => account === 'openai-compatible:image'),
  };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={vi.fn()} onThemeChange={vi.fn()} onExit={vi.fn()} />);

  fireEvent.change(await screen.findByRole('textbox', { name: '设计需求' }), { target: { value: '重新尝试模型请求' } });
  fireEvent.click(screen.getByRole('button', { name: '发送并创建项目' }));

  await waitFor(() => expect(createProjectContainer).toHaveBeenCalledOnce());
  await waitFor(() => expect(sendAgentMessage).toHaveBeenCalledWith(expect.objectContaining({
    projectId: 'project-retry',
    message: '重新尝试模型请求',
  })));
});

it('uses the first free localized suffix for automatic projects', async () => {
  const listActiveProjects = vi.fn(async () => [
    { projectId: 'existing-0', name: 'Untitled project' },
    { projectId: 'existing-2', name: 'Untitled project (2)' },
  ]);
  const createProjectContainer = vi.fn(async (input: unknown) => { void input; return { projectId: 'project-home-en' }; });
  const hasCredential = vi.fn(async (account: string) => account === 'openai-compatible:image');
  window.designhub = { listActiveProjects, createProjectContainer, hasCredential, sendAgentMessage: async () => ({ id: 'project-run' }) as never };
  render(<Studio locale="en" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={vi.fn()} onThemeChange={vi.fn()} onExit={vi.fn()} />);

  await waitFor(() => expect(hasCredential).toHaveBeenCalledWith('openai-compatible:conversation'));
  fireEvent.change(await screen.findByRole('textbox', { name: 'Design request' }), { target: { value: 'Make a poster' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send and create project' }));
  await waitFor(() => expect(createProjectContainer).toHaveBeenCalledWith(expect.objectContaining({ name: 'Untitled project (1)' })));
});

it('keeps project-library identity fixed during automatic project creation', async () => {
  let resolveCreation: ((value: { projectId: string }) => void) | undefined;
  const createProjectContainer = vi.fn(() => new Promise<{ projectId: string }>((resolve) => {
    resolveCreation = resolve;
  }));
  const sendAgentMessage = vi.fn(async () => ({ id: 'project-run' }) as never);
  window.designhub = {
    listActiveProjects: vi.fn(async () => []),
    createProjectContainer,
    sendAgentMessage,
    hasCredential: vi.fn(async (account: string) => account === 'openai-compatible:image'),
  };
  const workspaceA = { libraryId: 'workspace-a', name: 'A', directory: '/tmp/a', formatVersion: 1, openMode: 'writable' as const };
  const props = { locale: 'zh-CN' as const, theme: 'system' as const, onLocaleChange: vi.fn(), onThemeChange: vi.fn(), onExit: vi.fn() };
  render(<Studio {...props} library={workspaceA} />);
  await waitFor(() => expect(window.designhub!.hasCredential).toHaveBeenCalledWith('openai-compatible:conversation'));
  fireEvent.change(screen.getByRole('textbox', { name: '设计需求' }), { target: { value: '工作区切换测试' } });
  fireEvent.click(screen.getByRole('button', { name: '发送并创建项目' }));
  await waitFor(() => expect(createProjectContainer).toHaveBeenCalledOnce());
  resolveCreation?.({ projectId: 'project-from-a' });
  await waitFor(() => expect(sendAgentMessage).toHaveBeenCalledWith(expect.objectContaining({
    libraryId: 'workspace-a',
    projectId: 'project-from-a',
    message: '工作区切换测试',
  })));

  expect(screen.queryByRole('button', { name: '切换工作区' })).not.toBeInTheDocument();
  expect(screen.getByRole('region', { name: '设计画布' })).toBeInTheDocument();
});

it('does not create a project when the project Agent bridge is unavailable', async () => {
  const createProjectContainer = vi.fn();
  window.designhub = {
    listActiveProjects: vi.fn(async () => []),
    createProjectContainer,
    hasCredential: vi.fn(async () => false),
  };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={vi.fn()} onThemeChange={vi.fn()} onExit={vi.fn()} />);

  fireEvent.change(await screen.findByRole('textbox', { name: '设计需求' }), { target: { value: '不会创建' } });
  fireEvent.click(screen.getByRole('button', { name: '发送并创建项目' }));
  expect(await screen.findByText('项目对话暂不可用。')).toBeInTheDocument();
  expect(createProjectContainer).not.toHaveBeenCalled();
});

it('persists a selected designer snapshot on the next automatic project', async () => {
  const createProjectContainer = vi.fn(async (input: unknown) => { void input; return { projectId: 'project-styled' }; });
  window.designhub = {
    listActiveProjects: vi.fn(async () => []),
    sendAgentMessage: async () => ({ id: 'project-run' }) as never,
    loadDesignerState: vi.fn(async () => ({ profiles: persistedProfiles, defaultId: '', drafts: {} })),
    createProjectContainer,
    hasCredential: vi.fn(async (account: string) => account === 'openai-compatible:image'),
  };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={vi.fn()} onThemeChange={vi.fn()} onExit={vi.fn()} />);

  fireEvent.click(await screen.findByRole('combobox', { name: '设计师' }));
  fireEvent.click(screen.getByRole('option', { name: /纸感排版/ }));
  fireEvent.change(screen.getByRole('textbox', { name: '设计需求' }), { target: { value: '带风格项目' } });
  fireEvent.click(screen.getByRole('button', { name: '发送并创建项目' }));

  await waitFor(() => expect(createProjectContainer).toHaveBeenCalledWith(expect.objectContaining({
    activeDesignerVersionId: 'user-paper',
    designerSnapshot: expect.objectContaining({
      id: 'user-paper',
      styleDna: expect.any(Object),
      negativeRules: expect.any(Array),
    }),
  })));
});

it('retains the home draft when automatic project creation fails', async () => {
  const createProjectContainer = vi.fn(async (input: unknown) => { void input; return null; });
  window.designhub = {
    listActiveProjects: vi.fn(async () => []),
    createProjectContainer,
    sendAgentMessage: async () => null,
    hasCredential: vi.fn(async (account: string) => account === 'openai-compatible:image'),
  };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace-1', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={vi.fn()} onThemeChange={vi.fn()} onExit={vi.fn()} />);

  const input = await screen.findByRole('textbox', { name: '设计需求' });
  fireEvent.change(input, { target: { value: '创建失败也保留' } });
  fireEvent.click(screen.getByRole('button', { name: '发送并创建项目' }));
  await waitFor(() => expect(createProjectContainer).toHaveBeenCalledOnce());
  expect(input).toHaveValue('创建失败也保留');
});

it('replaces the live canvas selection in the last opened project, retaining layout and title', async () => {
  const design = { id: 'chosen', assetId: 'old-asset', title: 'Keep title', sourceTaskId: 'task', width: 300, height: 400, createdAt: '2026-10-21T00:00:00Z' };
  const projects = [createProjectMetadata({ projectId: 'first', libraryId: 'workspace', name: 'First' }), createProjectMetadata({ projectId: 'second', libraryId: 'workspace', name: 'Second', designs: [design] })];
  const listAssets = vi.fn(async () => [{ id: 'new-asset', name: 'Replacement', mimeType: 'image/png', format: 'PNG' as const, managed: true, contentHash: 'a'.repeat(64), decode: { width: 600, height: 800 } }]);
  const updateProjectMetadata = vi.fn(async ({ projectId, patch }: UpdateProjectMetadataInput) => ({ ...projects.find((entry) => entry.projectId === projectId)!, ...patch } as ProjectMetadata));
  window.designhub = { listActiveProjects: vi.fn(async () => projects), listAssets, updateProjectMetadata };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: 'writable' }} onLocaleChange={vi.fn()} onThemeChange={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '打开项目 Second' }));
  fireEvent.click(screen.getByRole('button', { name: '设计稿 Keep title' }));
  navigateFromSidebar('素材库');
  fireEvent.click(await screen.findByRole('button', { name: /^Replacement ·/ }));
  fireEvent.click(screen.getByRole('button', { name: '替换选中图像' }));
  await screen.findByText('图像已替换');
  expect(updateProjectMetadata).toHaveBeenCalledWith({ libraryId: 'workspace', projectId: 'second', patch: { designs: [{ ...design, projectId: 'second', assetId: 'new-asset', width: 600, height: 800 }], canvasLayout: expect.objectContaining({ selectedDesignIds: ['chosen'] }) } });
});

it.each(['no-selection', 'reference', 'multiple', 'deleted-asset', 'write-failure', 'read-only'] as const)('blocks asset actions safely for $0', async (scenario) => {
  const design = { id: 'chosen', assetId: 'old', title: 'Existing', sourceTaskId: 'task', width: 300, height: 400, createdAt: '2026-10-21T00:00:00Z', ...(scenario === 'reference' ? { kind: 'reference' as const } : {}) };
  const metadata = createProjectMetadata({ projectId: 'project', libraryId: 'workspace', name: 'Project', designs: [design, { ...design, id: 'second' }], canvasLayout: { viewport: { zoom: 1, offsetX: 0, offsetY: 0 }, nodes: {}, selectedDesignIds: scenario === 'no-selection' ? [] : scenario === 'multiple' ? ['chosen', 'second'] : ['chosen'] } });
  let deleted = false;
  const listAssets = vi.fn(async () => deleted ? [] : [{ id: 'new', name: 'Replacement', mimeType: 'image/png', format: 'PNG' as const, managed: true, contentHash: 'a'.repeat(64) }]);
  const updateProjectMetadata = vi.fn(async () => { throw new Error('WRITE_FAILED'); });
  window.designhub = { listActiveProjects: vi.fn(async () => [metadata]), listAssets, updateProjectMetadata };
  render(<Studio locale="zh-CN" theme="system" library={{ libraryId: 'workspace', name: 'Local', directory: '/tmp/local', formatVersion: 1, openMode: scenario === 'read-only' ? 'read-only' : 'writable' }} onLocaleChange={vi.fn()} onThemeChange={vi.fn()} />);
  await screen.findByRole('button', { name: '打开项目 Project' });
  navigateFromSidebar('素材库');
  fireEvent.click(await screen.findByRole('button', { name: /^Replacement ·/ }));
  if (scenario === 'deleted-asset') deleted = true;
  const action = screen.getByRole('button', { name: '替换选中图像' });
  if (scenario === 'read-only') {
    expect(action).toBeDisabled();
    expect(screen.getByRole('button', { name: '放入画布' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '作为参考' })).toBeDisabled();
  } else {
    fireEvent.click(action);
    await screen.findByText(scenario === 'deleted-asset' ? '素材不可用，请刷新素材库。' : scenario === 'write-failure' ? '画布更新失败，请重试。' : '请先在画布中选中一张图像。');
    expect(updateProjectMetadata).toHaveBeenCalledTimes(scenario === 'write-failure' ? 1 : 0);
  }
  if (scenario !== 'deleted-asset') expect(screen.getByRole('dialog', { name: '素材详情' })).toBeInTheDocument();
  else expect(screen.getByRole('heading', { name: '素材库' })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: '设计画布' })).not.toBeInTheDocument();
});
