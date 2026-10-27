import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConversationImageAttachment } from '../../features/agent/task-service';
import type { ProjectDesign, ProjectCanvasLayout } from '../../features/projects/metadata';
import { resolveGenerationRatioSize, type ProjectGenerationRatio } from '../../features/projects/size';
import { createDesignGenerationSlots, type TaskRecord } from '../../features/tasks/state';
import { createScene, type DesignScene } from '../../features/canvas/scene';
import type { Region } from '../../features/canvas/selection';
import { defaultToolParams, getToolDefinition, imageTools, validateToolParams, type ImageTool, type ToolParams } from '../../features/image-tools/target';
import { ToolInspector, ToolInspectorActions } from '../../features/image-tools/ToolInspector';
import type { NormalizedWatermarkRegion } from '../../features/image-tools/watermark-detection';
import { getDesktopApi } from '../../platform/runtime';
import type { Locale } from '../i18n';
import type { PersonaProfile } from './personas';
import type { Project } from './types';
import { ConversationDock, type ConversationDockAttachment } from './ConversationDock';
import { AnalysisPanel, type AnalysisPanelRequest } from './AnalysisPanel';
import { layoutProjectDesigns, ProjectCanvasStage } from './ProjectCanvasStage';
import { Icon, IconButton, t } from './ui';
import { Tooltip } from './Tooltip';
import './workbench.css';
import './project-canvas.css';
import { readImageFile } from '../../features/assets/image-input';
import type { ManagedAsset } from '../../features/assets/import-assets';
import { itemErrorMessage } from '../../features/image-tools/image-tools-copy';
import { NeuralPresence, type PresenceMode } from '../previews/AgentConstellationPreview';
import { getForegroundPresenceTask, getObservedTerminalOutcome } from './neural-presence-state';

type ProjectCanvasProps = {
  locale: Locale;
  project: Project;
  libraryId?: string;
  readOnly: boolean;
  conversationConnected: boolean;
  designer: PersonaProfile | null;
  designerOptions?: PersonaProfile[];
  onDesignerChange?: (designerId: string) => void;
  focusDesignId?: string;
  onCanvasLayoutChange?: (layout: ProjectCanvasLayout) => void;
  onDesignsChange?: (designs: ProjectDesign[]) => void;
  onGenerationRatioChange?: (ratio: ProjectGenerationRatio) => void;
  notify: (message: string) => void;
  onBack: () => void;
  onRename?: () => void;
  onDuplicate?: () => void;
  categories?: string[];
  onSetCategory?: (category: string | null) => void;
  onConnections: () => void;
  onSubmitImageTask?: (input: { tool: ImageTool; prompt: string; params: ToolParams; baseRevisionId: string | null; targetLayerId: string; region?: Region; regions?: Region[]; commitToCanvas?: boolean; beforeScene: DesignScene }) => TaskRecord | null | void | Promise<TaskRecord | null | void>;
  onDetectWatermarks?: (input: { sourceAssetId: string }) => Promise<NormalizedWatermarkRegion[]>;
  onSubmitConversation: (message: string, attachments: ConversationImageAttachment[], context?: { analysisThreadId?: string; conversationParentTaskId?: string; referencedAssetIds?: string[] }) => Promise<TaskRecord | null>;
  onSubmitDesignGeneration: (conversationTaskId: string, generationRatio: ProjectGenerationRatio, count: 1 | 3) => Promise<TaskRecord | null>;
};

const imageToolCopy: Record<ImageTool, { zh: string; en: string; icon: string; prompt: string }> = {
  'remove-background': { zh: '去除背景', en: 'Remove background', icon: 'image-tool-remove-background', prompt: 'Remove the background and preserve the subject with clean edges' },
  'replace-background': { zh: '替换背景', en: 'Replace background', icon: 'image-tool-replace-background', prompt: 'Replace the background while preserving the original subject' },
  inpaint: { zh: '局部重绘', en: 'Inpaint', icon: 'image-tool-inpaint', prompt: 'Inpaint the selected region according to the requested direction' },
  expand: { zh: '扩展图片', en: 'Expand image', icon: 'image-tool-expand', prompt: 'Expand the image edges while preserving the primary composition' },
  'smart-crop': { zh: '智能裁切', en: 'Smart crop', icon: 'image-tool-smart-crop', prompt: 'Smart crop while preserving the primary subject' },
  upscale: { zh: '放大图像', en: 'Upscale image', icon: 'image-tool-upscale', prompt: 'Upscale the image while preserving important details' },
  resize: { zh: '调整尺寸', en: 'Resize', icon: 'image-tool-resize', prompt: 'Resize the image' },
  'remove-watermark': { zh: '移除水印', en: 'Remove watermark', icon: 'image-tool-remove-watermark', prompt: 'Remove a watermark only from an explicitly selected region' },
};

const canvasToolbarIconSize = 20;
const canvasLayoutSaveDelayMs = 250;

type GenerationSubmission = {
  id: string;
  conversationTaskId: string;
  knownTaskIds: Set<string>;
  slots: ReturnType<typeof createDesignGenerationSlots>;
  size: { width: number; height: number };
  taskId?: string;
};

type PendingCanvasLayoutSave = {
  libraryId: string;
  projectId: string;
  layout: ProjectCanvasLayout;
};

type QueuedCanvasLayoutSave = {
  input: PendingCanvasLayoutSave;
  ready: boolean;
};

const canvasLayoutSaveKey = (libraryId: string, projectId: string): string => `${libraryId}\0${projectId}`;

const isLayoutSaveForProject = (
  save: PendingCanvasLayoutSave | null,
  libraryId: string,
  projectId: string,
): boolean => save?.libraryId === libraryId && save.projectId === projectId;

const imageToolResultSize = (task: TaskRecord, source: ProjectDesign): { width: number; height: number } => {
  const params = task.toolParams ?? {};
  if (task.tool === 'resize' || task.tool === 'smart-crop') {
    return { width: Number(params.width), height: Number(params.height) };
  }
  if (task.tool === 'expand') {
    return {
      width: source.width + Number(params.left) + Number(params.right),
      height: source.height + Number(params.top) + Number(params.bottom),
    };
  }
  if (task.tool === 'upscale') {
    const scale = Number(params.scale);
    return { width: source.width * scale, height: source.height * scale };
  }
  return { width: source.width, height: source.height };
};

export const getPendingCanvasDesigns = (tasks: readonly TaskRecord[], designs: readonly ProjectDesign[]) => tasks.flatMap((task) => {
  if ((task.capability !== 'image-editing' && task.capability !== 'local-transform')
    || !['queued', 'running', 'unknown'].includes(task.state)
    || !task.tool
    || !task.sourceAssetId
    || designs.some((design) => design.sourceTaskId === task.id
      || (task.result?.assetIds ?? []).includes(design.assetId)
      || task.result?.toolCandidate?.resultAssetId === design.assetId)) return [];
  const source = (task.sourceDesignId ? designs.find((design) => design.id === task.sourceDesignId) : undefined)
    ?? designs.find((design) => design.assetId === task.sourceAssetId);
  if (!source) return [];
  const size = imageToolResultSize(task, source);
  if (!Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width <= 0 || size.height <= 0) return [];
  return [{ id: task.id, rowKey: source.sourceTaskId, anchorId: source.id, width: size.width, height: size.height, status: task.state, ...(task.errorCode ? { errorCode: task.errorCode } : {}) }];
});

const isImageToolTask = (task: TaskRecord): boolean => task.capability === 'image-editing' || task.capability === 'local-transform';

const taskProducesDesign = (task: TaskRecord, design: ProjectDesign): boolean => (
  isImageToolTask(task)
  && (task.id === design.sourceTaskId
    || (task.result?.assetIds ?? []).includes(design.assetId)
    || task.result?.toolCandidate?.resultAssetId === design.assetId)
);

const imageToolTaskForDesign = (tasks: readonly TaskRecord[], design: ProjectDesign): TaskRecord | undefined => tasks.find((task) => taskProducesDesign(task, design));

export const imageToolDesignRowKeys = (tasks: readonly TaskRecord[], designs: readonly ProjectDesign[]): Record<string, string> => {
  const byAsset = new Map(designs.map((design) => [design.assetId, design]));
  const rowKeys: Record<string, string> = {};
  designs.forEach((design) => {
    const task = imageToolTaskForDesign(tasks, design);
    if (!task?.sourceAssetId) return;
    const source = (task.sourceDesignId ? designs.find((candidate) => candidate.id === task.sourceDesignId) : undefined)
      ?? byAsset.get(task.sourceAssetId);
    if (source) rowKeys[design.id] = source.sourceTaskId;
  });
  return rowKeys;
};

export const imageToolDesignAnchors = (tasks: readonly TaskRecord[], designs: readonly ProjectDesign[]): Record<string, string> => {
  const byAsset = new Map(designs.map((design) => [design.assetId, design]));
  const anchors: Record<string, string> = {};
  designs.forEach((design) => {
    const task = imageToolTaskForDesign(tasks, design);
    const source = task?.sourceDesignId
      ? designs.find((candidate) => candidate.id === task.sourceDesignId)
      : task?.sourceAssetId ? byAsset.get(task.sourceAssetId) : undefined;
    if (source) anchors[design.id] = source.id;
  });
  return anchors;
};

/** Resolves completed generation outputs to the temporary slot node they replace. */
export const generationDesignNodeIds = (tasks: readonly TaskRecord[], designs: readonly ProjectDesign[]): Record<string, string> => {
  const generationTasks = new Map(
    tasks
      .filter((task) => task.capability === 'design-generation' && task.generationSlots?.length)
      .map((task) => [task.id, task] as const),
  );
  const nodeIds: Record<string, string> = {};
  designs.forEach((design) => {
    const task = generationTasks.get(design.sourceTaskId);
    const slot = task?.generationSlots?.find((candidate) => (
      candidate.assetId === design.assetId
      || (candidate.candidateId && task.result?.candidates?.some((candidateResult) => (
        candidateResult.id === candidate.candidateId
        && (candidateResult.sceneAssetId === design.assetId || candidateResult.assetIds.includes(design.assetId))
      )))
    ));
    if (slot) nodeIds[design.id] = `${task!.id}-${slot.id}`;
  });
  return nodeIds;
};

const toAttachment = (attachment: ConversationDockAttachment): ConversationImageAttachment => ({ name: attachment.name, mimeType: attachment.mimeType, bytes: attachment.bytes });

const bytesToDataUrl = (mimeType: string, bytes: Uint8Array): string => {
  let binary = '';
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, Math.min(index + chunkSize, bytes.length)));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
};

const attachmentIdentity = (attachment: ConversationDockAttachment): string => {
  if (attachment.assetId) return `asset:${attachment.assetId}`;
  return `upload:${attachment.name}:${attachment.mimeType}:${Array.from(attachment.bytes).join(',')}`;
};

export const getAnalysisHistory = (
  tasks: TaskRecord[],
  threadId: string | undefined,
  displayedTask?: TaskRecord,
): TaskRecord[] => {
  const activeThreadId = threadId ?? displayedTask?.analysisThreadId;
  const history = tasks.filter((task) => (
    task.capability === 'conversation'
    && task.analysisThreadId === activeThreadId
  ));
  if (displayedTask?.capability === 'conversation' && !history.some((task) => task.id === displayedTask.id)) {
    history.push(displayedTask);
  }
  return history.sort((a, b) => (
    (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || b.id.localeCompare(a.id)
  ));
};

export const getLatestConversationTask = (tasks: TaskRecord[]): TaskRecord | undefined => tasks
  .filter((task) => task.capability === 'conversation')
  .sort((a, b) => (
    (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || b.id.localeCompare(a.id)
  ))[0];

const getAnalysisStatus = (task: TaskRecord, locale: Locale): { icon: string; kind: 'completed' | 'running' | 'failed'; label: string } => {
  if (task.state === 'completed') return { icon: 'circle-check', kind: 'completed', label: t(locale, '已完成', 'Completed') };
  if (task.state === 'cancelled') return { icon: 'circle-alert', kind: 'failed', label: t(locale, '已取消', 'Cancelled') };
  if (task.state === 'failed') return { icon: 'circle-alert', kind: 'failed', label: t(locale, '失败', 'Failed') };
  return { icon: 'clock', kind: 'running', label: t(locale, '处理中', 'Processing') };
};

type AnalysisDockView = 'presence' | 'history' | 'thinking' | 'working' | 'result';

export const ProjectCanvas = ({ locale, project, libraryId, readOnly, conversationConnected, designer, designerOptions = [], focusDesignId, onCanvasLayoutChange, onDesignerChange, onDesignsChange, onGenerationRatioChange, notify, onBack, onRename, onDuplicate, categories = [], onSetCategory, onConnections, onSubmitImageTask, onDetectWatermarks, onSubmitConversation, onSubmitDesignGeneration }: ProjectCanvasProps) => {
  const [designs, setDesigns] = useState<ProjectDesign[]>(project.designs ?? []);
  const onDesignsChangeRef = useRef(onDesignsChange);
  onDesignsChangeRef.current = onDesignsChange;
  const onCanvasLayoutChangeRef = useRef(onCanvasLayoutChange);
  onCanvasLayoutChangeRef.current = onCanvasLayoutChange;
  const [removingReference, setRemovingReference] = useState(false);
  const [layout, setLayout] = useState<ProjectCanvasLayout | undefined>(project.canvasLayout);
  const [selectedDesignIds, setSelectedDesignIds] = useState<string[]>(project.canvasLayout?.selectedDesignIds ?? []);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [conversationSubmitting, setConversationSubmitting] = useState(false);
  const [activeTool, setActiveTool] = useState<ImageTool | null>(null);
  const [toolParams, setToolParams] = useState<ToolParams>({});
  const [backgroundAssets, setBackgroundAssets] = useState<ManagedAsset[]>([]);
  const [watermarkPreviewUrl, setWatermarkPreviewUrl] = useState<string>();
  const [watermarkFailureMessage, setWatermarkFailureMessage] = useState('');
  const [detectingWatermark, setDetectingWatermark] = useState<{ id: string; design: ProjectDesign } | null>(null);
  const [imageToolNodeIds, setImageToolNodeIds] = useState<Record<string, string>>({});
  const watermarkAttemptRef = useRef<{ libraryId?: string; projectId: string; design: ProjectDesign; params: ToolParams; taskId?: string; nodeId: string; knownTaskIds: Set<string> } | null>(null);
  const [toolRegions, setToolRegions] = useState<Region[]>([]);
  const [imageToolSubmitting, setImageToolSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const [attachments, setAttachments] = useState<ConversationDockAttachment[]>([]);
  const [threadId, setThreadId] = useState<string>();
  const [latestConversation, setLatestConversation] = useState<TaskRecord>();
  const [selectedAnalysisTaskId, setSelectedAnalysisTaskId] = useState<string>();
  const [analysisAttachments, setAnalysisAttachments] = useState<ConversationDockAttachment[]>([]);
  const analysisOpen = true;
  const [analysisCollapsed, setAnalysisCollapsed] = useState(false);
  const [analysisHistoryOpen, setAnalysisHistoryOpen] = useState(false);
  const [analysisThinking, setAnalysisThinking] = useState(false);
  const [designGenerationSubmitting, setDesignGenerationSubmitting] = useState(false);
  const [generationSubmissions, setGenerationSubmissions] = useState<GenerationSubmission[]>([]);
  const [terminalPresenceFeedback, setTerminalPresenceFeedback] = useState<{ taskId: string; mode: Extract<PresenceMode, 'success' | 'failure'> } | null>(null);
  const [analysisPanelArrivalTaskId, setAnalysisPanelArrivalTaskId] = useState<string>();
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuMounted, setMenuMounted] = useState(false);
  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const [categoryQuery, setCategoryQuery] = useState('');
  const categoryPickerRef = useRef<HTMLDivElement>(null);
  const menuCloseTimerRef = useRef<number | undefined>(undefined);
  const [referencedAssetIds, setReferencedAssetIds] = useState<string[]>([]);
  const imageTaskStatesRef = useRef<Map<string, TaskRecord['state']>>(new Map());
  const imageTaskStatesInitializedRef = useRef(false);
  const presenceTaskStatesRef = useRef<Map<string, TaskRecord['state']>>(new Map());
  const presenceTaskSnapshotReadyRef = useRef(false);
  const foregroundPresenceTaskIdRef = useRef<string | undefined>(undefined);
  const terminalPresenceTimerRef = useRef<number | undefined>(undefined);
  const layoutSaveTimersRef = useRef<Map<string, number>>(new Map());
  const queuedLayoutSavesRef = useRef<Map<string, QueuedCanvasLayoutSave>>(new Map());
  const inFlightLayoutSaveRef = useRef<PendingCanvasLayoutSave | null>(null);
  const drainLayoutSavesRef = useRef<() => void>(() => undefined);
  const localLayoutAuthorityRef = useRef<Set<string>>(new Set());
  const layoutMutationVersionRef = useRef(0);
  const projectScopeRef = useRef({ libraryId, projectId: project.id });
  useEffect(() => () => {
    watermarkAttemptRef.current = null;
  }, [libraryId, project.id]);
  const openProjectMenu = (): void => {
    if (menuCloseTimerRef.current) window.clearTimeout(menuCloseTimerRef.current);
    setMenuMounted(true);
    setMenuOpen(true);
  };
  const closeProjectMenu = (): void => {
    setMenuOpen(false);
    if (menuCloseTimerRef.current) window.clearTimeout(menuCloseTimerRef.current);
    menuCloseTimerRef.current = window.setTimeout(() => {
      setMenuMounted(false);
      menuCloseTimerRef.current = undefined;
    }, 160);
  };
  useEffect(() => () => {
    if (menuCloseTimerRef.current) window.clearTimeout(menuCloseTimerRef.current);
  }, []);
  useEffect(() => {
    if (!categoryPickerOpen) return undefined;
    const dismissOnOutsidePointer = (event: PointerEvent): void => {
      if (!categoryPickerRef.current?.contains(event.target as Node)) setCategoryPickerOpen(false);
    };
    const dismissOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setCategoryPickerOpen(false);
    };
    document.addEventListener('pointerdown', dismissOnOutsidePointer);
    document.addEventListener('keydown', dismissOnEscape);
    return () => {
      document.removeEventListener('pointerdown', dismissOnOutsidePointer);
      document.removeEventListener('keydown', dismissOnEscape);
    };
  }, [categoryPickerOpen]);
  useEffect(() => {
    if (!activeTool) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setActiveTool(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeTool]);
  if (projectScopeRef.current.libraryId !== libraryId || projectScopeRef.current.projectId !== project.id) {
    projectScopeRef.current = { libraryId, projectId: project.id };
  }

  const drainLayoutSaves = useCallback((): void => {
    if (inFlightLayoutSaveRef.current) return;
    const readyEntry = [...queuedLayoutSavesRef.current.entries()].find(([, queued]) => queued.ready);
    if (!readyEntry) return;
    const [key, queued] = readyEntry;
    queuedLayoutSavesRef.current.delete(key);
    const pending = queued.input;
    const save = getDesktopApi().saveProjectCanvasLayout;
    if (!save) {
      drainLayoutSavesRef.current();
      return;
    }
    inFlightLayoutSaveRef.current = pending;
    const finish = (): void => {
      if (inFlightLayoutSaveRef.current === pending) inFlightLayoutSaveRef.current = null;
      drainLayoutSavesRef.current();
    };
    try {
      void save(pending).then(finish, finish);
    } catch {
      finish();
    }
  }, []);
  drainLayoutSavesRef.current = drainLayoutSaves;

  const flushLayoutSave = useCallback((targetLibraryId: string, targetProjectId: string): void => {
    const key = canvasLayoutSaveKey(targetLibraryId, targetProjectId);
    const timer = layoutSaveTimersRef.current.get(key);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      layoutSaveTimersRef.current.delete(key);
    }
    const queued = queuedLayoutSavesRef.current.get(key);
    if (!queued) return;
    queued.ready = true;
    drainLayoutSavesRef.current();
  }, []);

  const queueLayoutSave = useCallback((next: ProjectCanvasLayout): void => {
    setLayout(next);
    onCanvasLayoutChangeRef.current?.(next);
    layoutMutationVersionRef.current += 1;
    if (!libraryId) return;
    const key = canvasLayoutSaveKey(libraryId, project.id);
    if (readOnly || !getDesktopApi().saveProjectCanvasLayout) {
      localLayoutAuthorityRef.current.add(key);
      return;
    }
    localLayoutAuthorityRef.current.delete(key);
    queuedLayoutSavesRef.current.set(key, {
      input: { libraryId, projectId: project.id, layout: next },
      ready: false,
    });
    const currentTimer = layoutSaveTimersRef.current.get(key);
    if (currentTimer !== undefined) window.clearTimeout(currentTimer);
    const timer = window.setTimeout(() => {
      if (layoutSaveTimersRef.current.get(key) === timer) layoutSaveTimersRef.current.delete(key);
      const queued = queuedLayoutSavesRef.current.get(key);
      if (!queued) return;
      queued.ready = true;
      drainLayoutSavesRef.current();
    }, canvasLayoutSaveDelayMs);
    layoutSaveTimersRef.current.set(key, timer);
  }, [libraryId, project.id, readOnly]);

  useEffect(() => () => {
    if (libraryId) flushLayoutSave(libraryId, project.id);
  }, [flushLayoutSave, libraryId, project.id]);

  const refresh = useCallback(async () => {
    if (!libraryId) return;
    const scope = projectScopeRef.current;
    const mutationVersion = layoutMutationVersionRef.current;
    const key = canvasLayoutSaveKey(libraryId, project.id);
    const hadLayoutWrite = localLayoutAuthorityRef.current.has(key)
      || queuedLayoutSavesRef.current.has(key)
      || isLayoutSaveForProject(inFlightLayoutSaveRef.current, libraryId, project.id);
    const [nextDesigns, nextLayout, nextTasks] = await Promise.all([
      getDesktopApi().listProjectDesigns?.({ libraryId, projectId: project.id }),
      getDesktopApi().loadProjectCanvasLayout?.({ libraryId, projectId: project.id }),
      getDesktopApi().listTasks?.(libraryId),
    ]);
    if (projectScopeRef.current !== scope) return;
    if (nextDesigns) {
      setDesigns(nextDesigns);
      onDesignsChangeRef.current?.(nextDesigns);
      setSelectedDesignIds((current) => current.filter((id) => nextDesigns.some((design) => design.id === id)));
    }
    if (nextLayout && layoutMutationVersionRef.current === mutationVersion && !hadLayoutWrite) {
      setLayout(nextLayout);
      onCanvasLayoutChangeRef.current?.(nextLayout);
      setSelectedDesignIds(nextLayout.selectedDesignIds);
    }
    if (nextTasks) {
      const projectTasks = nextTasks.filter((task) => task.source?.kind === 'project' && task.source.id === project.id);
      const attempt = watermarkAttemptRef.current;
      if (attempt && attempt.projectId === project.id && attempt.libraryId === libraryId && !attempt.taskId) {
        const earlyTask = projectTasks.find((task) => !attempt.knownTaskIds.has(task.id)
          && task.tool === 'remove-watermark' && task.sourceAssetId === attempt.design.assetId
          && (!task.sourceDesignId || task.sourceDesignId === attempt.design.id));
        if (earlyTask) {
          attempt.taskId = earlyTask.id;
          setImageToolNodeIds((current) => ({ ...current, [earlyTask.id]: attempt.nodeId }));
        }
      }
      if (!imageTaskStatesInitializedRef.current) {
        imageTaskStatesRef.current = new Map(projectTasks
          .filter(isImageToolTask)
          .map((task) => [task.id, task.state]));
        imageTaskStatesInitializedRef.current = true;
      }
      const persistedLatest = getLatestConversationTask(projectTasks);
      setTasks(projectTasks);
      setLatestConversation((current) => current && projectTasks.some((task) => task.id === current.id) ? current : persistedLatest);
      setThreadId((current) => current ?? persistedLatest?.analysisThreadId);
    }
  }, [project.id, libraryId]);
  useEffect(() => { void refresh(); const timer = window.setInterval(() => { void refresh(); }, 1200); return () => window.clearInterval(timer); }, [refresh]);
  useEffect(() => {
    setThreadId(undefined);
    setLatestConversation(undefined);
    setSelectedAnalysisTaskId(undefined);
    setAnalysisAttachments([]);
    setDesigns(project.designs ?? []);
    setLayout(project.canvasLayout);
    setSelectedDesignIds(project.canvasLayout?.selectedDesignIds ?? []);
    setConversationSubmitting(false);
    setAnalysisThinking(false);
    setActiveTool(null);
    setDetectingWatermark(null);
    setImageToolNodeIds({});
    setWatermarkFailureMessage('');
    setDesignGenerationSubmitting(false);
    setGenerationSubmissions([]);
    setTerminalPresenceFeedback(null);
    setAnalysisPanelArrivalTaskId(undefined);
    presenceTaskStatesRef.current.clear();
    presenceTaskSnapshotReadyRef.current = false;
    foregroundPresenceTaskIdRef.current = undefined;
    if (terminalPresenceTimerRef.current !== undefined) {
      window.clearTimeout(terminalPresenceTimerRef.current);
      terminalPresenceTimerRef.current = undefined;
    }
    if (libraryId) localLayoutAuthorityRef.current.delete(canvasLayoutSaveKey(libraryId, project.id));
    setAnalysisCollapsed(false);
    imageTaskStatesRef.current.clear();
    imageTaskStatesInitializedRef.current = false;
  }, [libraryId, project.id]);
  useEffect(() => {
    const previous = imageTaskStatesRef.current;
    tasks.forEach((task) => {
      if (task.capability !== 'image-editing' && task.capability !== 'local-transform') return;
      const priorState = previous.get(task.id);
      if (priorState !== task.state && (task.state === 'failed' || task.state === 'cancelled' || task.state === 'unknown')) {
        const reason = task.errorCode ? itemErrorMessage(locale, task.errorCode) : itemErrorMessage(locale, '');
        notify(reason);
      }
      previous.set(task.id, task.state);
    });
  }, [locale, notify, tasks]);

  useEffect(() => {
    let cancelled = false;
    if (activeTool !== 'replace-background' || !libraryId) {
      setBackgroundAssets([]);
      return () => { cancelled = true; };
    }
    void (getDesktopApi().listAssets?.({ libraryId, projectId: project.id }) ?? Promise.resolve(null)).then((assets) => {
      if (cancelled) return;
      setBackgroundAssets((assets ?? []).filter((asset) => asset.mimeType.startsWith('image/')));
    });
    return () => { cancelled = true; };
  }, [activeTool, libraryId, project.id]);

  const latestAnalysisTask = (latestConversation ? tasks.find((task) => task.id === latestConversation.id) ?? latestConversation : undefined)
    ?? (threadId ? tasks.filter((task) => task.capability === 'conversation' && task.analysisThreadId === threadId).sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))[0] : undefined);
  const analysisTask = selectedAnalysisTaskId
    ? tasks.find((task) => task.id === selectedAnalysisTaskId) ?? latestAnalysisTask
    : latestAnalysisTask;
  const analysisAssetKey = (analysisTask?.contextAssetIds ?? []).join('\0');
  const designGenerationBusy = designGenerationSubmitting
    || tasks.some((task) => task.capability === 'design-generation' && (task.state === 'queued' || task.state === 'running'));
  const canGenerate = analysisTask?.state === 'completed'
    && Boolean(analysisTask.result?.text?.trim())
    && analysisTask.visualContextPlan?.clarificationRequired !== true
    && !designGenerationBusy;
  const designTasks = tasks.filter((task) => task.capability === 'design-generation');
  // Keep the same canvas nodes from click through polling, IPC acknowledgement, and final output.
  const generationNodeIds: Record<string, string> = {};
  const generationRowKeys: Record<string, string> = {};
  const submittingDesigns = generationSubmissions.flatMap((submission) => {
    const task = designTasks.find((candidate) => submission.taskId
      ? candidate.id === submission.taskId
      : !submission.knownTaskIds.has(candidate.id) && candidate.parentConversationTaskId === submission.conversationTaskId);
    if (task) {
      generationRowKeys[task.id] = submission.id;
      submission.slots.forEach((slot) => { generationNodeIds[`${task.id}-${slot.id}`] = `${submission.id}-${slot.id}`; });
      return [];
    }
    if (submission.taskId || !designGenerationSubmitting) return [];
    return submission.slots.map((slot) => ({ id: `${submission.id}-${slot.id}`, rowKey: submission.id, ...submission.size }));
  });
  const pendingDesigns = [
    ...submittingDesigns,
    ...designTasks.flatMap((task) => task.generationSlots?.filter((slot) => slot.state === 'queued' || slot.state === 'running').map((slot) => ({ id: generationNodeIds[`${task.id}-${slot.id}`] ?? `${task.id}-${slot.id}`, rowKey: generationRowKeys[task.id] ?? task.id, width: task.designContext?.canvas.width ?? 1080, height: task.designContext?.canvas.height ?? 1440 })) ?? []),
    ...getPendingCanvasDesigns(tasks, designs.filter((design) => design.kind !== 'reference')).map((pending) => ({ ...pending, id: imageToolNodeIds[pending.id] ?? pending.id })),
    ...(detectingWatermark && !Object.values(imageToolNodeIds).includes(detectingWatermark.id) ? [{ id: detectingWatermark.id, anchorId: detectingWatermark.design.id, rowKey: detectingWatermark.design.sourceTaskId, width: detectingWatermark.design.width, height: detectingWatermark.design.height, status: 'running' as const }] : []),
  ];
  const selectedReferences = designs.filter((design) => selectedDesignIds.includes(design.id) && design.kind === 'reference');
  const selectedDesigns = designs.filter((design) => selectedDesignIds.includes(design.id) && design.kind !== 'reference');
  const selectedSourceAssetId = selectedDesigns.length === 1 ? selectedDesigns[0]!.assetId : undefined;
  useEffect(() => {
    const attempt = watermarkAttemptRef.current;
    if (!attempt) return;
    if (attempt.libraryId !== libraryId || attempt.projectId !== project.id || attempt.design.assetId !== selectedSourceAssetId) {
      watermarkAttemptRef.current = null;
      setDetectingWatermark(null);
      return;
    }
    const task = attempt.taskId ? tasks.find((candidate) => candidate.id === attempt.taskId) : undefined;
    if (task?.state === 'failed' || task?.state === 'unknown') {
      watermarkAttemptRef.current = null;
      setActiveTool('remove-watermark');
      setToolParams(attempt.params);
      setWatermarkFailureMessage(t(locale, '自动去水印失败，请框选区域后重试。', 'Automatic removal failed. Select regions and try again.') + (task.errorCode ? ' (' + task.errorCode + ')' : ''));
    } else if (task?.state === 'completed' || task?.state === 'cancelled') {
      watermarkAttemptRef.current = null;
    }
  }, [libraryId, project.id, selectedSourceAssetId, tasks, locale]);
  useEffect(() => {
    let cancelled = false;
    setWatermarkPreviewUrl(undefined);
    if (!activeTool || !getToolDefinition(activeTool).requiresRegion || !libraryId || !selectedSourceAssetId) {
      return () => { cancelled = true; };
    }
    const sourceAssetId = selectedSourceAssetId;
    void (async () => {
      try {
        const [assets, bytes] = await Promise.all([
          getDesktopApi().listAssets?.({ libraryId, projectId: project.id }) ?? Promise.resolve(null),
          getDesktopApi().readAsset?.({ libraryId, projectId: project.id, assetId: sourceAssetId }) ?? Promise.resolve(null),
        ]);
        if (cancelled || !bytes?.length) return;
        const mimeType = assets?.find((asset) => asset.id === sourceAssetId)?.mimeType ?? 'image/png';
        setWatermarkPreviewUrl(bytesToDataUrl(mimeType, bytes));
      } catch {
        if (!cancelled) setWatermarkPreviewUrl(undefined);
      }
    })();
    return () => { cancelled = true; };
  }, [activeTool, libraryId, project.id, selectedSourceAssetId]);
  const contentDesigns = designs.filter((design) => design.kind !== 'reference');
  const designRowKeys = imageToolDesignRowKeys(tasks, contentDesigns);
  const designAnchors = imageToolDesignAnchors(tasks, contentDesigns);
  const designNodeIds = generationDesignNodeIds(tasks, contentDesigns);
  contentDesigns.forEach((design) => {
    const generationNodeId = designNodeIds[design.id];
    if (generationNodeId && generationNodeIds[generationNodeId]) designNodeIds[design.id] = generationNodeIds[generationNodeId]!;
    if (generationRowKeys[design.sourceTaskId]) designRowKeys[design.id] = generationRowKeys[design.sourceTaskId]!;
    const task = imageToolTaskForDesign(tasks, design);
    if (task && imageToolNodeIds[task.id]) designNodeIds[design.id] = imageToolNodeIds[task.id]!;
  });
  const analysisHistory = getAnalysisHistory(tasks, threadId, analysisTask);
  const analysisRunning = analysisThinking || analysisTask?.state === 'queued' || analysisTask?.state === 'running';
  const presenceTasks = analysisTask && !tasks.some((task) => task.id === analysisTask.id) ? [...tasks, analysisTask] : tasks;
  const foregroundPresenceTask = getForegroundPresenceTask(presenceTasks, threadId);
  const imageToolBusy = Boolean(detectingWatermark) || imageToolSubmitting;
  const presenceBusy = analysisRunning || designGenerationSubmitting || imageToolBusy || foregroundPresenceTask?.mode === 'working';
  const hasAnalysisHistory = analysisHistory.length > 0;
  const analysisDockView: AnalysisDockView = presenceBusy
    ? designGenerationSubmitting || imageToolBusy || foregroundPresenceTask?.mode === 'working' ? 'working' : 'thinking'
    : analysisCollapsed || !hasAnalysisHistory
      ? 'presence'
      : analysisHistoryOpen
        ? 'history'
        : 'result';
  const analysisPresenceMode: PresenceMode = (imageToolBusy || designGenerationSubmitting ? 'working' : undefined)
    ?? foregroundPresenceTask?.mode
    ?? terminalPresenceFeedback?.mode
    ?? (analysisRunning ? 'thinking' : 'idle');

  useEffect(() => {
    const previousStates = presenceTaskStatesRef.current;
    const terminalFeedbacks: Array<{ taskId: string; capability: string | undefined; mode: 'success' | 'failure' }> = [];

    if (!presenceTaskSnapshotReadyRef.current) {
      tasks.forEach((task) => previousStates.set(task.id, task.state));
      presenceTaskSnapshotReadyRef.current = true;
    } else {
      tasks.forEach((task) => {
        const outcome = getObservedTerminalOutcome(previousStates.get(task.id), task.state);
        if (outcome && task.id === foregroundPresenceTaskIdRef.current) {
          terminalFeedbacks.push({ taskId: task.id, capability: task.capability, mode: outcome });
        }
        previousStates.set(task.id, task.state);
      });
    }

    const terminalFeedback = terminalFeedbacks[terminalFeedbacks.length - 1];
    if (foregroundPresenceTask) foregroundPresenceTaskIdRef.current = foregroundPresenceTask.taskId;
    else if (terminalFeedback) foregroundPresenceTaskIdRef.current = undefined;

    if (terminalFeedback) {
      setTerminalPresenceFeedback(terminalFeedback);
      if (terminalFeedback.capability === 'conversation' && terminalFeedback.mode === 'success') {
        setAnalysisPanelArrivalTaskId(terminalFeedback.taskId);
      }
      if (terminalPresenceTimerRef.current !== undefined) window.clearTimeout(terminalPresenceTimerRef.current);
      terminalPresenceTimerRef.current = window.setTimeout(() => {
        terminalPresenceTimerRef.current = undefined;
        setTerminalPresenceFeedback(null);
      }, 1_200);
    }
  }, [foregroundPresenceTask?.taskId, tasks]);

  useEffect(() => () => {
    if (terminalPresenceTimerRef.current !== undefined) window.clearTimeout(terminalPresenceTimerRef.current);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const assetIds = analysisAssetKey ? analysisAssetKey.split('\0') : [];
    if (!libraryId || assetIds.length === 0) {
      setAnalysisAttachments([]);
      return () => { cancelled = true; };
    }
    void (async () => {
      const managed = await getDesktopApi().listAssets?.({ libraryId, projectId: project.id, includeContextAssets: true }) ?? [];
      const byId = new Map(managed.map((asset) => [asset.id, asset]));
      const loaded = await Promise.all(assetIds.map(async (assetId) => {
        const asset = byId.get(assetId);
        if (!asset?.mimeType.startsWith('image/')) return null;
        const bytes = await getDesktopApi().readAsset?.({ libraryId, projectId: project.id, assetId });
        if (!bytes) return null;
        return { assetId, name: asset.name, mimeType: asset.mimeType, bytes, previewUrl: bytesToDataUrl(asset.mimeType, bytes) } satisfies ConversationDockAttachment;
      }));
      if (!cancelled) setAnalysisAttachments(loaded.filter((entry): entry is NonNullable<(typeof loaded)[number]> => entry !== null));
    })();
    return () => { cancelled = true; };
  }, [analysisAssetKey, analysisTask?.id, project.id, libraryId]);
  useEffect(() => {
    if ((analysisTask && analysisTask.state !== 'queued' && analysisTask.state !== 'running') || (!analysisTask && !conversationSubmitting)) setAnalysisThinking(false);
  }, [analysisTask?.id, analysisTask?.state, conversationSubmitting]);
  const submit = async (): Promise<void> => {
    if (readOnly || !message.trim()) return;
    const currentMessage = message;
    const currentAttachments = attachments;
    setMessage('');
    setAttachments([]);
    setReferencedAssetIds([]);
    setAnalysisAttachments(currentAttachments);
    setAnalysisHistoryOpen(false);
    setAnalysisCollapsed(false);
    setAnalysisThinking(true);
    const userAttachments = currentAttachments.filter((attachment) => !attachment.assetId).map(toAttachment);
    const context = {
      ...(threadId ? { analysisThreadId: threadId, conversationParentTaskId: analysisTask?.id } : {}),
      ...(referencedAssetIds.length ? { referencedAssetIds } : {}),
    };
    setConversationSubmitting(true);
    try {
      const task = await onSubmitConversation(currentMessage, userAttachments, context);
      if (task) {
        setThreadId(task.analysisThreadId);
        setLatestConversation(task);
        setSelectedAnalysisTaskId(task.id);
        setAnalysisCollapsed(false);
        setAnalysisThinking(task.state === 'queued' || task.state === 'running');
        void refresh();
      } else {
        setAnalysisThinking(false);
      }
    } finally {
      setConversationSubmitting(false);
    }
  };
  const reanalyze = async (): Promise<void> => {
    if (readOnly || !conversationConnected || conversationSubmitting || analysisRunning || !analysisTask?.requestText?.trim()) return;
    const scope = projectScopeRef.current;
    setConversationSubmitting(true);
    setAnalysisThinking(true);
    try {
      const task = await onSubmitConversation(analysisTask.requestText, [], {
        ...(analysisTask.analysisThreadId ? { analysisThreadId: analysisTask.analysisThreadId } : {}),
        conversationParentTaskId: analysisTask.id,
        ...(analysisTask.contextAssetIds?.length ? { referencedAssetIds: analysisTask.contextAssetIds } : {}),
      });
      if (projectScopeRef.current !== scope) return;
      if (task) {
        setThreadId(task.analysisThreadId);
        setLatestConversation(task);
        setSelectedAnalysisTaskId(task.id);
        setAnalysisHistoryOpen(false);
        setAnalysisThinking(task.state === 'queued' || task.state === 'running');
        void refresh();
      } else {
        setAnalysisThinking(false);
      }
    } catch {
      if (projectScopeRef.current !== scope) return;
      setAnalysisThinking(false);
      notify(t(locale, '重新分析失败，请重试。', 'Analysis could not be restarted. Try again.'));
    } finally {
      if (projectScopeRef.current === scope) setConversationSubmitting(false);
    }
  };
  const generate = async (count: 1 | 3): Promise<void> => {
    if (!analysisTask || !canGenerate || designGenerationSubmitting) return;
    const scope = projectScopeRef.current;
    const ratio = project.generationRatio ?? 'original';
    const submission: GenerationSubmission = {
      id: `generation-pending-${crypto.randomUUID()}`,
      conversationTaskId: analysisTask.id,
      knownTaskIds: new Set(designTasks.map((task) => task.id)),
      slots: createDesignGenerationSlots(count),
      size: resolveGenerationRatioSize(ratio, analysisTask.designContext?.canvas),
    };
    setGenerationSubmissions((current) => [...current, submission]);
    setDesignGenerationSubmitting(true);
    try {
      const task = await onSubmitDesignGeneration(analysisTask.id, ratio, count);
      if (projectScopeRef.current !== scope) return;
      if (task) {
        setGenerationSubmissions((current) => current.map((entry) => entry.id === submission.id ? { ...entry, taskId: task.id } : entry));
        // Polling may already have a newer state than the submission's initial snapshot.
        setTasks((current) => current.some((candidate) => candidate.id === task.id) ? current : [...current, task]);
      } else {
        setGenerationSubmissions((current) => current.filter((entry) => entry.id !== submission.id));
      }
    } catch {
      if (projectScopeRef.current !== scope) return;
      setGenerationSubmissions((current) => current.filter((entry) => entry.id !== submission.id));
      notify(t(locale, '设计稿生成失败，请重试。', 'Design draft generation failed; try again.'));
    } finally {
      if (projectScopeRef.current === scope) {
        setDesignGenerationSubmitting(false);
        void refresh();
      }
    }
  };
  const configureImageTool = (tool: ImageTool): void => {
    const design = selectedDesigns.length === 1 ? selectedDesigns[0] : undefined;
    if (!design) {
      notify(t(locale, '请先选择一张图片。', 'Select an image first.'));
      return;
    }
    const params = defaultToolParams(tool, design);
    setToolParams(params);
    setToolRegions([]);
    setWatermarkFailureMessage('');
    if (tool === 'remove-watermark' && onDetectWatermarks) {
      setActiveTool(null);
      void startAutomaticWatermarkRemoval(design, params);
    } else {
      watermarkAttemptRef.current = null;
      setActiveTool(tool);
      if (tool === 'remove-background') void runImageTool(undefined, undefined, tool, params);
    }
  };
  const chooseBackgroundImage = async (file: File): Promise<void> => {
    const api = getDesktopApi();
    if (!libraryId || !api.importAssets || !file.type.startsWith('image/')) return;
    try {
      const image = await readImageFile(file);
      const imported = await api.importAssets({
        libraryId,
        projectId: project.id,
        items: [{ name: image.name, mimeType: image.mimeType, data: image.bytes, metadata: { purpose: 'replace-background', origin: 'canvas-tool' } }],
      });
      const result = imported?.[0];
      if (!result || result.status !== 'success') throw new Error('BACKGROUND_IMPORT_FAILED');
      setBackgroundAssets((current) => [result.asset, ...current.filter((asset) => asset.id !== result.asset.id)]);
      setToolParams((current) => ({ ...current, backgroundAssetId: result.asset.id }));
    } catch {
      notify(t(locale, '背景图片导入失败。', 'Background image import failed.'));
    }
  };
  const startAutomaticWatermarkRemoval = async (design: ProjectDesign, params: ToolParams): Promise<void> => {
    const detectionId = 'watermark-detection-' + crypto.randomUUID();
    const attempt = { libraryId, projectId: project.id, design, params, taskId: undefined as string | undefined, nodeId: detectionId, knownTaskIds: new Set(tasks.map((task) => task.id)) };
    watermarkAttemptRef.current = attempt;
    setDetectingWatermark({ id: detectionId, design });
    const isCurrent = (): boolean => watermarkAttemptRef.current === attempt
      && projectScopeRef.current.libraryId === libraryId && projectScopeRef.current.projectId === project.id;
    try {
      const candidates = await onDetectWatermarks!({ sourceAssetId: design.assetId });
      if (!isCurrent()) return;
      if (!candidates.length) throw new Error('WATERMARK_NOT_DETECTED');
      const regions = candidates.map((candidate) => {
        const x = Math.min(design.width - 1, Math.max(0, Math.round(candidate.x * design.width)));
        const y = Math.min(design.height - 1, Math.max(0, Math.round(candidate.y * design.height)));
        const right = Math.min(design.width, Math.max(x + 1, Math.round((candidate.x + candidate.width) * design.width)));
        const bottom = Math.min(design.height, Math.max(y + 1, Math.round((candidate.y + candidate.height) * design.height)));
        return { x, y, width: right - x, height: bottom - y };
      });
      const submitted = await runImageTool(regions, { pendingNodeId: detectionId }, 'remove-watermark', params, design);
      if (!isCurrent()) return;
      if (!submitted) throw new Error('WATERMARK_SUBMISSION_FAILED');
      if (submitted.state === 'failed' || submitted.state === 'unknown') throw new Error(submitted.errorCode ?? 'WATERMARK_REMOVAL_FAILED');
      if (submitted.state === 'completed' || submitted.state === 'cancelled') watermarkAttemptRef.current = null;
      else attempt.taskId = submitted.id;
    } catch (error) {
      if (!isCurrent()) return;
      watermarkAttemptRef.current = null;
      const message = error instanceof Error ? error.message : '';
      const code = message.match(/\b[A-Z][A-Z0-9_]{2,63}\b/u)?.[0];
      setWatermarkFailureMessage(t(locale, '自动去水印失败，请框选区域后重试。', 'Automatic removal failed. Select regions and try again.') + (code ? ' (' + code + ')' : ''));
      setToolParams(params);
      setToolRegions([]);
      setActiveTool('remove-watermark');
    } finally {
      setDetectingWatermark((current) => current?.id === detectionId ? null : current);
    }
  };
  const runImageTool = async (regions?: Region[], options?: { closeAfterRun?: boolean; commitToCanvas?: boolean; pendingNodeId?: string }, toolOverride?: ImageTool, paramsOverride?: ToolParams, designOverride?: ProjectDesign): Promise<TaskRecord | null> => {
    const design = designOverride ?? (selectedDesigns.length === 1 ? selectedDesigns[0] : undefined);
    const tool = toolOverride ?? activeTool;
    const params = paramsOverride ?? toolParams;
    if (!tool || !design || readOnly || imageToolSubmitting) return null;
    if (!validateToolParams(tool, params).ok) {
      notify(t(locale, '参数无效', 'Invalid parameters'));
      return null;
    }
    if (!onSubmitImageTask) {
      onConnections();
      return null;
    }
    const beforeScene = createScene({
      id: `${project.id}-${design.id}-image-tool`,
      width: design.width,
      height: design.height,
      layers: [{ id: design.id, type: 'image', assetId: design.assetId, x: 0, y: 0, width: design.width, height: design.height, rotation: 0, opacity: 1, visible: true, locked: false }],
    });
    setImageToolSubmitting(true);
    try {
      const task = (await onSubmitImageTask({ tool, prompt: imageToolCopy[tool].prompt, params, baseRevisionId: null, targetLayerId: design.id, ...(regions?.length ? { region: regions[0], regions } : {}), ...(options?.commitToCanvas === false ? { commitToCanvas: false } : {}), beforeScene })) ?? null;
      if (task) {
        if (options?.pendingNodeId) setImageToolNodeIds((current) => ({ ...current, [task.id]: options.pendingNodeId! }));
        setTasks((current) => [...current.filter((candidate) => candidate.id !== task.id), task]);
      }
      if (options?.closeAfterRun !== false) setActiveTool(null);
      setToolRegions([]);
      void refresh();
      return task;
    } finally {
      setImageToolSubmitting(false);
    }
  };
  const layoutForSelection = (nextSelectedDesignIds: string[]): ProjectCanvasLayout => ({
    viewport: layout?.viewport ?? { zoom: 0.65, offsetX: 40, offsetY: 40 },
    nodes: layout?.nodes ?? layoutProjectDesigns(designs.map((design) => ({
      ...design,
      rowKey: designRowKeys[design.id] ?? design.sourceTaskId,
      anchorId: designAnchors[design.id],
    })), { centerRows: true }),
    selectedDesignIds: nextSelectedDesignIds,
  });
  const selectDesigns = (nextSelectedDesignIds: string[]): void => {
    setSelectedDesignIds(nextSelectedDesignIds);
    queueLayoutSave(layoutForSelection(nextSelectedDesignIds));
  };
  const selectAnalysis = (taskId: string): void => {
    setAnalysisPanelArrivalTaskId(undefined);
    setSelectedAnalysisTaskId(taskId);
    selectDesigns(designs.filter((design) => design.kind !== 'reference' && design.sourceConversationTaskId === taskId).map((design) => design.id));
    setAnalysisCollapsed(false);
  };
  const saveLayout = (next: Pick<ProjectCanvasLayout, 'viewport' | 'nodes'>): void => {
    queueLayoutSave({ ...next, selectedDesignIds });
  };
  const importImages = useCallback(async (files: readonly File[]): Promise<void> => {
    if (readOnly || !libraryId || !getDesktopApi().importAssets || !getDesktopApi().addProjectDesigns) return;
    const images = files.filter((file) => file.type.startsWith('image/'));
    if (!images.length) return;
    try {
      const api = getDesktopApi();
      if (!api.importAssets || !api.addProjectDesigns) return;
      const prepared = await Promise.all(images.map(async (file) => {
        const image = await readImageFile(file);
        let width = 1080;
        let height = 1440;
        if (typeof createImageBitmap === 'function') {
          const bitmap = await createImageBitmap(file);
          width = bitmap.width;
          height = bitmap.height;
          bitmap.close();
        }
        return { image, width, height };
      }));
      const imported = await api.importAssets({
        libraryId,
        projectId: project.id,
        items: prepared.map(({ image }) => ({ name: image.name, mimeType: image.mimeType, data: image.bytes, metadata: { purpose: 'project-design', origin: 'canvas-import' } })),
      });
      const successful = imported?.filter((result): result is Extract<typeof result, { status: 'success' }> => result.status === 'success') ?? [];
      if (successful.length !== prepared.length) throw new Error('IMAGE_IMPORT_FAILED');
      const now = new Date().toISOString();
      const next = await api.addProjectDesigns({
        libraryId,
        projectId: project.id,
        designs: successful.map((result, index) => ({
          id: `design-${crypto.randomUUID()}`,
          projectId: project.id,
          assetId: result.asset.id,
          sourceTaskId: `canvas-import-${crypto.randomUUID()}`,
          width: prepared[index]!.width,
          height: prepared[index]!.height,
          title: prepared[index]!.image.name,
          createdAt: now,
        })),
      });
      setDesigns(next ?? []);
      onDesignsChangeRef.current?.(next ?? []);
    } catch {
      notify(t(locale, '图片导入失败。', 'Image import failed.'));
    }
  }, [libraryId, locale, notify, project.id, readOnly]);
  useEffect(() => {
    const pasteImages = (event: ClipboardEvent): void => {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('input, textarea, [contenteditable="true"], [role="dialog"]')) return;
      const images = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'));
      if (readOnly || images.length === 0) return;
      event.preventDefault();
      void importImages(images);
    };
    window.addEventListener('paste', pasteImages);
    return () => window.removeEventListener('paste', pasteImages);
  }, [importImages, readOnly]);
  const exportSelected = async (): Promise<void> => {
    if (selectedDesigns.length === 0 || !libraryId) return;
    let exported = 0;
    for (const design of selectedDesigns) {
      const result = await getDesktopApi().exportProjectDesign?.({
        libraryId,
        projectId: project.id,
        designId: design.id,
        format: 'png',
        scene: { version: 1, id: design.id, width: design.width, height: design.height, layers: [{ id: design.id, type: 'image', assetId: design.assetId, x: 0, y: 0, width: design.width, height: design.height, rotation: 0, opacity: 1, visible: true, locked: false }] },
      });
      if (result) exported += 1;
    }
    if (exported > 0) notify(t(locale, '设计稿已导出。', 'Design exported.'));
  };

  const addDesignToConversation = async (designId: string): Promise<void> => {
    const design = designs.find((candidate) => candidate.id === designId);
    if (design?.kind === 'reference') return;
    if (!design || !libraryId || attachments.some((attachment) => attachment.assetId === design.assetId)) return;
    const bytes = await getDesktopApi().readAsset?.({ libraryId, projectId: project.id, assetId: design.assetId });
    if (!bytes) return;
    setAttachments((current) => current.some((attachment) => attachment.assetId === design.assetId)
      ? current
      : [...current, { assetId: design.assetId, name: design.title || `${design.id}.png`, mimeType: 'image/png', bytes, previewUrl: bytesToDataUrl('image/png', bytes) }]);
    setReferencedAssetIds((current) => current.includes(design.assetId) ? current : [...current, design.assetId]);
  };
  const removeSelectedReferences = async (): Promise<void> => {
    if (readOnly || !libraryId || removingReference || selectedReferences.length === 0) return;
    setRemovingReference(true);
    const removed = new Set(selectedReferences.map((design) => design.id));
    const nextDesigns = designs.filter((design) => !removed.has(design.id));
    const nextLayout: ProjectCanvasLayout = {
      viewport: layout?.viewport ?? { zoom: 0.65, offsetX: 40, offsetY: 40 },
      nodes: Object.fromEntries(Object.entries(layout?.nodes ?? {}).filter(([id]) => !removed.has(id))),
      selectedDesignIds: selectedDesignIds.filter((id) => !removed.has(id)),
    };
    try {
      flushLayoutSave(libraryId, project.id);
      layoutMutationVersionRef.current += 1;
      const metadata = await getDesktopApi().updateProjectMetadata?.({ libraryId, projectId: project.id, patch: { designs: nextDesigns, canvasLayout: nextLayout } });
      if (!metadata) throw new Error('CANVAS_SAVE_FAILED');
      setDesigns(nextDesigns); setLayout(nextLayout); setSelectedDesignIds(nextLayout.selectedDesignIds);
      onDesignsChangeRef.current?.(nextDesigns);
      onCanvasLayoutChangeRef.current?.(nextLayout);
    } catch { notify(t(locale, '参考图层移除失败，请重试。', 'Could not remove reference layers; try again.')); }
    finally { setRemovingReference(false); }
  };
  const copyAnalysisRequest = ({ message: copiedMessage, attachments: copiedAttachments }: AnalysisPanelRequest): void => {
    const normalized = copiedMessage.trim();
    if (normalized) {
      setMessage((current) => {
        const existing = current.trimEnd();
        if (!existing) return normalized;
        if (existing.endsWith(normalized)) return current;
        return `${existing}\n\n${normalized}`;
      });
    }
    setAttachments((current) => {
      const identities = new Set(current.map(attachmentIdentity));
      return [...current, ...copiedAttachments.filter((attachment) => {
        const identity = attachmentIdentity(attachment);
        if (identities.has(identity)) return false;
        identities.add(identity);
        return true;
      })];
    });
    setReferencedAssetIds((current) => [...new Set([...current, ...copiedAttachments.flatMap((attachment) => attachment.assetId ? [attachment.assetId] : [])])]);
  };
  return (
    <section className="project-canvas-surface" data-testid="project-canvas" data-analysis-dock-view={analysisDockView} aria-label={t(locale, '设计画布', 'Design canvas')}>
      <div className={`project-canvas-toolbar project-canvas-toolbar--top${menuOpen ? ' project-canvas-toolbar--menu-open' : ''}`}>
        <div className="project-canvas-toolbar__group">
            <div className={`project-canvas-menu${categoryPickerOpen ? ' project-canvas-menu--category-open' : ''}`} ref={categoryPickerRef}>
            <IconButton name="menu" label={t(locale, '项目操作', 'Project actions')} aria-expanded={menuOpen} onClick={() => (menuOpen ? closeProjectMenu() : openProjectMenu())} />
            {menuMounted && <div className={`ui-menu-surface ui-menu-surface--animated project-canvas-menu__popover ${menuOpen ? 'is-open' : 'is-closed'}`} role="menu" aria-hidden={menuOpen ? undefined : true}>
              <button type="button" role="menuitem" onClick={() => { closeProjectMenu(); onBack(); }}><Icon name="arrow-left" size={15} />{t(locale, '返回首页', 'Back to home')}</button>
              {onRename && <button type="button" role="menuitem" disabled={readOnly} onClick={() => { closeProjectMenu(); onRename(); }}><Icon name="pencil" size={15} />{t(locale, '重命名项目', 'Rename project')}</button>}
              {onDuplicate && <button type="button" role="menuitem" disabled={readOnly} onClick={() => { closeProjectMenu(); onDuplicate(); }}><Icon name="copy" size={15} />{t(locale, '复制项目', 'Duplicate project')}</button>}
              {onSetCategory && <button type="button" role="menuitem" disabled={readOnly} onClick={() => { setCategoryQuery(''); setCategoryPickerOpen(true); }}><Icon name="tag" size={15} />{t(locale, '设置分类', 'Set category')}</button>}
              {categoryPickerOpen && onSetCategory && <section className="ui-menu-surface project-category-picker" role="dialog" aria-label={t(locale, '设置分类', 'Set category')}>
                <div className="project-category-picker__entry">
                  <label className="project-category-picker__search">
                    <Icon name="search" size={15} />
                    <input autoFocus value={categoryQuery} aria-label={t(locale, '筛选或新建分类', 'Filter or create category')} onChange={(event) => setCategoryQuery(event.target.value)} />
                  </label>
                  <button type="button" className="project-category-picker__create" disabled={readOnly || !categoryQuery.trim()} onClick={() => { onSetCategory(categoryQuery.trim()); setCategoryPickerOpen(false); }}>
                    <Icon name="plus" size={15} />{t(locale, '新建并设置', 'Create and set')}
                  </button>
                </div>
                <div className="project-category-picker__list" role="listbox" aria-label={t(locale, '分类', 'Categories')}>
                  <button type="button" role="option" aria-selected={!project.category} onClick={() => { onSetCategory(null); setCategoryPickerOpen(false); }}>{t(locale, '未分类', 'Uncategorized')}</button>
                  {categories.filter((category) => category.toLocaleLowerCase(locale).includes(categoryQuery.trim().toLocaleLowerCase(locale))).map((category) => (
                    <button type="button" role="option" aria-selected={project.category === category} key={category} onClick={() => { onSetCategory(category); setCategoryPickerOpen(false); }}>{category}</button>
                  ))}
                </div>
              </section>}
            </div>}
          </div>
          <span className="project-canvas-toolbar__title">{project.name}</span>
        </div>
      </div>
      <aside className="project-canvas-image-tools" aria-label={t(locale, '图片工具', 'Image tools')}>
        <div className="project-canvas-toolbar__actions">
          {selectedReferences.length > 0 && <IconButton name="canvas-remove-reference" iconSize={canvasToolbarIconSize} tooltipPlacement="right" label={t(locale, '移除参考图层', 'Remove reference layers')} disabled={readOnly || removingReference} onClick={() => { void removeSelectedReferences(); }} />}
          <IconButton name="canvas-export" iconSize={canvasToolbarIconSize} tooltipPlacement="right" label={t(locale, '导出所选设计稿', 'Export selected design')} disabled={selectedDesigns.length === 0} onClick={() => { void exportSelected(); }} />
        </div>
        {detectingWatermark && <span className="sr-only" role="status" aria-label={t(locale, '正在识别水印', 'Detecting watermarks')}>{t(locale, '正在识别水印…', 'Detecting watermarks…')}</span>}
        <div className="project-canvas-image-tools__tool-stack">
        <Tooltip
          content={selectedDesigns.length === 1 ? t(locale, `当前图片：${selectedDesigns[0]!.title}`, `Current image: ${selectedDesigns[0]!.title}`) : t(locale, '选择一张图片后使用工具', 'Select one image to use a tool')}
          asChild
        >
          <div role="toolbar" aria-label={t(locale, '图片工具', 'Image tools')}>
            {imageTools.map((tool) => {
              const copy = imageToolCopy[tool];
              return <IconButton key={tool} name={copy.icon} iconSize={canvasToolbarIconSize} tooltipPlacement="right" label={t(locale, copy.zh, copy.en)} aria-pressed={activeTool === tool} disabled={readOnly || selectedDesigns.length !== 1 || imageToolSubmitting || Boolean(detectingWatermark)} onClick={() => configureImageTool(tool)} />;
            })}
          </div>
        </Tooltip>
      {activeTool && selectedDesigns.length === 1 && <div className="project-canvas-tool-panel" role="dialog" aria-label={t(locale, imageToolCopy[activeTool].zh, imageToolCopy[activeTool].en)}>
        <header className="project-canvas-tool-panel__heading">
          <h2>{t(locale, imageToolCopy[activeTool].zh, imageToolCopy[activeTool].en)}</h2>
          <IconButton name="x" label={t(locale, '关闭', 'Close')} onClick={() => setActiveTool(null)} />
        </header>
        <div className="project-canvas-tool-panel__content">
        {activeTool === 'remove-watermark' && watermarkFailureMessage && <p role="status">{watermarkFailureMessage}</p>}
        <ToolInspector
          key={`${activeTool}-${selectedDesigns[0]!.assetId}`}
          tool={activeTool}
          tools={[activeTool]}
          params={toolParams}
          locale={locale}
          readOnly={readOnly || imageToolSubmitting}
          hideActions
          image={{ width: selectedDesigns[0]!.width, height: selectedDesigns[0]!.height }}
          imagePreviewUrl={watermarkPreviewUrl}
          regions={toolRegions}
          onToolChange={configureImageTool}
          onParamsChange={setToolParams}
          onRegionChange={setToolRegions}
          onApplyRegion={setToolRegions}
          onCancelRegion={() => setActiveTool(null)}
          onClearRegion={() => setToolRegions([])}
          assetOptions={backgroundAssets.map((asset) => ({ id: asset.id, label: asset.name }))}
          onChooseImage={libraryId ? (file) => { void chooseBackgroundImage(file); } : undefined}
          onRun={(regions) => { void runImageTool(regions); }}
        />
        </div>
        <div className="project-canvas-tool-panel__footer">
          <ToolInspectorActions tool={activeTool} locale={locale} readOnly={readOnly || imageToolSubmitting} regions={toolRegions} onApplyRegion={setToolRegions} onCancelRegion={() => setActiveTool(null)} onClearRegion={() => setToolRegions([])} onRun={(regions) => { void runImageTool(regions); }} />
        </div>
      </div>}
        </div>
      </aside>
      <ProjectCanvasStage
        libraryId={libraryId}
        projectId={project.id}
        designs={designs}
        focusDesignId={focusDesignId}
        viewport={layout?.viewport}
        initialNodes={layout?.nodes}
        selectedDesignIds={selectedDesignIds}
        designRowKeys={designRowKeys}
        designAnchors={designAnchors}
        designNodeIds={designNodeIds}
        pendingDesigns={pendingDesigns}
        readOnly={readOnly}
        onSelect={(designId) => selectDesigns(designId ? [designId] : [])}
        onAddToConversation={(designId) => { void addDesignToConversation(designId); }}
        onCanvasBackground={() => {
          if (analysisRunning) return;
          setAnalysisHistoryOpen(false);
          setAnalysisCollapsed(true);
          setAnalysisPanelArrivalTaskId(undefined);
        }}
        onLayoutChange={saveLayout}
        onImportImages={importImages}
      />
      {analysisOpen && (analysisHistory.length > 0 || (analysisTask && !analysisRunning && !analysisCollapsed)) && <div className="project-canvas-analysis-stack">
        {analysisHistory.length > 0 && <section className={`project-canvas-analysis-history${analysisHistoryOpen ? ' is-open' : ''}`} aria-label={t(locale, '分析历史列表', 'Analysis history')}>
          <button type="button" className="project-canvas-analysis-history__trigger" aria-expanded={analysisHistoryOpen} onClick={() => setAnalysisHistoryOpen((open) => !open)}>
            <span>{t(locale, '分析历史', 'Analysis history')}</span><span className="project-canvas-analysis-history__count">{analysisHistory.length}</span><Icon name="chevron-down" size={14} />
          </button>
          {analysisHistoryOpen && <div className="project-canvas-analysis-history__list project-canvas-analysis-history__list-enter">{analysisHistory.map((task) => {
            const status = getAnalysisStatus(task, locale);
            return <button type="button" className={`project-canvas-analysis-history__item${task.id === analysisTask?.id ? ' is-selected' : ''}`} key={task.id} onClick={() => selectAnalysis(task.id)}><span className={`project-canvas-analysis-history__status is-${status.kind}`} data-testid={`analysis-status-${status.kind}`}><Icon name={status.icon} size={13} /></span><span className="project-canvas-analysis-history__copy"><strong>{task.requestText || t(locale, '未命名分析', 'Untitled analysis')}</strong><span>{status.label}</span></span></button>;
          })}</div>}
        </section>}
        {analysisTask && !analysisRunning && !analysisCollapsed && <div
          // Keep the arrival class after completion so subsequent renders do not replay the animation.
          className={`project-canvas-analysis-panel ${analysisPanelArrivalTaskId === analysisTask.id ? 'project-canvas-analysis-panel--enter-from-presence' : 'project-canvas-analysis-panel--expanded'}`}
        >
          <AnalysisPanel locale={locale} message={analysisTask.requestText ?? ''} attachments={analysisAttachments} task={analysisTask} canGenerate={Boolean(canGenerate)} generationBusy={designGenerationBusy} onGenerate={(count) => { void generate(count); }} onRetry={!readOnly && conversationConnected && !conversationSubmitting && !analysisRunning ? () => { void reanalyze(); } : undefined} onCopyRequest={copyAnalysisRequest} />
        </div>}
      </div>}
      <div className="project-canvas-composer">
        <ConversationDock
          variant="compact"
          locale={locale}
          value={message}
          attachments={attachments}
          readOnly={readOnly}
          busy={conversationSubmitting || Boolean(analysisTask?.state === 'queued' || analysisTask?.state === 'running')}
          conversationConnected={conversationConnected}
          designer={designer}
          designerOptions={designerOptions}
          onDesignerChange={onDesignerChange}
          generationRatio={project.generationRatio ?? 'original'}
          onGenerationRatioChange={onGenerationRatioChange}
          textareaLabel={t(locale, '设计需求', 'Design request')}
          placeholder={t(locale, '描述你想生成的设计…', 'Describe the design you want…')}
          submitLabel={t(locale, '发送', 'Send')}
          onValueChange={setMessage}
          onAttachmentsChange={(next) => {
            setAttachments(next);
            setReferencedAssetIds(next.flatMap((attachment) => attachment.assetId ? [attachment.assetId] : []));
          }}
          referencedAssetCount={referencedAssetIds.length}
          onSubmit={() => { void submit(); }}
          notify={notify}
        />
        {analysisOpen && <div className="project-canvas-analysis-presence" data-testid="project-canvas-analysis-presence" data-mode={analysisPresenceMode} aria-live="polite">
          <div
            className="project-canvas-analysis-presence__visual"
            role="status"
            aria-label={analysisRunning
              ? t(locale, '正在分析', 'Analyzing')
              : analysisPresenceMode === 'working'
                ? t(locale, '正在处理设计', 'Working on the design')
                : t(locale, '神经簇智体待命', 'Neural presence idle')}
          >
          <NeuralPresence mode={analysisPresenceMode} compact connected={conversationConnected} />
          </div>
        </div>}
      </div>

    </section>
  );
};
