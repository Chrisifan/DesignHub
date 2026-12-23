import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProjectCanvas, generationDesignNodeIds, getAnalysisHistory, getLatestConversationTask, getPendingCanvasDesigns, imageToolDesignAnchors } from './ProjectCanvas';
import { updatePreparation } from '../updates/preparation';
import type { ConversationImageAttachment } from '../../features/agent/task-service';
import { defaultAgentBudgetLimits, type AgentRun } from '../../features/agent/run-model';
import type { ProjectCanvasLayout, ProjectDesign } from '../../features/projects/metadata';
import type { ProjectGenerationRatio } from '../../features/projects/size';
import type { TaskRecord } from '../../features/tasks/state';
import type { ExportProjectDesignInput } from '../../platform/contracts';
import { imageTools, type ImageTool, type ToolParams } from '../../features/image-tools/target';

type StageMockProps = {
  designs: readonly ProjectDesign[];
  selectedDesignIds?: readonly string[];
  pendingDesigns?: ReadonlyArray<{ id: string; width: number; height: number }>;
  onSelect: (designId: string | null) => void;
  onAddToConversation?: (designId: string) => void;
  onCanvasBackground?: () => void;
  onImageContextMenu?: (designId: string, point: { x: number; y: number }) => void;
  onImportImages?: (files: readonly File[]) => void;
  children?: ReactNode;
};

const stageRendered = vi.hoisted(() => vi.fn());
vi.mock('./ProjectCanvasStage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./ProjectCanvasStage')>()),
  ProjectCanvasStage: ({ designs, selectedDesignIds = [], pendingDesigns = [], onSelect, onAddToConversation, onCanvasBackground, onImportImages, onImageContextMenu }: StageMockProps) => {
    stageRendered();
    return (
    <div
      aria-label="设计画布内容"
      data-testid="project-canvas-stage"
      onDrop={(event) => onImportImages?.(Array.from(event.dataTransfer.files))}
    >
      <button type="button" aria-label="画布空白" onClick={onCanvasBackground}>画布空白</button>
      <button type="button" aria-label="取消图片选择" onClick={() => onSelect(null)}>取消图片选择</button>
      {pendingDesigns.map((design) => <span key={design.id} aria-label={`正在处理图片 ${design.id}`}>{design.width} × {design.height}</span>)}
      {designs.map((design) => (
        <button
          type="button"
          key={design.id}
          aria-label={`设计稿 ${design.title}`}
          aria-pressed={selectedDesignIds.includes(design.id)}
          onContextMenu={(event) => { event.preventDefault(); onImageContextMenu?.(design.id, { x: event.clientX, y: event.clientY }); }}
          onClick={() => onSelect(design.id)}
          onDoubleClick={() => onAddToConversation?.(design.id)}
        >
          {design.title}
        </button>
      ))}
    </div>
    );
  },
}));

const openImageMenu = (target?: HTMLElement) => {
  const images = screen.getAllByRole('button', { name: /^设计稿 / });
  fireEvent.contextMenu(target ?? images.find((image) => image.getAttribute('aria-pressed') === 'true') ?? images[0]!, { clientX: 450, clientY: 250 });
};
const clickImageAction = (name: string | RegExp) => {
  openImageMenu();
  fireEvent.click(screen.getByRole('menuitem', { name }));
};

const originalDesktopApi = window.designhub;

it.each([true, false])('prepares queued canvas saves for update installation and propagates save success=%s', async (success) => {
  const design: ProjectDesign = { id: 'update-image', projectId: 'project-1', assetId: 'asset-1', sourceTaskId: 'task-1', width: 800, height: 600, title: '升级前保存', createdAt: '2026-12-03T00:00:00Z' };
  const layout: ProjectCanvasLayout = { viewport: { zoom: 1, offsetX: 0, offsetY: 0 }, nodes: { 'update-image': { x: 0, y: 0 } }, selectedDesignIds: [] };
  window.designhub = {
    listProjectDesigns: async () => [design], loadProjectCanvasLayout: async () => layout, listTasks: async () => [],
    saveProjectCanvasLayout: async (input) => success ? input.layout : null,
  };
  const view = render(<ProjectCanvas locale="zh-CN" project={{ id: 'project-1', libraryId: 'workspace-1', name: '项目', enName: 'Project', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [design], canvasLayout: layout }} libraryId="workspace-1" readOnly={false} conversationConnected designer={null} notify={vi.fn()} onBack={vi.fn()} onConnections={vi.fn()} onSubmitConversation={async () => null} onSubmitDesignGeneration={async () => null} />);
  await act(async () => { await Promise.resolve(); });
  fireEvent.click(screen.getByRole('button', { name: '设计稿 升级前保存' }));
  await act(async () => {
    if (success) await expect(updatePreparation.flush()).resolves.toBeUndefined();
    else await expect(updatePreparation.flush()).rejects.toThrow('CANVAS_SAVE_FAILED');
  });
  view.unmount();
});

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

afterEach(() => {
  vi.useRealTimers();
  window.designhub = originalDesktopApi;
});

const conversation = (input: Partial<TaskRecord> & Pick<TaskRecord, 'id' | 'createdAt'>): TaskRecord => ({
  id: input.id,
  requestId: `${input.id}-request`,
  requestText: input.requestText ?? input.id,
  state: input.state ?? 'completed',
  cancelRequested: false,
  attempt: 1,
  capability: 'conversation',
  analysisThreadId: input.analysisThreadId ?? 'thread-1',
  createdAt: input.createdAt,
});

type SubmitConversation = (message: string, attachments: ConversationImageAttachment[], context?: { analysisThreadId?: string; conversationParentTaskId?: string; referencedAssetIds?: string[] }) => Promise<TaskRecord | null>;
type SubmitDesignGeneration = (conversationTaskId: string, generationRatio: ProjectGenerationRatio, count: 1 | 3) => Promise<TaskRecord | null>;

const renderProjectCanvasWithTasks = (
  taskRecords: TaskRecord[] | (() => TaskRecord[]),
  onSubmitConversation: SubmitConversation = vi.fn(async () => null),
  onSubmitDesignGeneration: SubmitDesignGeneration = vi.fn(async () => null),
) => {
  window.designhub = {
    listProjectDesigns: vi.fn(async () => []),
    loadProjectCanvasLayout: vi.fn(async () => null),
    listTasks: vi.fn(async () => typeof taskRecords === 'function' ? taskRecords() : taskRecords),
  };
  return render(
    <ProjectCanvas
      locale="zh-CN"
      project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [] }}
      libraryId="workspace-1"
      readOnly={false}
      conversationConnected
      designer={null}
      notify={vi.fn()}
      onBack={vi.fn()}
      onConnections={vi.fn()}
      onSubmitConversation={onSubmitConversation}
      onSubmitDesignGeneration={onSubmitDesignGeneration}
    />,
  );
};

it('updates the project draft without rendering the canvas and submits the latest text', async () => {
  const submit = vi.fn(async () => null);
  renderProjectCanvasWithTasks([], submit);
  await act(async () => {});
  stageRendered.mockClear();
  const textarea = screen.getByRole('textbox', { name: '设计需求' });
  fireEvent.change(textarea, { target: { value: 'blue' } });
  fireEvent.change(textarea, { target: { value: 'blue poster' } });
  expect(textarea).toHaveValue('blue poster');
  expect(stageRendered).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '发送' })); });
  expect(submit).toHaveBeenCalledExactlyOnceWith('blue poster', [], { defaultImageCount: 1 });
  expect(textarea).toHaveValue('blue poster');
});

it('loads designs and selection together without two project metadata reads', async () => {
  const design: ProjectDesign = { id: 'poster', title: 'Poster', assetId: 'asset', sourceTaskId: 'task', width: 800, height: 600, createdAt: '' };
  const canvasLayout: ProjectCanvasLayout = { viewport: { zoom: 1, offsetX: 0, offsetY: 0 }, nodes: { poster: { x: 0, y: 0 } }, selectedDesignIds: ['poster'] };
  const getProjectMetadata = vi.fn(async () => ({ projectId: 'project', name: 'Project', createdAt: '', updatedAt: '', designs: [design], canvasLayout }));
  const listProjectDesigns = vi.fn(async () => [design]);
  const loadProjectCanvasLayout = vi.fn(async () => canvasLayout);
  window.designhub = { getProjectMetadata, listProjectDesigns, loadProjectCanvasLayout, listTasks: async () => [] };
  render(<ProjectCanvas locale="en" libraryId="library" project={{ id: 'project', name: 'Project', enName: 'Project', description: '', enDescription: '', designers: [], artwork: 'blank' }} readOnly={false} conversationConnected designer={null} notify={vi.fn()} onBack={vi.fn()} onConnections={vi.fn()} onSubmitConversation={vi.fn()} />);
  expect(await screen.findByRole('button', { name: '设计稿 Poster' })).toHaveAttribute('aria-pressed', 'true');
  expect(getProjectMetadata).toHaveBeenCalledExactlyOnceWith('library', 'project');
  expect(listProjectDesigns).not.toHaveBeenCalled();
  expect(loadProjectCanvasLayout).not.toHaveBeenCalled();
});

it('leaves the canvas idle while polling returns unchanged tool activity', async () => {
  vi.useFakeTimers();
  const entry = { id: 'copy', projectId: 'project', designId: 'poster', title: 'Poster', tool: 'copy-image' as const, state: 'completed' as const, createdAt: '', updatedAt: '' };
  const listToolActivities = vi.fn(async () => [{ ...entry }]);
  window.designhub = { listToolActivities };
  render(<ProjectCanvas locale="en" libraryId="library" project={{ id: 'project', name: 'Project', enName: 'Project', description: '', enDescription: '', designers: [], artwork: 'blank' }} readOnly={false} conversationConnected designer={null} notify={vi.fn()} onBack={vi.fn()} onConnections={vi.fn()} onSubmitConversation={vi.fn()} />);
  await act(async () => {});
  stageRendered.mockClear();
  await act(async () => { await vi.advanceTimersByTimeAsync(700); });
  expect(listToolActivities).toHaveBeenCalledTimes(2);
  expect(stageRendered).not.toHaveBeenCalled();
});

it('loads completed image slots with the fast task poll before removing their canvas placeholders', async () => {
  vi.useFakeTimers();
  const running: TaskRecord = { ...conversation({ id: 'generation', createdAt: '2026-12-03T00:00:00Z', state: 'running' }), agentTurn: true, capability: 'design-generation', source: { kind: 'project', id: 'project-1' }, generationSlots: [{ id: 'primary', direction: 'primary', state: 'running', attempt: 1 }], agentEvents: [{ kind: 'generation', at: '2026-12-03T00:00:00Z' }] };
  let records = [running];
  renderProjectCanvasWithTasks(() => records);
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByLabelText('正在处理图片 generation-primary')).toBeVisible();
  const result: ProjectDesign = { id: 'result', assetId: 'result-asset', sourceTaskId: 'generation', title: '图片 1', width: 1080, height: 1440, createdAt: '2026-12-03T00:00:01Z' };
  window.designhub!.listProjectDesigns = vi.fn(async () => [result]);
  records = [{ ...running, state: 'completed', generationSlots: [{ id: 'primary', direction: 'primary', state: 'completed', attempt: 1, assetId: result.assetId }] }];
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  expect(screen.getByRole('button', { name: '设计稿 图片 1' })).toBeVisible();
  expect(screen.queryByLabelText('正在处理图片 generation-primary')).not.toBeInTheDocument();
});

it('releases the composer when polling observes that its active conversation was deleted', async () => {
  vi.useFakeTimers();
  const running = { ...conversation({ id: 'deleted-analysis', createdAt: '2026-10-27T00:00:00.000Z', state: 'running' }), source: { kind: 'project' as const, id: 'project-1' } };
  let records: TaskRecord[] = [running];
  renderProjectCanvasWithTasks(() => records);
  await act(async () => { await Promise.resolve(); });
  fireEvent.change(screen.getByRole('textbox', { name: '设计需求' }), { target: { value: 'new request' } });
  expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
  records = [];
  await act(async () => { await vi.advanceTimersByTimeAsync(1_200); });
  expect(screen.getByRole('button', { name: '发送' })).toBeEnabled();
});

it('keeps the project menu open while the compact category panel opens beside it', () => {
  window.designhub = { listTasks: vi.fn(async () => []) };
  render(
    <ProjectCanvas
      locale="zh-CN"
      project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [] }}
      libraryId="workspace-1"
      readOnly={false}
      conversationConnected
      designer={null}
      categories={['活动']}
      onSetCategory={vi.fn()}
      notify={vi.fn()}
      onBack={vi.fn()}
      onConnections={vi.fn()}
      onSubmitConversation={vi.fn(async () => null)}
      onSubmitDesignGeneration={vi.fn(async () => null)}
    />,
  );

  fireEvent.click(screen.getByRole('button', { name: '项目操作' }));
  const categoryItem = screen.getByRole('menuitem', { name: '设置分类' });
  expect(categoryItem.querySelector('.ui-icon')).toHaveAttribute('style', expect.stringContaining('tag.svg'));
  fireEvent.click(categoryItem);
  expect(screen.getByRole('menuitem', { name: '设置分类' })).toBeVisible();
  const picker = screen.getByRole('dialog', { name: '设置分类' });
  expect(picker.parentElement).toHaveClass('project-canvas-menu__popover');
  expect(picker).toHaveClass('project-category-picker');
});

describe('getAnalysisHistory', () => {
  it('includes the displayed analysis, orders newest first, and counts every conversation in the thread', () => {
    const older = conversation({ id: 'older', createdAt: '2026-09-20T10:00:00.000Z' });
    const displayed = conversation({ id: 'latest', createdAt: '2026-09-21T10:00:00.000Z' });
    const middle = conversation({ id: 'middle', createdAt: '2026-09-20T12:00:00.000Z' });
    const unrelated = conversation({ id: 'other-thread', analysisThreadId: 'thread-2', createdAt: '2026-09-22T10:00:00.000Z' });

    const history = getAnalysisHistory([older, middle, unrelated], 'thread-1', displayed);

    expect(history.map((task) => task.id)).toEqual(['latest', 'middle', 'older']);
    expect(history).toHaveLength(3);
  });

  it('does not duplicate the displayed task when it is already in the task list', () => {
    const displayed = conversation({ id: 'latest', createdAt: '2026-09-21T10:00:00.000Z' });

    expect(getAnalysisHistory([displayed], 'thread-1', displayed).map((task) => task.id)).toEqual(['latest']);
  });
});

describe('getLatestConversationTask', () => {
  it('returns the newest persisted conversation task', () => {
    const older = conversation({ id: 'older', createdAt: '2026-09-20T10:00:00.000Z' });
    const latest = conversation({ id: 'latest', createdAt: '2026-09-21T10:00:00.000Z' });
    const generation = { ...latest, id: 'generation', capability: 'design-generation' };

    expect(getLatestConversationTask([older, generation, latest])?.id).toBe('latest');
  });
});

describe('generation design node identity', () => {
  it('maps completed designs back to their generation slot placeholders', () => {
    const task: TaskRecord = {
      id: 'task-generation',
      requestId: 'request-generation',
      state: 'completed',
      cancelRequested: false,
      attempt: 1,
      source: { kind: 'project', id: 'project-1' },
      capability: 'design-generation',
      generationSlots: [
        { id: 'primary', direction: 'primary', state: 'completed', attempt: 1, assetId: 'asset-primary' },
        { id: 'composition', direction: 'composition', state: 'completed', attempt: 1, assetId: 'asset-composition' },
        { id: 'expressive', direction: 'expressive', state: 'completed', attempt: 1, assetId: 'asset-expressive' },
      ],
    };
    const designs: ProjectDesign[] = [
      { id: 'design-expressive', projectId: 'project-1', assetId: 'asset-expressive', sourceTaskId: task.id, width: 1080, height: 1440, title: 'Expressive', createdAt: '2026-10-19T00:00:00.000Z' },
      { id: 'design-primary', projectId: 'project-1', assetId: 'asset-primary', sourceTaskId: task.id, width: 1080, height: 1440, title: 'Primary', createdAt: '2026-10-19T00:01:00.000Z' },
      { id: 'design-composition', projectId: 'project-1', assetId: 'asset-composition', sourceTaskId: task.id, width: 1080, height: 1440, title: 'Composition', createdAt: '2026-10-19T00:02:00.000Z' },
    ];

    expect(generationDesignNodeIds([task], designs)).toEqual({
      'design-expressive': 'task-generation-expressive',
      'design-primary': 'task-generation-primary',
      'design-composition': 'task-generation-composition',
    });
  });
});

describe('getPendingCanvasDesigns', () => {
  it('creates a result-sized placeholder for a running image tool task', () => {
    const source: ProjectDesign = {
      id: 'design-source', projectId: 'project-1', assetId: 'asset-source', sourceTaskId: 'generation-1',
      width: 800, height: 600, title: '商品图', createdAt: '2026-10-10T00:00:00.000Z',
    };
    const task: TaskRecord = {
      id: 'task-upscale', requestId: 'request-upscale', state: 'running', cancelRequested: false, attempt: 1,
      source: { kind: 'project', id: 'project-1' }, capability: 'image-editing', sourceAssetId: 'asset-source',
      tool: 'upscale', toolParams: { scale: 2, detail: 'balanced' },
    };

    expect(getPendingCanvasDesigns([task], [source])).toEqual([{
      id: 'task-upscale', rowKey: 'generation-1', anchorId: 'design-source', width: 1600, height: 1200, status: 'running',
    }]);
  });

  it('removes failed and cancelled image tool placeholders from the canvas layout', () => {
    const source: ProjectDesign = {
      id: 'design-source', projectId: 'project-1', assetId: 'asset-source', sourceTaskId: 'generation-1',
      width: 800, height: 600, title: '商品图', createdAt: '2026-10-10T00:00:00.000Z',
    };
    const task: TaskRecord = {
      id: 'task-expand', requestId: 'request-expand', state: 'failed', cancelRequested: false, attempt: 1,
      source: { kind: 'project', id: 'project-1' }, capability: 'image-editing', sourceAssetId: 'asset-source',
      tool: 'expand', toolParams: { mode: 'original-scene', top: 100, right: 100, bottom: 100, left: 100 }, errorCode: 'RESULT_DIMENSIONS_INVALID',
    };

    expect(getPendingCanvasDesigns([
      task,
      { ...task, id: 'task-cancelled', state: 'cancelled' },
    ], [source])).toEqual([]);
  });

  it('keeps an unknown image tool placeholder visible because the remote result is unresolved', () => {
    const source: ProjectDesign = {
      id: 'design-source', projectId: 'project-1', assetId: 'asset-source', sourceTaskId: 'generation-1',
      width: 800, height: 600, title: '商品图', createdAt: '2026-10-10T00:00:00.000Z',
    };
    const task: TaskRecord = {
      id: 'task-expand', requestId: 'request-expand', state: 'unknown', cancelRequested: false, attempt: 1,
      source: { kind: 'project', id: 'project-1' }, capability: 'image-editing', sourceAssetId: 'asset-source',
      tool: 'expand', toolParams: { mode: 'original-scene', top: 100, right: 100, bottom: 100, left: 100 },
    };

    expect(getPendingCanvasDesigns([task], [source])).toEqual([{
      id: 'task-expand', rowKey: 'generation-1', anchorId: 'design-source', width: 1000, height: 800, status: 'unknown',
    }]);
  });

  it('uses the selected source design id instead of an ambiguous asset match', () => {
    const first: ProjectDesign = {
      id: 'design-first', projectId: 'project-1', assetId: 'asset-shared', sourceTaskId: 'generation-1',
      width: 800, height: 600, title: '第一张', createdAt: '2026-10-10T00:00:00.000Z',
    };
    const selected: ProjectDesign = { ...first, id: 'design-selected', title: '选中图片' };
    const task: TaskRecord = {
      id: 'task-selected', requestId: 'request-selected', state: 'running', cancelRequested: false, attempt: 1,
      source: { kind: 'project', id: 'project-1' }, capability: 'image-editing', sourceAssetId: 'asset-shared', sourceDesignId: 'design-selected',
      tool: 'remove-background', toolParams: { edgeRefinement: 50 },
    };

    expect(getPendingCanvasDesigns([task], [first, selected])).toEqual([{
      id: 'task-selected', rowKey: 'generation-1', anchorId: 'design-selected', width: 800, height: 600, status: 'running',
    }]);
  });

  it('ignores settled image tool tasks and unrelated tasks', () => {
    const source: ProjectDesign = {
      id: 'design-source', projectId: 'project-1', assetId: 'asset-source', sourceTaskId: 'generation-1',
      width: 800, height: 600, title: '商品图', createdAt: '2026-10-10T00:00:00.000Z',
    };
    const base: TaskRecord = {
      id: 'task-edit', requestId: 'request-edit', state: 'completed', cancelRequested: false, attempt: 1,
      source: { kind: 'project', id: 'project-1' }, capability: 'image-editing', sourceAssetId: 'asset-source',
      tool: 'remove-background', toolParams: { edgeRefinement: 50 },
    };

    expect(getPendingCanvasDesigns([
      base,
      { ...base, id: 'conversation', capability: 'conversation', state: 'running' },
    ], [source])).toEqual([]);
  });

  it('removes the placeholder as soon as its persisted result is available', () => {
    const source: ProjectDesign = {
      id: 'design-source', projectId: 'project-1', assetId: 'asset-source', sourceTaskId: 'generation-1',
      width: 800, height: 600, title: '商品图', createdAt: '2026-10-10T00:00:00.000Z',
    };
    const result: ProjectDesign = {
      id: 'design-result', projectId: 'project-1', assetId: 'asset-result', sourceTaskId: 'task-edit',
      width: 800, height: 600, title: '商品图（去除背景）', createdAt: '2026-10-10T00:01:00.000Z',
    };
    const task: TaskRecord = {
      id: 'task-edit', requestId: 'request-edit', state: 'running', cancelRequested: false, attempt: 1,
      source: { kind: 'project', id: 'project-1' }, capability: 'image-editing', sourceAssetId: 'asset-source',
      tool: 'remove-background', toolParams: { edgeRefinement: 50 },
    };

    expect(getPendingCanvasDesigns([task], [source, result])).toEqual([]);
  });

  it('does not duplicate a placeholder when the result asset is persisted before its task linkage is repaired', () => {
    const source: ProjectDesign = {
      id: 'design-source', projectId: 'project-1', assetId: 'asset-source', sourceTaskId: 'generation-1',
      width: 800, height: 600, title: '商品图', createdAt: '2026-10-10T00:00:00.000Z',
    };
    const result: ProjectDesign = {
      id: 'design-result', projectId: 'project-1', assetId: 'asset-result', sourceTaskId: 'legacy-source-task',
      width: 800, height: 600, title: '商品图（去除背景）', createdAt: '2026-10-10T00:01:00.000Z',
    };
    const task: TaskRecord = {
      id: 'task-edit', requestId: 'request-edit', state: 'running', cancelRequested: false, attempt: 1,
      source: { kind: 'project', id: 'project-1' }, capability: 'image-editing', sourceAssetId: 'asset-source',
      tool: 'remove-background', toolParams: { edgeRefinement: 50 }, result: { assetIds: ['asset-result'] },
    };

    expect(getPendingCanvasDesigns([task], [source, result])).toEqual([]);
  });
});

describe('image tool layout references', () => {
  it('anchors a legacy result through the task output asset when sourceTaskId is stale', () => {
    const source: ProjectDesign = {
      id: 'design-source', projectId: 'project-1', assetId: 'asset-source', sourceTaskId: 'generation-1',
      width: 800, height: 600, title: '商品图', createdAt: '2026-10-10T00:00:00.000Z',
    };
    const result: ProjectDesign = {
      id: 'design-result', projectId: 'project-1', assetId: 'asset-result', sourceTaskId: 'legacy-source-task',
      width: 800, height: 600, title: '商品图（去除背景）', createdAt: '2026-10-10T00:01:00.000Z',
    };
    const task: TaskRecord = {
      id: 'task-edit', requestId: 'request-edit', state: 'completed', cancelRequested: false, attempt: 1,
      source: { kind: 'project', id: 'project-1' }, capability: 'image-editing', sourceAssetId: 'asset-source', sourceDesignId: 'design-source',
      tool: 'remove-background', toolParams: { edgeRefinement: 50 }, result: { assetIds: ['asset-result'] },
    };

    expect(imageToolDesignAnchors([task], [source, result])).toEqual({ 'design-result': 'design-source' });
  });
});

describe('ProjectCanvas design references', () => {
  it('shows active generation slots from every analysis thread in the current project', async () => {
    const analysis = { ...conversation({ id: 'analysis-current', createdAt: '2026-10-20T00:00:00.000Z' }), source: { kind: 'project' as const, id: 'project-1' } };
    const generation: TaskRecord = {
      id: 'generation-other-thread', requestId: 'request-generation', state: 'running', cancelRequested: false, attempt: 1,
      source: { kind: 'project', id: 'project-1' }, capability: 'design-generation', analysisThreadId: 'thread-other',
      generationSlots: [{ id: 'primary', direction: 'primary', state: 'running', attempt: 1 }],
    };
    renderProjectCanvasWithTasks([analysis, generation, { ...generation, id: 'generation-other-project', source: { kind: 'project', id: 'project-other' } }]);
    expect(await screen.findByLabelText('正在处理图片 generation-other-thread-primary')).toBeVisible();
    expect(screen.queryByLabelText('正在处理图片 generation-other-project-primary')).not.toBeInTheDocument();
  });

  it('restores the persisted image selection when the canvas refreshes', async () => {
    const design: ProjectDesign = {
      id: 'design-selected', projectId: 'project-1', assetId: 'asset-selected', sourceTaskId: 'task-1',
      width: 800, height: 600, title: '已选图片', createdAt: '2026-10-14T00:00:00.000Z',
    };
    window.designhub = {
      listProjectDesigns: vi.fn(async () => [design]),
      loadProjectCanvasLayout: vi.fn(async () => ({
        viewport: { zoom: 0.8, offsetX: 20, offsetY: 30 },
        nodes: { [design.id]: { x: 120, y: 80 } },
        selectedDesignIds: [design.id],
      })),
      listTasks: vi.fn(async () => []),
    };

    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [design] }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );

    expect(await screen.findByRole('button', { name: '设计稿 已选图片' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('debounces image selection changes into one complete layout save', async () => {
    vi.useFakeTimers();
    const designs: ProjectDesign[] = [
      { id: 'design-1', projectId: 'project-1', assetId: 'asset-1', sourceTaskId: 'task-1', width: 800, height: 600, title: '图片一', createdAt: '2026-10-14T00:00:00.000Z' },
      { id: 'design-2', projectId: 'project-1', assetId: 'asset-2', sourceTaskId: 'task-1', width: 800, height: 600, title: '图片二', createdAt: '2026-10-14T00:01:00.000Z' },
    ];
    const layout = {
      viewport: { zoom: 0.8, offsetX: 20, offsetY: 30 },
      nodes: { 'design-1': { x: 120, y: 80 }, 'design-2': { x: 944, y: 80 } },
      selectedDesignIds: [] as string[],
    };
    const saveProjectCanvasLayout = vi.fn(async ({ layout: savedLayout }: { libraryId: string; projectId: string; layout: ProjectCanvasLayout }) => savedLayout);
    window.designhub = {
      listProjectDesigns: vi.fn(async () => designs),
      loadProjectCanvasLayout: vi.fn(async () => layout),
      saveProjectCanvasLayout,
      listTasks: vi.fn(async () => []),
    };

    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs, canvasLayout: layout }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );
    await act(async () => { await Promise.resolve(); });

    fireEvent.click(screen.getByRole('button', { name: '设计稿 图片一' }));
    act(() => { vi.advanceTimersByTime(100); });
    fireEvent.click(screen.getByRole('button', { name: '设计稿 图片二' }));
    act(() => { vi.advanceTimersByTime(249); });
    expect(saveProjectCanvasLayout).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(saveProjectCanvasLayout).toHaveBeenCalledOnce();
    expect(saveProjectCanvasLayout).toHaveBeenCalledWith({
      libraryId: 'workspace-1',
      projectId: 'project-1',
      layout: { ...layout, selectedDesignIds: ['design-2'] },
    });
  });

  it('flushes a pending image selection when the canvas unmounts', async () => {
    vi.useFakeTimers();
    const design: ProjectDesign = {
      id: 'design-1', projectId: 'project-1', assetId: 'asset-1', sourceTaskId: 'task-1',
      width: 800, height: 600, title: '待保存图片', createdAt: '2026-10-14T00:00:00.000Z',
    };
    const layout: ProjectCanvasLayout = {
      viewport: { zoom: 0.8, offsetX: 20, offsetY: 30 },
      nodes: { 'design-1': { x: 120, y: 80 } },
      selectedDesignIds: [],
    };
    const saveProjectCanvasLayout = vi.fn(async ({ layout: savedLayout }: { libraryId: string; projectId: string; layout: ProjectCanvasLayout }) => savedLayout);
    window.designhub = {
      listProjectDesigns: vi.fn(async () => [design]),
      loadProjectCanvasLayout: vi.fn(async () => layout),
      saveProjectCanvasLayout,
      listTasks: vi.fn(async () => []),
    };
    const view = render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [design], canvasLayout: layout }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );
    await act(async () => { await Promise.resolve(); });

    fireEvent.click(screen.getByRole('button', { name: '设计稿 待保存图片' }));
    view.unmount();

    expect(saveProjectCanvasLayout).toHaveBeenCalledWith({
      libraryId: 'workspace-1',
      projectId: 'project-1',
      layout: { ...layout, selectedDesignIds: ['design-1'] },
    });
  });

  it('does not let a stale refresh overwrite a selection whose save just completed', async () => {
    vi.useFakeTimers();
    const design: ProjectDesign = {
      id: 'design-1', projectId: 'project-1', assetId: 'asset-1', sourceTaskId: 'task-1',
      width: 800, height: 600, title: '竞态图片', createdAt: '2026-10-14T00:00:00.000Z',
    };
    const oldLayout: ProjectCanvasLayout = {
      viewport: { zoom: 0.8, offsetX: 20, offsetY: 30 },
      nodes: { 'design-1': { x: 120, y: 80 } },
      selectedDesignIds: [],
    };
    const staleLayoutRead = deferred<ProjectCanvasLayout | null>();
    const slowTaskRead = deferred<TaskRecord[] | null>();
    const saveResult = deferred<ProjectCanvasLayout | null>();
    window.designhub = {
      listProjectDesigns: vi.fn(async () => [design]),
      loadProjectCanvasLayout: vi.fn(() => staleLayoutRead.promise),
      saveProjectCanvasLayout: vi.fn(() => saveResult.promise),
      listTasks: vi.fn(() => slowTaskRead.promise),
    };
    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [design], canvasLayout: oldLayout }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '设计稿 竞态图片' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    await act(async () => {
      saveResult.resolve({ ...oldLayout, selectedDesignIds: ['design-1'] });
      await Promise.resolve();
    });
    await act(async () => {
      staleLayoutRead.resolve(oldLayout);
      slowTaskRead.resolve([]);
      await Promise.resolve();
    });

    expect(screen.getByRole('button', { name: '设计稿 竞态图片' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('serializes debounced layout saves so an older request cannot finish last', async () => {
    vi.useFakeTimers();
    const designs: ProjectDesign[] = [
      { id: 'design-1', projectId: 'project-1', assetId: 'asset-1', sourceTaskId: 'task-1', width: 800, height: 600, title: '图片一', createdAt: '2026-10-14T00:00:00.000Z' },
      { id: 'design-2', projectId: 'project-1', assetId: 'asset-2', sourceTaskId: 'task-1', width: 800, height: 600, title: '图片二', createdAt: '2026-10-14T00:01:00.000Z' },
    ];
    const layout: ProjectCanvasLayout = {
      viewport: { zoom: 0.8, offsetX: 20, offsetY: 30 },
      nodes: { 'design-1': { x: 120, y: 80 }, 'design-2': { x: 944, y: 80 } },
      selectedDesignIds: [],
    };
    const saves: Array<ReturnType<typeof deferred<ProjectCanvasLayout | null>>> = [];
    const savedInputs: Array<{ libraryId: string; projectId: string; layout: ProjectCanvasLayout }> = [];
    const saveProjectCanvasLayout = vi.fn((input: { libraryId: string; projectId: string; layout: ProjectCanvasLayout }) => {
      savedInputs.push(input);
      const result = deferred<ProjectCanvasLayout | null>();
      saves.push(result);
      return result.promise;
    });
    window.designhub = {
      listProjectDesigns: vi.fn(async () => designs),
      loadProjectCanvasLayout: vi.fn(async () => layout),
      saveProjectCanvasLayout,
      listTasks: vi.fn(async () => []),
    };
    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs, canvasLayout: layout }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );
    await act(async () => { await Promise.resolve(); });

    fireEvent.click(screen.getByRole('button', { name: '设计稿 图片一' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    fireEvent.click(screen.getByRole('button', { name: '设计稿 图片二' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });

    expect(saveProjectCanvasLayout).toHaveBeenCalledOnce();
    await act(async () => {
      saves[0]!.resolve({ ...layout, selectedDesignIds: ['design-1'] });
      await Promise.resolve();
    });
    expect(saveProjectCanvasLayout).toHaveBeenCalledTimes(2);
    expect(savedInputs[1]?.layout.selectedDesignIds).toEqual(['design-2']);
    saves[1]!.resolve({ ...layout, selectedDesignIds: ['design-2'] });
  });

  it('keeps the full debounce window for an edit queued behind an in-flight save', async () => {
    vi.useFakeTimers();
    const designs: ProjectDesign[] = [
      { id: 'design-1', projectId: 'project-1', assetId: 'asset-1', sourceTaskId: 'task-1', width: 800, height: 600, title: '图片一', createdAt: '2026-10-14T00:00:00.000Z' },
      { id: 'design-2', projectId: 'project-1', assetId: 'asset-2', sourceTaskId: 'task-1', width: 800, height: 600, title: '图片二', createdAt: '2026-10-14T00:01:00.000Z' },
    ];
    const layout: ProjectCanvasLayout = {
      viewport: { zoom: 0.8, offsetX: 20, offsetY: 30 },
      nodes: { 'design-1': { x: 120, y: 80 }, 'design-2': { x: 944, y: 80 } },
      selectedDesignIds: [],
    };
    const saves: Array<ReturnType<typeof deferred<ProjectCanvasLayout | null>>> = [];
    const saveProjectCanvasLayout = vi.fn((_input: { libraryId: string; projectId: string; layout: ProjectCanvasLayout }) => {
      void _input;
      const result = deferred<ProjectCanvasLayout | null>();
      saves.push(result);
      return result.promise;
    });
    window.designhub = {
      listProjectDesigns: vi.fn(async () => designs),
      loadProjectCanvasLayout: vi.fn(async () => layout),
      saveProjectCanvasLayout,
      listTasks: vi.fn(async () => []),
    };
    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs, canvasLayout: layout }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );
    await act(async () => { await Promise.resolve(); });

    fireEvent.click(screen.getByRole('button', { name: '设计稿 图片一' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    fireEvent.click(screen.getByRole('button', { name: '设计稿 图片二' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    await act(async () => {
      saves[0]!.resolve({ ...layout, selectedDesignIds: ['design-1'] });
      await Promise.resolve();
    });

    expect(saveProjectCanvasLayout).toHaveBeenCalledOnce();
    await act(async () => { await vi.advanceTimersByTimeAsync(149); });
    expect(saveProjectCanvasLayout).toHaveBeenCalledOnce();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(saveProjectCanvasLayout).toHaveBeenCalledTimes(2);
    saves[1]!.resolve({ ...layout, selectedDesignIds: ['design-2'] });
  });

  it('does not replace a pending local selection when the same project metadata updates', async () => {
    vi.useFakeTimers();
    const design: ProjectDesign = { id: 'design-1', projectId: 'project-1', assetId: 'asset-1', sourceTaskId: 'task-1', width: 800, height: 600, title: '本地选择', createdAt: '2026-10-14T00:00:00.000Z' };
    const layout: ProjectCanvasLayout = { viewport: { zoom: 0.8, offsetX: 20, offsetY: 30 }, nodes: { 'design-1': { x: 120, y: 80 } }, selectedDesignIds: [] };
    window.designhub = {
      listProjectDesigns: vi.fn(async () => [design]),
      loadProjectCanvasLayout: vi.fn(async () => layout),
      saveProjectCanvasLayout: vi.fn(async ({ layout: savedLayout }) => savedLayout),
      listTasks: vi.fn(async () => []),
    };
    const props = {
      locale: 'zh-CN' as const,
      libraryId: 'workspace-1',
      readOnly: false,
      conversationConnected: true,
      designer: null,
      notify: vi.fn(),
      onBack: vi.fn(),
      onConnections: vi.fn(),
      onSubmitConversation: vi.fn(async () => null),
      onSubmitDesignGeneration: vi.fn(async () => null),
    };
    const view = render(
      <ProjectCanvas {...props} project={{ id: 'project-1', libraryId: 'workspace-1', name: '原名称', enName: 'Original', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [design], canvasLayout: layout }} />,
    );
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole('button', { name: '设计稿 本地选择' }));

    view.rerender(<ProjectCanvas {...props} project={{ id: 'project-1', libraryId: 'workspace-1', name: '新名称', enName: 'Renamed', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [design], canvasLayout: { ...layout } }} />);

    expect(screen.getByRole('button', { name: '设计稿 本地选择' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('drains the previous project save before a new project can replace it', async () => {
    vi.useFakeTimers();
    const designsA: ProjectDesign[] = [
      { id: 'design-a1', projectId: 'project-a', assetId: 'asset-a1', sourceTaskId: 'task-a', width: 800, height: 600, title: '项目 A 图片一', createdAt: '2026-10-14T00:00:00.000Z' },
      { id: 'design-a2', projectId: 'project-a', assetId: 'asset-a2', sourceTaskId: 'task-a', width: 800, height: 600, title: '项目 A 图片二', createdAt: '2026-10-14T00:01:00.000Z' },
    ];
    const designB: ProjectDesign = { id: 'design-b', projectId: 'project-b', assetId: 'asset-b', sourceTaskId: 'task-b', width: 800, height: 600, title: '项目 B 图片', createdAt: '2026-10-14T00:00:00.000Z' };
    const layoutA: ProjectCanvasLayout = { viewport: { zoom: 0.8, offsetX: 20, offsetY: 30 }, nodes: { 'design-a1': { x: 120, y: 80 }, 'design-a2': { x: 944, y: 80 } }, selectedDesignIds: [] };
    const layoutB: ProjectCanvasLayout = { viewport: { zoom: 0.9, offsetX: 30, offsetY: 30 }, nodes: { 'design-b': { x: 40, y: 40 } }, selectedDesignIds: [] };
    const saves: Array<ReturnType<typeof deferred<ProjectCanvasLayout | null>>> = [];
    const savedInputs: Array<{ libraryId: string; projectId: string; layout: ProjectCanvasLayout }> = [];
    const saveProjectCanvasLayout = vi.fn((input: { libraryId: string; projectId: string; layout: ProjectCanvasLayout }) => {
      savedInputs.push(input);
      const result = deferred<ProjectCanvasLayout | null>();
      saves.push(result);
      return result.promise;
    });
    window.designhub = {
      listProjectDesigns: vi.fn(async ({ projectId }) => projectId === 'project-a' ? designsA : [designB]),
      loadProjectCanvasLayout: vi.fn(async ({ projectId }) => projectId === 'project-a' ? layoutA : layoutB),
      saveProjectCanvasLayout,
      listTasks: vi.fn(async () => []),
    };
    const props = {
      locale: 'zh-CN' as const,
      libraryId: 'workspace-1',
      readOnly: false,
      conversationConnected: true,
      designer: null,
      notify: vi.fn(),
      onBack: vi.fn(),
      onConnections: vi.fn(),
      onSubmitConversation: vi.fn(async () => null),
      onSubmitDesignGeneration: vi.fn(async () => null),
    };
    const view = render(
      <ProjectCanvas {...props} project={{ id: 'project-a', libraryId: 'workspace-1', name: '项目 A', enName: 'A', description: '', enDescription: '', designers: [], artwork: 'blank', designs: designsA, canvasLayout: layoutA }} />,
    );
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole('button', { name: '设计稿 项目 A 图片一' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    fireEvent.click(screen.getByRole('button', { name: '设计稿 项目 A 图片二' }));

    view.rerender(<ProjectCanvas {...props} project={{ id: 'project-b', libraryId: 'workspace-1', name: '项目 B', enName: 'B', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [designB], canvasLayout: layoutB }} />);
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole('button', { name: '设计稿 项目 B 图片' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(saveProjectCanvasLayout).toHaveBeenCalledOnce();

    await act(async () => {
      saves[0]!.resolve({ ...layoutA, selectedDesignIds: ['design-a1'] });
      await Promise.resolve();
    });

    expect(saveProjectCanvasLayout).toHaveBeenCalledTimes(2);
    expect(savedInputs[1]).toMatchObject({ projectId: 'project-a', layout: { selectedDesignIds: ['design-a2'] } });
    await act(async () => {
      saves[1]!.resolve({ ...layoutA, selectedDesignIds: ['design-a2'] });
      await Promise.resolve();
    });
    expect(saveProjectCanvasLayout).toHaveBeenCalledTimes(3);
    expect(savedInputs[2]).toMatchObject({ projectId: 'project-b', layout: { selectedDesignIds: ['design-b'] } });
    saves[2]!.resolve({ ...layoutB, selectedDesignIds: ['design-b'] });
  });

  it('ignores refresh results from the previously open project', async () => {
    const designA: ProjectDesign = { id: 'design-a', projectId: 'project-a', assetId: 'asset-a', sourceTaskId: 'task-a', width: 800, height: 600, title: '项目 A 图片', createdAt: '2026-10-14T00:00:00.000Z' };
    const designB: ProjectDesign = { id: 'design-b', projectId: 'project-b', assetId: 'asset-b', sourceTaskId: 'task-b', width: 800, height: 600, title: '项目 B 图片', createdAt: '2026-10-14T00:00:00.000Z' };
    const layoutA: ProjectCanvasLayout = { viewport: { zoom: 0.7, offsetX: 10, offsetY: 10 }, nodes: { 'design-a': { x: 20, y: 20 } }, selectedDesignIds: ['design-a'] };
    const layoutB: ProjectCanvasLayout = { viewport: { zoom: 0.9, offsetX: 30, offsetY: 30 }, nodes: { 'design-b': { x: 40, y: 40 } }, selectedDesignIds: ['design-b'] };
    const designsA = deferred<ProjectDesign[] | null>();
    const layoutReadA = deferred<ProjectCanvasLayout | null>();
    const tasksA = deferred<TaskRecord[] | null>();
    let taskReadCount = 0;
    window.designhub = {
      listProjectDesigns: vi.fn(({ projectId }: { projectId: string }) => projectId === 'project-a' ? designsA.promise : Promise.resolve([designB])),
      loadProjectCanvasLayout: vi.fn(({ projectId }: { projectId: string }) => projectId === 'project-a' ? layoutReadA.promise : Promise.resolve(layoutB)),
      listTasks: vi.fn(() => taskReadCount++ === 0 ? tasksA.promise : Promise.resolve([])),
    };
    const props = {
      locale: 'zh-CN' as const,
      libraryId: 'workspace-1',
      readOnly: false,
      conversationConnected: true,
      designer: null,
      notify: vi.fn(),
      onBack: vi.fn(),
      onConnections: vi.fn(),
      onSubmitConversation: vi.fn(async () => null),
      onSubmitDesignGeneration: vi.fn(async () => null),
    };
    const view = render(
      <ProjectCanvas {...props} project={{ id: 'project-a', libraryId: 'workspace-1', name: '项目 A', enName: 'A', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [designA], canvasLayout: layoutA }} />,
    );

    view.rerender(<ProjectCanvas {...props} project={{ id: 'project-b', libraryId: 'workspace-1', name: '项目 B', enName: 'B', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [designB], canvasLayout: layoutB }} />);
    expect(await screen.findByRole('button', { name: '设计稿 项目 B 图片' })).toHaveAttribute('aria-pressed', 'true');

    await act(async () => {
      designsA.resolve([designA]);
      layoutReadA.resolve(layoutA);
      tasksA.resolve([]);
      await Promise.resolve();
    });

    expect(screen.getByRole('button', { name: '设计稿 项目 B 图片' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: '设计稿 项目 A 图片' })).not.toBeInTheDocument();
  });

  it('shows the next project designs before its refresh completes', async () => {
    const designA: ProjectDesign = { id: 'design-a', projectId: 'project-a', assetId: 'asset-a', sourceTaskId: 'task-a', width: 800, height: 600, title: '项目 A 即时图片', createdAt: '2026-10-14T00:00:00.000Z' };
    const designB: ProjectDesign = { id: 'design-b', projectId: 'project-b', assetId: 'asset-b', sourceTaskId: 'task-b', width: 800, height: 600, title: '项目 B 即时图片', createdAt: '2026-10-14T00:00:00.000Z' };
    const layoutA: ProjectCanvasLayout = { viewport: { zoom: 0.8, offsetX: 20, offsetY: 30 }, nodes: { 'design-a': { x: 120, y: 80 } }, selectedDesignIds: [] };
    const layoutB: ProjectCanvasLayout = { viewport: { zoom: 0.9, offsetX: 30, offsetY: 30 }, nodes: { 'design-b': { x: 40, y: 40 } }, selectedDesignIds: [] };
    const designsB = deferred<ProjectDesign[] | null>();
    const layoutReadB = deferred<ProjectCanvasLayout | null>();
    window.designhub = {
      listProjectDesigns: vi.fn(({ projectId }: { projectId: string }) => projectId === 'project-a' ? Promise.resolve([designA]) : designsB.promise),
      loadProjectCanvasLayout: vi.fn(({ projectId }: { projectId: string }) => projectId === 'project-a' ? Promise.resolve(layoutA) : layoutReadB.promise),
      listTasks: vi.fn(async () => []),
    };
    const props = {
      locale: 'zh-CN' as const,
      libraryId: 'workspace-1',
      readOnly: false,
      conversationConnected: true,
      designer: null,
      notify: vi.fn(),
      onBack: vi.fn(),
      onConnections: vi.fn(),
      onSubmitConversation: vi.fn(async () => null),
      onSubmitDesignGeneration: vi.fn(async () => null),
    };
    const view = render(
      <ProjectCanvas {...props} project={{ id: 'project-a', libraryId: 'workspace-1', name: '项目 A', enName: 'A', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [designA], canvasLayout: layoutA }} />,
    );
    await act(async () => { await Promise.resolve(); });

    view.rerender(<ProjectCanvas {...props} project={{ id: 'project-b', libraryId: 'workspace-1', name: '项目 B', enName: 'B', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [designB], canvasLayout: layoutB }} />);

    expect(screen.getByRole('button', { name: '设计稿 项目 B 即时图片' })).toBeVisible();
    expect(screen.queryByRole('button', { name: '设计稿 项目 A 即时图片' })).not.toBeInTheDocument();
  });

  it('imports pasted image files through the project design path and ignores non-images', async () => {
    const persistedDesign: ProjectDesign = {
      id: 'design-pasted', projectId: 'project-1', assetId: 'asset-pasted', sourceTaskId: 'canvas-import-task',
      width: 1080, height: 1440, title: 'pasted.png', createdAt: '2026-10-14T00:00:00.000Z',
    };
    const importAssets = vi.fn(async () => [{ status: 'success' as const, asset: { id: 'asset-pasted', name: 'pasted.png', format: 'PNG' as const, mimeType: 'image/png', contentHash: 'a'.repeat(64), managed: true } }]);
    const addProjectDesigns = vi.fn(async () => [persistedDesign]);
    window.designhub = {
      listProjectDesigns: vi.fn(async () => []),
      loadProjectCanvasLayout: vi.fn(async () => null),
      listTasks: vi.fn(async () => []),
      importAssets,
      addProjectDesigns,
    };
    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [] }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );
    const image = new File(['png'], 'pasted.png', { type: 'image/png' });
    const text = new File(['notes'], 'notes.txt', { type: 'text/plain' });

    fireEvent.paste(window, { clipboardData: { files: [text, image] } });

    await waitFor(() => expect(importAssets).toHaveBeenCalledWith(expect.objectContaining({
      libraryId: 'workspace-1',
      projectId: 'project-1',
      items: [expect.objectContaining({ name: 'pasted.png', mimeType: 'image/png', metadata: { purpose: 'project-design', origin: 'canvas-import' } })],
    })));
    expect(addProjectDesigns).toHaveBeenCalledWith(expect.objectContaining({
      libraryId: 'workspace-1',
      projectId: 'project-1',
      designs: [expect.objectContaining({ assetId: 'asset-pasted', title: 'pasted.png' })],
    }));
    expect(await screen.findByRole('button', { name: '设计稿 pasted.png' })).toBeVisible();
  });

  it('imports dropped image files through the same project design path', async () => {
    const persistedDesign: ProjectDesign = {
      id: 'design-dropped', projectId: 'project-1', assetId: 'asset-dropped', sourceTaskId: 'canvas-import-task',
      width: 1080, height: 1440, title: 'dropped.png', createdAt: '2026-10-14T00:00:00.000Z',
    };
    const importAssets = vi.fn(async () => [{ status: 'success' as const, asset: { id: 'asset-dropped', name: 'dropped.png', format: 'PNG' as const, mimeType: 'image/png', contentHash: 'd'.repeat(64), managed: true } }]);
    const addProjectDesigns = vi.fn(async () => [persistedDesign]);
    window.designhub = {
      listProjectDesigns: vi.fn(async () => []),
      loadProjectCanvasLayout: vi.fn(async () => null),
      listTasks: vi.fn(async () => []),
      importAssets,
      addProjectDesigns,
    };
    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [] }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );
    const image = new File(['png'], 'dropped.png', { type: 'image/png' });

    fireEvent.drop(screen.getByTestId('project-canvas-stage'), { dataTransfer: { files: [image] } });

    await waitFor(() => expect(importAssets).toHaveBeenCalledWith(expect.objectContaining({
      libraryId: 'workspace-1',
      projectId: 'project-1',
      items: [expect.objectContaining({ name: 'dropped.png', mimeType: 'image/png', metadata: { purpose: 'project-design', origin: 'canvas-import' } })],
    })));
    expect(addProjectDesigns).toHaveBeenCalledWith(expect.objectContaining({
      libraryId: 'workspace-1',
      projectId: 'project-1',
      designs: [expect.objectContaining({ assetId: 'asset-dropped', title: 'dropped.png', width: 1080, height: 1440 })],
    }));
    expect(await screen.findByRole('button', { name: '设计稿 dropped.png' })).toBeVisible();
  });

  it('does not import pasted images into a read-only canvas', async () => {
    const importAssets = vi.fn();
    const addProjectDesigns = vi.fn();
    window.designhub = {
      listProjectDesigns: vi.fn(async () => []),
      loadProjectCanvasLayout: vi.fn(async () => null),
      listTasks: vi.fn(async () => []),
      importAssets,
      addProjectDesigns,
    };
    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [] }}
        libraryId="workspace-1"
        readOnly
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );

    fireEvent.paste(window, { clipboardData: { files: [new File(['png'], 'pasted.png', { type: 'image/png' })] } });
    await act(async () => { await Promise.resolve(); });

    expect(importAssets).not.toHaveBeenCalled();
    expect(addProjectDesigns).not.toHaveBeenCalled();
  });

  it('keeps a read-only canvas selection stable across polling refreshes', async () => {
    vi.useFakeTimers();
    const design: ProjectDesign = { id: 'design-1', projectId: 'project-1', assetId: 'asset-1', sourceTaskId: 'task-1', width: 800, height: 600, title: '只读图片', createdAt: '2026-10-14T00:00:00.000Z' };
    const refreshedDesign: ProjectDesign = { id: 'design-2', projectId: 'project-1', assetId: 'asset-2', sourceTaskId: 'task-2', width: 800, height: 600, title: '轮询新增图片', createdAt: '2026-10-14T00:01:00.000Z' };
    const layout: ProjectCanvasLayout = { viewport: { zoom: 0.8, offsetX: 20, offsetY: 30 }, nodes: { 'design-1': { x: 120, y: 80 } }, selectedDesignIds: [] };
    let designReadCount = 0;
    window.designhub = {
      listProjectDesigns: vi.fn(async () => designReadCount++ === 0 ? [design] : [design, refreshedDesign]),
      loadProjectCanvasLayout: vi.fn(async () => layout),
      listTasks: vi.fn(async () => []),
    };
    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '只读项目', enName: 'Read only', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [design], canvasLayout: layout }}
        libraryId="workspace-1"
        readOnly
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );
    await act(async () => { await Promise.resolve(); });

    fireEvent.click(screen.getByRole('button', { name: '设计稿 只读图片' }));
    expect(screen.getByRole('button', { name: '设计稿 只读图片' })).toHaveAttribute('aria-pressed', 'true');
    await act(async () => { await vi.advanceTimersByTimeAsync(1200); });

    expect(screen.getByRole('button', { name: '设计稿 只读图片' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '设计稿 轮询新增图片' })).toBeVisible();
  });

  it('keeps images pasted into the conversation input out of the canvas import path', async () => {
    const importAssets = vi.fn(async () => [{ status: 'success' as const, asset: { id: 'asset-unexpected', name: 'reference.png', format: 'PNG' as const, mimeType: 'image/png', contentHash: 'a'.repeat(64), managed: true } }]);
    const addProjectDesigns = vi.fn(async () => []);
    window.designhub = {
      listProjectDesigns: vi.fn(async () => []),
      loadProjectCanvasLayout: vi.fn(async () => null),
      listTasks: vi.fn(async () => []),
      importAssets,
      addProjectDesigns,
    };
    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [] }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );
    const image = new File([new Uint8Array([1, 2, 3])], 'reference.png', { type: 'image/png' });
    Object.defineProperty(image, 'arrayBuffer', { value: async () => new Uint8Array([1, 2, 3]).buffer });

    fireEvent.paste(screen.getByRole('textbox', { name: '设计需求' }), { clipboardData: { files: [image] } });

    expect(await screen.findByRole('button', { name: '预览 reference.png' })).toBeVisible();
    expect(importAssets).not.toHaveBeenCalled();
    expect(addProjectDesigns).not.toHaveBeenCalled();
  });

  it('keeps images pasted inside a dialog out of the canvas import path', async () => {
    const importAssets = vi.fn();
    const addProjectDesigns = vi.fn();
    window.designhub = {
      listProjectDesigns: vi.fn(async () => []),
      loadProjectCanvasLayout: vi.fn(async () => null),
      listTasks: vi.fn(async () => []),
      importAssets,
      addProjectDesigns,
    };
    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [] }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);

    const defaultAllowed = fireEvent.paste(dialog, { clipboardData: { files: [new File(['png'], 'dialog.png', { type: 'image/png' })] } });
    await act(async () => { await Promise.resolve(); });
    dialog.remove();

    expect(defaultAllowed).toBe(true);
    expect(importAssets).not.toHaveBeenCalled();
    expect(addProjectDesigns).not.toHaveBeenCalled();
  });

  it('does not notify historical image tool failures when the canvas first loads', async () => {
    const notify = vi.fn();
    const historicalFailure: TaskRecord = {
      id: 'task-historical-failure', requestId: 'request-historical-failure', state: 'failed', cancelRequested: false, attempt: 1,
      source: { kind: 'project', id: 'project-1' }, capability: 'image-editing', sourceAssetId: 'asset-source',
      tool: 'expand', toolParams: { mode: 'original-scene', top: 100, right: 100, bottom: 100, left: 100 },
      errorCode: 'RESULT_DIMENSIONS_INVALID',
    };
    const analysis: TaskRecord = {
      ...conversation({ id: 'analysis-loaded', createdAt: '2026-10-14T00:00:00.000Z' }),
      source: { kind: 'project', id: 'project-1' },
      result: { text: '历史任务已加载' },
    };
    window.designhub = {
      listProjectDesigns: vi.fn(async () => []),
      loadProjectCanvasLayout: vi.fn(async () => null),
      listTasks: vi.fn(async () => [historicalFailure, analysis]),
    };

    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [] }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={notify}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );

    expect(await screen.findByText('历史任务已加载')).toBeVisible();
    expect(notify).not.toHaveBeenCalled();
  });

  it('shows an image tool placeholder as soon as the task is queued', async () => {
    const design: ProjectDesign = {
      id: 'design-tool-placeholder', projectId: 'project-1', assetId: 'asset-tool-placeholder', sourceTaskId: 'generation-1',
      width: 800, height: 600, title: '待处理图片', createdAt: '2026-10-10T00:00:00.000Z',
    };
    const queuedTask: TaskRecord = {
      id: 'task-tool-placeholder', requestId: 'request-tool-placeholder', state: 'queued', cancelRequested: false, attempt: 1,
      source: { kind: 'project', id: 'project-1' }, capability: 'image-editing', sourceAssetId: design.assetId,
      tool: 'remove-background', toolParams: { edgeRefinement: 50 },
    };
    let tasks: TaskRecord[] = [];
    const onSubmitImageTask = vi.fn(async () => {
      tasks = [queuedTask];
      return queuedTask;
    });
    window.designhub = {
      listProjectDesigns: vi.fn(async () => [design]),
      loadProjectCanvasLayout: vi.fn(async () => null),
      listTasks: vi.fn(async () => tasks),
    };

    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [design] }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitImageTask={onSubmitImageTask}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '设计稿 待处理图片' }));
    clickImageAction('去除背景');
    fireEvent.click(screen.getByRole('button', { name: '执行' }));

    expect(await screen.findByLabelText('正在处理图片 task-tool-placeholder')).toHaveTextContent('800 × 600');
    expect(screen.queryByRole('dialog', { name: '去除背景' })).not.toBeInTheDocument();
  });

  it('shows eight image tools in the context menu and applies the clicked image', async () => {
    const design: ProjectDesign = {
      id: 'design-tool-target', projectId: 'project-1', assetId: 'asset-tool-target', sourceTaskId: 'generation-1',
      width: 800, height: 600, title: '商品图', createdAt: '2026-10-10T00:00:00.000Z',
    };
    const onSubmitImageTask = vi.fn(async () => undefined);
    window.designhub = {
      listProjectDesigns: vi.fn(async () => [design]),
      loadProjectCanvasLayout: vi.fn(async () => null),
      listTasks: vi.fn(async () => []),
    };

    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [design] }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitImageTask={onSubmitImageTask}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '设计稿 商品图' }));
    expect(screen.queryByRole('toolbar', { name: '图片工具' })).not.toBeInTheDocument();
    openImageMenu();
    const menu = screen.getByRole('menu', { name: '图片操作' });
    const toolButtons = within(menu).getAllByRole('menuitem').slice(6);
    expect(toolButtons).toHaveLength(8);
    expect(toolButtons.map((button) => button.querySelector('.ui-icon')?.getAttribute('style'))).toEqual(imageTools.map((tool) => expect.stringContaining(`image-tool-${tool}.svg`)));
    const exportIcon = within(menu).getByRole('menuitem', { name: '导出图片' }).querySelector('.ui-icon');
    expect(exportIcon?.getAttribute('style')).toContain('canvas-export.svg');
    fireEvent.click(within(menu).getByRole('menuitem', { name: '去除背景' }));
    fireEvent.click(screen.getByRole('button', { name: '执行' }));

    await waitFor(() => expect(onSubmitImageTask).toHaveBeenCalledWith(expect.objectContaining({
      tool: 'remove-background',
      targetLayerId: 'design-tool-target',
      beforeScene: expect.objectContaining({
        layers: [expect.objectContaining({ assetId: 'asset-tool-target' })],
      }),
    })));
  });

  // Each declared toolbar tool must submit its own valid contract and selected source.
  // Regional tools additionally protect against dropping the mask entered in the UI.
  const submissionCases: Record<ImageTool, { label: string; params: ToolParams; prompt?: string; regional?: boolean }> = {
    'remove-background': { label: 'Remove background', params: {} },
    'replace-background': { label: 'Replace background', prompt: 'A sunlit studio', params: { source: 'description', prompt: 'A sunlit studio', lighting: 'match-original' } },
    inpaint: { label: 'Inpaint', prompt: 'A small green plant', params: { prompt: 'A small green plant', strength: 0.5 }, regional: true },
    expand: { label: 'Expand image', params: { mode: 'original-scene', top: 75, right: 75, bottom: 75, left: 75 } },
    'smart-crop': { label: 'Smart crop', params: { width: 800, height: 600, focus: 'subject' } },
    upscale: { label: 'Upscale image', params: { scale: 2, preserveDetails: 'balanced' } },
    resize: { label: 'Resize', params: { width: 800, height: 600, fit: 'contain', format: 'png' } },
    'remove-watermark': { label: 'Remove watermark', params: { rightsConfirmed: 'confirmed', feather: 10 }, regional: true },
  };

  it.each(imageTools)('submits %s from its toolbar UI with the selected design and exact parameters/region', async (tool) => {
    const testCase = submissionCases[tool];
    expect(testCase, `Missing submission case for declared tool: ${tool}`).toBeDefined();
    const otherDesign: ProjectDesign = {
      id: 'design-unselected', projectId: 'project-1', assetId: 'asset-unselected', sourceTaskId: 'generation-1',
      width: 320, height: 240, title: 'Other image', createdAt: '2026-10-10T00:00:00.000Z',
    };
    const selectedDesign: ProjectDesign = {
      id: 'design-matrix-selected', projectId: 'project-1', assetId: 'asset-matrix-selected', sourceTaskId: 'generation-2',
      width: 800, height: 600, title: 'Selected image', createdAt: '2026-10-10T00:01:00.000Z',
    };
    const onSubmitImageTask = vi.fn(async () => undefined);
    window.designhub = {
      listProjectDesigns: vi.fn(async () => [otherDesign, selectedDesign]),
      loadProjectCanvasLayout: vi.fn(async () => null),
      listTasks: vi.fn(async () => []),
    };
    render(
      <ProjectCanvas
        locale="en"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: 'Poster', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [otherDesign, selectedDesign] }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitImageTask={onSubmitImageTask}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '设计稿 Selected image' }));
    clickImageAction(testCase.label);
    const dialog = within(screen.getByRole('dialog', { name: testCase.label }));
    if (testCase.prompt) fireEvent.change(dialog.getByRole('textbox', { name: 'Prompt' }), { target: { value: testCase.prompt } });
    if (testCase.regional) {
      expect(dialog.getByRole('button', { name: 'Apply mask' })).toBeDisabled();
      fireEvent.click(dialog.getByRole('button', { name: 'Select regions' }));
      const mask = dialog.getByRole('form', { name: 'Region selection' });
      const stage = mask.querySelector('.canvas-mask-editor__stage') as HTMLElement;
      Object.defineProperty(stage, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, width: 800, height: 600 }) });
      fireEvent.mouseDown(stage, { clientX: 20, clientY: 30, buttons: 1 });
      fireEvent.mouseUp(stage, { clientX: 140, clientY: 120, buttons: 0 });
      fireEvent.click(dialog.getByRole('button', { name: 'Apply mask' }));
    } else {
      fireEvent.click(dialog.getByRole('button', { name: 'Run' }));
    }

    await waitFor(() => expect(onSubmitImageTask).toHaveBeenCalledExactlyOnceWith({
      tool,
      prompt: expect.any(String),
      params: testCase.params,
      baseRevisionId: null,
      targetLayerId: 'design-matrix-selected',
      ...(testCase.regional ? { region: { x: 20, y: 30, width: 120, height: 90 }, regions: [{ x: 20, y: 30, width: 120, height: 90 }] } : {}),
      beforeScene: expect.objectContaining({
        width: 800,
        height: 600,
        layers: [expect.objectContaining({ id: 'design-matrix-selected', type: 'image', assetId: 'asset-matrix-selected', width: 800, height: 600 })],
      }),
    }));
  });

  it('keeps image tools on the project canvas without opening a document', async () => {
    const design: ProjectDesign = {
      id: 'design-direct-tool', projectId: 'project-1', assetId: 'asset-direct-tool', sourceTaskId: 'generation-1',
      width: 800, height: 600, title: '直接图片', createdAt: '2026-10-10T00:00:00.000Z',
    };
    const onSubmitImageTask = vi.fn(async () => undefined);
    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [design] }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitImageTask={onSubmitImageTask}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '设计稿 直接图片' }));
    clickImageAction('去除背景');
    expect(screen.getByRole('dialog', { name: '去除背景' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '打开主海报' })).not.toBeInTheDocument();
  });

  it('loads existing background assets and imports a selected background image', async () => {
    const design: ProjectDesign = {
      id: 'design-background-source', projectId: 'project-1', assetId: 'asset-source', sourceTaskId: 'generation-1',
      width: 800, height: 600, title: '背景来源测试', createdAt: '2026-10-10T00:00:00.000Z',
    };
    const existingAsset = { id: 'asset-existing-background', name: '已有背景', format: 'PNG' as const, mimeType: 'image/png', contentHash: 'a'.repeat(64), managed: true };
    const importedAsset = { id: 'asset-imported-background', name: '新背景.png', format: 'PNG' as const, mimeType: 'image/png', contentHash: 'b'.repeat(64), managed: true };
    const importAssets = vi.fn(async () => [{ status: 'success' as const, asset: importedAsset }]);
    window.designhub = {
      listProjectDesigns: vi.fn(async () => [design]),
      loadProjectCanvasLayout: vi.fn(async () => null),
      listTasks: vi.fn(async () => []),
      listAssets: vi.fn(async () => [existingAsset]),
      importAssets,
    };
    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [design] }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitImageTask={vi.fn(async () => undefined)}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '设计稿 背景来源测试' }));
    clickImageAction('替换背景');
    const dialog = screen.getByRole('dialog', { name: '替换背景' });
    fireEvent.click(within(dialog).getByRole('combobox', { name: '背景来源' }));
    fireEvent.click(screen.getByRole('option', { name: '素材' }));
    fireEvent.click(within(dialog).getByRole('combobox', { name: '背景素材' }));
    fireEvent.click(await screen.findByRole('option', { name: '已有背景' }));
    expect(within(dialog).getByRole('combobox', { name: '背景素材' })).toHaveAttribute('aria-valuetext', '已有背景');

    const file = new File(['background'], '新背景.png', { type: 'image/png' });
    fireEvent.change(within(dialog).getByLabelText('选择图片'), { target: { files: [file] } });
    await waitFor(() => expect(importAssets).toHaveBeenCalledWith(expect.objectContaining({
      libraryId: 'workspace-1',
      projectId: 'project-1',
      items: [expect.objectContaining({ name: '新背景.png', mimeType: 'image/png' })],
    })));
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: '背景素材' })).toHaveAttribute('aria-valuetext', '新背景.png'));
  });

  it('disables design generation while visual clarification is required', async () => {
    const analysis: TaskRecord = {
      ...conversation({ id: 'analysis-clarification', createdAt: '2026-09-29T10:00:00.000Z' }),
      source: { kind: 'project', id: 'project-1' },
      result: { text: '你希望修改图一还是图二？' },
      visualContextPlan: {
        version: 1,
        items: [
          { assetId: 'asset-a', roles: ['visual-reference'], confidence: 0.4 },
          { assetId: 'asset-b', roles: ['visual-reference'], confidence: 0.4 },
        ],
        clarificationRequired: true,
      },
    };

    renderProjectCanvasWithTasks([analysis]);

    expect(await screen.findByText('你希望修改图一还是图二？')).toBeVisible();
    expect(screen.queryByRole('button', { name: '生成单张' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '生成多张' })).not.toBeInTheDocument();
  });

  it('clears project drafts and ignores a previous project submission after switching projects', async () => {
    const pending = deferred<TaskRecord | null>();
    const submit = vi.fn<SubmitConversation>().mockImplementationOnce(() => pending.promise).mockResolvedValue(null);
    const design: ProjectDesign = { id: 'reference-a', projectId: 'project-1', assetId: 'asset-a', sourceTaskId: 'generation-a', width: 100, height: 100, title: 'A reference', createdAt: '' };
    window.designhub = {
      listProjectDesigns: async ({ projectId }) => projectId === 'project-1' ? [design] : [],
      loadProjectCanvasLayout: async () => null, listTasks: async () => [],
      readAsset: async () => new Uint8Array([1]),
    };
    const props = {
      locale: 'zh-CN' as const, libraryId: 'workspace-1', readOnly: false, conversationConnected: true,
      designer: null, notify: vi.fn(), onBack: vi.fn(), onConnections: vi.fn(),
      onSubmitConversation: submit, onSubmitDesignGeneration: vi.fn(async () => null),
    };
    const project = { id: 'project-1', name: '项目一', enName: 'One', description: '', enDescription: '', designers: [], artwork: 'blank' as const, designs: [design] };
    const view = render(<ProjectCanvas {...props} project={project} />);
    fireEvent.change(screen.getByRole('textbox', { name: '设计需求' }), { target: { value: 'A pending request' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    fireEvent.doubleClick(await screen.findByRole('button', { name: '设计稿 A reference' }));
    await screen.findByRole('button', { name: '预览 A reference' });
    fireEvent.change(screen.getByRole('textbox', { name: '设计需求' }), { target: { value: 'A unsent draft' } });
    view.rerender(<ProjectCanvas {...props} project={{ ...project, id: 'project-2', name: '项目二', designs: [] }} />);
    expect(screen.getByRole('textbox', { name: '设计需求' })).toHaveValue('');
    expect(screen.queryByRole('button', { name: '预览 A reference' })).not.toBeInTheDocument();
    await act(async () => { pending.resolve({ ...conversation({ id: 'stale-a', createdAt: '' }), state: 'running', result: { text: 'A stale response' } }); });
    expect(screen.queryByText('A stale response')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: '设计需求' }), { target: { value: 'B request' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(submit).toHaveBeenLastCalledWith('B request', [], { defaultImageCount: 1 }));
  });

  it('removes the analysis toolbar action and exposes background removal for one selected design', async () => {
    const design: ProjectDesign = {
      id: 'design-1', projectId: 'project-1', assetId: 'asset-1', sourceTaskId: 'generation-1',
      width: 1080, height: 1440, title: '春日海报', createdAt: '2026-09-21T10:00:00.000Z',
    };
    const onSubmitImageTask = vi.fn(async () => undefined);
    window.designhub = {
      listProjectDesigns: vi.fn(async () => [design]),
      loadProjectCanvasLayout: vi.fn(async () => null),
      listTasks: vi.fn(async () => []),
    };

    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [design] }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitImageTask={onSubmitImageTask}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );

    expect(screen.queryByRole('button', { name: '设计分析' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menu', { name: '图片操作' })).toBeNull();
    clickImageAction('去除背景');
    fireEvent.click(screen.getByRole('button', { name: '执行' }));
    await waitFor(() => expect(onSubmitImageTask).toHaveBeenCalledWith(expect.objectContaining({
      tool: 'remove-background',
      targetLayerId: 'design-1',
      beforeScene: expect.objectContaining({ layers: [expect.objectContaining({ assetId: 'asset-1' })] }),
    })));
  });

  it('reports refreshed designs so the project list can update its cover', async () => {
    const design: ProjectDesign = {
      id: 'design-refreshed',
      projectId: 'project-1',
      assetId: 'asset-refreshed',
      sourceTaskId: 'generation-1',
      width: 1080,
      height: 1440,
      title: '最新设计稿',
      createdAt: '2026-09-21T10:00:00.000Z',
    };
    const onDesignsChange = vi.fn();
    window.designhub = {
      listProjectDesigns: vi.fn(async () => [design]),
      loadProjectCanvasLayout: vi.fn(async () => null),
      listTasks: vi.fn(async () => []),
    };
    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [] }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onDesignsChange={onDesignsChange}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );

    await waitFor(() => expect(onDesignsChange).toHaveBeenCalledWith([design]));
  });

  it('adds a design to the conversation only after a double click', async () => {
    const design: ProjectDesign = {
      id: 'design-1',
      projectId: 'project-1',
      assetId: 'asset-1',
      sourceTaskId: 'generation-1',
      sourceConversationTaskId: 'analysis-1',
      width: 1080,
      height: 1440,
      title: '春日海报',
      createdAt: '2026-09-21T10:00:00.000Z',
    };
    const readAsset = vi.fn(async () => new Uint8Array([1, 2, 3]));
    window.designhub = {
      listProjectDesigns: vi.fn(async () => [design]),
      loadProjectCanvasLayout: vi.fn(async () => null),
      listTasks: vi.fn(async () => []),
      readAsset,
    };
    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [design] }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );

    const draft = screen.getByRole('button', { name: '设计稿 春日海报' });
    fireEvent.click(draft);
    await Promise.resolve();
    expect(readAsset).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '预览 春日海报' })).not.toBeInTheDocument();

    fireEvent.doubleClick(draft);
    await waitFor(() => expect(readAsset).toHaveBeenCalledWith({ libraryId: 'workspace-1', projectId: 'project-1', assetId: 'asset-1' }));
    expect(await screen.findByRole('button', { name: '预览 春日海报' })).toBeVisible();
  });

  it('selects a result from the conversation without attaching it', async () => {
    const designs: ProjectDesign[] = [
      { id: 'design-1', projectId: 'project-1', assetId: 'asset-1', sourceTaskId: 'generation-1', sourceConversationTaskId: 'analysis-1', width: 1080, height: 1440, title: '方案一', createdAt: '2026-09-21T10:00:00.000Z' },
      { id: 'design-2', projectId: 'project-1', assetId: 'asset-2', sourceTaskId: 'generation-1', sourceConversationTaskId: 'analysis-1', width: 1080, height: 1440, title: '方案二', createdAt: '2026-09-21T10:01:00.000Z' },
      { id: 'design-3', projectId: 'project-1', assetId: 'asset-3', sourceTaskId: 'generation-2', sourceConversationTaskId: 'analysis-2', width: 1080, height: 1440, title: '其他方案', createdAt: '2026-09-21T11:00:00.000Z' },
    ];
    const tasks = [
      { ...conversation({ id: 'analysis-1', createdAt: '2026-09-21T10:00:00.000Z', requestText: '第一轮分析' }), source: { kind: 'project' as const, id: 'project-1' }, result: { text: '第一轮结果' } },
      { ...conversation({ id: 'analysis-2', createdAt: '2026-09-21T11:00:00.000Z', requestText: '第二轮分析' }), source: { kind: 'project' as const, id: 'project-1' }, result: { text: '第二轮结果' } },
    ];
    const readAsset = vi.fn(async () => new Uint8Array([1]));
    window.designhub = {
      listProjectDesigns: vi.fn(async () => designs),
      loadProjectCanvasLayout: vi.fn(async () => null),
      listTasks: vi.fn(async () => tasks),
      readAsset,
    };
    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '在画布中查看 方案一' }));

    expect(screen.getByRole('button', { name: '设计稿 方案一' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '设计稿 方案二' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '设计稿 其他方案' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('button', { name: '预览 方案一' })).not.toBeInTheDocument();
  });

  it.each([false, true])('exports a design selected from its conversation result with one-time directory=%s', async (chooseDirectory) => {
    const designs: ProjectDesign[] = [
      { id: 'design-1', projectId: 'project-1', assetId: 'asset-1', sourceTaskId: 'generation-1', sourceConversationTaskId: 'analysis-1', width: 1080, height: 1440, title: '方案一', createdAt: '2026-09-21T10:00:00.000Z' },
      { id: 'design-2', projectId: 'project-1', assetId: 'asset-2', sourceTaskId: 'generation-1', sourceConversationTaskId: 'analysis-1', width: 1080, height: 1440, title: '方案二', createdAt: '2026-09-21T10:01:00.000Z' },
    ];
    const analysis = { ...conversation({ id: 'analysis-1', createdAt: '2026-09-21T10:00:00.000Z', requestText: '第一轮分析' }), source: { kind: 'project' as const, id: 'project-1' }, result: { text: '第一轮结果' } };
    const exportProjectDesign = vi.fn(async (input: ExportProjectDesignInput) => ({ path: `/tmp/${input.designId}.png`, sha256: 'a'.repeat(64) }));
    window.designhub = {
      listProjectDesigns: vi.fn(async () => designs),
      loadProjectCanvasLayout: vi.fn(async () => null),
      listTasks: vi.fn(async () => [analysis]),
      exportProjectDesign,
    };
    render(
      <ProjectCanvas
        locale="zh-CN"
        project={{ id: 'project-1', libraryId: 'workspace-1', name: '海报项目', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs }}
        libraryId="workspace-1"
        readOnly={false}
        conversationConnected
        designer={null}
        notify={vi.fn()}
        onBack={vi.fn()}
        onConnections={vi.fn()}
        onSubmitConversation={vi.fn(async () => null)}
        onSubmitDesignGeneration={vi.fn(async () => null)}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '在画布中查看 方案一' }));
    clickImageAction(chooseDirectory ? '导出到…' : '导出图片');

    await waitFor(() => expect(exportProjectDesign).toHaveBeenCalledTimes(1));
    expect(exportProjectDesign.mock.calls.map(([input]) => input.designId)).toEqual(['design-1']);
    expect(exportProjectDesign.mock.calls[0]![0].chooseDirectory).toBe(chooseDirectory || undefined);
    expect(screen.getByRole('status', { name: '导出结果' })).toHaveTextContent('已导出 1 个文件');
    expect(within(screen.getByRole('log', { name: '对话记录' })).getByRole('link', { name: 'PNG 图片' })).toBeVisible();
  });

  it('shows a quiet ready status before the first analysis', async () => {
    renderProjectCanvasWithTasks([]);

    const presence = await screen.findByRole('status', { name: '等待输入' });
    expect(presence).toBeVisible();
    expect(screen.getByTestId('project-canvas-analysis-presence')).toHaveAttribute('data-mode', 'idle');
    expect(screen.getByTestId('project-canvas')).toHaveAttribute('data-analysis-dock-view', 'presence');
    expect(screen.queryByLabelText('分析历史列表')).not.toBeInTheDocument();
  });

  it('keeps earlier turns visible while the active analysis streams in the conversation', async () => {
    const running = { ...conversation({ id: 'analysis-running', createdAt: '2026-09-21T12:00:00.000Z', requestText: '新需求', state: 'running' }), source: { kind: 'project' as const, id: 'project-1' } };
    const submitConversation = vi.fn(async () => running);
    renderProjectCanvasWithTasks([
      { ...conversation({ id: 'analysis-1', createdAt: '2026-09-21T10:00:00.000Z' }), source: { kind: 'project' as const, id: 'project-1' }, result: { text: '第一轮结果' } },
    ], submitConversation);

    await screen.findByText('第一轮结果');
    fireEvent.change(screen.getByLabelText('设计需求'), { target: { value: '新需求' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    expect(submitConversation).toHaveBeenCalledOnce();
    expect(screen.queryByLabelText('分析历史列表')).not.toBeInTheDocument();
    expect(await screen.findByTestId('project-canvas-analysis-presence')).toHaveAttribute('data-mode', 'thinking');
    expect(screen.getByRole('log', { name: '对话记录' })).toBeInTheDocument();
    expect(screen.getByText('第一轮结果')).toBeInTheDocument();
  });

  it.each(['design-generation', 'image-editing', 'local-transform'] as const)('shows the entity working for %s tasks', async (capability) => {
    const analysis = { ...conversation({ id: 'analysis-1', createdAt: '2026-10-19T10:00:00.000Z' }), source: { kind: 'project' as const, id: 'project-1' }, result: { text: '分析结果' } };
    const work = {
      ...conversation({ id: 'work-1', createdAt: '2026-10-19T10:01:00.000Z', state: 'running' }),
      capability,
      source: { kind: 'project' as const, id: 'project-1' },
      analysisThreadId: 'thread-1',
    };

    renderProjectCanvasWithTasks([analysis, work]);

    expect(await screen.findByTestId('project-canvas-analysis-presence')).toHaveAttribute('data-mode', 'working');
    expect(screen.getByTestId('project-canvas-analysis-presence')).not.toHaveClass('project-canvas-analysis-presence--thinking');
  });

  it.each(['completed', 'failed'] as const)('does not replay terminal feedback for an initially %s task', async (state) => {
    const terminal = { ...conversation({ id: 'terminal-1', createdAt: '2026-10-19T10:00:00.000Z', state }), source: { kind: 'project' as const, id: 'project-1' }, result: state === 'completed' ? { text: '已完成' } : undefined };

    renderProjectCanvasWithTasks([terminal]);

    expect(await screen.findByTestId('project-canvas-analysis-presence')).toHaveAttribute('data-mode', 'idle');
  });

  it('plays one success feedback when the observed analysis task completes', async () => {
    vi.useFakeTimers();
    const running = { ...conversation({ id: 'analysis-running', createdAt: '2026-10-19T10:00:00.000Z', state: 'running' }), source: { kind: 'project' as const, id: 'project-1' } };
    let records: TaskRecord[] = [running];

    renderProjectCanvasWithTasks(() => records);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByTestId('project-canvas-analysis-presence')).toHaveAttribute('data-mode', 'thinking');

    records = [{ ...running, state: 'completed', result: { text: '完成的分析结果' } }];
    await act(async () => { await vi.advanceTimersByTimeAsync(1_200); });
    expect(screen.getByTestId('project-canvas-analysis-presence')).toHaveAttribute('data-mode', 'success');

    await act(async () => { await vi.advanceTimersByTimeAsync(1_200); });
    expect(screen.getByTestId('project-canvas-analysis-presence')).toHaveAttribute('data-mode', 'idle');
  });

  it('shows failure feedback for a failed work task and then returns to idle', async () => {
    vi.useFakeTimers();
    const analysis = {
      ...conversation({ id: 'analysis-context', createdAt: '2026-10-19T09:00:00.000Z', state: 'completed' }),
      source: { kind: 'project' as const, id: 'project-1' },
      result: { text: '分析结果' },
    };
    const running = {
      ...conversation({ id: 'work-running', createdAt: '2026-10-19T10:00:00.000Z', state: 'running' }),
      capability: 'design-generation' as const,
      source: { kind: 'project' as const, id: 'project-1' },
      analysisThreadId: 'thread-1',
    };
    let records: TaskRecord[] = [analysis, running];

    renderProjectCanvasWithTasks(() => records);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByTestId('project-canvas-analysis-presence')).toHaveAttribute('data-mode', 'working');

    records = [analysis, { ...running, state: 'failed' }];
    await act(async () => { await vi.advanceTimersByTimeAsync(1_200); });
    expect(screen.getByTestId('project-canvas-analysis-presence')).toHaveAttribute('data-mode', 'failure');

    await act(async () => { await vi.advanceTimersByTimeAsync(1_200); });
    expect(screen.getByTestId('project-canvas-analysis-presence')).toHaveAttribute('data-mode', 'idle');
  });

  it('keeps the streamed result mounted when processing completes and canvas is focused', async () => {
    vi.useFakeTimers();
    const running = { ...conversation({ id: 'analysis-running', createdAt: '2026-10-19T10:00:00.000Z', state: 'running' }), source: { kind: 'project' as const, id: 'project-1' } };
    let records: TaskRecord[] = [running];
    renderProjectCanvasWithTasks(() => records);
    await act(async () => { await Promise.resolve(); });
    const panel = screen.getByRole('log', { name: '对话记录' });
    records = [{ ...running, state: 'completed', result: { text: '完成的分析结果' } }];
    await act(async () => { await vi.advanceTimersByTimeAsync(1_200); });
    expect(screen.getByRole('log', { name: '对话记录' })).toBe(panel);
    expect(screen.getByTestId('project-canvas-analysis-presence')).toHaveAttribute('data-mode', 'success');
    fireEvent.click(screen.getByRole('button', { name: '画布空白' }));
    expect(screen.getByRole('log', { name: '对话记录' })).toBe(panel);
    expect(panel).toBeVisible();
  });

  it('keeps the conversation visible when clicking the canvas background', async () => {
    const analysis = { ...conversation({ id: 'analysis-1', createdAt: '2026-09-21T10:00:00.000Z', requestText: '第一轮分析' }), source: { kind: 'project' as const, id: 'project-1' }, result: { text: '第一轮结果' } };
    renderProjectCanvasWithTasks([analysis]);
    await screen.findByText('第一轮结果');
    fireEvent.click(screen.getByRole('button', { name: '画布空白' }));
    expect(screen.getByRole('log', { name: '对话记录' })).toBeVisible();
    expect(screen.queryByLabelText('分析历史列表')).not.toBeInTheDocument();
  });

});

it('offers image operations for references and removes only the chosen canvas record', async () => {
  const reference: ProjectDesign = { id: 'reference', kind: 'reference', assetId: 'asset', sourceTaskId: 'task', title: 'Reference', width: 400, height: 300, createdAt: '2026-10-21T00:00:00Z' };
  const onCanvasLayoutChange = vi.fn();
  const onDesignsChange = vi.fn();
  const updateProjectMetadata = vi.fn(async ({ patch }) => ({ projectId: 'project', workspaceId: 'workspace', name: 'Test', createdAt: reference.createdAt, updatedAt: reference.createdAt, ...patch }));
  const readAsset = vi.fn();
  window.designhub = { updateProjectMetadata, readAsset };
  render(<ProjectCanvas locale="zh-CN" project={{ id: 'project', name: 'Test', enName: 'Test', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [reference] }} libraryId="workspace" readOnly={false} conversationConnected={false} designer={null} notify={vi.fn()} onBack={vi.fn()} onConnections={vi.fn()} onCanvasLayoutChange={onCanvasLayoutChange} onDesignsChange={onDesignsChange} onSubmitConversation={vi.fn(async () => null)} onSubmitDesignGeneration={vi.fn(async () => null)} />);
  fireEvent.click(screen.getByRole('button', { name: '设计稿 Reference' }));
  expect(onCanvasLayoutChange).toHaveBeenLastCalledWith(expect.objectContaining({ selectedDesignIds: ['reference'] }));
  openImageMenu();
  expect(screen.getByRole('menuitem', { name: '导出图片' })).toBeEnabled();
  expect(screen.getByRole('menuitem', { name: '去除背景' })).toBeEnabled();
  fireEvent.keyDown(screen.getByRole('menu', { name: '图片操作' }), { key: 'Escape' });
  expect(readAsset).not.toHaveBeenCalled();
  clickImageAction('移除参考图层');
  await waitFor(() => expect(screen.queryByRole('button', { name: '设计稿 Reference' })).not.toBeInTheDocument());
  expect(updateProjectMetadata).toHaveBeenCalledWith(expect.objectContaining({ patch: expect.objectContaining({ designs: [], canvasLayout: expect.objectContaining({ selectedDesignIds: [], nodes: {} }) }) }));
  expect(onDesignsChange).toHaveBeenCalledWith([]);
});


describe('canvas automatic watermark removal', () => {
  const source: ProjectDesign = { id: 'watermark-source', projectId: 'project-1', assetId: 'watermark-asset', sourceTaskId: 'generation-1', width: 800, height: 600, title: 'Watermarked image', createdAt: '2026-10-26T00:00:00.000Z' };
  const mount = (onDetectWatermarks: NonNullable<Parameters<typeof ProjectCanvas>[0]['onDetectWatermarks']>, onSubmitImageTask = vi.fn<NonNullable<Parameters<typeof ProjectCanvas>[0]['onSubmitImageTask']>>(async () => ({ id: 'watermark-task', requestId: 'watermark-request', state: 'running', capability: 'image-editing', tool: 'remove-watermark', source: { kind: 'project', id: 'project-1' }, sourceAssetId: source.assetId, sourceDesignId: source.id, cancelRequested: false, attempt: 1 } as TaskRecord))) => {
    let submittedTask: TaskRecord | null = null;
    window.designhub = { listProjectDesigns: vi.fn(async () => [source]), loadProjectCanvasLayout: vi.fn(async () => null), listTasks: vi.fn(async () => submittedTask ? [submittedTask] : []), readAsset: vi.fn(async () => new Uint8Array([1, 2])), listAssets: vi.fn(async () => []) };
    const view = render(<ProjectCanvas locale="en" project={{ id: 'project-1', libraryId: 'workspace-1', name: 'Poster', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [source] }} libraryId="workspace-1" readOnly={false} conversationConnected designer={null} notify={vi.fn()} onBack={vi.fn()} onConnections={vi.fn()} onDetectWatermarks={onDetectWatermarks} onSubmitImageTask={async (input) => { submittedTask = await onSubmitImageTask(input) ?? null; return submittedTask; }} onSubmitConversation={vi.fn(async () => null)} onSubmitDesignGeneration={vi.fn(async () => null)} />);
    fireEvent.click(screen.getByRole('button', { name: '设计稿 Watermarked image' }));
    clickImageAction(/^Remove watermark$/);
    return { submit: onSubmitImageTask, ...view };
  };

  it('stops detection through its request ID and never submits removal from late regions', async () => {
    const detection = deferred<Array<{ x: number; y: number; width: number; height: number }>>();
    let requestId: string | undefined;
    const { submit } = mount(async (input) => { requestId = input.requestId; return detection.promise; });
    const cancellation = deferred<boolean>();
    const cancelTask = vi.fn(() => cancellation.promise);
    window.designhub!.cancelTask = cancelTask;
    fireEvent.click(await screen.findByRole('button', { name: 'Stop detection' }));
    await waitFor(() => expect(cancelTask).toHaveBeenCalledWith('workspace-1', expect.stringMatching(/^watermark-detection-/u)));
    expect(screen.getByRole('button', { name: 'Stopping…' })).toBeDisabled();
    await act(async () => detection.resolve([{ x: .1, y: .2, width: .3, height: .1 }]));
    expect(submit).not.toHaveBeenCalled();
    expect(requestId).toMatch(/^watermark-detection-/u);
    await act(async () => cancellation.resolve(true));
    expect(screen.queryByRole('dialog', { name: 'Remove watermark' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stopping…' })).not.toBeInTheDocument();
  });

  it('detects and submits directly to the canvas without a preview dialog or reading result assets', async () => {
    const detection = deferred<Array<{ x: number; y: number; width: number; height: number }>>();
    const { submit } = mount(() => detection.promise);
    const placeholder = screen.getByLabelText(/正在处理图片/).getAttribute('aria-label');
    expect(screen.queryByRole('dialog', { name: 'Remove watermark' })).not.toBeInTheDocument();
    expect(await screen.findByLabelText(/Detecting watermarks/)).toBeInTheDocument();
    expect(screen.getByTestId('project-canvas-analysis-presence')).toHaveAttribute('data-mode', 'working');
    await act(async () => detection.resolve([{ x: 0.1, y: 0.2, width: 0.3, height: 0.1 }]));
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ tool: 'remove-watermark', targetLayerId: source.id, region: { x: 80, y: 120, width: 240, height: 60 }, regions: [{ x: 80, y: 120, width: 240, height: 60 }] })));
    expect(submit.mock.calls[0]?.[0]).not.toHaveProperty('commitToCanvas');
    expect(screen.getAllByLabelText(/正在处理图片/)).toHaveLength(1);
    expect(screen.getByLabelText(/正在处理图片/)).toHaveAttribute('aria-label', placeholder);
    expect(screen.queryByRole('dialog', { name: 'Remove watermark' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View source image Watermarked image on canvas' })).toBeVisible();
    expect(window.designhub?.readAsset).toHaveBeenCalledWith({ libraryId: 'workspace-1', projectId: 'project-1', assetId: source.assetId });
    expect(window.designhub?.readAsset).toHaveBeenCalledTimes(1);
  });

  it('keeps one placeholder when polling sees the edit before submission returns', async () => {
    const submission = deferred<TaskRecord>();
    const { submit } = mount(async () => [{ x: 0.1, y: 0.2, width: 0.3, height: 0.1 }], vi.fn(() => submission.promise));
    const placeholder = screen.getByLabelText(/正在处理图片/).getAttribute('aria-label');
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    const running = { id: 'watermark-early', requestId: 'early-request', state: 'running' as const, capability: 'image-editing' as const, tool: 'remove-watermark' as const, source: { kind: 'project' as const, id: 'project-1' }, sourceAssetId: source.assetId, sourceDesignId: source.id, cancelRequested: false, attempt: 1 };
    vi.mocked(window.designhub!.listTasks!).mockResolvedValue([running]);
    await waitFor(() => expect(window.designhub!.listTasks).toHaveBeenCalledTimes(2), { timeout: 2500 });
    expect(screen.getAllByLabelText(/正在处理图片/)).toHaveLength(1);
    expect(screen.getByLabelText(/正在处理图片/)).toHaveAttribute('aria-label', placeholder);
    await act(async () => submission.resolve(running));
    expect(screen.getAllByLabelText(/正在处理图片/)).toHaveLength(1);
  });

  it('opens manual fallback on detection failure and only reveals the source after selecting regions', async () => {
    mount(async () => { throw new Error('WATERMARK_DETECTION_INVALID_RESPONSE'); });
    const dialog = await screen.findByRole('dialog', { name: 'Remove watermark' });
    expect(within(dialog).getByRole('status')).toHaveTextContent('WATERMARK_DETECTION_INVALID_RESPONSE');
    expect(dialog.querySelector('img')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Select regions' }));
    expect(await within(dialog).findByRole('img', { name: 'Source image for region selection' })).toBeInTheDocument();
  });

  it('opens manual fallback if the submitted task fails instead of reporting a preview error', async () => {
    const failed: TaskRecord = { id: 'failed-watermark-task', requestId: 'failed-request', state: 'failed', capability: 'image-editing', tool: 'remove-watermark', errorCode: 'MASK_ASSET_MISSING', cancelRequested: false, attempt: 1 };
    mount(async () => [{ x: 0.1, y: 0.2, width: 0.3, height: 0.1 }], vi.fn(async () => failed));
    const dialog = await screen.findByRole('dialog', { name: 'Remove watermark' });
    expect(within(dialog).getByRole('status')).toHaveTextContent('MASK_ASSET_MISSING');
    expect(dialog.querySelector('img')).not.toBeInTheDocument();
  });

  it('opens an empty manual selector when detection finds no watermark', async () => {
    const { submit } = mount(async () => []);
    const dialog = await screen.findByRole('dialog', { name: 'Remove watermark' });
    expect(within(dialog).getByRole('status')).toHaveTextContent('WATERMARK_NOT_DETECTED');
    expect(dialog.querySelector('img')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Apply mask' })).toBeDisabled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('opens manual fallback when a queued task fails during refresh', async () => {
    const failure = deferred<TaskRecord[]>();
    const { submit } = mount(async () => [{ x: 0.1, y: 0.2, width: 0.3, height: 0.1 }]);
    vi.mocked(window.designhub!.listTasks!).mockImplementation(() => failure.promise);
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    expect(screen.queryByRole('dialog', { name: 'Remove watermark' })).not.toBeInTheDocument();
    await act(async () => failure.resolve([{ id: 'watermark-task', requestId: 'watermark-request', state: 'failed', capability: 'image-editing', tool: 'remove-watermark', source: { kind: 'project', id: 'project-1' }, errorCode: 'PROVIDER_UNAVAILABLE', cancelRequested: false, attempt: 1 }]));
    const dialog = await screen.findByRole('dialog', { name: 'Remove watermark' });
    expect(within(dialog).getByRole('status')).toHaveTextContent('PROVIDER_UNAVAILABLE');
    expect(dialog.querySelector('img')).not.toBeInTheDocument();
  });

  it('does not submit a late detection result after the canvas unmounts', async () => {
    const detection = deferred<Array<{ x: number; y: number; width: number; height: number }>>();
    const { submit, unmount } = mount(() => detection.promise);
    unmount();
    await act(async () => detection.resolve([{ x: 0.1, y: 0.2, width: 0.3, height: 0.1 }]));
    expect(submit).not.toHaveBeenCalled();
  });

  it('ignores detection results after the source image is deselected', async () => {
    const detection = deferred<Array<{ x: number; y: number; width: number; height: number }>>();
    const { submit } = mount(() => detection.promise);
    fireEvent.click(screen.getByRole('button', { name: '取消图片选择' }));
    await act(async () => detection.resolve([{ x: 0.1, y: 0.2, width: 0.3, height: 0.1 }]));
    expect(submit).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Remove watermark' })).not.toBeInTheDocument();
  });
});

it('keeps conversation and canvas in independent panels and preserves the composer when canvas is focused', async () => {
  renderProjectCanvasWithTasks([]);
  const chat = await screen.findByRole('region', { name: '项目对话' });
  const canvas = screen.getByRole('region', { name: '图片画布' });
  expect(within(chat).getByRole('textbox', { name: '设计需求' })).toBeVisible();
  fireEvent.change(within(chat).getByRole('textbox', { name: '设计需求' }), { target: { value: '保留产品，换成夏日背景' } });
  fireEvent.click(within(canvas).getByTestId('project-canvas-stage'));
  expect(within(chat).getByRole('textbox', { name: '设计需求' })).toHaveValue('保留产品，换成夏日背景');
  fireEvent.click(screen.getByRole('button', { name: '仅画布' }));
  expect(chat).not.toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '对话与画布' }));
  expect(chat).toBeVisible();
  expect(within(chat).getByRole('textbox', { name: '设计需求' })).toHaveValue('保留产品，换成夏日背景');
});


it('opens image tools by right-click and applies the clicked image even when another image was selected', async () => {
  const first: ProjectDesign = { id: 'first', assetId: 'asset-first', sourceTaskId: 'task-first', title: 'First', width: 800, height: 600, createdAt: '' };
  const second = { ...first, id: 'second', assetId: 'asset-second', title: 'Second' };
  const submit = vi.fn(async () => null);
  render(<ProjectCanvas locale="zh-CN" project={{ id: 'p', name: 'Test', enName: 'Test', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [first, second] }} libraryId="library" readOnly={false} conversationConnected designer={null} notify={vi.fn()} onBack={vi.fn()} onConnections={vi.fn()} onSubmitImageTask={submit} onSubmitConversation={vi.fn(async () => null)} />);
  fireEvent.click(screen.getByRole('button', { name: '设计稿 First' }));
  expect(screen.queryByRole('toolbar', { name: '图片工具' })).toBeNull();
  fireEvent.contextMenu(screen.getByRole('button', { name: '设计稿 Second' }), { clientX: 500, clientY: 300 });
  const menu = screen.getByRole('menu', { name: '图片操作' });
  expect(within(menu).getAllByRole('menuitem')).toHaveLength(14);
  fireEvent.click(within(menu).getByRole('menuitem', { name: '去除背景' }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ tool: 'remove-background', targetLayerId: 'second', beforeScene: expect.objectContaining({ layers: [expect.objectContaining({ assetId: 'asset-second' })] }) })));
  expect(screen.queryByRole('menu', { name: '图片操作' })).toBeNull();
});

it('keeps export available but disables editing and reference removal in a read-only project', () => {
  const reference: ProjectDesign = { id: 'ref', kind: 'reference', assetId: 'asset', sourceTaskId: 'task', title: 'Reference readonly', width: 400, height: 300, createdAt: '' };
  render(<ProjectCanvas locale="zh-CN" project={{ id: 'p', name: 'Test', enName: 'Test', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [reference] }} libraryId="library" readOnly conversationConnected designer={null} notify={vi.fn()} onBack={vi.fn()} onConnections={vi.fn()} onSubmitConversation={vi.fn(async () => null)} />);
  fireEvent.contextMenu(screen.getByRole('button', { name: '设计稿 Reference readonly' }));
  expect(screen.getByRole('menuitem', { name: '导出图片' })).toBeEnabled();
  expect(screen.getByRole('menuitem', { name: '去除背景' })).toBeDisabled();
  expect(screen.getByRole('menuitem', { name: '添加到对话' })).toBeDisabled();
  expect(screen.getByRole('menuitem', { name: '移除参考图层' })).toBeDisabled();
});

it.each([['Approve', 'approve'], ['Decline', 'reject']] as const)('handles %s from the composer with explicit image budget limits', async (label, action) => {
  const createdAt = '2026-12-05T00:00:00Z';
  const run: AgentRun = {
    version: 1, id: 'run', libraryId: 'workspace-1', projectId: 'project-1', goal: 'Make a blue poster',
    state: 'waiting-approval', planningComplete: false, revision: 0, createdAt, updatedAt: createdAt,
    messages: [{ id: 'm', role: 'user', text: 'Make a blue poster', createdAt }],
    steps: [], artifacts: [], acceptance: { status: 'unverified', checks: [] },
    approvals: [{ id: 'approval', kind: 'budget', stepId: 'planner', fingerprint: 'f', reason: 'AGENT_BUDGET_EXCEEDED', requestedLimits: { imageCalls: 9 }, state: 'pending', createdAt }],
    budget: {
      limits: { ...defaultAgentBudgetLimits },
      used: { toolExecutions: 0, imageCalls: 8, reasoningCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 },
      actualCost: null, estimatedCost: null,
    },
  };
  const resolved: AgentRun = { ...run, revision: 1, state: action === 'approve' ? 'running' : 'paused', approvals: [] };
  const controlAgentRun = vi.fn(async () => resolved);
  window.designhub = {
    sendAgentMessage: vi.fn(async () => run), controlAgentRun,
    listAgentRuns: vi.fn(async () => [resolved]).mockResolvedValueOnce([run]),
    listProjectDesigns: async () => [], listTasks: async () => [],
  };
  render(<ProjectCanvas locale="en" libraryId={run.libraryId} project={{ id: run.projectId, name: 'Poster', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [] }} readOnly={false} conversationConnected designer={null} notify={vi.fn()} onBack={vi.fn()} onConnections={vi.fn()} onSubmitConversation={vi.fn()} />);
  const tray = await screen.findByRole('region', { name: 'Actions awaiting approval' });
  expect(within(tray).getByText('Image requests · 8 → 9')).toBeVisible();
  expect(controlAgentRun).not.toHaveBeenCalled();
  fireEvent.click(within(tray).getByRole('button', { name: label }));
  await waitFor(() => expect(tray).not.toBeInTheDocument());
  expect(controlAgentRun).toHaveBeenCalledExactlyOnceWith({ libraryId: run.libraryId, projectId: run.projectId, runId: run.id, action, approvalId: 'approval' });
});

it('uses the existing composer for durable design messages without a separate task panel', async () => {
  const old = window.designhub;
  const run: AgentRun = { version: 1, id: 'run', libraryId: 'workspace-1', projectId: 'project-1', goal: 'Make a blue poster', state: 'running', planningComplete: false, revision: 0, messages: [{ id: 'm', role: 'user', text: 'Make a blue poster', createdAt: '2026-12-05T00:00:00Z' }], steps: [], artifacts: [], approvals: [], acceptance: { status: 'unverified', checks: [] }, budget: { limits: { ...defaultAgentBudgetLimits }, used: { toolExecutions: 0, imageCalls: 0, reasoningCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null }, createdAt: '2026-12-05T00:00:00Z', updatedAt: '2026-12-05T00:00:00Z' };
  const sendAgentMessage = vi.fn(async () => run);
  const legacy = vi.fn(async () => null);
  window.designhub = { sendAgentMessage, listAgentRuns: vi.fn(async () => []), listProjectDesigns: async () => [], listTasks: async () => [] };
  try {
    render(<ProjectCanvas locale="en" libraryId="workspace-1" project={{ id: 'project-1', name: 'Poster', enName: 'Poster', description: '', enDescription: '', designers: [], artwork: 'blank', designs: [] }} readOnly={false} conversationConnected designer={null} notify={vi.fn()} onBack={vi.fn()} onConnections={vi.fn()} onSubmitConversation={legacy} />);
    const composer = screen.getByRole('textbox', { name: 'Design request' });
    fireEvent.change(composer, { target: { value: 'Make a blue poster' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(sendAgentMessage).toHaveBeenCalledWith(expect.objectContaining({ libraryId: 'workspace-1', projectId: 'project-1', message: 'Make a blue poster' })));
    expect(legacy).not.toHaveBeenCalled();
    expect(screen.queryByText('Design Agent', { exact: true })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Task goal' })).toBeNull();
    await screen.findByText('Make a blue poster', { exact: true });
    fireEvent.change(composer, { target: { value: 'Keep the title' } });
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(sendAgentMessage).toHaveBeenCalledWith(expect.objectContaining({ runId: 'run', message: 'Keep the title' })));
  } finally { window.designhub = old; }
});
