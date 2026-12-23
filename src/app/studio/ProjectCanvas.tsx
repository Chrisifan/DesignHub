import { useToolActivities } from './use-tool-activities';
import type { ToolActivity } from '../../features/delivery/tool-activity';
import { ImageContextMenu, type ImageMenuAction } from './ImageContextMenu';
import { ExportFileLink } from './ExportFileLink';
import { updatePreparation } from '../updates/preparation';
import { psdExportStore } from './psd-export-store';
import { mergeLiveTaskSnapshots } from './task-polling';
import { orderDrawingOutputs } from './drawing-output-order';
import type { DrawingImageCount } from '../../features/agent/drawing-count';
import { DrawingQuestionCard } from './DrawingQuestion';
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ComponentProps, type Dispatch, type Ref, type SetStateAction } from 'react';
import type { ConversationImageAttachment } from '../../features/agent/task-service';
import type { ProjectDesign, ProjectCanvasLayout } from '../../features/projects/metadata';
import { type ProjectGenerationRatio } from '../../features/projects/size';
import { type TaskRecord } from '../../features/tasks/state';
import { createScene, type DesignScene } from '../../features/canvas/scene';
import type { Region } from '../../features/canvas/selection';
import { defaultToolParams, getToolDefinition, imageTools, validateToolParams, type ImageTool, type ToolParams } from '../../features/image-tools/target';
import { ToolInspector, ToolInspectorActions } from '../../features/image-tools/ToolInspector';
import type { NormalizedWatermarkRegion } from '../../features/image-tools/watermark-detection';
import { getDesktopApi } from '../../platform/runtime';
import type { Locale } from '../i18n';
import type { PersonaProfile } from './personas';
import type { Project } from './types';
import { ConversationApprovalTray, ConversationDock, type ConversationDockApproval, type ConversationDockAttachment } from './ConversationDock';
import { AgentTimeline } from './AgentTimeline';
import { agentCanvasNodes } from './agent-canvas-nodes';
import { imageToolCopy } from './image-tool-copy';
import { useDesignConversation } from './use-design-conversation';
import { readPaneWidth, savePaneWidth, usePaneResize } from './use-pane-resize';
import { layoutProjectDesigns, ProjectCanvasStage } from './ProjectCanvasStage';
import { Button, Icon, IconButton, t } from './ui';
import './workbench.css';
import './project-canvas.css';
import './project-workspace.css';
import { readImageFile } from '../../features/assets/image-input';
import type { ManagedAsset } from '../../features/assets/import-assets';
import { itemErrorMessage } from '../../features/image-tools/image-tools-copy';
import { type PresenceMode } from '../previews/AgentConstellationPreview';
import { getForegroundPresenceTask, getObservedTerminalOutcome } from './neural-presence-state';

type ProjectCanvasProps = {
  defaultImageCount?: DrawingImageCount;
  onDefaultImageCountChange?: (count: DrawingImageCount) => void;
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
  onDetectWatermarks?: (input: { sourceAssetId: string; requestId?: string }) => Promise<NormalizedWatermarkRegion[]>;
  onSubmitConversation: (message: string, attachments: ConversationImageAttachment[], context?: { analysisThreadId?: string; conversationParentTaskId?: string; referencedAssetIds?: string[]; defaultImageCount?: DrawingImageCount }) => Promise<TaskRecord | null>;
  onSubmitDesignGeneration?: (conversationTaskId: string, generationRatio: ProjectGenerationRatio, count: 1 | 3) => Promise<TaskRecord | null>;
};


const canvasLayoutSaveDelayMs = 250;

type ProjectConversationDraft = { value: string; setValue: Dispatch<SetStateAction<string>> };

const ProjectConversationDock = ({ ref, ...props }: Omit<ComponentProps<typeof ConversationDock>, 'value' | 'onValueChange'> & {
  ref: Ref<ProjectConversationDraft>;
}) => {
  const [value, setValue] = useState('');
  useImperativeHandle(ref, () => ({ value, setValue }), [value]);
  return <ConversationDock {...props} value={value} onValueChange={setValue} />;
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

const isImageToolTask = (task: TaskRecord): boolean => Boolean(task.tool) || task.capability === 'image-editing' || task.capability === 'local-transform';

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

export const getAnalysisHistory = (
  tasks: TaskRecord[],
  threadId: string | undefined,
  displayedTask?: TaskRecord,
): TaskRecord[] => {
  const activeThreadId = threadId ?? displayedTask?.analysisThreadId;
  const history = tasks.filter((task) => (
    (task.capability === 'conversation' || task.agentTurn)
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
  .filter((task) => task.capability === 'conversation' || task.agentTurn)
  .sort((a, b) => (
    (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || b.id.localeCompare(a.id)
  ))[0];

type AnalysisDockView = 'presence' | 'history' | 'thinking' | 'working' | 'result';

export const ProjectCanvas = ({ defaultImageCount = 1, onDefaultImageCountChange, locale, project, libraryId, readOnly, conversationConnected, designer, designerOptions = [], focusDesignId, onCanvasLayoutChange, onDesignerChange, onDesignsChange, onGenerationRatioChange, notify, onBack, onRename, onDuplicate, categories = [], onSetCategory, onConnections, onSubmitImageTask, onDetectWatermarks, onSubmitConversation }: ProjectCanvasProps) => {
  const [agentFocusDesignId, setAgentFocusDesignId] = useState<string>();
  const [dismissedQuestionId, setDismissedQuestionId] = useState<string>();
  const [focusedTurnId, setFocusedTurnId] = useState<string>();
  const [panelLayout, setPanelLayout] = useState<'split' | 'chat' | 'canvas'>('split');
  const toolActivities = useToolActivities(libraryId, project.id);
  const [canvasExports, setCanvasExports] = useState<Array<{ libraryId: string; projectId: string; path: string }>>([]);
  const visibleExports = canvasExports.filter((entry) => entry.libraryId === libraryId && entry.projectId === project.id);
  const [chatWidth, setChatWidth] = useState(() => readPaneWidth('designhub.chat.width', 380, 300, 650));
  const panelsRef = useRef<HTMLDivElement>(null);
  const [chatMaxWidth, setChatMaxWidth] = useState(650);
  const visibleChatWidth = Math.min(chatWidth, chatMaxWidth);
  const chatResize = usePaneResize(visibleChatWidth, (width) => { setChatWidth(width); savePaneWidth('designhub.chat.width', width); }, 300, chatMaxWidth);
  useEffect(() => {
    const panels = panelsRef.current;
    if (!panels) return;
    const update = (): void => {
      const width = panels.getBoundingClientRect().width;
      if (width > 0) setChatMaxWidth(Math.max(300, Math.min(650, Math.floor(width * 0.48))));
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(panels);
    return () => observer.disconnect();
  }, []);
  const [designs, setDesigns] = useState<ProjectDesign[]>(project.designs ?? []);
  const designsRef = useRef(designs);
  designsRef.current = designs;
  const onDesignsChangeRef = useRef(onDesignsChange);
  onDesignsChangeRef.current = onDesignsChange;
  const onCanvasLayoutChangeRef = useRef(onCanvasLayoutChange);
  onCanvasLayoutChangeRef.current = onCanvasLayoutChange;
  const [removingReference, setRemovingReference] = useState(false);
  const [layout, setLayout] = useState<ProjectCanvasLayout | undefined>(project.canvasLayout);
  const [selectedDesignIds, setSelectedDesignIds] = useState<string[]>(project.canvasLayout?.selectedDesignIds ?? []);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [conversationSubmitting, setConversationSubmitting] = useState(false);
  const designConversation = useDesignConversation({ libraryId, projectId: project.id, readOnly, notify });
  const [imageMenu, setImageMenu] = useState<{ designId: string; point: { x: number; y: number } }>();
  const [activeTool, setActiveTool] = useState<ImageTool | null>(null);
  const [toolParams, setToolParams] = useState<ToolParams>({});
  const [backgroundAssets, setBackgroundAssets] = useState<ManagedAsset[]>([]);
  const [watermarkPreviewUrl, setWatermarkPreviewUrl] = useState<string>();
  const [watermarkFailureMessage, setWatermarkFailureMessage] = useState('');
  const [detectingWatermark, setDetectingWatermark] = useState<{ id: string; design: ProjectDesign } | null>(null);
  const [stoppingWatermark, setStoppingWatermark] = useState(false);
  const [imageToolNodeIds, setImageToolNodeIds] = useState<Record<string, string>>({});
  const watermarkAttemptRef = useRef<{ libraryId?: string; projectId: string; design: ProjectDesign; params: ToolParams; taskId?: string; nodeId: string; knownTaskIds: Set<string> } | null>(null);
  const [toolRegions, setToolRegions] = useState<Region[]>([]);
  const [imageToolSubmitting, setImageToolSubmitting] = useState(false);
  const draftRef = useRef<ProjectConversationDraft>(null);
  const [attachments, setAttachments] = useState<ConversationDockAttachment[]>([]);
  const [threadId, setThreadId] = useState<string>();
  const [latestConversation, setLatestConversation] = useState<TaskRecord>();
  const [analysisThinking, setAnalysisThinking] = useState(false);
  const [terminalPresenceFeedback, setTerminalPresenceFeedback] = useState<{ taskId: string; mode: Extract<PresenceMode, 'success' | 'failure'> } | null>(null);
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
  const layoutSavePromiseRef = useRef<Promise<void> | null>(null);
  const failedLayoutSavesRef = useRef(new Set<string>());
  const drainLayoutSavesRef = useRef<() => void>(() => undefined);
  const localLayoutAuthorityRef = useRef<Set<string>>(new Set());
  const layoutMutationVersionRef = useRef(0);
  const projectScopeRef = useRef({ libraryId, projectId: project.id });
  useEffect(() => {
    const scope = projectScopeRef.current;
    return () => {
      if (projectScopeRef.current === scope) projectScopeRef.current = { ...scope };
    };
  }, [libraryId, project.id]);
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
      const request = save(pending).then((result) => {
        if (!result) failedLayoutSavesRef.current.add(key);
        else failedLayoutSavesRef.current.delete(key);
      }, () => { failedLayoutSavesRef.current.add(key); });
      layoutSavePromiseRef.current = request.then(() => {
        layoutSavePromiseRef.current = null;
        finish();
      });
    } catch {
      failedLayoutSavesRef.current.add(key);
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

  useEffect(() => updatePreparation.register(async () => {
    for (const timer of layoutSaveTimersRef.current.values()) window.clearTimeout(timer);
    layoutSaveTimersRef.current.clear();
    for (const queued of queuedLayoutSavesRef.current.values()) queued.ready = true;
    drainLayoutSavesRef.current();
    while (layoutSavePromiseRef.current) await layoutSavePromiseRef.current;
    if (failedLayoutSavesRef.current.size || queuedLayoutSavesRef.current.size) throw new Error('CANVAS_SAVE_FAILED');
  }), []);

  const refresh = useCallback(async () => {
    if (!libraryId) return;
    const scope = projectScopeRef.current;
    const mutationVersion = layoutMutationVersionRef.current;
    const key = canvasLayoutSaveKey(libraryId, project.id);
    const hadLayoutWrite = localLayoutAuthorityRef.current.has(key)
      || queuedLayoutSavesRef.current.has(key)
      || isLayoutSaveForProject(inFlightLayoutSaveRef.current, libraryId, project.id);
    const api = getDesktopApi();
    const input = { libraryId, projectId: project.id };
    const canvas = api.getProjectMetadata
      ? api.getProjectMetadata(libraryId, project.id).then((metadata) => ({
        designs: metadata ? metadata.designs ?? [] : null,
        layout: metadata?.canvasLayout,
      }))
      : Promise.all([api.listProjectDesigns?.(input), api.loadProjectCanvasLayout?.(input)])
        .then(([designs, layout]) => ({ designs, layout }));
    const [{ designs: nextDesigns, layout: nextLayout }, nextTasks] = await Promise.all([canvas, api.listTasks?.(libraryId)]);
    if (projectScopeRef.current !== scope) return;
    if (nextDesigns) {
      const ordered = orderDrawingOutputs(nextDesigns, nextTasks ?? []);
      setDesigns(ordered);
      onDesignsChangeRef.current?.(ordered);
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
      setTasks((current) => mergeLiveTaskSnapshots(current, projectTasks));
      setLatestConversation((current) => current && projectTasks.some((task) => task.id === current.id) ? current : persistedLatest);
      setThreadId((current) => current ?? persistedLatest?.analysisThreadId);
    }
  }, [project.id, libraryId]);
  useEffect(() => { void refresh(); const timer = window.setInterval(() => { void refresh(); }, 1200); return () => window.clearInterval(timer); }, [refresh]);
  const hasLiveAgent = designConversation.running || tasks.some((task) => task.agentTurn && ['running', 'queued'].includes(task.state)) || Boolean(latestConversation?.agentTurn && ['running', 'queued'].includes(latestConversation.state) && !tasks.some((task) => task.id === latestConversation.id));
  useEffect(() => {
    if (!libraryId || !hasLiveAgent) return;
    let disposed = false;
    let timer: number | undefined;
    const scope = projectScopeRef.current;
    const poll = async () => {
      try {
        const snapshot = await getDesktopApi().listTasks?.(libraryId);
        if (!disposed && projectScopeRef.current === scope && snapshot) {
          const projectTasks = snapshot.filter((task) => task.source?.kind === 'project' && task.source.id === project.id);
          const hasNewOutput = projectTasks.some((task) => task.generationSlots?.some((slot) => slot.state === 'completed' && slot.assetId
            && !designsRef.current.some((design) => design.sourceTaskId === task.id && design.assetId === slot.assetId)));
          // Transfer slot coordinates with their images before the faster task poll removes placeholders.
          if (hasNewOutput) await refresh();
          else setTasks((current) => mergeLiveTaskSnapshots(current, projectTasks));
        }
      } catch { /* The regular refresh reports task access errors; keep the latest visible process. */ }
      if (!disposed) timer = window.setTimeout(() => { void poll(); }, 200);
    };
    void poll();
    return () => { disposed = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [hasLiveAgent, libraryId, project.id, refresh]);

  useEffect(() => {
    setAttachments([]);
    setReferencedAssetIds([]);
    setTasks([]);
    setThreadId(undefined);
    setLatestConversation(undefined);
    setDesigns(project.designs ?? []);
    setLayout(project.canvasLayout);
    setSelectedDesignIds(project.canvasLayout?.selectedDesignIds ?? []);
    setConversationSubmitting(false);
    setAnalysisThinking(false);
    setActiveTool(null);
    setImageMenu(undefined);
    setDetectingWatermark(null);
    setImageToolNodeIds({});
    setWatermarkFailureMessage('');
    setTerminalPresenceFeedback(null);
    presenceTaskStatesRef.current.clear();
    presenceTaskSnapshotReadyRef.current = false;
    foregroundPresenceTaskIdRef.current = undefined;
    if (terminalPresenceTimerRef.current !== undefined) {
      window.clearTimeout(terminalPresenceTimerRef.current);
      terminalPresenceTimerRef.current = undefined;
    }
    if (libraryId) localLayoutAuthorityRef.current.delete(canvasLayoutSaveKey(libraryId, project.id));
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
    ?? (threadId ? tasks.filter((task) => (task.capability === 'conversation' || task.agentTurn) && task.analysisThreadId === threadId).sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))[0] : undefined);
  const analysisTask = latestAnalysisTask;
  const designGenerationBusy = tasks.some((task) => task.capability === 'design-generation' && (task.state === 'queued' || task.state === 'running'));
  const designTasks = tasks.filter((task) => task.capability === 'design-generation');
  const agentNodes = agentCanvasNodes(designConversation.runs, designs, libraryId, project.id);
  const pendingDesigns = [
    ...agentNodes.pending,
    ...designTasks.filter((task) => ['running', 'queued'].includes(task.state) && (!task.agentTurn || task.agentPlan && ['generate', 'edit'].includes(task.agentPlan.action) || task.agentEvents?.some((event) => event.kind === 'generation'))).flatMap((task) => task.generationSlots?.filter((slot) => slot.state === 'queued' || slot.state === 'running').map((slot) => ({ id: `${task.id}-${slot.id}`, rowKey: task.id, width: task.designContext?.canvas.width ?? 1080, height: task.designContext?.canvas.height ?? 1440 })) ?? []),
    ...getPendingCanvasDesigns(tasks.filter((task) => !task.requestId.startsWith('agent-child-') && !agentNodes.taskIds.has(task.id)), designs.filter((design) => design.kind !== 'reference')).map((pending) => ({ ...pending, id: imageToolNodeIds[pending.id] ?? pending.id })),
    ...(detectingWatermark && !Object.values(imageToolNodeIds).includes(detectingWatermark.id) ? [{ id: detectingWatermark.id, anchorId: detectingWatermark.design.id, rowKey: detectingWatermark.design.sourceTaskId, width: detectingWatermark.design.width, height: detectingWatermark.design.height, status: 'running' as const }] : []),
  ];
  const selectedReferences = designs.filter((design) => selectedDesignIds.includes(design.id) && design.kind === 'reference');
  const selectedDesigns = designs.filter((design) => selectedDesignIds.includes(design.id));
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
  const designNodeIds = { ...generationDesignNodeIds(tasks, contentDesigns), ...agentNodes.nodeIds };
  contentDesigns.forEach((design) => {
    const task = imageToolTaskForDesign(tasks, design);
    if (task && imageToolNodeIds[task.id]) designNodeIds[design.id] = imageToolNodeIds[task.id]!;
  });
  const analysisHistory = getAnalysisHistory(tasks, threadId, analysisTask);
  const analysisRunning = analysisThinking || analysisTask?.state === 'queued' || analysisTask?.state === 'running';
  const presenceTasks = analysisTask && !tasks.some((task) => task.id === analysisTask.id) ? [...tasks, analysisTask] : tasks;
  const foregroundPresenceTask = getForegroundPresenceTask(presenceTasks, threadId);
  const imageToolBusy = Boolean(detectingWatermark) || imageToolSubmitting;
  const waitingAgentApproval = designConversation.runs.some((run) => run.state === 'waiting-approval' && run.approvals.some((approval) => approval.state === 'pending'));
  const presenceBusy = Boolean(designConversation.running || analysisRunning || imageToolBusy || foregroundPresenceTask?.mode === 'working');
  const hasAnalysisHistory = analysisHistory.length > 0;
  const analysisDockView: AnalysisDockView = presenceBusy
    ? imageToolBusy || foregroundPresenceTask?.mode === 'working' ? 'working' : 'thinking'
    : !hasAnalysisHistory
      ? 'presence'
      : 'result';
  const analysisPresenceMode: PresenceMode = (imageToolBusy ? 'working' : undefined)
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
    if ((analysisTask && analysisTask.state !== 'queued' && analysisTask.state !== 'running') || (!analysisTask && !conversationSubmitting)) setAnalysisThinking(false);
  }, [analysisTask?.id, analysisTask?.state, conversationSubmitting]);
  const questionTask = latestAnalysisTask?.state === 'completed' && latestAnalysisTask.agentPlan?.action === 'clarify' ? latestAnalysisTask : undefined;
  const pendingAgentApprovals: ConversationDockApproval[] = designConversation.runs.flatMap((run) => run.approvals
    .filter((approval) => approval.state === 'pending')
    .map((approval) => ({
      runId: run.id,
      approvalId: approval.id,
      label: approval.reason === 'AGENT_BUDGET_EXCEEDED'
        ? t(locale, '此操作需要提高预算上限。', 'This action needs a higher budget limit.')
        : approval.reason === 'AGENT_WATERMARK_RIGHTS_REQUIRED'
          ? t(locale, '仅在你拥有移除水印的权利时确认。', 'Approve only if you have the rights to remove the watermark.')
          : t(locale, '此操作需要确认后继续。', 'This action needs approval before continuing.'),
      ...(approval.requestedLimits ? { currentLimits: Object.fromEntries(Object.keys(approval.requestedLimits).map((key) => [key, run.budget.limits[key as keyof typeof run.budget.limits]])) } : {}),
      ...(approval.requestedLimits ? { requestedLimits: approval.requestedLimits } : {}),
    })));
  const submit = async (answerOverride?: string): Promise<boolean> => {
    const draft = draftRef.current?.value ?? '';
    const setDraft = draftRef.current?.setValue;
    const text = answerOverride ?? draft;
    if (readOnly || conversationSubmitting || designConversation.sending || !text.trim()) return false;
    if (designConversation.available) {
      const submittedScope = projectScopeRef.current;
      const submittedAttachments = attachments;
      const submittedReferences = referencedAssetIds;
      setConversationSubmitting(true);
      try {
        const positions = Object.fromEntries(Object.entries(layout?.nodes ?? {}).filter(([id]) => designs.some(design => design.id === id)).slice(0, 128));
        const selected = selectedDesigns.length === 1 ? selectedDesigns[0] : undefined;
        const selection = activeTool && selected && toolRegions.length > 0
          ? { designId: selected.id, regions: toolRegions.slice(0, 64).map(region => ({
            x: Math.floor(region.x), y: Math.floor(region.y),
            width: Math.ceil(region.x + region.width) - Math.floor(region.x),
            height: Math.ceil(region.y + region.height) - Math.floor(region.y),
          })) } : undefined;
        const canvas = { selectedDesignIds: selectedDesigns.slice(0, 64).map(design => design.id), positions, ...(selection ? { selection } : {}) };
        const sent = await designConversation.send(text, submittedAttachments, submittedReferences, { imageCount: defaultImageCount, generationRatio: project.generationRatio ?? 'original' }, canvas);
        if (projectScopeRef.current !== submittedScope) return false;
        if (sent) {
          if (answerOverride === undefined) setDraft?.((current) => current === draft ? '' : current);
          setAttachments((current) => current === submittedAttachments ? [] : current);
          setReferencedAssetIds((current) => current === submittedReferences ? [] : current);
          void refresh();
        }
        return sent;
      } finally { if (projectScopeRef.current === submittedScope) setConversationSubmitting(false); }
    }
    if (designGenerationBusy || ['running', 'queued'].includes(latestAnalysisTask?.state ?? '')) return false;
    const scope = projectScopeRef.current;
    const currentAttachments = attachments;
    const currentReferencedAssetIds = referencedAssetIds;
    setDraft?.('');
    setAttachments([]);
    setReferencedAssetIds([]);
    setAnalysisThinking(true);
    const userAttachments = currentAttachments.filter((attachment) => !attachment.assetId).map(toAttachment);
    const context = {
      ...(threadId ? { analysisThreadId: threadId, conversationParentTaskId: latestAnalysisTask?.id } : {}),
      ...(referencedAssetIds.length ? { referencedAssetIds } : {}),
    };
    setConversationSubmitting(true);
    try {
      const task = await onSubmitConversation(text, userAttachments, { ...context, defaultImageCount });
      if (projectScopeRef.current !== scope) return false;
      if (task) {
        setThreadId(task.analysisThreadId);
        setLatestConversation(task);
        setAnalysisThinking(task.state === 'queued' || task.state === 'running');
        void refresh();
        if (answerOverride) setDraft?.(draft);
        return true;
      } else {
        setAnalysisThinking(false);
        setDraft?.(draft);
        setAttachments(currentAttachments);
        setReferencedAssetIds(currentReferencedAssetIds);
      }
    } catch {
      if (projectScopeRef.current === scope) {
        setAnalysisThinking(false); setDraft?.(draft); setAttachments(currentAttachments); setReferencedAssetIds(currentReferencedAssetIds);
        notify(t(locale, '请求未能提交，请重试。', 'The request could not be submitted. Try again.'));
      }
    } finally {
      if (projectScopeRef.current === scope) setConversationSubmitting(false);
    }
    return false;
  };
  const configureImageTool = (tool: ImageTool, target?: ProjectDesign): void => {
    const design = target ?? (selectedDesigns.length === 1 ? selectedDesigns[0] : undefined);
    if (!design) {
      notify(t(locale, '请先选择一张图片。', 'Select an image first.'));
      return;
    }
    setPanelLayout((current) => current === 'chat' ? 'split' : current);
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
      if (tool === 'remove-background') void runImageTool(undefined, undefined, tool, params, design);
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
    setStoppingWatermark(false);
    const isCurrent = (): boolean => watermarkAttemptRef.current === attempt
      && projectScopeRef.current.libraryId === libraryId && projectScopeRef.current.projectId === project.id;
    try {
      const candidates = await onDetectWatermarks!({ sourceAssetId: design.assetId, requestId: detectionId });
      if (!isCurrent()) return;
      if (!candidates.length) throw new Error('WATERMARK_NOT_DETECTED');
      const regions = candidates.map((candidate) => {
        const x = Math.min(design.width - 1, Math.max(0, Math.round(candidate.x * design.width)));
        const y = Math.min(design.height - 1, Math.max(0, Math.round(candidate.y * design.height)));
        const right = Math.min(design.width, Math.max(x + 1, Math.round((candidate.x + candidate.width) * design.width)));
        const bottom = Math.min(design.height, Math.max(y + 1, Math.round((candidate.y + candidate.height) * design.height)));
        return { x, y, width: right - x, height: bottom - y };
      });
      setDetectingWatermark((current) => current?.id === detectionId ? null : current);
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
      if (message.includes('CANCELLED') || message.includes('AbortError') || error instanceof Error && error.name === 'AbortError') return;
      const code = message.match(/\b[A-Z][A-Z0-9_]{2,63}\b/u)?.[0];
      setWatermarkFailureMessage(t(locale, '自动去水印失败，请框选区域后重试。', 'Automatic removal failed. Select regions and try again.') + (code ? ' (' + code + ')' : ''));
      setToolParams(params);
      setToolRegions([]);
      setActiveTool('remove-watermark');
    } finally {
      setDetectingWatermark((current) => current?.id === detectionId ? null : current);
    }
  };
  const stopWatermarkDetection = async (): Promise<void> => {
    if (!libraryId || !detectingWatermark || stoppingWatermark) return;
    const id = detectingWatermark.id;
    // Invalidate synchronously: detection may resolve before cancellation IPC returns.
    if (watermarkAttemptRef.current?.nodeId === id) watermarkAttemptRef.current = null;
    setStoppingWatermark(true);
    try {
      const accepted = await getDesktopApi().cancelTask?.(libraryId, id);
      if (!accepted) setDetectingWatermark((current) => current?.id === id ? null : current);
      // The backend releases the detection promise on abort; its finally removes the placeholder.
      void refresh();
    } catch {
      setStoppingWatermark(false);
      notify(t(locale, '停止失败，请重试。', 'Could not stop the task. Try again.'));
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
  const exportSelected = async (targets = selectedDesigns, chooseDirectory = false): Promise<void> => {
    if (targets.length === 0 || !libraryId) return;
    const exported: Array<{ libraryId: string; projectId: string; path: string }> = [];
    for (const design of targets) {
      const now = new Date().toISOString();
      const activity: ToolActivity = { id: crypto.randomUUID(), projectId: project.id, designId: design.id, title: design.title, tool: 'export-image', format: 'png', state: 'running', createdAt: now, updatedAt: now };
      toolActivities.update(activity);
      try {
        const result = await getDesktopApi().exportProjectDesign?.({
          requestId: activity.id,
          ...(chooseDirectory ? { chooseDirectory } : {}),
          libraryId,
          projectId: project.id,
          designId: design.id,
          format: 'png',
          scene: { version: 1, id: design.id, width: design.width, height: design.height, layers: [{ id: design.id, type: 'image', assetId: design.assetId, x: 0, y: 0, width: design.width, height: design.height, rotation: 0, opacity: 1, visible: true, locked: false }] },
        });
        toolActivities.update({ ...activity, state: result ? 'completed' : 'cancelled', updatedAt: new Date().toISOString(), path: result?.path });
        if (result) { exported.push({ libraryId, projectId: project.id, path: result.path }); setCanvasExports([...exported]); }
      } catch (error) {
        toolActivities.update({ ...activity, state: 'failed', updatedAt: new Date().toISOString(), error: error instanceof Error ? error.message : 'EXPORT_FAILED' });
        throw error;
      } finally { void toolActivities.refresh().catch(() => undefined); }
    }
    if (exported.length > 0) notify(t(locale, '设计稿已导出。', 'Design exported.'));
  };

  const copyImage = async (design: ProjectDesign) => {
    if (!libraryId) return;
    try {
      if (!await getDesktopApi().copyProjectImage?.({ libraryId, projectId: project.id, designId: design.id })) throw new Error('COPY_FAILED');
      notify(t(locale, '图片已复制到剪贴板。', 'Image copied to clipboard.'));
      await toolActivities.refresh();
    } catch { notify(t(locale, '复制失败，请重试。', 'Could not copy. Try again.')); }
  };

  const addDesignToConversation = async (designId: string): Promise<void> => {
    const design = designs.find((candidate) => candidate.id === designId);
    if (!design || !libraryId || attachments.some((attachment) => attachment.assetId === design.assetId)) return;
    const bytes = await getDesktopApi().readAsset?.({ libraryId, projectId: project.id, assetId: design.assetId });
    if (!bytes) return;
    setAttachments((current) => current.some((attachment) => attachment.assetId === design.assetId)
      ? current
      : [...current, { assetId: design.assetId, name: design.title || `${design.id}.png`, mimeType: 'image/png', bytes, previewUrl: bytesToDataUrl('image/png', bytes) }]);
    setReferencedAssetIds((current) => current.includes(design.assetId) ? current : [...current, design.assetId]);
  };
  const removeSelectedReferences = async (targets = selectedReferences): Promise<void> => {
    if (readOnly || !libraryId || removingReference || targets.length === 0) return;
    setRemovingReference(true);
    const removed = new Set(targets.map((design) => design.id));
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
  const closeImageMenu = useCallback(() => setImageMenu(undefined), []);
  const openImageMenu = (designId: string, point: { x: number; y: number }) => {
    if (!designs.some((design) => design.id === designId)) return;
    selectDesigns([designId]);
    setActiveTool(null);
    setImageMenu({ designId, point });
  };
  const menuDesign = designs.find((design) => design.id === imageMenu?.designId);
  const imageMenuActions: ImageMenuAction[] = menuDesign ? [
    { id: 'reference', label: t(locale, '添加到对话', 'Add to conversation'), icon: 'message-square', disabled: readOnly || attachments.some((attachment) => attachment.assetId === menuDesign.assetId), run: () => { void addDesignToConversation(menuDesign.id).catch(() => notify(t(locale, '添加图片失败，请重试。', 'Could not add the image. Try again.'))); } },
    { id: 'export', label: t(locale, '导出图片', 'Export image'), icon: 'canvas-export', disabled: !libraryId, run: () => { void exportSelected([menuDesign]).catch((error: unknown) => notify(error instanceof Error && /AGENT_EXPORT_DIRECTORY_(REQUIRED|INVALID)/u.test(error.message) ? t(locale, '请在设置中选择可用的导出目录。', 'Choose an available export folder in Settings.') : t(locale, '导出失败，请重试。', 'Export failed. Try again.'))); } },
    { id: 'export-to', label: t(locale, '导出到…', 'Export to…'), icon: 'folder-open', disabled: !libraryId, run: () => { void exportSelected([menuDesign], true).catch(() => notify(t(locale, '导出失败，请重试。', 'Export failed. Try again.'))); } },
    { id: 'copy', label: t(locale, '复制图片', 'Copy image'), icon: 'copy', disabled: !libraryId, run: () => { void copyImage(menuDesign); } },
    { id: 'export-psd', label: t(locale, '导出分层 PSD', 'Export layered PSD'), icon: 'canvas-export', disabled: !libraryId, run: () => { if (libraryId) psdExportStore.start({ libraryId, projectId: project.id, design: menuDesign }); } },
    { id: 'export-psd-to', label: t(locale, '导出 PSD 到…', 'Export PSD to…'), icon: 'folder-open', disabled: !libraryId, run: () => { if (libraryId) psdExportStore.start({ libraryId, projectId: project.id, design: menuDesign, chooseDirectory: true }); } },
    ...imageTools.map((tool, index) => ({ id: tool, label: t(locale, imageToolCopy[tool].zh, imageToolCopy[tool].en), icon: imageToolCopy[tool].icon, separator: index === 0, disabled: readOnly || imageToolSubmitting || Boolean(detectingWatermark), run: () => configureImageTool(tool, menuDesign) })),
    ...(menuDesign.kind === 'reference' ? [{ id: 'remove-reference', label: t(locale, '移除参考图层', 'Remove reference layer'), icon: 'canvas-remove-reference', separator: true, destructive: true, disabled: readOnly || removingReference, run: () => { void removeSelectedReferences([menuDesign]); } }] : []),
  ] : [];
  return (
    <section className="project-canvas-surface" data-testid="project-canvas" data-analysis-dock-view={analysisDockView} aria-label={t(locale, '设计画布', 'Design canvas')}>
      {imageMenu && menuDesign && <ImageContextMenu key={menuDesign.id} locale={locale} title={menuDesign.title} point={imageMenu.point} actions={imageMenuActions} onClose={closeImageMenu} />}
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
          {readOnly && <span className="workspace-pane__hint">{t(locale, '只读', 'Read only')}</span>}
        </div>
        <div className="workspace-layout-switch" role="group" aria-label={t(locale, '工作区布局', 'Workspace layout')}>
          <IconButton name="message-square" label={t(locale, '仅对话', 'Chat only')} aria-pressed={panelLayout === 'chat'} onClick={() => setPanelLayout('chat')} />
          <IconButton name="panel-left" label={t(locale, '对话与画布', 'Chat and canvas')} aria-pressed={panelLayout === 'split'} onClick={() => setPanelLayout('split')} />
          <IconButton name="image" label={t(locale, '仅画布', 'Canvas only')} aria-pressed={panelLayout === 'canvas'} onClick={() => setPanelLayout('canvas')} />
        </div>
      </div>
      <div ref={panelsRef} className="project-workspace-panels" data-layout={panelLayout} style={{ '--chat-width': `${visibleChatWidth}px` } as import('react').CSSProperties}>
        <section className="project-chat-pane workspace-pane" aria-label={t(locale, '项目对话', 'Project conversation')} hidden={panelLayout === 'canvas'}>
          <header className="workspace-pane__header">
            <span className="workspace-pane__tab"><Icon name="message-square" size={15} />{t(locale, '对话', 'Chat')}</span>
            <div className="workspace-pane__spacer" />
            <span className={`project-chat-status${waitingAgentApproval ? ' project-chat-status--approval' : ''}`} data-testid="project-canvas-analysis-presence" data-mode={waitingAgentApproval ? 'waiting-approval' : analysisPresenceMode} data-busy={presenceBusy} role="status" aria-label={waitingAgentApproval ? t(locale, '等待审批', 'Awaiting approval') : analysisRunning ? t(locale, '正在分析', 'Analyzing') : analysisPresenceMode === 'working' ? t(locale, '正在处理设计', 'Working on the design') : t(locale, '等待输入', 'Ready')}>
              {presenceBusy ? <span className="agent-process-spinner" aria-hidden="true" /> : <Icon name={waitingAgentApproval ? 'circle-alert' : 'check'} size={13} />}
              {waitingAgentApproval ? t(locale, '待确认', 'Needs approval') : presenceBusy ? t(locale, '处理中', 'Working') : t(locale, '就绪', 'Ready')}
            </span>
          </header>
        <AgentTimeline activities={toolActivities.activities} locale={locale} runs={designConversation.runs} notify={notify} onChanged={async () => { await designConversation.refresh(); await refresh(); }} tasks={analysisTask && !tasks.some((task) => task.id === analysisTask.id) ? [...tasks, analysisTask] : tasks} designs={designs} libraryId={libraryId} projectId={project.id} selectedDesignIds={selectedDesignIds} focusedTaskId={focusedTurnId} readOnly={readOnly}
          onImageContextMenu={(design, point) => openImageMenu(design.id, point)}
          onFocusDesign={(design) => { selectDesigns([design.id]); setAgentFocusDesignId(design.id); setPanelLayout('split'); }}
          onCancel={(task) => { if (libraryId) void getDesktopApi().cancelTask?.(libraryId, task.id).then(() => refresh()).catch(() => notify(t(locale, '停止失败，请重试。', 'Could not stop the task.'))); }}
          onRetry={(task, slotId) => { if (!libraryId) return; const request = slotId ? getDesktopApi().retryDesignGenerationSlot?.({ libraryId, taskId: task.id, slotId }) : getDesktopApi().retryTask?.(libraryId, task.id); void request?.then(() => refresh()).catch(() => notify(t(locale, '重试失败，请检查模型连接。', 'Retry failed. Check the model connection.'))); }}
        />
      <div className="project-canvas-composer-stack">
        {designConversation.loadFailed && <p role="alert">{t(locale, '无法加载对话。', 'Could not load the conversation.')} <button type="button" onClick={() => { void designConversation.retry(); }}>{t(locale, '重试', 'Retry')}</button></p>}
        {questionTask?.agentPlan?.question && <>{dismissedQuestionId === questionTask.id && <button className="drawing-question-reopen" type="button" onClick={() => setDismissedQuestionId(undefined)}>{t(locale, '展开问题', 'Show question')}</button>}<DrawingQuestionCard open={dismissedQuestionId !== questionTask.id} key={questionTask.id} locale={locale} content={questionTask.agentPlan.message!} question={questionTask.agentPlan.question} disabled={readOnly || conversationSubmitting || designGenerationBusy} onClose={() => setDismissedQuestionId(questionTask.id)} onAnswer={(answer) => submit(answer)} /></>}
        <ConversationApprovalTray locale={locale} approvals={pendingAgentApprovals} readOnly={readOnly} notify={notify} onResolveApproval={async (approval, approved) => {
          const result = await getDesktopApi().controlAgentRun?.({ libraryId: libraryId!, projectId: project.id, runId: approval.runId, action: approved ? 'approve' : 'reject', approvalId: approval.approvalId });
          if (!result) throw new Error('AGENT_ACTION_UNAVAILABLE');
          await designConversation.refresh();
        }} />
        <div className="project-canvas-composer">
        <ProjectConversationDock
          key={`${libraryId ?? ''}\0${project.id}`}
          ref={draftRef}
          contextUsage={[...designConversation.runs].filter((run) => run.contextUsage).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0]?.contextUsage}
          defaultImageCount={defaultImageCount}
          onDefaultImageCountChange={onDefaultImageCountChange}
          variant="compact"
          locale={locale}
          attachments={attachments}
          readOnly={readOnly}
          busy={designConversation.available ? designConversation.running || conversationSubmitting || designConversation.sending : conversationSubmitting || designGenerationBusy || Boolean(latestAnalysisTask?.state === 'queued' || latestAnalysisTask?.state === 'running')}
          allowBusySubmit={designConversation.available && designConversation.ready && !conversationSubmitting && !designConversation.sending}
          onStop={designConversation.available ? () => { void designConversation.stop(); } : undefined}
          conversationConnected={conversationConnected}
          designer={designer}
          designerOptions={designerOptions}
          onDesignerChange={onDesignerChange}
          generationRatio={project.generationRatio ?? 'original'}
          onGenerationRatioChange={onGenerationRatioChange}
          textareaLabel={t(locale, '设计需求', 'Design request')}
          placeholder={designConversation.available && designConversation.running ? t(locale, '可以继续补充要求或调整方向…', 'Add requirements or change direction…') : questionTask ? t(locale, '选择上方选项，或输入你的回答…', 'Choose an option above or type your answer…') : t(locale, '描述你想生成的设计…', 'Describe the design you want…')}
          submitLabel={t(locale, '发送', 'Send')}
          onAttachmentsChange={(next) => {
            setAttachments(next);
            setReferencedAssetIds(next.flatMap((attachment) => attachment.assetId ? [attachment.assetId] : []));
          }}
          referencedAssetCount={referencedAssetIds.length}
          onSubmit={() => { void submit(); }}
          notify={notify}
        />
        </div>
      </div>
        </section>
        {panelLayout === 'split' && <div className="workspace-resizer project-chat-resizer" role="separator" tabIndex={0} aria-label={t(locale, '调整对话宽度', 'Resize conversation')} aria-orientation="vertical" aria-valuemin={300} aria-valuemax={chatMaxWidth} aria-valuenow={visibleChatWidth} {...chatResize} />}
        <section className="project-image-pane workspace-pane" aria-label={t(locale, '图片画布', 'Image canvas')} hidden={panelLayout === 'chat'}>
          <header className="workspace-pane__header"><span className="workspace-pane__tab"><Icon name="image" size={15} />{t(locale, '画布', 'Canvas')}</span><span className="workspace-pane__count">{designs.length}</span><div className="workspace-pane__spacer" /><span className="workspace-pane__hint">{t(locale, '右键图片使用工具 · 双击添加到对话', 'Right-click for tools · Double-click to reference')}</span></header>
          <div className="project-image-pane__stage">
          {visibleExports.length > 0 && <div className="canvas-export-results" role="status" aria-label={t(locale, '导出结果', 'Export results')}><span>{t(locale, `已导出 ${visibleExports.length} 个文件`, `Exported ${visibleExports.length} ${visibleExports.length === 1 ? 'file' : 'files'}`)}</span><ul>{visibleExports.map((entry) => <li key={entry.path}><ExportFileLink {...entry} locale={locale} showCopy /></li>)}</ul><IconButton name="x" label={t(locale, '关闭导出结果', 'Dismiss export results')} onClick={() => setCanvasExports([])} /></div>}
      {detectingWatermark && <div className="project-canvas-tool-panel__heading" role="status" aria-label={t(locale, '正在识别水印', 'Detecting watermarks')}><span>{stoppingWatermark ? t(locale, '正在停止…', 'Stopping…') : t(locale, '正在识别水印…', 'Detecting watermarks…')}</span><Button disabled={stoppingWatermark} onClick={() => { void stopWatermarkDetection(); }}>{stoppingWatermark ? t(locale, '正在停止…', 'Stopping…') : t(locale, '停止识别', 'Stop detection')}</Button></div>}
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
          onToolChange={(tool) => configureImageTool(tool)}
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
          <Button icon="copy" disabled={!libraryId} onClick={() => { void copyImage(selectedDesigns[0]!); }}>{t(locale, '复制图片', 'Copy image')}</Button>
          <ToolInspectorActions tool={activeTool} locale={locale} readOnly={readOnly || imageToolSubmitting} regions={toolRegions} onApplyRegion={setToolRegions} onCancelRegion={() => setActiveTool(null)} onClearRegion={() => setToolRegions([])} onRun={(regions) => { void runImageTool(regions); }} />
        </div>
      </div>}
      <ProjectCanvasStage
        libraryId={libraryId}
        projectId={project.id}
        designs={designs}
        focusDesignId={agentFocusDesignId ?? focusDesignId}
        viewport={layout?.viewport}
        initialNodes={layout?.nodes}
        selectedDesignIds={selectedDesignIds}
        designRowKeys={designRowKeys}
        designAnchors={designAnchors}
        designNodeIds={designNodeIds}
        pendingDesigns={pendingDesigns}
        readOnly={readOnly}
        onSelect={(designId) => { closeImageMenu(); selectDesigns(designId ? [designId] : []); const design = designs.find((entry) => entry.id === designId); setFocusedTurnId(design?.sourceConversationTaskId ?? design?.sourceTaskId); }}
        onAddToConversation={(designId) => { void addDesignToConversation(designId); }}
        onImageContextMenu={openImageMenu}
        onCanvasBackground={closeImageMenu}
        onLayoutChange={saveLayout}
        onImportImages={importImages}
      />
          </div>
        </section>
      </div>

    </section>
  );
};
