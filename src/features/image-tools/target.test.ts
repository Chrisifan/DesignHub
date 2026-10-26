import { expect, it } from 'vitest';
import { defaultToolParams, getToolDefinition, imageTools, needsRegion, validateToolParams } from './target';

it('local and regional target rules are explicit', () => {
  expect(needsRegion('inpaint')).toBe(true);
  expect(needsRegion('remove-background')).toBe(false);
  expect(needsRegion('resize')).toBe(false);
});

it('exposes a schema and capability for every declared tool', () => {
  const tools = ['remove-background', 'replace-background', 'inpaint', 'expand', 'smart-crop', 'upscale', 'resize', 'remove-watermark'] as const;
  for (const tool of tools) {
    expect(tool === 'remove-background' ? getToolDefinition(tool).schema.length === 0 : getToolDefinition(tool).schema.length > 0).toBeTruthy();
    expect(getToolDefinition(tool).capability).toBeTruthy();
  }
});

it('marks regional tools explicitly for the inspector and execution boundary', () => {
  expect(getToolDefinition('inpaint').requiresRegion).toBe(true);
  expect(getToolDefinition('remove-background').requiresRegion).toBe(false);
  expect(getToolDefinition('resize').requiresRegion).toBe(false);
});

it('removes the object removal tool from the application tool catalog', () => {
  expect(imageTools).not.toContain('remove-object');
});

it('validates tool-specific parameters instead of accepting generic JSON', () => {
  expect(validateToolParams('resize', { width: 1200, height: 800, format: 'png' })).toEqual({ ok: true });
  expect(validateToolParams('resize', { width: -1, height: 800 })).toEqual({ ok: false, reason: 'INVALID_PARAMS' });
  expect(validateToolParams('replace-background', { prompt: '' })).toEqual({ ok: false, reason: 'INVALID_PARAMS' });
  expect(validateToolParams('inpaint', { prompt: '', strength: 0.5 })).toEqual({ ok: false, reason: 'INVALID_PARAMS' });
  expect(validateToolParams('remove-watermark', { rightsConfirmed: 'confirmed', feather: 10 })).toEqual({ ok: true });
  expect(validateToolParams('remove-watermark', { rightsConfirmed: 'pending', feather: 10 })).toEqual({ ok: false, reason: 'INVALID_PARAMS' });
  expect(validateToolParams('expand', { top: 10, right: 10, bottom: 10, left: 10 })).toEqual({ ok: true });
  expect(validateToolParams('expand', { mode: 'original-scene', top: 0, right: 0, bottom: 0, left: 0 })).toEqual({ ok: false, reason: 'INVALID_PARAMS' });
  expect(validateToolParams('expand', { mode: 'original-scene', top: 0, right: 120, bottom: 0, left: 0 })).toEqual({ ok: true });
  expect(validateToolParams('expand', { mode: 'original-scene', top: 0, right: 120.5, bottom: 0, left: 0 })).toEqual({ ok: false, reason: 'INVALID_PARAMS' });
  expect(validateToolParams('resize', { width: 100, height: 100, format: 'gif' })).toEqual({ ok: false, reason: 'INVALID_PARAMS' });
});

it('uses a visible non-zero expansion as the default', () => {
  const params = defaultToolParams('expand', { width: 800, height: 600 });

  expect(params).toEqual({ mode: 'original-scene', top: 75, right: 75, bottom: 75, left: 75 });
});

it('does not expose parameter defaults for one-click background removal', () => {
  expect(defaultToolParams('remove-background', { width: 800, height: 600 })).toEqual({});
  expect(getToolDefinition('remove-background').schema).toEqual([]);
});
