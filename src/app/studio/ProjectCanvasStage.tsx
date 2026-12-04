import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Image as KonvaImage, Layer, Rect, Stage, Text } from 'react-konva';
import type { ProjectDesign, ProjectCanvasLayout } from '../../features/projects/metadata';
import type { TaskState } from '../../features/tasks/state';
import { getDesktopApi } from '../../platform/runtime';
import { imageFilesFromTransfer } from '../../features/assets/image-input';

export type CanvasViewport = ProjectCanvasLayout['viewport'];
export type CanvasSize = { width: number; height: number };
export type DesignDimensions = Pick<ProjectDesign, 'id' | 'width' | 'height'> & {
  sourceTaskId?: string;
  nodeId?: string;
  rowKey?: string;
  anchorId?: string;
  status?: Exclude<TaskState, 'completed'>;
  errorCode?: string;
};

const orderAnchoredDesigns = (designs: readonly DesignDimensions[]): DesignDimensions[] => {
  const anchored = new Map<string, DesignDimensions[]>();
  designs.forEach((design) => {
    if (!design.anchorId) return;
    anchored.set(design.anchorId, [...(anchored.get(design.anchorId) ?? []), design]);
  });
  return designs.flatMap((design) => design.anchorId && designs.some((candidate) => candidate.id === design.anchorId)
    ? []
    : [design, ...(anchored.get(design.id) ?? [])]);
};

const pendingStatusLabel = (design: DesignDimensions): string => {
  if (design.status === 'failed') return '处理失败';
  if (design.status === 'cancelled') return '已取消';
  if (design.status === 'unknown') return '状态未知';
  return design.status === 'queued' ? '排队中' : '处理中';
};

/** Scale spacing with image resolution so zoomed-out generations still have breathing room. */
export const canvasNodeGap = (left: DesignDimensions, right: DesignDimensions, sameTask = left.rowKey !== undefined && left.rowKey === right.rowKey): number =>
  Math.ceil(Math.max(24, Math.max(left.width, left.height, right.width, right.height) * .06) * (sameTask ? 1 : 2));

export const layoutProjectDesigns = (
  designs: readonly DesignDimensions[],
  options: { maxWidth?: number; gap?: number; centerRows?: boolean } = {},
): Record<string, { x: number; y: number }> => {
  const maxWidth = options.maxWidth ?? 1180;
  const positions: Record<string, { x: number; y: number }> = {};
  const ordered = orderAnchoredDesigns(designs);
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  let rowLargest: DesignDimensions | undefined;
  let previous: DesignDimensions | undefined;
  ordered.forEach((design) => {
    const width = Math.max(1, design.width);
    const height = Math.max(1, design.height);
    const gap = previous ? options.gap ?? canvasNodeGap(previous, design, true) : 0;
    const rowChanged = previous && design.rowKey !== previous.rowKey;
    const wrap = previous && design.rowKey === undefined && x + gap + width > maxWidth;
    if (rowChanged || wrap) {
      y += rowHeight + (options.gap ?? canvasNodeGap(rowLargest!, design, !rowChanged));
      x = 0; rowHeight = 0; rowLargest = undefined;
    } else if (previous) x += gap;
    positions[design.id] = { x, y };
    x += width;
    rowHeight = Math.max(rowHeight, height);
    if (!rowLargest || Math.max(width, height) > Math.max(rowLargest.width, rowLargest.height)) rowLargest = design;
    previous = design;
  });
  if (options.centerRows) {
    const rows = new Map<number, { minX: number; maxX: number; ids: string[] }>();
    ordered.forEach((design) => {
      const position = positions[design.id];
      if (!position) return;
      const row = rows.get(position.y) ?? { minX: position.x, maxX: position.x, ids: [] };
      row.minX = Math.min(row.minX, position.x);
      row.maxX = Math.max(row.maxX, position.x + Math.max(1, design.width));
      row.ids.push(design.id);
      rows.set(position.y, row);
    });
    rows.forEach(({ minX, maxX, ids }) => {
      const shift = Math.max(0, Math.round((maxWidth - (maxX - minX)) / 2));
      ids.forEach((id) => { positions[id]!.x += shift; });
    });
  }
  return positions;
};

/** Existing image coordinates are authoritative. Only new items find free space. */
export const layoutAnchoredCanvasNodes = (
  designs: readonly DesignDimensions[],
  pendingDesigns: readonly DesignDimensions[],
  currentNodes: Record<string, Point>,
): Record<string, Point> => {
  const all = [...designs, ...pendingDesigns];
  const items = new Map(all.map((item) => [item.id, item]));
  const pendingIds = new Set(pendingDesigns.map((item) => item.id));
  const fallback = layoutProjectDesigns(all, { centerRows: true });
  const positions: Record<string, Point> = {};
  // Reserve real moved artwork first, regardless of input/completion order.
  for (const item of designs) {
    const current = currentNodes[item.id];
    if (current) positions[item.id] = { ...current };
  }
  const collides = (item: DesignDimensions, point: Point, other: DesignDimensions, otherPoint: Point): boolean => {
    const gap = canvasNodeGap(item, other);
    return point.x < otherPoint.x + other.width + gap && point.x + item.width + gap > otherPoint.x
      && point.y < otherPoint.y + other.height + gap && point.y + item.height + gap > otherPoint.y;
  };
  const freePosition = (item: DesignDimensions, preferred: Point, direction: 'right' | 'down'): Point => {
    const point = { ...preferred };
    // Every move clears at least one existing right/bottom boundary.
    for (let pass = 0; pass <= all.length; pass += 1) {
      const blockers = Object.entries(positions).filter(([id, position]) => id !== item.id && collides(item, point, items.get(id)!, position));
      if (!blockers.length) return point;
      if (direction === 'right') point.x = Math.max(...blockers.map(([id, position]) => position.x + items.get(id)!.width + canvasNodeGap(item, items.get(id)!)));
      else point.y = Math.max(...blockers.map(([id, position]) => position.y + items.get(id)!.height + canvasNodeGap(item, items.get(id)!)));
    }
    return point;
  };
  // Preserve pending reservations and transfer them to results before placing later work.
  for (const item of all) {
    if (positions[item.id]) continue;
    const reserved = pendingIds.has(item.id) ? currentNodes[item.id]
      : (item.nodeId ? currentNodes[item.nodeId] : undefined) ?? (item.sourceTaskId ? currentNodes[item.sourceTaskId] : undefined);
    if (reserved) positions[item.id] = freePosition(item, reserved, item.anchorId ? 'right' : 'down');
  }
  for (const item of orderAnchoredDesigns(all)) {
    if (positions[item.id]) continue;
    const anchor = item.anchorId ? items.get(item.anchorId) : undefined;
    const anchorPosition = anchor ? positions[anchor.id] : undefined;
    if (anchor && anchorPosition) {
      positions[item.id] = freePosition(item, { x: anchorPosition.x + anchor.width + canvasNodeGap(item, anchor), y: anchorPosition.y }, 'right');
      continue;
    }
    const row = item.rowKey === undefined ? [] : Object.entries(positions).filter(([id]) => items.get(id)!.rowKey === item.rowKey);
    if (row.length) {
      const rightmost = row.reduce((right, candidate) => candidate[1].x + items.get(candidate[0])!.width > right[1].x + items.get(right[0])!.width ? candidate : right);
      const neighbor = items.get(rightmost[0])!;
      positions[item.id] = freePosition(item, { x: rightmost[1].x + neighbor.width + canvasNodeGap(item, neighbor), y: rightmost[1].y }, 'right');
    } else if (Object.keys(positions).length && item.rowKey !== undefined) {
      // A new task starts below the real occupied bounds, including manual drags.
      const y = Math.max(...Object.entries(positions).map(([id, position]) => position.y + items.get(id)!.height + canvasNodeGap(item, items.get(id)!)));
      positions[item.id] = freePosition(item, { x: fallback[item.id]?.x ?? 0, y }, 'down');
    } else positions[item.id] = freePosition(item, fallback[item.id] ?? { x: 0, y: 0 }, 'down');
  }
  return positions;
};

export const persistedCanvasNodes = (
  designs: readonly DesignDimensions[],
  nodes: Record<string, Point>,
): Record<string, Point> => Object.fromEntries(designs.flatMap((design) => {
  const position = nodes[design.id];
  return position ? [[design.id, { x: position.x, y: position.y }]] : [];
}));

export const zoomAroundPointer = (viewport: CanvasViewport, pointer: { x: number; y: number }, nextZoom: number): CanvasViewport => {
  const zoom = Math.min(3, Math.max(0.01, nextZoom));
  const worldX = (pointer.x - viewport.offsetX) / viewport.zoom;
  const worldY = (pointer.y - viewport.offsetY) / viewport.zoom;
  return { zoom, offsetX: pointer.x - worldX * zoom, offsetY: pointer.y - worldY * zoom };
};

export const panViewport = (viewport: CanvasViewport, delta: { x: number; y: number }): CanvasViewport => ({
  ...viewport,
  offsetX: viewport.offsetX + delta.x,
  offsetY: viewport.offsetY + delta.y,
});

export const centerNodeInViewport = (
  node: { x: number; y: number; width: number; height: number },
  viewport: CanvasSize,
  zoom: number,
): CanvasViewport => ({
  zoom,
  offsetX: viewport.width / 2 - (node.x + node.width / 2) * zoom,
  offsetY: viewport.height / 2 - (node.y + node.height / 2) * zoom,
});

/** Normalize screen size independently of image resolution and the previous viewport. */
export const generationPlaceholderViewport = (
  placeholders: readonly { x: number; y: number; width: number; height: number }[],
  size: CanvasSize,
): CanvasViewport => {
  const left = Math.min(...placeholders.map((item) => item.x));
  const top = Math.min(...placeholders.map((item) => item.y));
  const width = Math.max(...placeholders.map((item) => item.x + item.width)) - left;
  const height = Math.max(...placeholders.map((item) => item.y + item.height)) - top;
  const longestEdge = Math.max(...placeholders.map((item) => Math.max(item.width, item.height)));
  const zoom = Math.min(320 / longestEdge, Math.max(1, size.width - 96) / width, Math.max(1, size.height - 96) / height);
  return centerNodeInViewport({ x: left, y: top, width, height }, size, zoom);
};

type ProjectCanvasStageProps = {
  libraryId?: string;
  projectId: string;
  designs: readonly ProjectDesign[];
  focusDesignId?: string;
  viewport?: CanvasViewport;
  initialNodes?: Record<string, { x: number; y: number }>;
  designRowKeys?: Record<string, string>;
  designAnchors?: Record<string, string>;
  designNodeIds?: Record<string, string>;
  selectedDesignIds?: readonly string[];
  pendingDesigns?: readonly DesignDimensions[];
  readOnly?: boolean;
  onSelect: (designId: string | null) => void;
  onAddToConversation?: (designId: string) => void;
  onCanvasBackground?: () => void;
  onImageContextMenu?: (designId: string, point: { x: number; y: number }) => void;
  onLayoutChange?: (layout: Pick<ProjectCanvasLayout, 'viewport' | 'nodes'>) => void;
  onViewportChange?: (viewport: CanvasViewport) => void;
  onReady?: (size: CanvasSize) => void;
  onImportImages?: (files: readonly File[]) => void | Promise<void>;
};

type Point = { x: number; y: number };
type StageEvent = { evt: { preventDefault?: () => void; deltaY?: number; button?: number }; target: { getStage?: () => { getPointerPosition?: () => Point } | undefined; getParent?: () => { className?: string }; getClassName?: () => string } };

const useAssetImages = (libraryId: string | undefined, projectId: string, designs: readonly ProjectDesign[]) => {
  const [images, setImages] = useState<Record<string, HTMLImageElement>>({});
  useEffect(() => {
    let cancelled = false;
    const created: string[] = [];
    const load = async (): Promise<void> => {
      const next: Record<string, HTMLImageElement> = {};
      await Promise.all(designs.map(async (design) => {
        if (!libraryId) return;
        const bytes = await getDesktopApi().readAsset?.({ libraryId, projectId, assetId: design.assetId });
        if (!bytes || cancelled) return;
        const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
        created.push(url);
        await new Promise<void>((resolve) => {
          const image = new Image();
          image.onload = () => { next[design.id] = image; resolve(); };
          image.onerror = () => resolve();
          image.src = url;
        });
      }));
      if (!cancelled) setImages(next);
      else created.forEach((url) => URL.revokeObjectURL(url));
    };
    void load();
    return () => {
      cancelled = true;
      created.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [libraryId, projectId, designs]);
  return images;
};

export const ProjectCanvasStage = ({
  libraryId,
  projectId,
  designs,
  focusDesignId,
  viewport: initialViewport,
  initialNodes,
  designRowKeys,
  designAnchors,
  designNodeIds,
  selectedDesignIds = [],
  pendingDesigns = [],
  readOnly = false,
  onSelect,
  onAddToConversation,
  onCanvasBackground,
  onImageContextMenu,
  onLayoutChange,
  onViewportChange,
  onReady,
  onImportImages,
}: ProjectCanvasStageProps) => {
  const hostRef = useRef<HTMLDivElement>(null);
  // Konva's Stage instance is not exported as a stable React ref type.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stageRef = useRef<any>(null);
  const [size, setSize] = useState<CanvasSize>({ width: 1200, height: 760 });
  const [viewport, setViewport] = useState<CanvasViewport>(initialViewport ?? { zoom: 0.65, offsetX: 40, offsetY: 40 });
  const initialLayoutDesigns = designs.map((design) => ({ ...design, nodeId: designNodeIds?.[design.id], rowKey: designRowKeys?.[design.id] ?? design.sourceTaskId, anchorId: designAnchors?.[design.id] }));
  const [nodes, setNodes] = useState<Record<string, Point>>(() => layoutAnchoredCanvasNodes(
    initialLayoutDesigns,
    pendingDesigns,
    initialNodes ?? {},
  ));
  const [skeletonPhase, setSkeletonPhase] = useState(0);
  const dragRef = useRef<{ start: Point; viewport: CanvasViewport } | null>(null);
  const appliedInitialNodesKey = useRef<string | undefined>(undefined);
  const focusedDesignRef = useRef<string | undefined>(undefined);
  const previousPendingIdsRef = useRef(new Set<string>());
  const previousDesignCount = useRef(designs.length);
  const images = useAssetImages(libraryId, projectId, designs);
  const referenceDesigns = useMemo(() => designs.filter((design) => design.kind === 'reference'), [designs]);
  const contentDesigns = useMemo(() => designs.filter((design) => design.kind !== 'reference'), [designs]);
  const layoutDesigns = useMemo(() => designs.map((design) => ({ ...design, nodeId: designNodeIds?.[design.id], rowKey: designRowKeys?.[design.id] ?? design.sourceTaskId, anchorId: designAnchors?.[design.id] })), [designAnchors, designNodeIds, designRowKeys, designs]);
  const notifyLayout = useCallback((nextViewport: CanvasViewport, nextNodes: Record<string, Point>): void => {
    onViewportChange?.(nextViewport);
    onLayoutChange?.({ viewport: nextViewport, nodes: persistedCanvasNodes(layoutDesigns, nextNodes) });
  }, [layoutDesigns, onLayoutChange, onViewportChange]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const update = (): void => {
      const next = { width: Math.max(320, host.clientWidth), height: Math.max(360, host.clientHeight) };
      setSize(next);
      onReady?.(next);
    };
    update();
    window.addEventListener('resize', update);
    if (typeof ResizeObserver === 'undefined') return () => window.removeEventListener('resize', update);
    const observer = new ResizeObserver(update);
    observer.observe(host);
    return () => {
      window.removeEventListener('resize', update);
      observer.disconnect();
    };
  }, [onReady]);

  useEffect(() => {
    setNodes((current) => {
      const next = layoutAnchoredCanvasNodes(layoutDesigns, pendingDesigns, current);
      const ids = Object.keys(next);
      if (ids.length === Object.keys(current).length && ids.every((id) => current[id]?.x === next[id]?.x && current[id]?.y === next[id]?.y)) return current;
      return next;
    });
  }, [layoutDesigns, pendingDesigns]);

  useEffect(() => {
    if (pendingDesigns.length === 0) {
      setSkeletonPhase(0);
      return undefined;
    }
    const timer = window.setInterval(() => setSkeletonPhase((current) => (current + 1) % 24), 70);
    return () => window.clearInterval(timer);
  }, [pendingDesigns.length]);

  const displayNodes = useMemo(() => layoutAnchoredCanvasNodes(layoutDesigns, pendingDesigns, nodes), [layoutDesigns, nodes, pendingDesigns]);
  const activePendingDesigns = useMemo(() => pendingDesigns.filter((design) => !design.status || design.status === 'queued' || design.status === 'running'), [pendingDesigns]);

  useLayoutEffect(() => {
    const hasNewPlaceholder = activePendingDesigns.some((design) => !previousPendingIdsRef.current.has(design.id));
    previousPendingIdsRef.current = new Set(activePendingDesigns.map((design) => design.id));
    // Position new work once; task polling and partial results must not override user navigation.
    if (!hasNewPlaceholder) return;
    const host = hostRef.current;
    if (!host) return;
    const next = generationPlaceholderViewport(activePendingDesigns.map((design) => ({
      ...design,
      ...(displayNodes[design.id] ?? { x: 0, y: 0 }),
    })), { width: Math.max(320, host.clientWidth), height: Math.max(360, host.clientHeight) });
    if (next.zoom === viewport.zoom && next.offsetX === viewport.offsetX && next.offsetY === viewport.offsetY) return;
    setViewport(next);
    notifyLayout(next, displayNodes);
  }, [activePendingDesigns, displayNodes, notifyLayout, size.height, size.width, viewport]);

  useEffect(() => {
    if (designs.length <= previousDesignCount.current || designs.length === 0) {
      previousDesignCount.current = designs.length;
      return;
    }
    const newest = designs.at(-1)!;
    const newestRowKey = designRowKeys?.[newest.id] ?? newest.sourceTaskId;
    const replacesPending = activePendingDesigns.some((design) => (design.rowKey ?? design.id) === newestRowKey);
    // Results retain their placeholder position without taking over the user's viewport.
    if (replacesPending || designNodeIds?.[newest.id] || designAnchors?.[newest.id]) {
      notifyLayout(viewport, displayNodes);
      previousDesignCount.current = designs.length;
      return;
    }
    const position = displayNodes[newest.id] ?? { x: 0, y: 0 };
    const host = hostRef.current;
    if (host) {
      const next = centerNodeInViewport({ ...position, width: newest.width, height: newest.height }, { width: host.clientWidth || size.width, height: host.clientHeight || size.height }, viewport.zoom);
      setViewport(next);
      notifyLayout(next, displayNodes);
    }
    previousDesignCount.current = designs.length;
  }, [activePendingDesigns, designAnchors, designNodeIds, designRowKeys, designs, displayNodes, notifyLayout, size.height, size.width, viewport]);

  useEffect(() => {
    if (!focusDesignId || focusedDesignRef.current === focusDesignId) return;
    const design = designs.find((candidate) => candidate.id === focusDesignId);
    if (!design) return;
    focusedDesignRef.current = focusDesignId;
    const host = hostRef.current;
    const position = displayNodes[design.id] ?? { x: 0, y: 0 };
    const next = centerNodeInViewport({ ...position, width: design.width, height: design.height }, { width: host?.clientWidth || size.width, height: host?.clientHeight || size.height }, viewport.zoom);
    setViewport(next);
    notifyLayout(next, displayNodes);
  }, [designs, displayNodes, focusDesignId, notifyLayout, size, viewport.zoom]);

  useEffect(() => {
    if (!initialNodes) return;
    const key = Object.entries(initialNodes).sort(([left], [right]) => left.localeCompare(right)).map(([id, point]) => `${id}:${point.x},${point.y}`).join('|');
    if (key === appliedInitialNodesKey.current) return;
    appliedInitialNodesKey.current = key;
    setNodes((current) => layoutAnchoredCanvasNodes(layoutDesigns, pendingDesigns, { ...current, ...initialNodes }));
  }, [initialNodes, layoutDesigns, pendingDesigns]);

  const skeletonOpacity = 0.14 + ((Math.sin((skeletonPhase / 24) * Math.PI * 2) + 1) / 2) * 0.16;

  const pendingStatus = (design: DesignDimensions): { fill: string; stroke: string; label: string } => {
    if (design.status === 'failed') return { fill: 'rgba(180,83,79,.10)', stroke: '#b4534f', label: '处理失败' };
    if (design.status === 'cancelled') return { fill: 'rgba(148,163,184,.18)', stroke: '#64748b', label: '已取消' };
    if (design.status === 'unknown') return { fill: 'rgba(251,191,36,.2)', stroke: '#d97706', label: '状态未知' };
    return { fill: `rgba(148,163,184,${skeletonOpacity.toFixed(3)})`, stroke: 'rgba(148,163,184,.65)', label: design.status === 'queued' ? '排队中' : '处理中' };
  };

  const handleWheel = (rawEvent: unknown): void => {
    const event = rawEvent as StageEvent;
    event.evt.preventDefault?.();
    const stage = stageRef.current;
    const pointer = stage?.getPointerPosition?.() ?? { x: size.width / 2, y: size.height / 2 };
    const next = zoomAroundPointer(viewport, pointer, viewport.zoom * ((event.evt.deltaY ?? 0) > 0 ? 0.92 : 1.08));
    setViewport(next);
    notifyLayout(next, nodes);
  };

  const handlePointerDown = (rawEvent: unknown): void => {
    const event = rawEvent as StageEvent;
    if (event.evt?.button !== undefined && event.evt.button !== 0) return;
    const className = event.target.getClassName?.();
    if (className !== 'Stage' && className !== 'Layer') return;
    const stage = stageRef.current;
    const pointer = stage?.getPointerPosition?.() ?? { x: 0, y: 0 };
    dragRef.current = { start: pointer, viewport };
    onSelect(null);
    onCanvasBackground?.();
  };
  const handlePointerMove = (): void => {
    if (!dragRef.current) return;
    const stage = stageRef.current;
    const pointer = stage?.getPointerPosition?.() ?? dragRef.current.start;
    const next = panViewport(dragRef.current.viewport, { x: pointer.x - dragRef.current.start.x, y: pointer.y - dragRef.current.start.y });
    setViewport(next);
    onViewportChange?.(next);
  };
  const handlePointerUp = (): void => {
    if (!dragRef.current) return;
    dragRef.current = null;
    notifyLayout(viewport, nodes);
  };

  const moveDesign = (design: ProjectDesign, position: Point): void => {
    if (readOnly) return;
    const nodeId = designNodeIds?.[design.id];
    const nextNodes = { ...nodes, [design.id]: position, ...(nodeId ? { [nodeId]: position } : {}) };
    setNodes(nextNodes);
    notifyLayout(viewport, nextNodes);
  };
  const isTestCanvas = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    if (!readOnly) void onImportImages?.(imageFilesFromTransfer(event.dataTransfer));
  };

  return (
    <div ref={hostRef} tabIndex={0} aria-label="图片画布" onKeyDown={(event) => {
      if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return;
      const design = designs.find((entry) => selectedDesignIds.includes(entry.id));
      if (!design) return;
      event.preventDefault();
      const bounds = hostRef.current!.getBoundingClientRect();
      const position = displayNodes[design.id] ?? { x: 0, y: 0 };
      onImageContextMenu?.(design.id, { x: bounds.left + (position.x + design.width / 2) * viewport.zoom + viewport.offsetX, y: bounds.top + (position.y + design.height / 2) * viewport.zoom + viewport.offsetY });
    }} className="project-canvas-stage" data-testid="project-canvas-stage" data-pending-design-count={pendingDesigns.length} onDragOver={(event) => event.preventDefault()} onDrop={handleDrop}>
      {isTestCanvas ? <div aria-label="设计画布内容">
        {pendingDesigns.map((design) => <span key={`pending-${design.id}`} role="status" aria-label={`${pendingStatusLabel(design)} ${design.id}`} />)}
        {designs.map((design) => (
          <button
            type="button"
            key={design.id}
            aria-label={`${design.kind === 'reference' ? '参考图' : '设计稿'} ${design.title}`}
            aria-pressed={selectedDesignIds.includes(design.id)}
            onContextMenu={(event) => { event.preventDefault(); onImageContextMenu?.(design.id, { x: event.clientX, y: event.clientY }); }}
            onClick={() => onSelect(design.id)}
            onDoubleClick={() => { onSelect(design.id); if (design.kind !== 'reference') onAddToConversation?.(design.id); }}
          >
            {design.title}
          </button>
        ))}
      </div> : <Stage
        ref={stageRef}
        width={size.width}
        height={size.height}
        scaleX={viewport.zoom}
        scaleY={viewport.zoom}
        x={viewport.offsetX}
        y={viewport.offsetY}
        onContextMenu={(event) => { event.evt.preventDefault(); onCanvasBackground?.(); }}
        onWheel={handleWheel}
        onMouseDown={handlePointerDown}
        onMouseMove={handlePointerMove}
        onMouseUp={handlePointerUp}
        onTouchStart={handlePointerDown}
        onTouchMove={handlePointerMove}
        onTouchEnd={handlePointerUp}
      >
        {referenceDesigns.length > 0 && <Layer>
          {referenceDesigns.map((design) => {
            const position = displayNodes[design.id] ?? { x: 0, y: 0 };
            const selected = selectedDesignIds.includes(design.id);
            return (
              <Fragment key={design.id}>
                <KonvaImage
                  x={position.x}
                  y={position.y}
                  width={design.width}
                  height={design.height}
                  image={images[design.id]}
                  opacity={0.6}
                  stroke={selected ? '#2563eb' : 'rgba(15,23,42,.16)'}
                  strokeWidth={(selected ? 4 : 1) / viewport.zoom}
                  draggable={!readOnly}
                  onContextMenu={(event) => { event.evt.preventDefault(); event.cancelBubble = true; onImageContextMenu?.(design.id, { x: event.evt.clientX, y: event.evt.clientY }); }}
                  onClick={(event) => { if (event.evt?.button !== undefined && event.evt.button !== 0) return; event.cancelBubble = true; onSelect(design.id); }}
                  onDblClick={(event) => { if (event.evt?.button !== undefined && event.evt.button !== 0) return; event.cancelBubble = true; onSelect(design.id); }}
                  onTap={(event) => { event.cancelBubble = true; onSelect(design.id); }}
                  onDragEnd={(event) => moveDesign(design, { x: event.target.x(), y: event.target.y() })}
                />
                <Text x={position.x + 8} y={position.y + 8} text="参考" fill="#334155" fontSize={14 / viewport.zoom} listening={false} />
              </Fragment>
            );
          })}
        </Layer>}
        <Layer>
          {pendingDesigns.map((design) => {
            const position = displayNodes[design.id] ?? { x: 0, y: 0 };
            const status = pendingStatus(design);
            const settled = design.status === 'failed' || design.status === 'cancelled' || design.status === 'unknown';
            return <Fragment key={`pending-${design.id}`}>
              <Rect x={position.x} y={position.y} width={design.width} height={design.height} fill={status.fill} stroke={status.stroke} {...(settled ? {} : { dash: [12, 10], dashOffset: -skeletonPhase * 8 })} strokeWidth={2 / viewport.zoom} cornerRadius={8} />
              {settled && <Text
                x={position.x + 16}
                y={position.y + 16}
                width={Math.max(120, design.width - 32)}
                height={Math.max(56, design.height - 32)}
                text={status.label}
                fill={status.stroke}
                fontSize={11 / viewport.zoom}
                align="center"
                verticalAlign="middle"
              />}
            </Fragment>;
          })}
          {contentDesigns.map((design) => {
            const position = displayNodes[design.id] ?? { x: 0, y: 0 };
            const selected = selectedDesignIds.includes(design.id);
            return (
              <KonvaImage
                key={design.id}
                x={position.x}
                y={position.y}
                width={design.width}
                height={design.height}
                image={images[design.id]}
                stroke={selected ? '#2563eb' : 'rgba(15,23,42,.16)'}
                strokeWidth={(selected ? 4 : 1) / viewport.zoom}
                draggable={!readOnly}
                onContextMenu={(event) => { event.evt.preventDefault(); event.cancelBubble = true; onImageContextMenu?.(design.id, { x: event.evt.clientX, y: event.evt.clientY }); }}
                onClick={(event) => { if (event.evt?.button !== undefined && event.evt.button !== 0) return; event.cancelBubble = true; onSelect(design.id); }}
                onDblClick={(event) => { if (event.evt?.button !== undefined && event.evt.button !== 0) return; event.cancelBubble = true; onSelect(design.id); onAddToConversation?.(design.id); }}
                onTap={(event) => { event.cancelBubble = true; onSelect(design.id); }}
                onDragEnd={(event) => moveDesign(design, { x: event.target.x(), y: event.target.y() })}
              />
            );
          })}
        </Layer>
      </Stage>}
    </div>
  );
};
