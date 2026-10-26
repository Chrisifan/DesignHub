// @vitest-environment node

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';

import { initializeProjectLibrary } from '../../src/desktop/storage/project-library-store';
import { createProjectStore } from '../../src/desktop/storage/project-store';
import { createAssetStore } from '../../src/desktop/storage/asset-store';
import { createAgentTaskServiceForLibrary } from '../../src/desktop/services/task-service-factory';
import { loadTaskState } from '../../src/desktop/storage/task-store';
import type { ChatRequest, ImageRequest } from '../../src/features/providers/adapter';

const provider = vi.hoisted(() => ({ chat: vi.fn(), generateImage: vi.fn() }));
vi.mock('../../src/desktop/provider-adapter-resolver', () => ({ createProviderAdapterResolver: () => async () => provider }));

const directories: string[] = [];
afterEach(async () => {
  vi.clearAllMocks();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

it.each([
  { personSize: false, invalid: false, width: 1125, height: 633 },
  { personSize: true, invalid: false, width: 3000, height: 4524 },
  { personSize: false, invalid: true, width: 1125, height: 633 },
])('keeps original reference dimensions through analysis, generation, persistence and reload (%j)', async ({ personSize, invalid, width, height }) => {
  const directory = await mkdtemp(join(tmpdir(), 'designhub-original-size-'));
  directories.push(directory);
  const library = await initializeProjectLibrary(directory);
  try {
    const libraryId = library.library.libraryId;
    const projects = createProjectStore(library);
    const assets = createAssetStore(library);
    const { projectId } = await projects.createProjectContainer({ libraryId, operationId: 'create', name: 'Original size' });
    const layout = await sharp({ create: { width: 1125, height: 633, channels: 3, background: '#336699' } }).png().toBuffer();
    const person = await sharp({ create: { width: 3000, height: 4524, channels: 3, background: '#996633' } }).png().toBuffer();
    let sourceIds: string[] = [];
    provider.chat.mockImplementation(async (request: ChatRequest) => {
      const prompt = String(request.messages[0]?.content);
      sourceIds = [...prompt.matchAll(/Original image dimensions: assetId=([^;]+);/gu)].map((match) => match[1]!);
      expect(prompt).toContain('1125x633px');
      expect(prompt).toContain('3000x4524px');
      expect(prompt).toContain('Canvas: 1125x633px');
      return { cost: null, text: JSON.stringify({
        brief: '参考图一布局、图二人物，保留所选原图尺寸。',
        visualContext: {
          version: 1, clarificationRequired: false,
          sizeReferenceAssetId: sourceIds[personSize ? 1 : 0],
          items: sourceIds.map((assetId, index) => ({ assetId, roles: [index ? 'content-source' : 'visual-reference'], confidence: 1 })),
        }, releasedAssetIds: [],
      }) };
    });
    provider.generateImage.mockImplementation(async (request: ImageRequest) => {
      expect(request.size).toBe(`${width}x${height}`);
      const bytes = await sharp({ create: { width: invalid ? 1288 : width * 2, height: invalid ? 1221 : height * 2, channels: 3, background: '#abcdef' } }).png().toBuffer();
      return { cost: null, images: [{ base64: bytes.toString('base64'), mimeType: 'image/png' }] };
    });
    const service = await createAgentTaskServiceForLibrary({
      workspace: library, credentialStore: { getCredential: async () => null },
      providerConfigPath: join(directory, 'provider.json'),
      generatedImageBytes: async (image) => ({ bytes: Buffer.from(image.base64!, 'base64'), mimeType: image.mimeType ?? 'image/png' }),
    });
    const analysis = await service.submitConversation({
      libraryId, projectId, connectionId: 'openai-compatible', message: '图一布局，图二人物，原图尺寸。',
      attachments: [
        { name: 'layout.png', mimeType: 'image/png', bytes: layout },
        { name: 'person.png', mimeType: 'image/png', bytes: person },
      ],
    });
    await service.flush();
    expect(service.getTask(analysis.id)?.designContext?.canvas).toMatchObject({ width, height });
    const generation = await service.submitDesignGeneration({ libraryId, projectId, conversationTaskId: analysis.id, connectionId: 'openai-compatible', generationRatio: 'original', count: 1 });
    await service.flush();
    const task = service.getTask(generation.id)!;
    const metadata = await projects.getProjectMetadata(projectId);
    if (invalid) {
      expect(task.generationSlots?.[0]).toMatchObject({ state: 'failed', errorCode: 'RESULT_ASPECT_RATIO_INVALID' });
      expect(metadata?.designs ?? []).toHaveLength(0);
      expect(await assets.listAssets({ libraryId, projectId, includeContextAssets: true })).toHaveLength(2);
    } else {
      expect(task.state).toBe('completed');
      expect(metadata?.designs).toEqual([expect.objectContaining({ width, height })]);
      const bytes = await assets.readAsset({ libraryId, projectId, assetId: task.result!.assetIds![0]! });
      expect(await sharp(Buffer.from(bytes!)).metadata()).toMatchObject({ width, height });
    }
    const restored = await loadTaskState(library, libraryId);
    expect(restored.find((task) => task.id === analysis.id)?.visualContextPlan?.sizeReferenceAssetId).toBe(sourceIds[personSize ? 1 : 0]);
    expect(restored.find((task) => task.id === generation.id)?.designContext).toMatchObject({ generationRatio: 'original', canvas: { width, height } });
  } finally {
    library.close();
  }
});
