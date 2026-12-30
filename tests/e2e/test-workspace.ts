import type { Page } from 'playwright/test';

type TestWorkspaceOptions = {
  conversationConnected?: boolean;
  imageConnected?: boolean;
  failProjectCreation?: boolean;
  failProjectPackageImportOnce?: boolean;
  projectCount?: number;
};

const testProfile = {
  formatVersion: 1 as const,
  displayName: 'E2E Operator',
  avatarDataUrl: 'data:image/webp;base64,AA==',
  onboarding: { profileCompleted: true, modelStepCompleted: true },
};

const testLibrary = {
  libraryId: 'library-e2e',
  name: 'E2E Project Library',
  directory: '/tmp/designhub-e2e',
  formatVersion: 1,
  openMode: 'writable' as const,
};

/** Opens an explicit test workspace; production has no equivalent seed path. */
export const gotoTestWorkspace = async (
  page: Page,
  _scene: unknown = null,
  options: TestWorkspaceOptions = {},
): Promise<void> => {
  void _scene;
  await page.addInitScript(({ fixtureOptions, profile, library }) => {
    const paper = {
      id: 'e2e-paper',
      name: { zh: '纸感排版', en: 'Paper & Type' },
      signature: { zh: '测试署名', en: 'Test signature' },
      summary: { zh: '测试工作区档案', en: 'Test workspace profile' },
      principle: { zh: '先建立文字层级', en: 'Build type hierarchy first' },
      personaCode: 'E2E-A',
      version: 'v1.0',
      status: 'published',
      artworkUrl: '',
      artworkAlt: { zh: '纸感排版', en: 'Paper & Type' },
      tags: [
        { zh: '编辑网格', en: 'Editorial grid' },
        { zh: '纸张质感', en: 'Paper texture' },
      ],
      referenceCount: 0,
      styleDna: {
        palette: ['#F4EFE7', '#24262B', '#8C7057'],
        typography: { zh: '衬线标题与紧凑说明', en: 'Serif titles with compact copy' },
        composition: { zh: '窄栏对齐与明确基线', en: 'Narrow columns and clear baseline' },
        texture: { zh: '纸纤维与低对比颗粒', en: 'Paper fiber and low-contrast grain' },
        signals: {
          contrast: 68,
          darkAiriness: 82,
          whitespace: 38,
          grain: 15,
          diffuseLight: 92,
          typeFamily: { zh: '衬线倾向', en: 'Serif tendency' },
          typeWeight: { zh: '半粗体', en: 'Semibold' },
          tracking: { zh: '紧凑', en: 'Compact' },
          compositionTopology: { zh: '非对称垂直流', en: 'Asymmetric vertical flow' },
          rendering: { zh: '纸张漫反射', en: 'Paper diffusion' },
        },
      },
      negativeRules: [{
        zh: '避免使用会破坏安全边距、信息层级与主体识别度的霓虹渐变、高强度装饰效果以及复杂背景纹理',
        en: 'Avoid neon gradients, intense decoration, and complex backgrounds that harm safe margins, hierarchy, or subject clarity',
      }],
      portfolioSheets: [{
        id: 'e2e-sheet',
        artwork: 'market',
        title: { zh: '春生特刊', en: 'Spring issue' },
        note: { zh: '编辑展览海报', en: 'Editorial exhibition poster' },
      }],
    };
    const commerce = {
      ...paper,
      id: 'e2e-commerce',
      name: { zh: '清晰商业', en: 'Clear Commerce' },
      principle: { zh: '让商品先被看见', en: 'Let the product lead' },
      personaCode: 'E2E-B',
    };
  const project = {
      projectId: 'project-e2e',
      name: '春间市集',
      brief: '测试项目',
      activeDesignerVersionId: 'e2e-paper',
      contributorDesignerVersionIds: ['e2e-paper'],
      designerSnapshot: structuredClone(paper),
      designs: [{ id: 'design-e2e-source', projectId: 'project-e2e', assetId: 'asset-source-image', sourceTaskId: 'task-source-image', width: 800, height: 600, title: '测试图片', createdAt: '2026-09-12T00:00:00.000Z' }],
      archived: false,
  };
    let createdProjectInput: { name: string } | undefined;
    let projectCoverBytes: Uint8Array | undefined;
    const projectCoverAssetId = 'asset-0123456789abcdef';
    const sourceImageAssetId = 'asset-source-image';
    const sourceImageBytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+Xw2X7wAAAABJRU5ErkJggg=='), (character) => character.charCodeAt(0));
    const projectDesign = {
      id: 'design-e2e-source',
      projectId: project.projectId,
      assetId: sourceImageAssetId,
      sourceTaskId: 'task-source-image',
      width: 800,
      height: 600,
      title: '测试图片',
      createdAt: '2026-09-12T00:00:00.000Z',
    };
    const submittedTasks: Array<Record<string, unknown>> = [];
    const canvasDesigns = new Map<string, Array<typeof projectDesign>>([[project.projectId, [projectDesign]]]);
    const canvasAssets = new Map<string, Uint8Array>();
    let projectPackageImportAttempts = 0;
    let projectPackageImported = false;
    (window as typeof window & { designhub?: unknown }).designhub = ({
      loadProfile: async () => structuredClone(profile),
      saveProfile: async () => structuredClone(profile),
      getProjectLibraryStatus: async () => ({ state: 'ready', library: structuredClone(library) }),
      chooseProjectLibrary: async () => structuredClone(library),
      listActiveProjects: async () => projectPackageImported
        ? [{ ...structuredClone(project), projectId: 'project-imported', name: '导入项目' }]
        : Array.from(
          { length: fixtureOptions.projectCount ?? 1 },
          (_, index) => index === 0 ? structuredClone(project) : {
            ...structuredClone(project),
            projectId: `project-e2e-${index}`,
            name: `测试项目 ${index + 1}`,
          },
        ),
      createProjectContainer: async (input: typeof createdProjectInput) => {
        if (fixtureOptions.failProjectCreation) throw new Error('PROJECT_CREATE_FAILED');
        createdProjectInput = input;
        return { projectId: 'project-created' };
      },
      importAssets: async (input: { items: Array<{ name: string; mimeType?: string; data?: Uint8Array; metadata?: { origin?: string } }> }) => {
        if (input.items[0]?.metadata?.origin === 'conversation-import') {
          return input.items.map((item) => {
            const id = `asset-chat-${canvasAssets.size + 1}`;
            canvasAssets.set(id, item.data?.slice() ?? sourceImageBytes.slice());
            return { status: 'success', asset: { id, name: item.name, format: 'PNG', mimeType: item.mimeType ?? 'image/png', managed: true, decode: { width: 400, height: 300 } } };
          });
        }
        const item = input.items[0];
        projectCoverBytes = item?.data instanceof Uint8Array ? item.data.slice() : undefined;
        return item ? [{ status: 'success', asset: { id: projectCoverAssetId, name: item.name, format: 'PNG', mimeType: item.mimeType ?? 'image/png', contentHash: '0'.repeat(64), managed: true } }] : [];
      },
      updateProjectMetadata: async (input: { projectId: string; patch: { coverAssetId?: string } }) => ({
        projectId: input.projectId,
        libraryId: library.libraryId,
        name: createdProjectInput?.name ?? project.name,
        ...input.patch,
        archived: false,
        createdAt: '2026-09-19T00:00:00.000Z',
        updatedAt: '2026-09-19T00:00:00.000Z',
      }),
      loadDesignerState: async () => ({ profiles: [paper, commerce], defaultId: 'e2e-paper', drafts: {} }),
      inspectPortfolioSources: async () => ({ id: 'inspection-e2e', candidates: [{ id: 'source-e2e', label: '作品集封面', description: '作品集封面', origin: 'local-image', previewUrl: '' }] }),
      submitPortfolioSelection: async () => ({ id: 'task-portfolio-e2e', requestId: 'request-portfolio-e2e', state: 'running', cancelRequested: false, attempt: 1 }),
      listAssets: async () => [],
      listProjectDesigns: async ({ projectId }: { projectId: string }) => structuredClone(canvasDesigns.get(projectId) ?? [projectDesign]),
      addProjectDesigns: async ({ projectId, designs }: { projectId: string; designs: Array<typeof projectDesign> }) => {
        const merged = new Map((canvasDesigns.get(projectId) ?? []).map((design) => [design.id, design]));
        designs.forEach((design) => merged.set(design.id, design));
        const next = [...merged.values()];
        canvasDesigns.set(projectId, next);
        return structuredClone(next);
      },
      loadProjectCanvasLayout: async () => {
        const stored = localStorage.getItem(`designhub.e2e.canvas-layout.${project.projectId}`);
        return stored ? JSON.parse(stored) : null;
      },
      saveProjectCanvasLayout: async (input: { projectId: string; layout: unknown }) => {
        localStorage.setItem(`designhub.e2e.canvas-layout.${input.projectId}`, JSON.stringify(input.layout));
        return input.layout;
      },
      readAsset: async (input: { assetId: string }) => input.assetId === projectCoverAssetId
        ? projectCoverBytes ?? null
        : input.assetId === sourceImageAssetId ? sourceImageBytes.slice() : canvasAssets.get(input.assetId)?.slice() ?? null,
      listTasks: async () => submittedTasks,
      loadProviderConfigs: async () => ({
        'openai-compatible': {
          conversation: { baseUrl: 'https://text.example.test/v1', models: { conversation: 'chat-model', 'vision-analysis': 'vision-model' } },
          image: { baseUrl: 'https://image.example.test/v1', imageTransport: 'images', models: { 'image-generation': 'image-model', 'image-editing': 'edit-model' } },
        },
      }),
      hasCredential: async (account: string) => account === 'openai-compatible:conversation'
        ? fixtureOptions.conversationConnected ?? false
        : account === 'openai-compatible:image' ? fixtureOptions.imageConnected ?? false : false,
      submitConversation: async (input: { message: string }) => {
        const task = {
          id: 'task-home-conversation',
          requestId: 'request-home-conversation',
          requestText: input.message,
          capability: 'conversation',
          state: 'completed',
          cancelRequested: false,
          attempt: 1,
          analysisThreadId: 'analysis-home-conversation',
          result: { text: '已完成首轮设计分析。' },
        };
        submittedTasks.splice(0, submittedTasks.length, task);
        return task;
      },
      submitImageEdit: async (input: { tool?: string; toolParams?: Record<string, string | number>; sourceAssetId?: string }) => {
        const task = {
          id: 'task-image-edit-e2e',
          requestId: 'request-image-edit-e2e',
          requestText: input.tool ?? 'image edit',
          capability: 'image-editing',
          state: 'queued',
          cancelRequested: false,
          attempt: 1,
          source: { kind: 'project', id: project.projectId },
          tool: input.tool,
          toolParams: input.toolParams,
          sourceAssetId: input.sourceAssetId,
        };
        submittedTasks.splice(0, submittedTasks.length, task);
        return task;
      },
      exportProjectDesign: async () => ({ path: '/tmp/designhub-e2e-export.png', sha256: '0'.repeat(64) }),
      importProjectPackage: async () => {
        projectPackageImportAttempts += 1;
        if (fixtureOptions.failProjectPackageImportOnce && projectPackageImportAttempts === 1) {
          throw new Error('PROJECT_PACKAGE_IMPORT_FAILED');
        }
        projectPackageImported = true;
        return { projectId: 'project-imported' };
      },
    } as never);
  }, { fixtureOptions: options, profile: testProfile, library: testLibrary });
  await page.goto('/');
  await page.getByRole('textbox', { name: /设计需求|Design request/ }).waitFor();
};

export const navigateToWorkspacePage = async (page: Page, name: string | RegExp): Promise<void> => {
  const sidebar = page.getByRole('navigation', { name: /项目导航|Project navigation/ });
  const sidebarPages: Record<string, string> = { '素材库': '素材库', Assets: 'Library', '设计师': '设计师', Designers: 'Designers' };
  const imageTools = ['去除背景', '放大图像', '尺寸转换', '格式转换'];
  const imageTool = typeof name === 'string' && imageTools.includes(name);
  const sidebarPage = typeof name === 'string' ? sidebarPages[name] : undefined;
  if (sidebarPage || imageTool) {
    if (await sidebar.getAttribute('data-collapsed') === 'true') {
      await sidebar.getByRole('button', { name: /展开侧栏|Expand sidebar/ }).click();
    }
    await sidebar.getByRole('button', { name: imageTool ? /图像工具|Image tools/ : sidebarPage!, exact: true }).click();
    if (imageTool) {
      await page.getByRole('combobox', { name: '批量工具', exact: true }).click();
      await page.getByRole('option', { name, exact: true }).click();
    }
  } else {
    await page.getByRole('button', { name: /打开用户菜单|Open user menu/ }).click();
    await page.getByRole('menuitem', { name, exact: typeof name === 'string' }).click();
  }
  await page.waitForFunction(() => Boolean(
    document.querySelector('.destination.destination--active')
      || document.querySelector('.ui-dialog[open]')
      || document.querySelector('.ui-drawer-root .ui-dialog[open]'),
  ));
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>('.studio-view-enter, .ui-drawer-root, .ui-dialog[open]')]
    .every((element) => element.getAnimations().every((animation) => animation.playState !== 'running')));
};
