import { describe, expect, it } from 'vitest';
import { buildAssetCanvasAction } from './asset-canvas-action';
import type { ProjectCanvasLayout, ProjectDesign } from '../../features/projects/metadata';
import type { ManagedAsset } from '../../features/assets/import-assets';

const design: ProjectDesign = { id: 'existing', assetId: 'old', title: 'Keep title', sourceTaskId: 'task', width: 400, height: 300, createdAt: '2026-10-21T00:00:00Z' };
const asset: ManagedAsset = { id: 'new-asset', name: 'New image', mimeType: 'image/png', format: 'PNG', managed: true, contentHash: 'a'.repeat(64), decode: { width: 600, height: 800 } };
const canvasLayout: ProjectCanvasLayout = { viewport: { zoom: 0.5, offsetX: 30, offsetY: 20 }, nodes: { existing: { x: 10, y: 20 } }, selectedDesignIds: ['existing'] };
const input = { projectId: 'project', designs: [design], canvasLayout, asset, newId: 'added', now: '2026-10-21T00:00:00Z' };

describe('asset canvas actions', () => {
  it.each(['place', 'reference'] as const)('appends %s at a free position and selects it', (mode) => {
    const result = buildAssetCanvasAction({ ...input, mode });
    expect(result.designs[0]).toEqual(design);
    expect(result.designs[1]).toMatchObject({ id: 'added', projectId: 'project', assetId: asset.id, width: 600, height: 800, ...(mode === 'reference' ? { kind: 'reference' } : {}) });
    expect(result.canvasLayout.nodes).toEqual({ existing: { x: 10, y: 20 }, added: { x: 434, y: 20 } });
    expect(result.canvasLayout.selectedDesignIds).toEqual(['added']);
    expect(canvasLayout.selectedDesignIds).toEqual(['existing']);
  });
  it('replaces only the asset and dimensions while retaining identity, attributes and position', () => {
    const result = buildAssetCanvasAction({ ...input, mode: 'replace' });
    expect(result.designs).toEqual([{ ...design, assetId: asset.id, width: 600, height: 800 }]);
    expect(result.canvasLayout).toEqual(canvasLayout);
  });
  it.each([[], ['missing'], ['existing', 'another']].map((selectedDesignIds) => ({ selectedDesignIds })))('blocks replacement with invalid selection $selectedDesignIds', ({ selectedDesignIds }) => {
    expect(() => buildAssetCanvasAction({ ...input, canvasLayout: { ...canvasLayout, selectedDesignIds }, mode: 'replace' })).toThrow('SELECT_ONE_IMAGE');
  });
  it('blocks replacing a reference layer', () => {
    expect(() => buildAssetCanvasAction({ ...input, designs: [{ ...design, kind: 'reference' }], mode: 'replace' })).toThrow('SELECT_ONE_IMAGE');
  });
  it('rejects invalid layout positions before writing', () => {
    expect(() => buildAssetCanvasAction({ ...input, canvasLayout: { ...canvasLayout, nodes: { existing: { x: Infinity, y: 0 } } }, mode: 'place' })).toThrow('INVALID_PROJECT_CANVAS_LAYOUT');
  });
});
