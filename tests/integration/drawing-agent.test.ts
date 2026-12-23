// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';
import { initializeProjectLibrary, openProjectLibrary } from '../../src/desktop/storage/project-library-store';
import { createProjectStore } from '../../src/desktop/storage/project-store';
import { createAssetStore } from '../../src/desktop/storage/asset-store';
import { createAgentTaskServiceForLibrary } from '../../src/desktop/services/task-service-factory';
import { loadTaskState } from '../../src/desktop/storage/task-store';

const provider = vi.hoisted(() => ({ chat: vi.fn(), generateImage: vi.fn(), editImage: vi.fn(), analyzeVision: vi.fn() }));
vi.mock('../../src/desktop/provider-adapter-resolver', () => ({ createProviderAdapterResolver: () => async () => provider }));

it.each(['valid', 'correction', 'wrong-ratio'] as const)('restores an original wide title edit through the provider frame and persists size diagnostics (%s)', async (mode) => {
  const directory = await mkdtemp(join(tmpdir(), 'designhub-wide-edit-'));
  const library = await initializeProjectLibrary(directory);
  const libraryId = library.library.libraryId;
  let taskId = '';
  try {
    const projects = createProjectStore(library);
    const { projectId } = await projects.createProjectContainer({ libraryId, operationId: 'create', name: 'Title board', generationRatio: 'original' });
    const bytes = await sharp({ create: { width: 1611, height: 603, channels: 4, background: '#336699' } }).png().toBuffer();
    const imported = await createAssetStore(library).importAssets({ libraryId, projectId, items: [{ name: 'title.png', mimeType: 'image/png', data: bytes }] });
    const importedAsset = imported[0]!;
    if (importedAsset.status !== 'success') throw new Error('IMPORT_FAILED');
    const assetId = importedAsset.asset.id;
    const plan = { contextMode: 'new', outputCount: 1, outputs: [{ brief: '调整标题为粉色' }], action: 'edit', brief: '调整标题为粉色', summary: '编辑标题配色，保持原图尺寸。', checks: ['粉色标题'], visualContext: { version: 1, items: [{ assetId, roles: ['edit-target'], confidence: 1 }], clarificationRequired: false, sizeReferenceAssetId: assetId }, releasedAssetIds: [] };
    provider.chat.mockResolvedValue({ text: JSON.stringify(plan), cost: null });
    provider.analyzeVision.mockReset();
    if (mode === 'correction') provider.analyzeVision.mockResolvedValueOnce({ text: JSON.stringify({ verdict: 'needs-review', summary: '标题未变粉色', issues: ['调整标题颜色'] }), cost: null });
    provider.analyzeVision.mockResolvedValue({ text: JSON.stringify({ verdict: 'passed', summary: '已检查', issues: [] }), cost: null });
    provider.editImage.mockReset();
    provider.editImage.mockImplementation(async (request: { image: Blob; size?: string; prompt: string }) => {
      expect(request.size).toBe('1536x1024');
      expect(request.prompt).toContain('Return the full supplied 1536x1024 canvas.');
      expect(request.prompt).toContain('leave the padding intact');
      const bytes = mode === 'wrong-ratio' ? await sharp({ create: { width: 1024, height: 1024, channels: 3, background: 'pink' } }).png().toBuffer() : Buffer.from(await request.image.arrayBuffer());
      return { images: [{ base64: bytes.toString('base64'), mimeType: 'image/png' }], cost: null };
    });
    const service = await createAgentTaskServiceForLibrary({ workspace: library, credentialStore: { getCredential: async () => null }, providerConfigPath: join(directory, 'provider.json'), generatedImageBytes: async (image) => ({ bytes: Buffer.from(image.base64!, 'base64'), mimeType: 'image/png' }) });
    const task = await service.submitDrawingTurn({ libraryId, projectId, connectionId: 'openai-compatible', message: '将标题修改为粉色', referencedAssetIds: [assetId] });
    taskId = task.id;
    await service.flush();
    const settled = service.getTask(taskId)!;
    expect(settled.designContext?.canvas).toMatchObject({ width: 1611, height: 603 });
    const designs = (await projects.getProjectMetadata(projectId))!.designs ?? [];
    if (mode === 'wrong-ratio') {
      expect(settled.generationSlots?.[0]).toMatchObject({ state: 'failed', errorCode: 'RESULT_ASPECT_RATIO_INVALID', diagnostic: { expectedWidth: 1611, expectedHeight: 603, actualWidth: 1024, actualHeight: 1024, providerWidth: 1536, providerHeight: 1024 } });
      expect(designs).toHaveLength(0);
    } else {
      expect(settled.state).toBe('completed');
      expect(designs).toEqual([expect.objectContaining({ width: 1611, height: 603, sourceTaskId: taskId })]);
      const output = await createAssetStore(library).readAsset({ libraryId, projectId, assetId: settled.result!.assetIds![0]! });
      expect(await sharp(Buffer.from(output!)).metadata()).toMatchObject({ width: 1611, height: 603 });
      expect(provider.editImage).toHaveBeenCalledTimes(mode === 'correction' ? 2 : 1);
      expect(settled.agentEvents?.some((event) => event.detail === '沿用原图尺寸：1611 × 603')).toBe(true);
    }
    expect(Buffer.from((await createAssetStore(library).readAsset({ libraryId, projectId, assetId }))!)).toEqual(bytes);
  } finally { library.close(); }
  const reopened = await openProjectLibrary(directory);
  try {
    const task = (await loadTaskState(reopened, libraryId)).find((entry) => entry.id === taskId)!;
    if (mode === 'wrong-ratio') expect(task.generationSlots?.[0]?.diagnostic).toMatchObject({ expectedWidth: 1611, actualWidth: 1024, providerWidth: 1536 });
    else expect(task.state).toBe('completed');
  } finally { reopened.close(); await rm(directory, { recursive: true, force: true }); }
});

it('plans and draws without confirmation, persists image/turn associations and restores them from disk', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'designhub-agent-'));
  const library = await initializeProjectLibrary(directory);
  const libraryId = library.library.libraryId;
  let taskId = '';
  let projectId = '';
  try {
    const projects = createProjectStore(library);
    ({ projectId } = await projects.createProjectContainer({ libraryId, operationId: 'create', name: 'Drawing agent', generationRatio: '1:1' }));
    const bytes = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#93b6a0' } }).png().toBuffer();
    provider.chat.mockResolvedValue({ text: JSON.stringify({ contextMode: 'new', outputCount: 1, outputs: [{ brief: '清爽夏日产品海报' }], action: 'generate', brief: '清爽夏日产品海报', summary: '准备绘制夏日产品海报', checks: ['夏日主题'], visualContext: { version: 1, items: [], clarificationRequired: false }, releasedAssetIds: [] }), cost: null });
    provider.analyzeVision.mockResolvedValue({ text: JSON.stringify({ verdict: 'passed', summary: '符合主题', issues: [] }), cost: null });
    provider.generateImage.mockResolvedValue({ images: [{ base64: bytes.toString('base64'), mimeType: 'image/png' }], cost: null });
    const service = await createAgentTaskServiceForLibrary({ workspace: library, credentialStore: { getCredential: async () => null }, providerConfigPath: join(directory, 'provider.json'), generatedImageBytes: async (image) => ({ bytes: Buffer.from(image.base64!, 'base64'), mimeType: image.mimeType ?? 'image/png' }) });
    const task = await service.submitDrawingTurn({ libraryId, projectId, connectionId: 'openai-compatible', generationRatio: '1:1', message: '画一张夏日产品海报' });
    taskId = task.id;
    await service.flush();
    expect(provider.chat).toHaveBeenCalledOnce();
    expect(provider.analyzeVision).toHaveBeenCalledOnce();
    expect(service.getTask(task.id), JSON.stringify(service.getTask(task.id))).toMatchObject({ state: 'completed' });
    const metadata = await projects.getProjectMetadata(projectId);
    expect(metadata?.designs).toEqual([expect.objectContaining({ sourceTaskId: task.id, sourceConversationTaskId: task.id })]);
    const asset = metadata!.designs![0]!.assetId;
    expect(await createAssetStore(library).readAsset({ libraryId, projectId, assetId: asset })).not.toBeNull();
  } finally { library.close(); }
  const reopened = await openProjectLibrary(directory);
  try {
    const tasks = await loadTaskState(reopened, libraryId);
    const task = tasks.find((entry) => entry.id === taskId)!;
    expect(task).toMatchObject({ agentTurn: true, explicitAssetIds: [], state: 'completed', requestText: '画一张夏日产品海报', agentPlan: { action: 'generate' }, generationSlots: [{ review: { verdict: 'passed' } }] });
    expect(task.agentEvents?.map((event) => event.kind)).toEqual(expect.arrayContaining(['context', 'planning', 'generation', 'checking', 'persistence', 'completed']));
    expect((await createProjectStore(reopened).getProjectMetadata(projectId))?.designs?.[0]?.assetId).toBe(task.result?.assetIds?.[0]);
  } finally { reopened.close(); await rm(directory, { recursive: true, force: true }); }
});

it('persists a four-output plan and all output slots without losing task associations', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'designhub-agent-multi-'));
  const library = await initializeProjectLibrary(directory);
  const libraryId = library.library.libraryId;
  let taskId = '';
  try {
    const projects = createProjectStore(library);
    const { projectId } = await projects.createProjectContainer({ libraryId, operationId: 'create', name: 'Multiple', generationRatio: '1:1' });
    const outputs = Array.from({ length: 4 }, (_, index) => ({ brief: `独立飞船图 ${index + 1}` }));
    provider.chat.mockResolvedValue({ text: JSON.stringify({ action: 'generate', contextMode: 'new', outputCount: 4, outputs, brief: '四张飞船图', summary: '新建四张独立图片', checks: ['飞船主体'], visualContext: { version: 1, items: [], clarificationRequired: false }, releasedAssetIds: [] }), cost: null });
    const colors = ['#112233', '#445566', '#778899', '#aabbcc'];
    let index = 0;
    provider.generateImage.mockImplementation(async () => {
      const color = colors[index++]!;
      const bytes = await sharp({ create: { width: 1080, height: 1080, channels: 3, background: color } }).png().toBuffer();
      return { images: [{ base64: bytes.toString('base64'), mimeType: 'image/png' }], cost: null };
    });
    provider.analyzeVision.mockResolvedValue({ text: JSON.stringify({ verdict: 'passed', summary: '符合要求', issues: [] }), cost: null });
    const service = await createAgentTaskServiceForLibrary({ workspace: library, credentialStore: { getCredential: async () => null }, providerConfigPath: join(directory, 'provider.json'), generatedImageBytes: async (image) => ({ bytes: Buffer.from(image.base64!, 'base64'), mimeType: 'image/png' }) });
    const task = await service.submitDrawingTurn({ libraryId, projectId, connectionId: 'openai-compatible', generationRatio: '1:1', message: '生成四张飞船图片', defaultImageCount: 1 });
    taskId = task.id;
    await service.flush();
    expect(service.getTask(taskId), JSON.stringify(service.getTask(taskId))).toMatchObject({ count: 4, result: { imageCount: 4 }, generationSlots: [{}, {}, {}, { id: 'image-4', state: 'completed' }] });
    const designs = (await projects.getProjectMetadata(projectId))!.designs!;
    expect(designs).toHaveLength(4);
    for (const design of designs) expect(await createAssetStore(library).readAsset({ libraryId, projectId, assetId: design.assetId }), design.assetId).not.toBeNull();
  } finally { library.close(); }
  const reopened = await openProjectLibrary(directory);
  try {
    expect((await loadTaskState(reopened, libraryId)).find((entry) => entry.id === taskId)).toMatchObject({ count: 4, defaultImageCount: 1, agentPlan: { outputCount: 4, contextMode: 'new' }, generationSlots: [{}, {}, {}, { id: 'image-4', state: 'completed' }] });
  } finally { reopened.close(); await rm(directory, { recursive: true, force: true }); }
});
