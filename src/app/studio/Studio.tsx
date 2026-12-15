import { readDefaultImageCount, saveDefaultImageCount } from './drawing-preferences';
import type { DrawingImageCount } from '../../features/agent/drawing-count';
import { isAgentRun } from '../../features/agent/run-model';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { type Locale } from '../i18n';
import { LibraryPages } from './LibraryPages';
import { NewProjectForm } from './NewDesignPage';
import { Drawer } from './Drawer';
import { PageToolbarHost, PageToolbarProvider } from './PageToolbar';
import { ProjectCanvas } from './ProjectCanvas';
import { StudioHome } from './StudioHome';
import { StudioSidebar } from './StudioSidebar';
import { useProjectActivity } from './use-project-activity';
import { ProjectDirectory } from './ProjectDirectory';
import { readPaneWidth, savePaneWidth } from './use-pane-resize';
import { StudioUserMenu } from './StudioUserMenu';
import { EnvironmentRepairDialog } from './EnvironmentRepairDialog';
import { buildAssetCanvasAction, type AssetCanvasActionMode } from './asset-canvas-action';
import { createAutomaticProjectName } from './auto-project-name';
import { localize, type PersonaProfile } from './personas';
import { legacySeededDesignerIds } from '../../features/designers/persistence';
import type { ProjectLibraryDescriptor } from '../../features/project-library/open-project-library';
import type { AppProfile } from '../../features/profile/model';
import type { ActiveProject } from '../../features/workspace/project-store';
import { getDesktopApi } from '../../platform/runtime';
import {
  Button,
  Field,
  Icon,
  IconButton,
  Modal,
  t,
} from './ui';
import type { HomeConversationRequest, NewDesignDraft, Project, StudioSurface, Theme, View } from './types';
import type { ProjectCanvasLayout, ProjectMetadata, ProjectMetadataPatch } from '../../features/projects/metadata';
import type { ImageTool, ToolParams } from '../../features/image-tools/target';
import { selectConfiguredConnection } from '../../features/providers/connection';
import { getProviderProfileStatus } from '../../features/providers/status';
import { providerConnectionIds, type ProviderConfigMap } from '../../features/providers/config';
import { defaultAgentSettings } from '../../platform/agent-contracts';
import { rasterizeMask } from '../../features/image-tools/mask-rasterizer';
import { taskSubmissionErrorMessage } from './task-errors';
import '../styles/studio.css';

const navigation: { view: View; icon: string; zh: string; en: string }[] = [
  { view: 'projects', icon: 'layout-grid', zh: '项目库', en: 'Projects' },
  { view: 'designers', icon: 'users', zh: '设计师', en: 'Designers' },
  { view: 'assets', icon: 'image', zh: '素材库', en: 'Assets' },
  { view: 'connections', icon: 'plug', zh: '模型连接', en: 'Connections' },
  { view: 'tasks', icon: 'clock', zh: '模型任务', en: 'Model tasks' },
  { view: 'image-tool-remove-background', icon: 'wand-sparkles', zh: '去除背景', en: 'Remove background' },
  { view: 'image-tool-upscale', icon: 'image', zh: '放大图像', en: 'Upscale image' },
  { view: 'image-tool-resize', icon: 'maximize-2', zh: '尺寸转换', en: 'Resize' },
  { view: 'image-tool-format-convert', icon: 'file-image', zh: '格式转换', en: 'Format conversion' },
  { view: 'storage', icon: 'hard-drive', zh: '废纸篓与备份', en: 'Trash & backups' },
];

const destinations: { view: View; icon: string; zh: string; en: string }[] = [
  ...navigation,
  { view: 'image-tools', icon: 'wand-sparkles', zh: '图像工具', en: 'Image tools' },
  { view: 'settings', icon: 'settings', zh: '设置', en: 'Settings' },
];
const viewOrder = destinations.map(({ view }) => view);

const emptyProjects: Project[] = [];
const emptyDesignerOptions: PersonaProfile[] = [];
const emptyAssets: NonNullable<Parameters<typeof LibraryPages>[0]['initialAssets']> = [];

const readOperatorName = (): string => {
  try { return localStorage.getItem('designhub.operator.name') ?? ''; } catch { return ''; }
};

const toStudioProject = (entry: ActiveProject, libraryId: string): Project => {
  const snapshot = entry.designerSnapshot as { name?: { zh?: string; en?: string } } | undefined;
  const primaryDesigner = snapshot?.name?.zh ?? snapshot?.name?.en;
  return {
    id: entry.projectId,
    libraryId,
    name: entry.name,
    enName: entry.name,
    generationRatio: entry.generationRatio ?? 'original',
    description: entry.brief ?? '',
    enDescription: entry.brief ?? '',
    designers: primaryDesigner ? [primaryDesigner] : [],
    activeDesignerVersionId: entry.activeDesignerVersionId,
    contributorDesignerVersionIds: entry.contributorDesignerVersionIds,
    designerSnapshot: entry.designerSnapshot,
    coverAssetId: entry.coverAssetId,
    artwork: 'blank',
    designs: entry.designs,
    canvasLayout: entry.canvasLayout,
    category: entry.category,
    updatedAt: entry.updatedAt,
  };
};

const mergeProjectMetadata = (current: Project, metadata: ProjectMetadata): Project => ({
  ...current,
  name: metadata.name,
  enName: metadata.name,
  generationRatio: metadata.generationRatio ?? current.generationRatio ?? 'original',
  description: metadata.brief ?? current.description,
  enDescription: metadata.brief ?? current.enDescription,
  category: metadata.category,
  activeDesignerVersionId: metadata.activeDesignerVersionId,
  contributorDesignerVersionIds: metadata.contributorDesignerVersionIds,
  designerSnapshot: metadata.designerSnapshot,
  coverAssetId: metadata.coverAssetId,
  designs: metadata.designs,
  canvasLayout: metadata.canvasLayout,
  updatedAt: metadata.updatedAt,
});

type StudioProps = {
  locale: Locale;
  theme: Theme;
  profile?: Pick<AppProfile, 'displayName' | 'avatarDataUrl'> | null;
  library?: ProjectLibraryDescriptor | null;
  onLocaleChange: (locale: Locale) => void;
  onThemeChange: (theme: Theme) => void;
  onExit?: () => void;
  initialProjects?: Project[];
  initialDesignerOptions?: PersonaProfile[];
  initialAssets?: Parameters<typeof LibraryPages>[0]['initialAssets'];
};

export const Studio = ({
  locale,
  theme,
  library: workspace = null,
  profile = null,
  onLocaleChange,
  onThemeChange,
  initialProjects = emptyProjects,
  initialDesignerOptions = emptyDesignerOptions,
  initialAssets = emptyAssets,
}: StudioProps) => {
  const [defaultImageCount, setDefaultImageCount] = useState<DrawingImageCount>(readDefaultImageCount);
  const changeDefaultImageCount = (count: DrawingImageCount) => { setDefaultImageCount(count); saveDefaultImageCount(count); };
  const [view, setView] = useState<View>('projects');
  const [surface, setSurface] = useState<StudioSurface>('projects');
  const [transitionDirection, setTransitionDirection] = useState<'forward' | 'backward'>('forward');
  const projectListRequestVersion = useRef(0);
  const [projects, setProjects] = useState<Project[]>(initialProjects);
  const renameProjectFromRun = useCallback((run: import('../../features/agent/run-model').AgentRun) => {
    if (!isAgentRun(run) || !run.generatedProjectName || run.messages?.length !== 1 || run.libraryId !== workspace?.libraryId) return;
    const fallbackName = run.preferences?.automaticProjectName;
    if (!fallbackName) return;
    const rename = (project: Project): Project => project.id === run.projectId && project.name === fallbackName
      ? { ...project, name: run.generatedProjectName!, enName: run.generatedProjectName! }
      : project;
    setProjects((current) => {
      const next = current.map(rename);
      return next.some((project, index) => project !== current[index]) ? next : current;
    });
    setSelected((current) => {
      if (!current) return current;
      const next = rename(current);
      return next === current ? current : next;
    });
  }, [workspace?.libraryId]);
  useEffect(() => getDesktopApi().onAgentRunChanged?.(renameProjectFromRun), [renameProjectFromRun]);
  const projectActivity = useProjectActivity(workspace?.libraryId, projects.map((project) => project.id));
  const [projectsLoadFailed, setProjectsLoadFailed] = useState(false);
  const [projectsReloadKey, setProjectsReloadKey] = useState(0);
  const [, setHomeCreationBusy] = useState(false);
  const [selected, setSelected] = useState<Project | null>(null);
  const [lastProjectId, setLastProjectId] = useState<string>();
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [navigationHistory, setNavigationHistory] = useState<{ entries: Array<{ view: View; projectId?: string; contextProjectId?: string; directory: boolean }>; index: number }>({ entries: [{ view: 'projects', directory: false }], index: 0 });
  useEffect(() => {
    const next = { view, ...(selected ? { projectId: selected.id } : {}), contextProjectId: selected?.id ?? lastProjectId, directory: directoryOpen };
    setNavigationHistory((current) => {
      const active = current.entries[current.index]!;
      if (active.view === next.view && active.projectId === next.projectId && active.contextProjectId === next.contextProjectId && active.directory === next.directory) return current;
      return { entries: [...current.entries.slice(0, current.index + 1), next], index: current.index + 1 };
    });
  }, [view, selected?.id, lastProjectId, directoryOpen]);
  const moveNavigation = (step: -1 | 1): void => {
    const index = navigationHistory.index + step;
    const target = navigationHistory.entries[index];
    if (!target) return;
    const project = target.projectId ? projects.find((entry) => entry.id === target.projectId) : undefined;
    if (target.projectId && !project) return;
    setNavigationHistory((current) => ({ ...current, index }));
    setTransitionDirection(step < 0 ? 'backward' : 'forward');
    setView(target.view); setSurface(target.view); setSelected(project ?? null); setDirectoryOpen(target.directory);
    setLastProjectId(target.contextProjectId);
  };
  const [homeSidebarCollapsed, setHomeSidebarCollapsed] = useState(() => { try { return localStorage.getItem('designhub.sidebar.collapsed') === 'true'; } catch { return false; } });
  const [projectSidebarCollapsed, setProjectSidebarCollapsed] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(() => readPaneWidth('designhub.sidebar.width', 232, 200, 360));
  useEffect(() => { setProjectSidebarCollapsed(true); }, [selected?.id]);
  const sidebarCollapsed = selected ? projectSidebarCollapsed : homeSidebarCollapsed;
  const [connectionsDialogOpen, setConnectionsDialogOpen] = useState(false);
  const [settingsDialogOpen, setSettingsDialogOpen] = useState(false);
  const [taskRepairOpen, setTaskRepairOpen] = useState(false);
  const [providerRefreshKey, setProviderRefreshKey] = useState(0);
  useEffect(() => {
    const refresh = (): void => setProviderRefreshKey((current) => current + 1);
    window.addEventListener('designhub:provider-settings-changed', refresh);
    return () => window.removeEventListener('designhub:provider-settings-changed', refresh);
  }, []);
  const [focusDesignId, setFocusDesignId] = useState<string>();
  const assetActionInFlightRef = useRef(false);
  const [notice, setNotice] = useState('');
  const [newProjectDrawerOpen, setNewProjectDrawerOpen] = useState(false);
  const [draft, setDraft] = useState<NewDesignDraft>({
    name: '',
    goal: '',
    brief: '',
    personaId: '',
    size: '1080 × 1440',
    mode: 'manual',
  });
  const previewCoverUrls = useRef(new Set<string>());
  const activeWorkspaceRef = useRef(workspace);
  activeWorkspaceRef.current = workspace;
  const [projectDialog, setProjectDialog] = useState<'rename' | null>(null);
  const [projectNameDraft, setProjectNameDraft] = useState('');
  const [designerOptions, setDesignerOptions] = useState<PersonaProfile[]>(initialDesignerOptions);
  const [designerOptionsLoading, setDesignerOptionsLoading] = useState(Boolean(workspace));
  const [conversationConnected, setConversationConnected] = useState(false);
  const [conversationConnectionId, setConversationConnectionId] = useState<string | null>(null);
  const [imageConnectionId, setImageConnectionId] = useState<string | null>(null);
  const [providerConfigs, setProviderConfigs] = useState<ProviderConfigMap | null>(null);
  const [operatorName, setOperatorName] = useState(() => profile?.displayName ?? readOperatorName());
  useEffect(() => {
    if (profile?.displayName !== undefined) setOperatorName(profile.displayName);
  }, [profile?.displayName]);
  useEffect(() => () => {
    previewCoverUrls.current.forEach((url) => URL.revokeObjectURL(url));
    previewCoverUrls.current.clear();
  }, []);
  const updateOperatorName = (value: string): void => {
    const next = value.slice(0, 80);
    setOperatorName(next);
    void getDesktopApi().saveProfile?.({ displayName: next });
  };
  useEffect(() => {
    let cancelled = false;
    if (!workspace) {
      setProjects(initialProjects);
      setProjectsLoadFailed(false);
      setDesignerOptions(initialDesignerOptions);
      setDesignerOptionsLoading(Boolean(workspace));
      setDraft((current) => ({ ...current, personaId: '' }));
    } else {
      setProjects([]);
      setProjectsLoadFailed(false);
      // Keep the seed options mounted until the workspace-scoped state resolves.
      // The home view is vertically centered, so removing the rail here causes a visible layout jump.
      setDesignerOptions(initialDesignerOptions);
      setDraft((current) => ({ ...current, personaId: '' }));
      const requestVersion = ++projectListRequestVersion.current;
      const request = getDesktopApi().listActiveProjects?.(workspace.libraryId);
      if (!request) {
        setProjects([]);
        setProjectsLoadFailed(true);
      }
      void request?.then((entries) => {
        if (cancelled || requestVersion !== projectListRequestVersion.current) return;
        if (!entries) { setProjects([]); setProjectsLoadFailed(true); return; }
        setProjectsLoadFailed(false);
        setProjects(entries.map((entry) => toStudioProject(entry, workspace.libraryId)));
      }).catch(() => { if (!cancelled && requestVersion === projectListRequestVersion.current) { setProjects([]); setProjectsLoadFailed(true); } });
    }
    setSelected(null);
    setDirectoryOpen(false);
    setNavigationHistory({ entries: [{ view: 'projects', directory: false }], index: 0 });
    setLastProjectId(undefined);
    setFocusDesignId(undefined);
    setNewProjectDrawerOpen(false);
    setView('projects');
    setSurface('projects');
    setTransitionDirection('forward');
    return () => { cancelled = true; };
  }, [initialDesignerOptions, initialProjects, workspace?.libraryId, locale, projectsReloadKey]);
  // Refresh externally committed projects without resetting navigation or an open canvas.
  useEffect(() => {
    const libraryId = workspace?.libraryId;
    if (!libraryId) return;
    let disposed = false;
    let refreshing = false;
    let queued = false;
    let scheduled = false;
    const refresh = async () => {
      if (disposed || activeWorkspaceRef.current?.libraryId !== libraryId) return;
      if (refreshing) { queued = true; return; }
      const list = getDesktopApi().listActiveProjects;
      if (!list) return;
      refreshing = true;
      const version = ++projectListRequestVersion.current;
      try {
        const entries = await list(libraryId);
        if (!disposed && activeWorkspaceRef.current?.libraryId === libraryId && version === projectListRequestVersion.current && entries) {
          setProjects(entries.map((entry) => toStudioProject(entry, libraryId)));
          setProjectsLoadFailed(false);
        }
      } catch { /* Retain visible projects during a transient background refresh failure. */ }
      finally {
        refreshing = false;
        if (queued && !disposed) { queued = false; void refresh(); }
      }
    };
    const schedule = () => {
      if (scheduled || disposed) return;
      scheduled = true;
      queueMicrotask(() => { scheduled = false; if (!disposed) void refresh(); });
    };
    const unsubscribe = getDesktopApi().onProjectsChanged?.((change) => {
      if (change?.libraryId === libraryId && typeof change.projectId === 'string' && change.projectId) schedule();
    });
    const onVisible = () => { if (document.visibilityState === 'visible') schedule(); };
    window.addEventListener('focus', schedule);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      disposed = true;
      unsubscribe?.();
      window.removeEventListener('focus', schedule);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [workspace?.libraryId]);
  useEffect(() => {
    let cancelled = false;
    if (!workspace) {
      setConversationConnected(false);
      setConversationConnectionId(null);
      setImageConnectionId(null);
      setProviderConfigs(null);
      return () => { cancelled = true; };
    }
    const api = getDesktopApi();
    const configsRequest = api.loadProviderConfigs?.() ?? Promise.resolve(null);
    const credentialRequest = Promise.all(providerConnectionIds.flatMap((id) => [
      `${id}:conversation`, ...(id === 'openai-compatible' ? [`${id}:image`] : []),
    ]).map(async (account) => [account, await (api.hasCredential?.(account) ?? false)] as const));
    const statusRequest = api.loadProviderConnectionStatuses?.() ?? Promise.resolve(null);
    const settingsRequest = api.loadAgentSettings?.() ?? Promise.resolve(null);
    void Promise.all([configsRequest, credentialRequest, statusRequest, settingsRequest]).then(([configs, credentials, statuses, agentSettings]) => {
      if (cancelled) return;
      const normalizedConfigs = configs ?? {};
      const preferredProviderId = agentSettings?.providerId ?? defaultAgentSettings.providerId;
      const accounts = credentials.filter(([, available]) => available).map(([account]) => account);
      const statusAware = Boolean(api.loadProviderConnectionStatuses);
      const nextConversationId = selectConfiguredConnection('conversation', normalizedConfigs, accounts, preferredProviderId);
      const conversationHealthy = !statusAware || !nextConversationId || getProviderProfileStatus(statuses, nextConversationId as typeof providerConnectionIds[number], 'conversation', normalizedConfigs) === 'connected';
      const nextImageId = selectConfiguredConnection('image-editing', normalizedConfigs, accounts, 'openai-compatible');
      setProviderConfigs(configs);
      setConversationConnectionId(nextConversationId);
      setImageConnectionId(nextImageId);
      setConversationConnected(Boolean(nextConversationId) && conversationHealthy);
    }).catch(() => {
      if (cancelled) return;
      setProviderConfigs(null);
      setConversationConnectionId(null);
      setImageConnectionId(null);
      setConversationConnected(false);
    });
    return () => { cancelled = true; };
  }, [providerRefreshKey, workspace?.libraryId]);
  useEffect(() => {
    let cancelled = false;
    if (!workspace) { setDesignerOptions(initialDesignerOptions); setDesignerOptionsLoading(false); return () => { cancelled = true; }; }
    setDesignerOptionsLoading(true);
    const request = getDesktopApi().loadDesignerState?.(workspace.libraryId);
    if (!request) {
      setDesignerOptionsLoading(false);
      return () => { cancelled = true; };
    }
    void request.then((state) => {
      if (cancelled) return;
      const profiles = (state?.profiles ?? [])
        .filter((profile) => !legacySeededDesignerIds.has(profile.id))
        .map((profile) => profile.status === 'built-in'
        ? { ...profile, status: 'published' as const }
        : profile);
      setDesignerOptions(profiles);
      setDesignerOptionsLoading(false);
      setDraft((current) => ({
        ...current,
        personaId: profiles.some((profile) => profile.id === current.personaId)
          ? current.personaId
          : '',
      }));
    }).catch(() => { if (!cancelled) setDesignerOptionsLoading(false); });
    return () => { cancelled = true; };
  }, [initialDesignerOptions, workspace]);
  const refreshProjectList = async (): Promise<void> => {
    if (!workspace) return;
    const libraryId = workspace.libraryId;
    try {
      const entries = await getDesktopApi().listActiveProjects?.(libraryId);
      if (activeWorkspaceRef.current?.libraryId !== libraryId) return;
      setProjectsLoadFailed(!entries);
      if (entries) setProjects(entries.map((entry) => toStudioProject(entry, libraryId)));
    } catch {
      if (activeWorkspaceRef.current?.libraryId === libraryId) setProjectsLoadFailed(true);
    }
  };
  const navigate = (next: View) => {
    if (selected) setLastProjectId(selected.id);
    if (next === 'settings') {
      setSettingsDialogOpen(true);
      return;
    }
    if (next !== 'connections') setDirectoryOpen(false);
    if (next === 'designers') {
      const currentIndex = viewOrder.indexOf(view);
      const nextIndex = viewOrder.indexOf(next);
      setTransitionDirection(nextIndex >= currentIndex ? 'forward' : 'backward');
      setView(next);
      setSurface(next);
      setSelected(null);
      if (workspace?.openMode === 'read-only') notify(t(locale, '当前工作区为只读模式，无法创建设计师档案。', 'This workspace is read-only; designer profiles cannot be created.'));
      return;
    }
    if (next === 'connections') {
      setSettingsDialogOpen(true);
      return;
    }
    const currentIndex = viewOrder.indexOf(view);
    const nextIndex = viewOrder.indexOf(next);
    setTransitionDirection(nextIndex >= currentIndex ? 'forward' : 'backward');
    setView(next);
    setSurface(next);
    setSelected(null);
    if (next === 'projects') void refreshProjectList();
  };
  const routeAssetAction = async (input: { assetId: string; mode: AssetCanvasActionMode; projectId?: string }): Promise<void> => {
    if (assetActionInFlightRef.current) return;
    const targetProjectId = input.projectId ?? lastProjectId;
    const project = targetProjectId ? projects.find((entry) => entry.id === targetProjectId) : projects[0];
    if (!project) { notify(t(locale, '请先创建项目', 'Create a project first')); return; }
    if (!workspace || workspace.openMode !== 'writable') {
      notify(t(locale, '当前工作区只读，无法修改画布。', 'The current workspace is read-only; the canvas cannot be changed.'));
      return;
    }
    const libraryId = workspace.libraryId;
    const isCurrentWorkspace = () => activeWorkspaceRef.current?.libraryId === libraryId;
    assetActionInFlightRef.current = true;
    try {
      const api = getDesktopApi();
      const assets = await api.listAssets?.({ libraryId, projectId: project.id });
      const asset = assets?.find((candidate) => candidate.id === input.assetId);
      if (!isCurrentWorkspace()) return;
      if (!asset) throw new Error('ASSET_UNAVAILABLE');
      const latest = api.getProjectMetadata ? await api.getProjectMetadata(libraryId, project.id) : project;
      if (!isCurrentWorkspace()) return;
      if (!latest) throw new Error('PROJECT_NOT_FOUND');
      // Selection is updated immediately in Studio, before the debounced layout write.
      const change = buildAssetCanvasAction({ projectId: project.id, designs: latest.designs ?? [], canvasLayout: project.canvasLayout ?? latest.canvasLayout, asset, mode: input.mode, newId: `design-${crypto.randomUUID()}`, now: new Date().toISOString() });
      let nextProject: Project;
      if (input.mode === 'replace') {
        const metadata = await api.updateProjectMetadata?.({ libraryId, projectId: project.id, patch: { designs: change.designs, canvasLayout: change.canvasLayout } });
        if (!metadata) throw new Error('CANVAS_SAVE_FAILED');
        nextProject = mergeProjectMetadata(project, metadata);
      } else {
        const designs = await api.addProjectDesigns?.({ libraryId, projectId: project.id, designs: [change.designs.at(-1)!], canvasLayout: change.canvasLayout });
        if (!designs) throw new Error('CANVAS_SAVE_FAILED');
        nextProject = { ...project, designs, canvasLayout: change.canvasLayout };
      }
      if (!isCurrentWorkspace()) return;
      setProjects((current) => current.map((entry) => entry.id === project.id ? nextProject : entry));
      setSelected(nextProject);
      setLastProjectId(project.id);
      setFocusDesignId(input.mode === 'replace' ? undefined : change.designId);
      setTransitionDirection('forward'); setSurface('projects'); setView('projects');
      notify(t(locale, input.mode === 'replace' ? '图像已替换' : input.mode === 'reference' ? '参考图层已添加' : '素材已放入画布', input.mode === 'replace' ? 'Image replaced' : input.mode === 'reference' ? 'Reference layer added' : 'Asset placed on canvas'));
    } catch (error) {
      if (!isCurrentWorkspace()) return;
      const code = error instanceof Error ? error.message : '';
      notify(code === 'SELECT_ONE_IMAGE'
        ? t(locale, '请先在画布中选中一张图像。', 'Select one image on the canvas first.')
        : code === 'ASSET_UNAVAILABLE' ? t(locale, '素材不可用，请刷新素材库。', 'The asset is unavailable; refresh the asset library.')
          : t(locale, '画布更新失败，请重试。', 'Canvas update failed; try again.'));
    } finally { assetActionInFlightRef.current = false; }
  };
  const notify = (message: string) => setNotice(message);
  const updateProject = async (patch: ProjectMetadataPatch): Promise<ProjectMetadata | null> => {
    if (!workspace || !selected || workspace.openMode !== 'writable') return null;
    try {
      const metadata = await getDesktopApi().updateProjectMetadata?.({ libraryId: workspace.libraryId, projectId: selected.id, patch });
      if (!metadata) {
        notify(t(locale, '项目更新失败，请重试', 'Project update failed; try again'));
        return null;
      }
      setProjects((current) => current.map((project) => project.id === selected.id ? mergeProjectMetadata(project, metadata) : project));
      setSelected((current) => current ? mergeProjectMetadata(current, metadata) : current);
      if (patch.name) notify(t(locale, '项目已重命名', 'Project renamed'));
      else if (patch.category !== undefined) notify(t(locale, '项目分类已更新', 'Project category updated'));
      return metadata;
    } catch {
      notify(t(locale, '项目更新失败，请重试', 'Project update failed; try again'));
      return null;
    }
  };
  const duplicateSelected = async (): Promise<void> => {
    if (!workspace || !selected || workspace.openMode !== 'writable') return;
    try {
      const result = await getDesktopApi().duplicateProject?.({ libraryId: workspace.libraryId, sourceProjectId: selected.id, operationId: crypto.randomUUID() });
      if (!result) return;
      const duplicate: Project = { ...selected, id: result.projectId, name: `${selected.name} copy`, enName: `${selected.enName} copy` };
      setProjects((current) => [duplicate, ...current]);
      notify(t(locale, '项目已复制', 'Project duplicated'));
    } catch {
      notify(t(locale, '复制失败，请重试', 'Duplicate failed; try again'));
    }
  };
  const importProjectPackage = async (): Promise<void> => {
    if (!workspace || workspace.openMode !== 'writable') return;
    try {
      const result = await getDesktopApi().importProjectPackage?.({ libraryId: workspace.libraryId });
      if (!result) return;
      const entries = await getDesktopApi().listActiveProjects?.(workspace.libraryId);
      if (entries) {
        setProjects(entries.map((entry) => toStudioProject(entry, workspace.libraryId)));
      }
      notify(t(locale, '项目包已导入', 'Project package imported'));
    } catch {
      notify(t(locale, '项目包导入失败', 'Project package import failed'));
    }
  };
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(''), 6000);
    return () => window.clearTimeout(timeout);
  }, [notice]);
  const title = destinations.find((item) => item.view === view)!;
  const nativeControlSide = navigator.userAgent.includes('Mac')
    ? 'left'
    : 'right';
  const openProject = (project: Project) => {
    setDirectoryOpen(false);
    setSelected(project);
    setTransitionDirection('forward');
    setSurface('projects');
    setView('projects');
  };
  const createProjectFromHome = async (request: HomeConversationRequest, submitConversation = true): Promise<boolean> => {
    if (!workspace || workspace.openMode !== 'writable') return false;
    if (submitConversation && !getDesktopApi().sendAgentMessage && !imageConnectionId) {
      notify(t(locale, '请先配置生图模型连接。', 'Configure an image model connection first.'));
      return false;
    }
    setHomeCreationBusy(true);
    const initiatingWorkspaceId = workspace.libraryId;
    const selectedDesigner = request.designerId
      ? designerOptions.find((profile) => profile.id === request.designerId && profile.status !== 'archived')
      : undefined;
    const name = createAutomaticProjectName(locale, projects.map((project) => project.name));
    try {
      const created = await getDesktopApi().createProjectContainer?.({
        libraryId: workspace.libraryId,
        operationId: crypto.randomUUID(),
        name,
        generationRatio: request.generationRatio,
        ...(selectedDesigner ? {
          activeDesignerVersionId: selectedDesigner.id,
          designerSnapshot: structuredClone(selectedDesigner),
        } : {}),
        designs: [],
      });
      if (!created) {
        setHomeCreationBusy(false);
        notify(t(locale, '无法创建项目，请重试。', 'Could not create the project. Try again.'));
        return false;
      }
      if (activeWorkspaceRef.current?.libraryId !== initiatingWorkspaceId) {
        setHomeCreationBusy(false);
        return false;
      }
      const project: Project = {
        id: created.projectId,
        libraryId: workspace.libraryId,
        name,
        enName: name,
        generationRatio: request.generationRatio,
        description: '',
        enDescription: '',
        designers: selectedDesigner ? [localize(locale, selectedDesigner.name)] : [],
        ...(selectedDesigner ? {
          activeDesignerVersionId: selectedDesigner.id,
          designerSnapshot: structuredClone(selectedDesigner),
        } : {}),
        artwork: 'blank',
        designs: [],
        updatedAt: new Date().toISOString(),
      };
      setProjects((current) => [project, ...current]);
      setDirectoryOpen(false);
      setSelected(project);
      setTransitionDirection('forward');
      setView('projects');
      setSurface('projects');
      if (submitConversation) void submitProjectConversation(project, request.message, request.attachments, { defaultImageCount: request.defaultImageCount ?? defaultImageCount, automaticProjectName: name });
      else setHomeCreationBusy(false);
      return true;
    } catch {
      setHomeCreationBusy(false);
      notify(t(locale, '无法创建项目，请重试。', 'Could not create the project. Try again.'));
      return false;
    }
  };
  const createProject = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft.name.trim()) return;
    const entryMode = draft.mode;
    if (workspace?.openMode === 'writable') {
      const selectedDesigner = designerOptions.find((profile) => profile.id === draft.personaId);
      const submittedCover = draft.cover;
      const created = await getDesktopApi().createProjectContainer?.({
        libraryId: workspace.libraryId,
        operationId: crypto.randomUUID(),
        name: draft.name.trim(),
        brief: draft.goal || undefined,
        ...(selectedDesigner ? { activeDesignerVersionId: selectedDesigner.id, designerSnapshot: structuredClone(selectedDesigner) } : {}),
        designs: [],
      });
      if (!created) {
        notify(t(locale, '无法保存项目，请检查工作区。', 'Could not save the project. Check the workspace.'));
        return;
      }
      if (entryMode !== 'manual') notify(t(locale, '候选素材将在画布中作为设计稿导入。', 'Candidate assets will be imported as designs on the canvas.'));
      let coverAssetId: string | undefined;
      let coverSaveFailed = false;
      if (submittedCover) {
        try {
          const results = await getDesktopApi().importAssets?.({
            libraryId: workspace.libraryId,
            projectId: created.projectId,
            items: [{
              name: submittedCover.name,
              mimeType: submittedCover.mimeType,
              data: submittedCover.bytes,
              metadata: { purpose: 'project-cover' },
            }],
          });
          const imported = results?.find((result) => result.status === 'success');
          if (!imported) throw new Error('PROJECT_COVER_IMPORT_FAILED');
          const metadata = await getDesktopApi().updateProjectMetadata?.({
            libraryId: workspace.libraryId,
            projectId: created.projectId,
            patch: { coverAssetId: imported.asset.id },
          });
          if (!metadata?.coverAssetId) throw new Error('PROJECT_COVER_UPDATE_FAILED');
          coverAssetId = metadata.coverAssetId;
        } catch {
          coverSaveFailed = true;
        }
      }
      const project: Project = {
        id: created.projectId,
        libraryId: workspace.libraryId,
        name: draft.name.trim(),
        enName: draft.name.trim(),
        description: draft.goal,
        enDescription: draft.goal,
        designers: selectedDesigner ? [localize(locale, selectedDesigner.name)] : [],
        ...(selectedDesigner ? { activeDesignerVersionId: selectedDesigner.id, designerSnapshot: structuredClone(selectedDesigner) } : {}),
        ...(coverAssetId ? { coverAssetId } : {}),
        artwork: 'blank',
        designs: [],
      };
      setProjects((previous) => [project, ...previous]);
      setNewProjectDrawerOpen(false);
      setTransitionDirection('forward');
      setSurface('projects');
      setDirectoryOpen(false);
      setSelected(project);
      setView('projects');

      if (submittedCover?.previewUrl) URL.revokeObjectURL(submittedCover.previewUrl);
      setDraft({ name: '', goal: '', brief: '', personaId: '', size: '1080 × 1440', mode: 'manual' });
      notify(coverSaveFailed
        ? t(locale, '项目已创建，但封面保存失败，已使用默认封面。', 'Project created, but the cover could not be saved. The default cover is being used.')
        : t(locale, '项目已保存到本地工作区。', 'Project saved to the local workspace.'));
      return;
    }
    if (workspace) {
      notify(t(locale, '当前工作区为只读模式，无法创建项目。', 'This workspace is read-only; projects cannot be created.'));
      return;
    }
    const project: Project = {
      id: `preview-${crypto.randomUUID()}`,
      name: draft.name.trim(),
      enName: draft.name.trim(),
      description:
        draft.goal ||
        t(locale, '本次预览中的项目草稿', 'A project draft for this preview'),
      enDescription: draft.goal || 'A project draft for this preview',
      designers: designerOptions.find((profile) => profile.id === draft.personaId) ? [localize(locale, designerOptions.find((profile) => profile.id === draft.personaId)!.name)] : [],
      ...(draft.cover?.previewUrl ? { coverPreviewUrl: draft.cover.previewUrl } : {}),
      artwork: 'blank',
      designs: [],
    };
    if (draft.cover?.previewUrl) previewCoverUrls.current.add(draft.cover.previewUrl);
    setProjects((previous) => [project, ...previous]);
    setNewProjectDrawerOpen(false);
    setTransitionDirection('forward');
    setSurface('projects');
    setDirectoryOpen(false);
    setSelected(project);
    setView('projects');

    setDraft({
      name: '',
      goal: '',
      brief: '',
      personaId: '',
      size: '1080 × 1440',
      mode: 'manual',
    });
    notify(
      t(
        locale,
        '预览草稿已创建，关闭预览后不会保留。',
        'Preview draft created. It will not be kept after leaving this preview.',
      ),
    );
  };
  const submitProjectConversation = async (project: Project, message: string, attachments: import('../../features/agent/task-service').ConversationImageAttachment[] = [], context: { analysisThreadId?: string; conversationParentTaskId?: string; referencedAssetIds?: string[]; defaultImageCount?: DrawingImageCount; automaticProjectName?: string } = {}): Promise<import('../../features/tasks/state').TaskRecord | null> => {
    if (!workspace || workspace.openMode !== 'writable' || !project.libraryId) {
      notify(t(locale, '请先打开可写工作区。', 'Open a writable workspace first.'));
      return null;
    }
    const { automaticProjectName, ...conversationContext } = context;
    if (getDesktopApi().sendAgentMessage) {
      try {
        const fresh = attachments.length ? await getDesktopApi().importAssets?.({ libraryId: workspace.libraryId, projectId: project.id, items: attachments.map(({ name, mimeType, bytes }) => ({ name, mimeType, data: bytes })) }) : [];
        if (!fresh || fresh.length !== attachments.length || fresh.some((item) => item.status !== 'success')) throw new Error('CONVERSATION_ATTACHMENT_FAILED');
        if (activeWorkspaceRef.current?.libraryId !== workspace.libraryId) return null;
        const result = await getDesktopApi().sendAgentMessage!({ libraryId: workspace.libraryId, projectId: project.id, message, assetIds: [...new Set([...(conversationContext.referencedAssetIds ?? []), ...fresh.flatMap((item) => item.status === 'success' ? [item.asset.id] : [])])], preferences: { imageCount: conversationContext.defaultImageCount ?? defaultImageCount, generationRatio: project.generationRatio ?? 'original', ...(automaticProjectName ? { automaticProjectName } : {}) } });
        if (!result) throw new Error('CONVERSATION_SEND_FAILED');
      } catch (error) { notify(taskSubmissionErrorMessage(locale, error)); }
      finally { setHomeCreationBusy(false); }
      return null;
    }
    if (!imageConnectionId) {
      notify(t(locale, '请先配置生图模型连接。', 'Configure an image model connection first.'));
      return null;
    }
    try {
      const task = await getDesktopApi().submitConversation?.({
        libraryId: workspace.libraryId,
        projectId: project.id,
        connectionId: imageConnectionId,
        execution: 'drawing-agent',
        defaultImageCount,
        generationRatio: project.generationRatio ?? 'original',
        message,
        ...conversationContext,
        ...(attachments.length ? { attachments } : {}),
      });
      if (!task) {
        notify(t(locale, '模型连接不可用，任务未提交。', 'Model connection unavailable; task was not submitted.'));
        return null;
      }
      notify(t(locale, '任务已排队。', 'Task queued.'));
      return task;
    } catch (error) {
      notify(taskSubmissionErrorMessage(locale, error));
      return null;
    }
  };
  const submitProjectImageTask = async (project: Project, input: { tool: ImageTool; prompt: string; params: ToolParams; baseRevisionId: string | null; targetLayerId?: string; region?: { x: number; y: number; width: number; height: number }; regions?: Array<{ x: number; y: number; width: number; height: number }>; commitToCanvas?: boolean; beforeScene?: import('../../features/canvas/scene').DesignScene }): Promise<import('../../features/tasks/state').TaskRecord | null> => {
    if (!workspace || workspace.openMode !== 'writable' || !project.libraryId) {
      notify(t(locale, '请先打开可写工作区。', 'Open a writable workspace first.'));
      return null;
    }
    const requiredConnection = input.tool === 'resize' ? null : imageConnectionId;
    if (input.tool !== 'resize' && !requiredConnection) {
      notify(t(locale, '请先配置图片编辑连接。', 'Configure an image editing connection first.'));
      return null;
    }
    try {
      const api = getDesktopApi();
      const scene = input.beforeScene;
      const imageLayer = scene?.layers.find((layer): layer is Extract<typeof layer, { type: 'image' }> => layer.type === 'image'
        && layer.assetId !== 'placeholder'
        && (input.tool === 'resize' ? true : layer.id === input.targetLayerId));
      if (!imageLayer) {
        notify(t(locale, '请选择一张有效的受管图片。', 'Select a valid managed image.'));
        return null;
      }
      const sourceDesign = project.designs?.find((design) => design.id === imageLayer.id || design.assetId === imageLayer.assetId);
      const sourceWidth = sourceDesign?.width ?? imageLayer.width;
      const sourceHeight = sourceDesign?.height ?? imageLayer.height;
      const resultWidth = input.tool === 'resize' || input.tool === 'smart-crop'
        ? Number(input.params.width)
        : input.tool === 'expand'
          ? sourceWidth + Number(input.params.left) + Number(input.params.right)
          : input.tool === 'upscale'
            ? sourceWidth * Number(input.params.scale)
            : sourceWidth;
      const resultHeight = input.tool === 'resize' || input.tool === 'smart-crop'
        ? Number(input.params.height)
        : input.tool === 'expand'
          ? sourceHeight + Number(input.params.top) + Number(input.params.bottom)
          : input.tool === 'upscale'
            ? sourceHeight * Number(input.params.scale)
            : sourceHeight;
      const toolLabel = ({
        'remove-background': t(locale, '去除背景', 'background removed'),
        'replace-background': t(locale, '替换背景', 'background replaced'),
        inpaint: t(locale, '局部重绘', 'inpainted'),
        expand: t(locale, '扩展图片', 'expanded'),
        'smart-crop': t(locale, '智能裁切', 'smart cropped'),
        upscale: t(locale, '放大图像', 'upscaled'),
        resize: t(locale, '调整尺寸', 'resized'),
        'remove-watermark': t(locale, '移除水印', 'watermark removed'),
      } satisfies Record<ImageTool, string>)[input.tool];
      const editingModel = requiredConnection ? providerConfigs?.[requiredConnection as keyof ProviderConfigMap]?.image.models['image-editing'] : undefined;
      let maskAssetId: string | undefined;
      const maskRegions = input.regions?.length ? input.regions : input.region ? [input.region] : [];
      if (maskRegions.length > 0 && (input.tool === 'inpaint' || input.tool === 'remove-watermark')) {
        if (!scene || !api.importAssets) throw new Error('MASK_PERSISTENCE_UNAVAILABLE');
        const mask = rasterizeMask({ width: Math.round(scene.width), height: Math.round(scene.height), shapes: maskRegions.map((region) => ({ kind: 'rectangle' as const, region })) });
        const imported = await api.importAssets({ libraryId: workspace.libraryId, projectId: project.id, items: [{ name: `mask-${crypto.randomUUID()}.png`, mimeType: mask.mimeType, data: mask.bytes, metadata: { purpose: 'image-tool-mask', tool: input.tool } }] });
        const saved = imported?.find((result): result is Extract<typeof result, { status: 'success' }> => result.status === 'success');
        if (!saved) throw new Error('MASK_PERSISTENCE_FAILED');
        maskAssetId = saved.asset.id;
      }
      const task = await api.submitImageEdit?.({
        libraryId: workspace.libraryId,
        projectId: project.id,
        baseRevisionId: input.baseRevisionId,
        designerVersionId: project.activeDesignerVersionId,
        connectionId: requiredConnection ?? '',
        ...(editingModel ? { model: editingModel } : {}),
        prompt: input.prompt,
        sourceAssetId: imageLayer.assetId,
        sourceDesignId: input.targetLayerId,
        targetLayerId: input.targetLayerId,
        ...(scene ? { beforeScene: scene } : {}),
        tool: input.tool,
        toolParams: input.params,
        ...(input.region ? { region: input.region } : {}),
        ...(maskAssetId ? { maskAssetId } : {}),
        ...(input.commitToCanvas === false ? {} : { projectDesign: {
          sourceTaskId: sourceDesign?.sourceTaskId ?? `image-tool-${imageLayer.id}`,
          ...(sourceDesign?.sourceConversationTaskId ? { sourceConversationTaskId: sourceDesign.sourceConversationTaskId } : {}),
          width: resultWidth,
          height: resultHeight,
          title: locale === 'zh-CN'
            ? `${sourceDesign?.title ?? t(locale, '图片', 'Image')}（${toolLabel}）`
            : `${sourceDesign?.title ?? t(locale, '图片', 'Image')} (${toolLabel})`,
        } }),
      });
      if (!task) {
        notify(t(locale, '图像任务未能提交。', 'The image task could not be submitted.'));
        return null;
      }
      notify(t(locale, `${toolLabel}任务已排队。`, `${toolLabel} task queued.`));
      return task;
    } catch {
      notify(t(locale, '图像任务提交失败，请检查连接。', 'Image task submission failed. Check the connection.'));
      return null;
    }
  };
  const openNewDesign = (personaId?: string) => {
    setDraft((previous) => ({
      ...previous,
      mode: 'manual',
      personaId: personaId ?? previous.personaId,
    }));
    setNewProjectDrawerOpen(true);
  };
  const toolbarActions =
    surface === 'projects' && view === 'projects' && selected ? (
      <>
        {workspace?.openMode === 'writable' && selected.libraryId && <>
          <IconButton name="settings" label={t(locale, '重命名', 'Rename')} onClick={() => { setProjectNameDraft(selected.name); setProjectDialog('rename'); }} />
          <IconButton name="copy" label={t(locale, '复制', 'Duplicate')} onClick={() => { void duplicateSelected(); }} />
        </>}
      </>
    ) : null;
  return (
    <>
      <div className={`studio studio-frame${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}${selected ? ' is-project-open' : ''}`} data-native-controls={nativeControlSide} style={{ '--sidebar-width': `${sidebarWidth}px` } as import('react').CSSProperties}>
        <StudioSidebar
          activities={projectActivity.activities}
          locale={locale} projects={projects} selected={selected} view={view}
          directoryOpen={directoryOpen} mac={nativeControlSide === 'left'}
          canGoBack={navigationHistory.index > 0} canGoForward={navigationHistory.index < navigationHistory.entries.length - 1}
          onBack={() => moveNavigation(-1)} onForward={() => moveNavigation(1)}
          loadFailed={projectsLoadFailed} onRetry={() => setProjectsReloadKey((key) => key + 1)}
          collapsed={sidebarCollapsed} width={sidebarWidth}
          onWidthChange={(width) => { setSidebarWidth(width); savePaneWidth('designhub.sidebar.width', width); }}
          onCollapsedChange={(next) => {
            if (selected) setProjectSidebarCollapsed(next);
            else {
              setHomeSidebarCollapsed(next);
              try { localStorage.setItem('designhub.sidebar.collapsed', String(next)); } catch { /* Keep the local preference. */ }
            }
          }}
          onHome={() => { setDirectoryOpen(false); setSelected(null); navigate('projects'); }}
          onProjects={() => { navigate('projects'); setDirectoryOpen(true); }}
          onNavigate={navigate} onOpenProject={openProject}
          onNewProject={() => openNewDesign()}
          readOnly={workspace?.openMode !== 'writable'}
          accountMenu={(
          <StudioUserMenu sidebar
            locale={locale}
            operatorName={operatorName}
            avatarDataUrl={profile?.avatarDataUrl}
            currentView={view}
            onNavigate={navigate}
            onImportProject={() => { void importProjectPackage(); }}
            importDisabled={workspace?.openMode !== 'writable'}
            onOpenTaskRepair={() => setTaskRepairOpen(true)}
          />
          )}
        />
        <div className="studio-main" data-drawer-host>
        <PageToolbarProvider>
        {!(surface === 'projects' && view === 'projects') ? <header
          className="studio-toolbar"
          aria-label={t(locale, '工作区工具栏', 'Workspace toolbar')}
        >
          <div className="toolbar-location">
            <IconButton
              name="arrow-left"
              label={t(locale, '返回项目', 'Back to projects')}
              className="studio-toolbar__back"
              onClick={() => navigate('projects')}
            />
            <span className="toolbar-page-title">{t(locale, title.zh, title.en)}</span>
          </div>
          <PageToolbarHost>{toolbarActions}</PageToolbarHost>
        </header> : null}
        <div className="studio-body">
          {surface === 'projects' && view === 'projects' && !selected && directoryOpen && <ProjectDirectory
            locale={locale} projects={projects} readOnly={workspace?.openMode !== 'writable'} loadFailed={projectsLoadFailed}
            onRetry={() => setProjectsReloadKey((key) => key + 1)} onOpenProject={openProject}
            onNewProject={() => openNewDesign()} onImportProject={() => { void importProjectPackage(); }}
          />}
          {surface === 'projects' && view === 'projects' && !selected && !directoryOpen && (
            <StudioHome
              defaultImageCount={defaultImageCount}
              onDefaultImageCountChange={changeDefaultImageCount}
              libraryId={workspace?.libraryId}
              locale={locale}
              profiles={designerOptions}
              designersLoading={designerOptionsLoading}
              transitionDirection={transitionDirection}
              readOnly={workspace?.openMode !== 'writable'}
              conversationConnected={conversationConnected}
              onNewProject={({ designerId, generationRatio }) => {
                void createProjectFromHome({
                  message: '',
                  attachments: [],
                  generationRatio,
                  ...(designerId ? { designerId } : {}),
                }, false);
              }}
              onSubmit={createProjectFromHome}
              notify={notify}
            />
          )}
          {surface === 'projects' && view === 'projects' && selected && (
            <div className={`studio-view-shell studio-view-enter studio-view-enter-${transitionDirection}`}>
              <ProjectCanvas
                defaultImageCount={defaultImageCount}
                onDefaultImageCountChange={changeDefaultImageCount}
                key={`${workspace?.libraryId ?? 'preview'}:${selected.id}`}
                locale={locale}
                project={selected}
                focusDesignId={focusDesignId}
                onCanvasLayoutChange={(canvasLayout: ProjectCanvasLayout) => {
                  setProjects((current) => current.map((project) => project.id === selected.id ? { ...project, canvasLayout } : project));
                  setSelected((current) => current?.id === selected.id ? { ...current, canvasLayout } : current);
                }}
                libraryId={workspace?.libraryId}
                readOnly={workspace?.openMode !== 'writable'}
                conversationConnected={conversationConnected}
                designer={designerOptions.find((profile) => profile.id === selected.activeDesignerVersionId) ?? null}
                designerOptions={designerOptions}
                onDesignsChange={(designs) => {
                  setProjects((current) => current.map((project) => project.id === selected.id ? { ...project, designs } : project));
                  setSelected((current) => current?.id === selected.id ? { ...current, designs } : current);
                }}
                onDesignerChange={(designerId) => {
                  const profile = designerOptions.find((entry) => entry.id === designerId && entry.status !== 'archived');
                  void updateProject({ activeDesignerVersionId: designerId, designerSnapshot: profile ? structuredClone(profile) : null });
                }}
                onGenerationRatioChange={(generationRatio) => { void updateProject({ generationRatio }); }}
                notify={notify}
                onSubmitImageTask={(input) => submitProjectImageTask(selected, input)}
                onDetectWatermarks={async ({ sourceAssetId, requestId }) => {
                  if (!workspace || !conversationConnectionId) throw new Error('VISION_CONNECTION_REQUIRED');
                  const model = providerConfigs?.[conversationConnectionId as keyof ProviderConfigMap]?.conversation.models['vision-analysis'];
                  const regions = await getDesktopApi().detectWatermarks?.({
                    libraryId: workspace.libraryId,
                    projectId: selected.id,
                    sourceAssetId,
                    ...(requestId ? { requestId } : {}),
                    connectionId: conversationConnectionId,
                    ...(model ? { model } : {}),
                  });
                  if (!regions) throw new Error('WATERMARK_DETECTION_UNAVAILABLE');
                  return regions;
                }}
              onBack={() => { setTransitionDirection('backward'); setDirectoryOpen(false); setSelected(null); void refreshProjectList(); }}
                onRename={() => { setProjectNameDraft(selected.name); setProjectDialog('rename'); }}
                onDuplicate={() => { void duplicateSelected(); }}
              categories={[...new Set(projects.flatMap((project) => project.category ? [project.category] : []))].sort((left, right) => left.localeCompare(right, locale))}
              onSetCategory={(category) => { void updateProject({ category }); }}
                onConnections={() => navigate('connections')}
                onSubmitConversation={(message, attachments, context) => submitProjectConversation(selected, message, attachments, context)}
              />
            </div>
          )}
          {destinations
            .filter((item) => item.view !== 'projects')
            .map((item) => (
              <div
                className={`destination${surface === item.view && view === item.view ? ` destination--active studio-view-enter studio-view-enter-${transitionDirection}` : ''}`}
                key={item.view}
                hidden={surface !== item.view || view !== item.view}
              >
                <LibraryPages
                  locale={locale}
                  view={item.view as Exclude<View, 'projects'>}
                  libraryId={workspace?.libraryId}
                  projectId={selected?.id ?? lastProjectId ?? projects[0]?.id}
                  readOnly={workspace?.openMode === 'read-only'}
                  notify={notify}
                  navigate={navigate}
                  onUseForNew={(personaId) => openNewDesign(personaId)}
                  onAssetAction={(input) => { void routeAssetAction(input); }}
                  theme={theme}
                  onThemeChange={onThemeChange}
                  onLocaleChange={onLocaleChange}
                  operatorName={operatorName}
                  onOperatorNameChange={updateOperatorName}
                  initialAssets={initialAssets}
                  initialProfiles={initialDesignerOptions}
                  preview={!workspace}
                  active={surface === item.view && view === item.view}
                  connectionsDialogOpen={connectionsDialogOpen}
                  onConnectionsDialogClose={() => {
                    setConnectionsDialogOpen(false);
                    setProviderRefreshKey((current) => current + 1);
                  }}
                  onDesignerProfilesChange={setDesignerOptions}
                />
              </div>
            ))}

        </div>
        </PageToolbarProvider>
        </div>
      </div>
      {notice && (
        <div role="status" className="studio-toast">
          <Icon name="circle-help" size={18} />
          <span>{notice}</span>
          <IconButton
            name="x"
            label={t(locale, '关闭提示', 'Dismiss notification')}
            onClick={() => setNotice('')}
          />
        </div>
      )}
      {taskRepairOpen && <EnvironmentRepairDialog
        key={workspace?.libraryId ?? 'no-library'}
        locale={locale}
        libraryId={workspace?.libraryId}
        readOnly={workspace?.openMode !== 'writable'}
        inspectEnvironment={getDesktopApi().inspectEnvironment}
        repairTasks={getDesktopApi().repairTasks}
        onRepaired={() => { setProjectsReloadKey((key) => key + 1); setProviderRefreshKey((key) => key + 1); }}
        onOpenConnections={() => { setTaskRepairOpen(false); setSettingsDialogOpen(true); }}
        onClose={() => setTaskRepairOpen(false)}
        onViewTasks={() => { setTaskRepairOpen(false); navigate('tasks'); }}
      />}
      <Drawer
        open={newProjectDrawerOpen}
        title={t(locale, '新建项目', 'New project')}
        locale={locale}
        initialFocusSelector="[data-drawer-initial-focus]"
        onClose={() => setNewProjectDrawerOpen(false)}
        footer={(
          <div className="dialog-actions">
            <Button onClick={() => setNewProjectDrawerOpen(false)}>{t(locale, '取消', 'Cancel')}</Button>
            <Button
              type="submit"
              form="new-project-form"
              variant="primary"
              icon="plus"
              disabled={!draft.name.trim()}
            >
              {workspace?.openMode === 'writable' ? t(locale, '创建项目', 'Create project') : t(locale, '创建预览', 'Create preview')}
            </Button>
          </div>
        )}
      >
        <NewProjectForm
          locale={locale}
          formId="new-project-form"
          draft={draft}
          onDraftChange={setDraft}
          onCreate={createProject}
          profiles={designerOptions}
          persisted={workspace?.openMode === 'writable'}
        />
      </Drawer>
      {projectDialog === 'rename' && selected && (
        <Modal title={t(locale, '重命名项目', 'Rename project')} locale={locale} onClose={() => setProjectDialog(null)}>
          <Field label={t(locale, '项目名称', 'Project name')}>
            <input autoFocus value={projectNameDraft} onChange={(event) => setProjectNameDraft(event.target.value)} />
          </Field>
          <div className="dialog-actions">
            <Button onClick={() => setProjectDialog(null)}>{t(locale, '取消', 'Cancel')}</Button>
            <Button variant="primary" icon="check" disabled={!projectNameDraft.trim()} onClick={() => { setProjectDialog(null); void updateProject({ name: projectNameDraft }); }}>{t(locale, '保存', 'Save')}</Button>
          </div>
        </Modal>
      )}
      {settingsDialogOpen && <Modal title={t(locale, '设置', 'Settings')} locale={locale} wide className="settings-dialog" onClose={() => setSettingsDialogOpen(false)}>
        <LibraryPages
          locale={locale}
          view="settings"
          libraryId={workspace?.libraryId}
          readOnly={workspace?.openMode === 'read-only'}
          notify={notify}
          navigate={navigate}
          theme={theme}
          onThemeChange={onThemeChange}
          onLocaleChange={onLocaleChange}
          operatorName={operatorName}
          onOperatorNameChange={updateOperatorName}
          active
        />
      </Modal>}
    </>
  );
};
