import { act, fireEvent, render, screen } from '@testing-library/react';
import { useImperativeHandle, useRef, type ReactNode, type Ref } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectCanvasStage, centerNodeInViewport, generationPlaceholderViewport, layoutAnchoredCanvasNodes, layoutProjectDesigns, panViewport, persistedCanvasNodes, zoomAroundPointer } from './ProjectCanvasStage';
import { ProjectCoverImage } from './ProjectCoverImage';

type KonvaMockProps = {
  ref?: Ref<{ getPointerPosition: () => { x: number; y: number } }>;
  children?: ReactNode;
  opacity?: number;
  onClick?: (event: { cancelBubble: boolean }) => void;
  onDblClick?: (event: { cancelBubble: boolean }) => void;
  onMouseDown?: (event: { target: { getClassName: () => string } }) => void;
  onMouseMove?: () => void;
  onMouseUp?: () => void;
  stroke?: string;
  x?: number;
  y?: number;
  fontSize?: number;
  fontStyle?: string;
  image?: unknown;
  id?: string;
  width?: number;
  height?: number;
  draggable?: boolean;
  scaleX?: number;
  points?: number[];
  onDragMove?: (event: { target: { position: () => { x: number; y: number } } }) => void;
  onWheel?: (event: { evt: { deltaY: number } }) => void;
};

vi.mock('react-konva', () => ({
  Stage: ({ ref, children, onMouseDown, onMouseMove, onMouseUp, onWheel, scaleX, x, y }: KonvaMockProps) => {
    const pointer = useRef({ x: 0, y: 0 });
    useImperativeHandle(ref, () => ({ getPointerPosition: () => pointer.current }));
    return <div data-testid="konva-stage" data-zoom={scaleX} data-x={x} data-y={y}
      onWheel={() => onWheel?.({ evt: { deltaY: 1 } })}
      onMouseDown={(event) => { pointer.current = { x: event.clientX, y: event.clientY }; onMouseDown?.({ target: { getClassName: () => 'Stage' } }); }}
      onMouseMove={(event) => { pointer.current = { x: event.clientX, y: event.clientY }; onMouseMove?.(); }}
      onMouseUp={onMouseUp}
    >{children}</div>;
  },
  Layer: ({ children }: KonvaMockProps) => <div data-testid="konva-layer">{children}</div>,
  Arrow: ({ points }: KonvaMockProps) => <div data-testid="canvas-connection" data-points={points?.join(',')} />,
  Rect: ({ x, y, id, width, height }: KonvaMockProps) => <div data-testid="pending-rect" data-id={id} data-x={x} data-y={y} data-width={width} data-height={height} />,
  Text: ({ x, y, fontSize, fontStyle }: KonvaMockProps) => <div data-testid="settled-label" data-x={x} data-y={y} data-font-size={fontSize} data-font-style={fontStyle} />,
  Image: ({ onClick, onDblClick, onDragMove, stroke, id, x, y, width, height, opacity, image }: KonvaMockProps) => (
    <button
      type="button"
      data-testid="design-image"
      data-id={id}
      data-x={x}
      data-y={y}
      data-width={width}
      data-height={height}
      data-opacity={opacity ?? 1}
      data-stroke={stroke}
      data-image={(image as HTMLImageElement | undefined)?.src}
      onClick={() => onClick?.({ cancelBubble: false })}
      onDoubleClick={() => onDblClick?.({ cancelBubble: false })}
      onMouseMove={(event) => onDragMove?.({ target: { position: () => ({ x: event.clientX, y: event.clientY }) } })}
    />
  ),
}));

const designs = [
  { id: 'a', width: 400, height: 300 },
  { id: 'b', width: 400, height: 300 },
  { id: 'c', width: 400, height: 300 },
];

it('delivers changed canvas dimensions once during native window resize', () => {
  let resize!: () => void;
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', new Proxy(vi.fn(), {
    construct: (_target, [callback]) => {
      resize = callback;
      return { observe: vi.fn(), disconnect };
    },
  }));
  try {
    const onReady = vi.fn();
    const view = render(<ProjectCanvasStage projectId="project" designs={[]} onSelect={vi.fn()} onReady={onReady} />);
    const stage = screen.getByTestId('project-canvas-stage');
    Object.defineProperties(stage, { clientWidth: { value: 1280 }, clientHeight: { value: 800 } });
    onReady.mockClear();
    act(() => {
      window.dispatchEvent(new Event('resize'));
      resize();
      resize();
    });
    expect(onReady).toHaveBeenCalledExactlyOnceWith({ width: 1280, height: 800 });
    view.unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  } finally { vi.unstubAllGlobals(); }
});

describe('canvas asset lifetime across polling snapshots', () => {
  const originalApi = window.designhub;
  afterEach(() => { window.designhub = originalApi; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const setup = () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Chrome');
    const images: HTMLImageElement[] = [];
    vi.stubGlobal('Image', new Proxy(window.Image, {
      construct: () => {
        const image = document.createElement('img');
        images.push(image);
        return image;
      },
    }));
    const createObjectURL = vi.fn(() => `blob:canvas-${images.length}`);
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const readAsset = vi.fn(async () => new Uint8Array([1]));
    window.designhub = { readAsset };
    const design = { id: 'a', assetId: 'asset-a', sourceTaskId: 'task', width: 400, height: 300, title: 'Poster', createdAt: '2026-12-06T00:00:00Z' };
    const props = { libraryId: 'library', projectId: 'project', designs: [design], onSelect: vi.fn() };
    return { images, readAsset, createObjectURL, revokeObjectURL, design, props };
  };

  it('loads distant images when the canvas moves to them', async () => {
    const { images, readAsset, props, design } = setup();
    const distant = { ...design, id: 'distant', assetId: 'asset-distant' };
    const distantProps = { ...props, designs: [design, distant], initialNodes: { a: { x: 0, y: 0 }, distant: { x: 8000, y: 0 } } };
    const view = render(<ProjectCanvasStage {...distantProps} />);
    await act(async () => {});
    await act(async () => images[0]!.onload?.(new Event('load')));
    expect(readAsset).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId('design-image')[0]).toHaveAttribute('data-image', 'blob:canvas-0');

    await act(async () => view.rerender(<ProjectCanvasStage {...distantProps} focusDesignId={distant.id} />));
    await act(async () => images[1]!.onload?.(new Event('load')));
    expect(readAsset).toHaveBeenLastCalledWith({ libraryId: 'library', projectId: 'project', assetId: distant.assetId });
    expect(screen.getAllByTestId('design-image')[1]).toHaveAttribute('data-image', 'blob:canvas-1');
  });

  it('shares an asset read between the conversation preview and canvas', async () => {
    const { images, readAsset, revokeObjectURL, design, props } = setup();
    const canvas = render(<ProjectCanvasStage {...props} />);
    const chat = render(<ProjectCoverImage libraryId={props.libraryId} projectId={props.projectId} coverAssetId={design.assetId} alt="Chat preview" />);
    await act(async () => {});
    await act(async () => images[0]!.onload?.(new Event('load')));

    expect(readAsset).toHaveBeenCalledTimes(1);
    const source = screen.getByRole('img', { name: 'Chat preview' }).getAttribute('src');
    expect(source).toMatch(/^blob:/u);
    expect(screen.getByTestId('design-image')).toHaveAttribute('data-image', source);
    chat.unmount();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    canvas.unmount();
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith(source);
  });

  it('retains decoded artwork across identical snapshots, metadata changes and incremental outputs', async () => {
    const { images, readAsset, revokeObjectURL, design, props } = setup();
    const view = render(<ProjectCanvasStage {...props} />);
    await act(async () => {});
    await act(async () => images[0]!.onload?.(new Event('load')));
    const imageUrl = screen.getByTestId('design-image').dataset.image;
    expect(imageUrl).toBe('blob:canvas-0');
    await act(async () => view.rerender(<ProjectCanvasStage {...props} designs={[{ ...design, title: 'Renamed' }]} initialNodes={{ a: { x: 300, y: 100 } }} />));
    expect(readAsset).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    expect(screen.getByTestId('design-image')).toHaveAttribute('data-image', imageUrl);

    const added = { ...design, id: 'b', assetId: 'asset-b' };
    await act(async () => view.rerender(<ProjectCanvasStage {...props} designs={[{ ...design }, added]} />));
    expect(readAsset).toHaveBeenCalledTimes(2);
    expect(screen.getAllByTestId('design-image')[0]).toHaveAttribute('data-image', imageUrl);
    await act(async () => images[1]!.onload?.(new Event('load')));
    await act(async () => view.rerender(<ProjectCanvasStage {...props} designs={[added]} />));
    expect(revokeObjectURL).toHaveBeenCalledWith(imageUrl);
    expect(readAsset).toHaveBeenCalledTimes(2);
    view.unmount();
    expect(revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it('finishes a slow decode despite repeated polling and reloads only a replaced asset', async () => {
    const { images, readAsset, design, props } = setup();
    const view = render(<ProjectCanvasStage {...props} />);
    await act(async () => { await Promise.resolve(); });
    for (let index = 0; index < 3; index += 1) {
      await act(async () => view.rerender(<ProjectCanvasStage {...props} designs={[{ ...design }]} />));
    }
    await act(async () => images[0]!.onload?.(new Event('load')));
    expect(screen.getByTestId('design-image')).toHaveAttribute('data-image', 'blob:canvas-0');
    expect(readAsset).toHaveBeenCalledTimes(1);
    await act(async () => view.rerender(<ProjectCanvasStage {...props} designs={[{ ...design, assetId: 'replacement' }]} />));
    await act(async () => images[1]!.onload?.(new Event('load')));
    expect(screen.getByTestId('design-image')).toHaveAttribute('data-image', 'blob:canvas-1');
    expect(readAsset).toHaveBeenLastCalledWith({ libraryId: 'library', projectId: 'project', assetId: 'replacement' });
    view.unmount();
  });

  it('isolates late reads and decodes when switching library or project', async () => {
    const { images, readAsset, revokeObjectURL, props } = setup();
    const view = render(<ProjectCanvasStage {...props} />);
    await act(async () => { await Promise.resolve(); });
    const staleLoad = images[0]!.onload!;
    await act(async () => view.rerender(<ProjectCanvasStage {...props} libraryId="other-library" projectId="other-project" />));
    await act(async () => staleLoad.call(images[0]!, new Event('load')));
    expect(screen.getByTestId('design-image')).not.toHaveAttribute('data-image');
    await act(async () => images[1]!.onload?.(new Event('load')));
    expect(screen.getByTestId('design-image')).toHaveAttribute('data-image', 'blob:canvas-1');
    expect(readAsset).toHaveBeenLastCalledWith({ libraryId: 'other-library', projectId: 'other-project', assetId: 'asset-a' });
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:canvas-0');
    view.unmount();
  });

  it('ignores a pending read after leaving its project without allocating a stale URL', async () => {
    const { images, readAsset, createObjectURL, props } = setup();
    let finishRead!: (bytes: Uint8Array<ArrayBuffer>) => void;
    readAsset.mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
    const view = render(<ProjectCanvasStage {...props} />);
    await act(async () => view.rerender(<ProjectCanvasStage {...props} projectId="next-project" />));
    await act(async () => images[0]!.onload?.(new Event('load')));
    await act(async () => finishRead(new Uint8Array([2])));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('design-image')).toHaveAttribute('data-image', 'blob:canvas-0');
    view.unmount();
  });

  it('retries a failed read on a new snapshot without reloading successful artwork', async () => {
    const { images, readAsset, design, props } = setup();
    const failed = { ...design, id: 'b', assetId: 'asset-b' };
    readAsset.mockResolvedValueOnce(new Uint8Array([1])).mockRejectedValueOnce(new Error('Temporary read failure'));
    const view = render(<ProjectCanvasStage {...props} designs={[design, failed]} />);
    await act(async () => {});
    await act(async () => images[0]!.onload?.(new Event('load')));
    expect(screen.getAllByTestId('design-image')[0]).toHaveAttribute('data-image', 'blob:canvas-0');
    await act(async () => view.rerender(<ProjectCanvasStage {...props} designs={[{ ...design }, { ...failed }]} />));
    await act(async () => images[1]!.onload?.(new Event('load')));
    expect(readAsset).toHaveBeenCalledTimes(3);
    expect(readAsset).toHaveBeenLastCalledWith({ libraryId: 'library', projectId: 'project', assetId: 'asset-b' });
    expect(screen.getAllByTestId('design-image')[0]).toHaveAttribute('data-image', 'blob:canvas-0');
    expect(screen.getAllByTestId('design-image')[1]).toHaveAttribute('data-image', 'blob:canvas-1');
    view.unmount();
  });
});

describe('project canvas math', () => {
  it('lays designs left to right and wraps at the maximum width', () => {
    const positions = layoutProjectDesigns(designs, { maxWidth: 900, gap: 24 });
    expect(positions).toEqual({
      a: { x: 0, y: 0 },
      b: { x: 424, y: 0 },
      c: { x: 0, y: 324 },
    });
  });

  it('keeps designs from the same generation task on one row', () => {
    const positions = layoutProjectDesigns([
      { id: 'a', width: 1080, height: 1440, rowKey: 'task-1' },
      { id: 'b', width: 1080, height: 1440, rowKey: 'task-1' },
      { id: 'c', width: 1080, height: 1440, rowKey: 'task-2' },
    ]);
    expect(positions).toEqual({
      a: { x: 0, y: 0 },
      b: { x: 1167, y: 0 },
      c: { x: 0, y: 1613 },
    });
  });

  it('places an anchored pending result immediately to the right of its source', () => {
    const positions = layoutProjectDesigns([
      { id: 'source', width: 400, height: 300, rowKey: 'source-row' },
      { id: 'sibling', width: 400, height: 300, rowKey: 'source-row' },
      { id: 'pending', width: 400, height: 300, rowKey: 'source-row', anchorId: 'source' },
    ], { maxWidth: 1280, gap: 24 });

    expect(positions.source).toEqual({ x: 0, y: 0 });
    expect(positions.pending).toEqual({ x: 424, y: 0 });
    expect(positions.sibling).toEqual({ x: 848, y: 0 });
  });

  it('lays out every correction beside its source across multiple edit generations', () => {
    expect(layoutProjectDesigns([
      { id: 'unit-1', width: 400, height: 300, rowKey: 'unit-1' },
      { id: 'unit-0', width: 400, height: 300, rowKey: 'unit-0' },
      { id: 'unit-2', width: 400, height: 300, rowKey: 'unit-2' },
      { id: 'unit-0-edit', width: 400, height: 300, rowKey: 'unit-0', anchorId: 'unit-0' },
      { id: 'unit-2-edit-3', width: 400, height: 300, rowKey: 'unit-2', anchorId: 'unit-2-edit-2' },
      { id: 'unit-2-edit-2', width: 400, height: 300, rowKey: 'unit-2', anchorId: 'unit-2-edit-1' },
      { id: 'unit-2-edit-1', width: 400, height: 300, rowKey: 'unit-2', anchorId: 'unit-2' },
    ], { gap: 24 })).toEqual({
      'unit-1': { x: 0, y: 0 },
      'unit-0': { x: 0, y: 324 },
      'unit-0-edit': { x: 424, y: 324 },
      'unit-2': { x: 0, y: 648 },
      'unit-2-edit-1': { x: 424, y: 648 },
      'unit-2-edit-2': { x: 848, y: 648 },
      'unit-2-edit-3': { x: 1272, y: 648 },
    });
  });

  it('recovers missing correction coordinates without covering unrelated or manually placed images', () => {
    const designs = [
      { id: 'unit-1', width: 400, height: 300, rowKey: 'unit-1' },
      { id: 'unit-0', width: 400, height: 300, rowKey: 'unit-0' },
      { id: 'unit-2', width: 400, height: 300, rowKey: 'unit-2' },
      { id: 'unit-0-edit', width: 400, height: 300, rowKey: 'unit-0', anchorId: 'unit-0' },
      { id: 'unit-2-edit-1', width: 400, height: 300, rowKey: 'unit-2', anchorId: 'unit-2' },
      { id: 'unit-2-edit-2', width: 400, height: 300, rowKey: 'edit-1', anchorId: 'unit-2-edit-1' },
    ];
    const current = {
      'unit-1': { x: 100, y: 0 },
      'unit-0': { x: 100, y: 500 },
      'unit-2': { x: 100, y: 1000 },
      'unit-0-edit': { x: 548, y: 500 },
      'unit-2-edit-1': { x: 548, y: 1000 },
    };
    const pending = { id: 'pending', width: 400, height: 300, rowKey: 'run', anchorId: 'unit-2-edit-2', status: 'running' as const };
    const positions = layoutAnchoredCanvasNodes(designs, [pending], current);
    expect(positions).toEqual({
      ...current,
      'unit-2-edit-2': { x: 996, y: 1000 },
      pending: { x: 1444, y: 1000 },
    });
    const completed = { ...pending, id: 'unit-2-edit-3', nodeId: 'pending' };
    expect(layoutAnchoredCanvasNodes([...designs, completed], [], positions)).toEqual({
      ...current,
      'unit-2-edit-2': { x: 996, y: 1000 },
      'unit-2-edit-3': { x: 1444, y: 1000 },
    });
  });

  it('still places every image when saved anchors are cyclic, self-referencing or missing', () => {
    const positions = layoutProjectDesigns([
      { id: 'cycle-a', width: 400, height: 300, anchorId: 'cycle-b' },
      { id: 'cycle-b', width: 400, height: 300, anchorId: 'cycle-a' },
      { id: 'self', width: 400, height: 300, anchorId: 'self' },
      { id: 'orphan', width: 400, height: 300, anchorId: 'missing' },
    ], { gap: 24 });
    expect(Object.keys(positions).sort()).toEqual(['cycle-a', 'cycle-b', 'orphan', 'self']);
    expect(new Set(Object.values(positions).map(({ x, y }) => `${x},${y}`)).size).toBe(4);
  });

  it('finds free space for pending results without moving existing siblings', () => {
    const designs = [
      { id: 'source', width: 400, height: 300, rowKey: 'source-row' },
      { id: 'sibling', width: 400, height: 300, rowKey: 'different-task' },
      { id: 'other-row', width: 400, height: 300, rowKey: 'other-row' },
    ];
    const currentNodes = {
      source: { x: 100, y: 20 },
      sibling: { x: 524, y: 20 },
      'other-row': { x: 100, y: 420 },
    };
    const pending = [{ id: 'pending', width: 400, height: 300, rowKey: 'source-row', anchorId: 'source', status: 'running' as const }];

    expect(layoutAnchoredCanvasNodes(designs, pending, currentNodes)).toEqual({
      source: { x: 100, y: 20 },
      pending: { x: 100, y: 768 },
      sibling: { x: 524, y: 20 },
      'other-row': { x: 100, y: 420 },
    });
    expect(layoutAnchoredCanvasNodes(designs, [], currentNodes)).toEqual(currentNodes);
  });

  it('does not mutate persisted node points while calculating a temporary insertion', () => {
    const currentNodes = {
      source: { x: 100, y: 20 },
      sibling: { x: 524, y: 20 },
    };
    const snapshot = structuredClone(currentNodes);

    expect(layoutAnchoredCanvasNodes([
      { id: 'source', width: 400, height: 300, rowKey: 'source-row' },
      { id: 'sibling', width: 400, height: 300, rowKey: 'source-row' },
    ], [{ id: 'pending', width: 400, height: 300, rowKey: 'source-row', anchorId: 'source', status: 'running' as const }], currentNodes)).toEqual({
      source: { x: 100, y: 20 },
      pending: { x: 100, y: 344 },
      sibling: { x: 524, y: 20 },
    });
    expect(currentNodes).toEqual(snapshot);
  });

  it('keeps an inserted placeholder and its siblings fixed when the source moves', () => {
    const currentNodes = {
      source: { x: 300, y: 420 },
      pending: { x: 524, y: 20 },
      sibling: { x: 948, y: 20 },
    };

    expect(layoutAnchoredCanvasNodes([
      { id: 'source', width: 400, height: 300, rowKey: 'source-row' },
      { id: 'sibling', width: 400, height: 300, rowKey: 'source-row' },
    ], [{ id: 'pending', width: 400, height: 300, rowKey: 'source-row', anchorId: 'source', status: 'running' as const }], currentNodes)).toEqual(currentNodes);
  });

  it('replaces a placeholder with its completed design without shifting siblings again', () => {
    const currentNodes = {
      source: { x: 100, y: 20 },
      'task-edit': { x: 524, y: 20 },
      sibling: { x: 948, y: 20 },
    };

    expect(layoutAnchoredCanvasNodes([
      { id: 'source', width: 400, height: 300, rowKey: 'source-row' },
      { id: 'result', sourceTaskId: 'task-edit', width: 400, height: 300, rowKey: 'source-row', anchorId: 'source' },
      { id: 'sibling', width: 400, height: 300, rowKey: 'source-row' },
    ], [], currentNodes)).toEqual({
      source: { x: 100, y: 20 },
      result: { x: 524, y: 20 },
      sibling: { x: 948, y: 20 },
    });
  });

  it('transfers generated slot positions while preserving an independently moved result', () => {
    const currentNodes = {
      source: { x: 100, y: 20 },
      'task-generation-primary': { x: 524, y: 20 },
      'task-generation-composition': { x: 948, y: 20 },
      'task-generation-expressive': { x: 1372, y: 20 },
      'result-primary': { x: 999, y: 420 },
    };

    expect(layoutAnchoredCanvasNodes([
      { id: 'source', width: 400, height: 300, rowKey: 'source-row' },
      { id: 'result-expressive', sourceTaskId: 'task-generation', nodeId: 'task-generation-expressive', width: 400, height: 300, rowKey: 'task-generation' },
      { id: 'result-primary', sourceTaskId: 'task-generation', nodeId: 'task-generation-primary', width: 400, height: 300, rowKey: 'task-generation' },
      { id: 'result-composition', sourceTaskId: 'task-generation', nodeId: 'task-generation-composition', width: 400, height: 300, rowKey: 'task-generation' },
    ], [], currentNodes)).toEqual({
      source: { x: 100, y: 20 },
      'result-primary': { x: 999, y: 420 },
      'result-composition': { x: 948, y: 20 },
      'result-expressive': { x: 1372, y: 20 },
    });
  });

  it('excludes temporary placeholder nodes from persisted canvas layout', () => {
    expect(persistedCanvasNodes(
      [{ id: 'source', width: 400, height: 300 }, { id: 'sibling', width: 400, height: 300 }],
      {
        source: { x: 100, y: 20 },
        'task-edit': { x: 524, y: 20 },
        sibling: { x: 948, y: 20 },
      },
    )).toEqual({
      source: { x: 100, y: 20 },
      sibling: { x: 948, y: 20 },
    });
  });

  it('keeps a completed edit where the user positioned it on another row', () => {
    const designs = [
      { id: 'source', width: 400, height: 300, rowKey: 'source-row' },
      { id: 'sibling', width: 400, height: 300, rowKey: 'source-row' },
      { id: 'result', width: 400, height: 300, rowKey: 'source-row', anchorId: 'source' },
    ];
    const currentNodes = {
      source: { x: 100, y: 20 },
      sibling: { x: 524, y: 20 },
      result: { x: 100, y: 420 },
    };

    expect(layoutAnchoredCanvasNodes(designs, [], currentNodes)).toEqual({
      source: { x: 100, y: 20 },
      result: { x: 100, y: 420 },
      sibling: { x: 524, y: 20 },
    });
  });

  it('appends unanchored pending items in their existing task row', () => {
    const designs = [{ id: 'source', width: 400, height: 300, rowKey: 'generation' }];
    const pending = [
      { id: 'pending-1', width: 400, height: 300, rowKey: 'generation', status: 'running' as const },
      { id: 'pending-2', width: 400, height: 300, rowKey: 'generation', status: 'running' as const },
    ];

    expect(layoutAnchoredCanvasNodes(designs, pending, { source: { x: 100, y: 20 } })).toEqual({
      source: { x: 100, y: 20 },
      'pending-1': { x: 524, y: 20 },
      'pending-2': { x: 948, y: 20 },
    });
  });

  it('persists a new result in free space and preserves sibling positions', async () => {
    const onLayoutChange = vi.fn();
    const source = { id: 'source', width: 400, height: 300, sourceTaskId: 'generation-1', title: 'Source', assetId: 'asset-source', createdAt: '2026-10-10T00:00:00.000Z' };
    const sibling = { id: 'sibling', width: 400, height: 300, sourceTaskId: 'generation-1', title: 'Sibling', assetId: 'asset-sibling', createdAt: '2026-10-10T00:01:00.000Z' };
    const result = { id: 'result', width: 400, height: 300, sourceTaskId: 'task-edit', title: 'Result', assetId: 'asset-result', createdAt: '2026-10-10T00:02:00.000Z' };
    const initialNodes = { source: { x: 100, y: 20 }, sibling: { x: 524, y: 20 } };
    const { rerender } = render(
      <ProjectCanvasStage
        projectId="project-1"
        designs={[source, sibling]}
        initialNodes={initialNodes}
        onSelect={vi.fn()}
        onLayoutChange={onLayoutChange}
      />,
    );
    onLayoutChange.mockClear();

    await act(async () => {
      rerender(
        <ProjectCanvasStage
          projectId="project-1"
          designs={[source, result, sibling]}
          initialNodes={initialNodes}
          designAnchors={{ result: 'source' }}
          onSelect={vi.fn()}
          onLayoutChange={onLayoutChange}
        />,
      );
    });

    await vi.waitFor(() => expect(onLayoutChange).toHaveBeenCalledWith(expect.objectContaining({
      nodes: {
        source: { x: 100, y: 20 },
        result: { x: 100, y: 368 },
        sibling: { x: 524, y: 20 },
      },
    })));
  });

  it('persists a completed watermark result at its detection placeholder without shifting its sibling', async () => {
    const source = { id: 'source', width: 400, height: 300, sourceTaskId: 'generation', title: 'Source', assetId: 'source', createdAt: '2026-10-26T00:00:00Z' };
    const sibling = { ...source, id: 'sibling', assetId: 'sibling' };
    const result = { ...source, id: 'result', assetId: 'output', sourceTaskId: 'watermark-task' };
    const onLayoutChange = vi.fn();
    const base = { projectId: 'project', initialNodes: { source: { x: 100, y: 20 }, sibling: { x: 524, y: 20 } }, onSelect: vi.fn(), onLayoutChange };
    const { rerender } = render(<ProjectCanvasStage {...base} designs={[source, sibling]} />);
    await act(async () => rerender(<ProjectCanvasStage {...base} designs={[source, sibling]} pendingDesigns={[{ id: 'detection', anchorId: 'source', width: 400, height: 300, status: 'running' }]} />));
    onLayoutChange.mockClear();
    await act(async () => rerender(<ProjectCanvasStage {...base} designs={[source, sibling, result]} designAnchors={{ result: 'source' }} designNodeIds={{ result: 'detection' }} />));
    expect(onLayoutChange).toHaveBeenCalledWith(expect.objectContaining({ nodes: { source: { x: 100, y: 20 }, result: { x: 100, y: 368 }, sibling: { x: 524, y: 20 } } }));
  });

  it('centers each automatic row within the layout width', () => {
    const positions = layoutProjectDesigns([
      { id: 'a', width: 400, height: 300, rowKey: 'task-1' },
      { id: 'b', width: 400, height: 300, rowKey: 'task-1' },
      { id: 'c', width: 400, height: 300, rowKey: 'task-2' },
    ], { maxWidth: 900, gap: 24, centerRows: true });

    expect(positions).toEqual({
      a: { x: 38, y: 0 },
      b: { x: 462, y: 0 },
      c: { x: 250, y: 324 },
    });
  });

  it('zooms around the pointer without moving the content under the pointer', () => {
    expect(zoomAroundPointer({ zoom: 1, offsetX: 0, offsetY: 0 }, { x: 200, y: 100 }, 2)).toEqual({ zoom: 2, offsetX: -200, offsetY: -100 });
  });

  it('pans the viewport and centers a node in the stage', () => {
    expect(panViewport({ zoom: 1, offsetX: 10, offsetY: 20 }, { x: 5, y: -10 })).toEqual({ zoom: 1, offsetX: 15, offsetY: 10 });
    expect(centerNodeInViewport({ x: 400, y: 300, width: 200, height: 100 }, { width: 1000, height: 700 }, 1)).toEqual({ zoom: 1, offsetX: 0, offsetY: 0 });
  });

  it.each([[1080, 1440], [4096, 2048], [2048, 2048]])('uses the same screen size for a %i × %i generation', (width, height) => {
    const viewport = generationPlaceholderViewport([{ x: 2000, y: 3000, width, height }], { width: 1200, height: 760 });
    expect(Math.max(width, height) * viewport.zoom).toBeCloseTo(320);
    expect((2000 + width / 2) * viewport.zoom + viewport.offsetX).toBeCloseTo(600);
    expect((3000 + height / 2) * viewport.zoom + viewport.offsetY).toBeCloseTo(380);
  });

  it('fits an entire wide batch inside a small canvas with padding', () => {
    const viewport = generationPlaceholderViewport([
      { x: 0, y: 0, width: 2048, height: 1024 },
      { x: 2072, y: 0, width: 2048, height: 1024 },
      { x: 4144, y: 0, width: 2048, height: 1024 },
    ], { width: 600, height: 400 });
    expect(viewport.offsetX).toBeCloseTo(48);
    expect(6192 * viewport.zoom + viewport.offsetX).toBeCloseTo(552);
    expect(512 * viewport.zoom + viewport.offsetY).toBeCloseTo(200);
  });

  it('does not jump to 20 percent when zooming out from a normalized high-resolution image', () => {
    expect(zoomAroundPointer({ zoom: 0.078125, offsetX: 0, offsetY: 0 }, { x: 200, y: 100 }, 0.07).zoom).toBe(0.07);
  });
});

it('allows referencing a canvas reference layer by double-clicking', () => {
  const onSelect = vi.fn();
  const onAddToConversation = vi.fn();
  render(
    <ProjectCanvasStage
      projectId="project-1"
      designs={[{ id: 'reference-1', assetId: 'asset-reference', sourceTaskId: 'asset-reference', width: 800, height: 600, title: 'Style reference', kind: 'reference', createdAt: '2026-10-20T00:00:00.000Z' }]}
      onSelect={onSelect}
      onAddToConversation={onAddToConversation}
    />,
  );

  const reference = screen.getByRole('button', { name: '参考图 Style reference' });
  fireEvent.click(reference);
  fireEvent.doubleClick(reference);

  expect(onSelect).toHaveBeenCalledWith('reference-1');
  expect(onAddToConversation).toHaveBeenCalledWith('reference-1');
});

it('draws connections between image bounds and follows a dragged item', () => {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Chrome');
  const source = { id: 'source', assetId: 'asset-source', sourceTaskId: 'old', width: 100, height: 100, title: 'Source', createdAt: '' };
  const output = { ...source, id: 'output', assetId: 'asset-output' };
  render(<ProjectCanvasStage
    projectId="project"
    designs={[source, output]}
    initialNodes={{ source: { x: 0, y: 0 }, output: { x: 200, y: 0 } }}
    connections={[{ from: 'source', to: 'output' }, { from: 'missing', to: 'output' }]}
    onSelect={vi.fn()}
  />);
  const edge = screen.getByTestId('canvas-connection');
  expect(edge).toHaveAttribute('data-points', '100,50,150,50,150,50,200,50');
  fireEvent.mouseMove(screen.getAllByTestId('design-image')[0]!, { clientX: 20, clientY: 20 });
  expect(edge).toHaveAttribute('data-points', '120,70,160,70,160,50,200,50');
});

describe('project canvas design interactions', () => {
  it.each([undefined, { zoom: 0.2, offsetX: -900, offsetY: 700 }, { zoom: 2, offsetX: 500, offsetY: -300 }])('normalizes and centers a new placeholder regardless of the previous viewport %j', (viewport) => {
    const userAgent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Chrome');
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(760);
    const { rerender } = render(<ProjectCanvasStage projectId="project-1" designs={[]} viewport={viewport} onSelect={vi.fn()} />);
    rerender(<ProjectCanvasStage projectId="project-1" designs={[]} viewport={viewport} pendingDesigns={[{ id: 'generation-primary', rowKey: 'generation', width: 1080, height: 1440 }]} onSelect={vi.fn()} />);

    const stage = screen.getByTestId('konva-stage');
    const rect = screen.getByTestId('pending-rect');
    const zoom = Number(stage.dataset.zoom);
    expect(1440 * zoom).toBeCloseTo(320);
    expect(Number(rect.dataset.x) * zoom + Number(stage.dataset.x) + 1080 * zoom / 2).toBeCloseTo(600);
    expect(Number(rect.dataset.y) * zoom + Number(stage.dataset.y) + 1440 * zoom / 2).toBeCloseTo(380);
    width.mockRestore();
    height.mockRestore();
    userAgent.mockRestore();
  });

  it('allows zooming during generation and retains the viewport through task refreshes', () => {
    const userAgent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Chrome');
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(760);
    const pending = ['primary', 'composition', 'expressive'].map((slot) => ({ id: `generation-${slot}`, rowKey: 'generation', width: 1080, height: 1440 }));
    const onLayoutChange = vi.fn();
    const { rerender } = render(<ProjectCanvasStage projectId="project-1" designs={[]} pendingDesigns={pending} onSelect={vi.fn()} onLayoutChange={onLayoutChange} />);
    const stage = screen.getByTestId('konva-stage');
    const rects = screen.getAllByTestId('pending-rect');
    const zoom = Number(stage.dataset.zoom);
    expect(1440 * zoom).toBeCloseTo(320);
    const left = Number(rects[0]!.dataset.x) * zoom + Number(stage.dataset.x);
    const right = (Number(rects[2]!.dataset.x) + 1080) * zoom + Number(stage.dataset.x);
    expect((left + right) / 2).toBeCloseTo(600);
    expect(onLayoutChange).toHaveBeenCalled();

    onLayoutChange.mockClear();
    rerender(<ProjectCanvasStage projectId="project-1" designs={[]} pendingDesigns={pending.map((item) => ({ ...item }))} onSelect={vi.fn()} onLayoutChange={onLayoutChange} />);
    expect(onLayoutChange).not.toHaveBeenCalled();
    fireEvent.wheel(stage);
    expect(Number(stage.dataset.zoom)).toBeCloseTo(zoom * 0.92);
    onLayoutChange.mockClear();
    rerender(<ProjectCanvasStage projectId="project-1" designs={[]} pendingDesigns={pending.map((item) => ({ ...item }))} onSelect={vi.fn()} onLayoutChange={onLayoutChange} />);
    expect(Number(stage.dataset.zoom)).toBeCloseTo(zoom * 0.92);
    expect(onLayoutChange).not.toHaveBeenCalled();

    rerender(<ProjectCanvasStage projectId="project-1" designs={[]} pendingDesigns={[{ id: 'next-primary', rowKey: 'next', width: 2048, height: 1024 }]} onSelect={vi.fn()} onLayoutChange={onLayoutChange} />);
    expect(2048 * Number(stage.dataset.zoom)).toBeCloseTo(320);
    width.mockRestore();
    height.mockRestore();
    userAgent.mockRestore();
  });

  it.each([false, true])('preserves the viewport as results arrive, including before slot metadata (%s)', (hasSlotMetadata) => {
    const userAgent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Chrome');
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(760);
    const pending = ['primary', 'composition', 'expressive'].map((slot) => ({ id: `generation-${slot}`, rowKey: 'generation', width: 1080, height: 1440 }));
    const { rerender } = render(<ProjectCanvasStage projectId="project-1" designs={[]} pendingDesigns={pending} onSelect={vi.fn()} />);
    const stage = screen.getByTestId('konva-stage');
    const before = { zoom: stage.dataset.zoom, x: stage.dataset.x, y: stage.dataset.y };
    rerender(<ProjectCanvasStage projectId="project-1" designs={[{
      id: 'result-primary', assetId: 'asset-primary', sourceTaskId: 'generation', width: 1080, height: 1440, title: 'Primary', createdAt: '2026-10-20T00:00:00.000Z',
    }]} designNodeIds={hasSlotMetadata ? { 'result-primary': 'generation-primary' } : undefined} pendingDesigns={pending.slice(1)} onSelect={vi.fn()} />);
    const zoom = Number(stage.dataset.zoom);
    expect({ zoom: stage.dataset.zoom, x: stage.dataset.x, y: stage.dataset.y }).toEqual(before);
    rerender(<ProjectCanvasStage projectId="project-1" designs={[]} pendingDesigns={[]} onSelect={vi.fn()} />);
    fireEvent.wheel(stage);
    expect(Number(stage.dataset.zoom)).toBeCloseTo(zoom * 0.92);
    width.mockRestore();
    height.mockRestore();
    userAgent.mockRestore();
  });

  it('preserves the user viewport when active tasks are resized or restored positions arrive', () => {
    const userAgent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Chrome');
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(760);
    const pending = [
      { id: 'first-primary', rowKey: 'first', width: 1080, height: 1440 },
      { id: 'second-primary', rowKey: 'second', width: 1080, height: 1440 },
    ];
    const onLayoutChange = vi.fn();
    const { rerender } = render(<ProjectCanvasStage projectId="project-1" designs={[]} pendingDesigns={pending} onSelect={vi.fn()} onLayoutChange={onLayoutChange} />);
    const stage = screen.getByTestId('konva-stage');
    const expectCentered = (centerX: number, centerY: number): void => {
      const rects = screen.getAllByTestId('pending-rect');
      const left = Math.min(...rects.map((rect) => Number(rect.dataset.x)));
      const right = Math.max(...rects.map((rect) => Number(rect.dataset.x) + 1080));
      const top = Math.min(...rects.map((rect) => Number(rect.dataset.y)));
      const bottom = Math.max(...rects.map((rect) => Number(rect.dataset.y) + 1440));
      const zoom = Number(stage.dataset.zoom);
      expect((left + right) * zoom / 2 + Number(stage.dataset.x)).toBeCloseTo(centerX);
      expect((top + bottom) * zoom / 2 + Number(stage.dataset.y)).toBeCloseTo(centerY);
    };
    expectCentered(600, 380);
    const before = { zoom: stage.dataset.zoom, x: stage.dataset.x, y: stage.dataset.y };
    width.mockReturnValue(900);
    height.mockReturnValue(600);
    fireEvent(window, new Event('resize'));
    expect({ zoom: stage.dataset.zoom, x: stage.dataset.x, y: stage.dataset.y }).toEqual(before);
    rerender(<ProjectCanvasStage projectId="project-1" designs={[]} pendingDesigns={pending} initialNodes={{ 'first-primary': { x: 8000, y: 9000 }, 'second-primary': { x: 8000, y: 10464 } }} onSelect={vi.fn()} onLayoutChange={onLayoutChange} />);
    expect({ zoom: stage.dataset.zoom, x: stage.dataset.x, y: stage.dataset.y }).toEqual(before);
    width.mockRestore();
    height.mockRestore();
    userAgent.mockRestore();
  });

  it.each(['queued', 'running'] as const)('pans and saves the viewport while a task stays %s', (status) => {
    const userAgent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Chrome');
    const onLayoutChange = vi.fn();
    const pending = [{ id: 'stuck-generation', width: 1080, height: 1440, status }];
    const { rerender } = render(<ProjectCanvasStage projectId="project-1" designs={[]} pendingDesigns={pending} onSelect={vi.fn()} onLayoutChange={onLayoutChange} />);
    const stage = screen.getByTestId('konva-stage');
    const before = { x: Number(stage.dataset.x), y: Number(stage.dataset.y) };
    onLayoutChange.mockClear();
    fireEvent.mouseDown(stage, { clientX: 20, clientY: 30 });
    fireEvent.mouseMove(stage, { clientX: 120, clientY: 90 });
    fireEvent.mouseUp(stage);
    expect(Number(stage.dataset.x)).toBeCloseTo(before.x + 100);
    expect(Number(stage.dataset.y)).toBeCloseTo(before.y + 60);
    expect(onLayoutChange).toHaveBeenLastCalledWith(expect.objectContaining({ viewport: expect.objectContaining({ offsetX: before.x + 100, offsetY: before.y + 60 }) }));
    rerender(<ProjectCanvasStage projectId="project-1" designs={[]} pendingDesigns={pending.map((item) => ({ ...item }))} onSelect={vi.fn()} onLayoutChange={onLayoutChange} />);
    expect(Number(stage.dataset.x)).toBeCloseTo(before.x + 100);
    userAgent.mockRestore();
  });

  it('keeps a pending placeholder fixed after the source receives a new persisted position', async () => {
    const userAgent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Chrome');
    const interval = vi.spyOn(window, 'setInterval').mockReturnValue({} as ReturnType<typeof window.setInterval>);
    const source = { id: 'source', assetId: 'asset-source', sourceTaskId: 'generation-1', width: 400, height: 300, title: 'Source', createdAt: '2026-10-10T00:00:00.000Z' };
    const sibling = { id: 'sibling', assetId: 'asset-sibling', sourceTaskId: 'generation-1', width: 400, height: 300, title: 'Sibling', createdAt: '2026-10-10T00:01:00.000Z' };
    const pending = [{ id: 'task-edit', width: 400, height: 300, rowKey: 'generation-1', anchorId: 'source', status: 'running' as const }];
    const { rerender } = render(
      <ProjectCanvasStage
        projectId="project-1"
        designs={[source, sibling]}
        initialNodes={{ source: { x: 100, y: 20 }, sibling: { x: 524, y: 20 } }}
        pendingDesigns={pending}
        onSelect={vi.fn()}
      />,
    );

    await vi.waitFor(() => {
      expect(screen.getByTestId('pending-rect')).toHaveAttribute('data-x', '100');
      expect(screen.getByTestId('pending-rect')).toHaveAttribute('data-y', '344');
    });

    await act(async () => {
      rerender(
        <ProjectCanvasStage
          projectId="project-1"
          designs={[source, sibling]}
          initialNodes={{ source: { x: 300, y: 820 }, sibling: { x: 524, y: 20 } }}
          pendingDesigns={pending}
          onSelect={vi.fn()}
        />,
      );
    });

    await vi.waitFor(() => {
      expect(screen.getByTestId('pending-rect')).toHaveAttribute('data-x', '100');
      expect(screen.getByTestId('pending-rect')).toHaveAttribute('data-y', '344');
      const siblingNode = screen.getAllByTestId('design-image')[1];
      expect(siblingNode).toHaveAttribute('data-x', '524');
      expect(siblingNode).toHaveAttribute('data-y', '20');
    });
    interval.mockRestore();
    userAgent.mockRestore();
  });

  it('selects on a single click and adds to conversation only on a double click', () => {
    const userAgent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Chrome');
    const onSelect = vi.fn();
    const onAddToConversation = vi.fn();
    render(
      <ProjectCanvasStage
        projectId="project-1"
        designs={[{ id: 'design-1', assetId: 'asset-1', sourceTaskId: 'generation-1', width: 1080, height: 1440, title: 'Poster', createdAt: '2026-09-21T00:00:00.000Z' }]}
        selectedDesignIds={[]}
        onSelect={onSelect}
        onAddToConversation={onAddToConversation}
      />,
    );

    const design = screen.getByTestId('design-image');
    fireEvent.click(design);
    expect(onSelect).toHaveBeenCalledWith('design-1');
    expect(onAddToConversation).not.toHaveBeenCalled();

    fireEvent.doubleClick(design);
    expect(onAddToConversation).toHaveBeenCalledWith('design-1');
    userAgent.mockRestore();
  });

  it('draws the selected treatment on every selected design', () => {
    const userAgent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Chrome');
    render(
      <ProjectCanvasStage
        projectId="project-1"
        designs={[
          { id: 'design-1', assetId: 'asset-1', sourceTaskId: 'generation-1', width: 1080, height: 1440, title: 'First', createdAt: '2026-09-21T00:00:00.000Z' },
          { id: 'design-2', assetId: 'asset-2', sourceTaskId: 'generation-1', width: 1080, height: 1440, title: 'Second', createdAt: '2026-09-21T00:01:00.000Z' },
        ]}
        selectedDesignIds={['design-1', 'design-2']}
        onSelect={vi.fn()}
        onAddToConversation={vi.fn()}
      />,
    );

    expect(screen.getAllByTestId('design-image').map((image) => image.dataset.stroke)).toEqual(['#2563eb', '#2563eb']);
    userAgent.mockRestore();
  });

  it('reports a true canvas background press', () => {
    const userAgent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Chrome');
    const onCanvasBackground = vi.fn();
    render(<ProjectCanvasStage projectId="project-1" designs={[]} onSelect={vi.fn()} onCanvasBackground={onCanvasBackground} />);

    fireEvent.mouseDown(screen.getByTestId('konva-stage'));

    expect(onCanvasBackground).toHaveBeenCalledOnce();
    userAgent.mockRestore();
  });

  it('does not report a design press as canvas background', () => {
    const userAgent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Chrome');
    const onCanvasBackground = vi.fn();
    render(
      <ProjectCanvasStage
        projectId="project-1"
        designs={[{ id: 'design-1', assetId: 'asset-1', sourceTaskId: 'generation-1', width: 1080, height: 1440, title: 'Poster', createdAt: '2026-09-21T00:00:00.000Z' }]}
        onSelect={vi.fn()}
        onCanvasBackground={onCanvasBackground}
      />,
    );

    fireEvent.click(screen.getByTestId('design-image'));

    expect(onCanvasBackground).not.toHaveBeenCalled();
    userAgent.mockRestore();
  });

  it('forwards dragged image files to the canvas importer', () => {
    const onImportImages = vi.fn();
    render(<ProjectCanvasStage projectId="project-1" designs={[]} onSelect={vi.fn()} onImportImages={onImportImages} />);
    const file = new File(['image'], 'canvas.png', { type: 'image/png' });

    fireEvent.drop(screen.getByTestId('project-canvas-stage'), { dataTransfer: { files: [file] } });

    expect(onImportImages).toHaveBeenCalledWith([file]);
  });

  it('keeps a failed pending result visible with an accessible error status', () => {
    const userAgent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('jsdom');
    render(
      <ProjectCanvasStage
        projectId="project-1"
        designs={[]}
        pendingDesigns={[{ id: 'task-failed', width: 400, height: 300, status: 'failed', errorCode: 'RESULT_DIMENSIONS_INVALID' }]}
        onSelect={vi.fn()}
      />,
    );

    expect(screen.getByRole('status', { name: '处理失败 task-failed' })).toBeInTheDocument();
    userAgent.mockRestore();
  });

  it('uses a compact non-bold label for settled pending results', () => {
    const userAgent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Chrome');
    render(
      <ProjectCanvasStage
        projectId="project-1"
        designs={[]}
        pendingDesigns={[{ id: 'task-failed', width: 400, height: 300, status: 'failed' }]}
        onSelect={vi.fn()}
      />,
    );

    const label = screen.getByTestId('settled-label');
    expect(Number(label.dataset.fontSize)).toBeLessThan(18);
    expect(label.dataset.fontStyle).not.toBe('bold');
    userAgent.mockRestore();
  });
});

it.each([false, true])('centers an explicitly focused reference even with an active task (%s)', (generating) => {
  const userAgent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Chrome');
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
  const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(760);
  const common = { assetId: 'asset', sourceTaskId: 'task', width: 400, height: 300, title: 'Image', createdAt: '2026-10-21T00:00:00Z' };
  render(<ProjectCanvasStage projectId="project" designs={[{ ...common, id: 'design' }, { ...common, id: 'reference', kind: 'reference' }]} initialNodes={{ reference: { x: 2000, y: 500 } }} pendingDesigns={generating ? [{ id: 'generation', width: 1080, height: 1440 }] : []} focusDesignId="reference" onSelect={vi.fn()} />);
  const layers = screen.getAllByTestId('konva-layer');
  expect(layers).toHaveLength(2);
  expect(layers[0]?.querySelector('[data-testid="design-image"]')).toHaveAttribute('data-opacity', '0.6');
  expect(layers[1]?.querySelector('[data-testid="design-image"]')).toHaveAttribute('data-opacity', '1');
  const stage = screen.getByTestId('konva-stage');
  const zoom = Number(stage.dataset.zoom);
  expect(2200 * zoom + Number(stage.dataset.x)).toBeCloseTo(600);
  expect(650 * zoom + Number(stage.dataset.y)).toBeCloseTo(380);
  width.mockRestore(); height.mockRestore(); userAgent.mockRestore();
});

describe('new canvas output placement around moved artwork', () => {
  const separated = (left: { x: number; y: number; width: number; height: number }, right: { x: number; y: number; width: number; height: number }, gap: number) => left.x + left.width + gap <= right.x || right.x + right.width + gap <= left.x || left.y + left.height + gap <= right.y || right.y + right.height + gap <= left.y;
  it('branches a revision below its source in the middle of an existing row', () => {
    const size = { width: 768, height: 1024 };
    const designs = ['base', 'source', 'sibling-a', 'sibling-b'].map((id) => ({ id, ...size }));
    const saved = {
      base: { x: 0, y: 0 },
      source: { x: 891, y: 0 },
      'sibling-a': { x: 1782, y: 0 },
      'sibling-b': { x: 2673, y: 0 },
    };
    const pending = { id: 'pending', anchorId: 'source', ...size };
    const connections = designs.slice(1).map(({ id }) => ({ from: 'base', to: id }));
    const reserved = layoutAnchoredCanvasNodes(designs, [pending], saved, [...connections, { from: 'source', to: 'pending' }]);
    expect(reserved).toEqual({ ...saved, pending: { x: 891, y: 1147 } });

    const result = { ...pending, id: 'result', nodeId: 'pending' };
    const resultConnections = [...connections, { from: 'source', to: 'result' }];
    expect(layoutAnchoredCanvasNodes([...designs, result], [], reserved, resultConnections)).toEqual({ ...saved, result: reserved.pending });
    expect(layoutAnchoredCanvasNodes([...designs, result], [], saved, resultConnections)).toEqual({ ...saved, result: reserved.pending });
  });

  it.each([
    { second: { x: 300, y: 0 }, expected: { x: 150, y: 148 } },
    { second: { x: 0, y: 300 }, expected: { x: 148, y: 150 } },
  ])('places a result near both references and keeps its position when published ($second)', ({ second, expected }) => {
    const first = { id: 'first', width: 100, height: 100 };
    const sources = [first, { ...first, id: 'second' }];
    const saved = { first: { x: 0, y: 0 }, second };
    const pending = { ...first, id: 'pending', anchorId: 'first' };
    const connections = [{ from: 'first', to: 'pending' }, { from: 'second', to: 'pending' }];
    const reserved = layoutAnchoredCanvasNodes(sources, [pending], saved, connections);
    expect(reserved).toEqual({ ...saved, pending: expected });
    const result = { ...pending, id: 'result', nodeId: 'pending' };
    const resultConnections = connections.map((edge) => ({ ...edge, to: 'result' }));
    expect(layoutAnchoredCanvasNodes([...sources, result], [], reserved, resultConnections))
      .toEqual({ ...saved, result: expected });
  });

  it('uses the other side of the reference group when nearby artwork blocks the preferred side', () => {
    const first = { id: 'first', width: 100, height: 100 };
    const second = { ...first, id: 'second' };
    const blocker = { ...first, id: 'blocker', height: 300 };
    const saved = { first: { x: 0, y: 0 }, second: { x: 300, y: 0 }, blocker: { x: 150, y: 148 } };
    const result = { ...first, id: 'result' };
    const connections = [{ from: 'first', to: 'result' }, { from: 'second', to: 'result' }];
    expect(layoutAnchoredCanvasNodes([first, second, blocker, result], [], saved, connections))
      .toEqual({ ...saved, result: { x: 448, y: 0 } });
  });

  it('uses the canvas connections to place a new placeholder near its sources', () => {
    const userAgent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Chrome');
    const first = { id: 'first', assetId: 'asset-first', sourceTaskId: 'task-first', title: 'First', width: 100, height: 100, createdAt: '' };
    const second = { ...first, id: 'second', assetId: 'asset-second' };
    const props = { projectId: 'project', designs: [first, second], initialNodes: { first: { x: 0, y: 0 }, second: { x: 300, y: 0 } }, onSelect: vi.fn() };
    const { rerender } = render(<ProjectCanvasStage {...props} />);
    rerender(<ProjectCanvasStage
      {...props}
      pendingDesigns={[{ id: 'pending', anchorId: 'first', width: 100, height: 100 }]}
      connections={[{ from: 'first', to: 'pending' }, { from: 'second', to: 'pending' }]}
    />);
    const placeholder = screen.getByTestId('pending-rect');
    userAgent.mockRestore();
    expect(placeholder).toHaveAttribute('data-x', '150');
    expect(placeholder).toHaveAttribute('data-y', '148');
  });

  it('starts a new task below actual moved bounds with visible spacing and preserves every existing position', () => {
    const existing = [{ id: 'a', width: 1080, height: 1440, rowKey: 'first' }, { id: 'b', width: 1080, height: 1440, rowKey: 'first' }];
    const current = { a: { x: -800, y: 1200 }, b: { x: 400, y: 1600 } };
    const pending = [{ id: 'new-1', width: 1080, height: 1440, rowKey: 'next' }, { id: 'new-2', width: 1080, height: 1440, rowKey: 'next' }];
    const positions = layoutAnchoredCanvasNodes(existing, pending, current);
    expect(positions.a).toEqual(current.a);
    expect(positions.b).toEqual(current.b);
    expect(positions['new-1']!.y).toBeGreaterThanOrEqual(3040 + 1440 * .12);
    expect(positions['new-2']!.x - positions['new-1']!.x - 1080).toBeGreaterThanOrEqual(1440 * .06);
    expect(positions['new-1']!.y).toBe(positions['new-2']!.y);
    for (const output of pending) for (const old of existing) expect(separated({ ...positions[output.id]!, ...output }, { ...positions[old.id]!, ...old }, 1440 * .12)).toBe(true);
    expect(layoutAnchoredCanvasNodes(existing, pending, positions)).toEqual(positions);
  });
  it('places an anchored edit in free space without shifting manually positioned neighbors', () => {
    const existing = [{ id: 'source', width: 400, height: 600, rowKey: 'first' }, { id: 'neighbor', width: 500, height: 900, rowKey: 'other' }];
    const current = { source: { x: 100, y: 200 }, neighbor: { x: 530, y: 300 } };
    const pending = [{ id: 'edit', width: 400, height: 600, rowKey: 'first', anchorId: 'source' }];
    const positions = layoutAnchoredCanvasNodes(existing, pending, current);
    expect(positions.source).toEqual(current.source);
    expect(positions.neighbor).toEqual(current.neighbor);
    expect(separated({ ...pending[0]!, ...positions.edit! }, { ...existing[1]!, ...positions.neighbor! }, 108)).toBe(true);
  });
  it('keeps a moved completed image at its own coordinates instead of reverting to its old placeholder', () => {
    const image = { id: 'result', nodeId: 'task-primary', width: 1080, height: 1440, rowKey: 'task' };
    expect(layoutAnchoredCanvasNodes([image], [], { result: { x: 900, y: -500 }, 'task-primary': { x: 0, y: 0 } }).result).toEqual({ x: 900, y: -500 });
  });
  it('checks replacement dimensions against actual neighbors and retains the resulting location on refresh', () => {
    const existing = [{ id: 'old', width: 400, height: 300, rowKey: 'old' }, { id: 'result', width: 1200, height: 1600, rowKey: 'new', nodeId: 'placeholder' }];
    const current = { old: { x: 650, y: 500 }, placeholder: { x: 0, y: 0 } };
    const positions = layoutAnchoredCanvasNodes(existing, [], current);
    expect(positions.old).toEqual(current.old);
    expect(separated({ ...existing[0]!, ...positions.old! }, { ...existing[1]!, ...positions.result! }, 192)).toBe(true);
    expect(layoutAnchoredCanvasNodes(existing, [], positions)).toEqual(positions);
  });
});

it('opens an image context menu for both design and reference nodes with pointer coordinates', () => {
  const onImageContextMenu = vi.fn();
  render(<ProjectCanvasStage projectId="p" designs={[{ id: 'design', assetId: 'd', sourceTaskId: 't', width: 400, height: 300, title: 'Design', createdAt: '' }, { id: 'reference', assetId: 'r', sourceTaskId: 't', kind: 'reference', width: 400, height: 300, title: 'Reference', createdAt: '' }]} onSelect={vi.fn()} onImageContextMenu={onImageContextMenu} />);
  fireEvent.contextMenu(screen.getByRole('button', { name: '设计稿 Design' }), { clientX: 200, clientY: 300 });
  fireEvent.contextMenu(screen.getByRole('button', { name: '参考图 Reference' }), { clientX: 400, clientY: 500 });
  expect(onImageContextMenu.mock.calls).toEqual([['design', { x: 200, y: 300 }], ['reference', { x: 400, y: 500 }]]);
});
