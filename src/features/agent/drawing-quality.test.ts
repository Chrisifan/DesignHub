import { expect, it, vi } from 'vitest';
import { createTaskRuntime } from '../tasks/runtime';
import { createAgentTaskService, type AgentTaskServiceOptions } from './task-service';

const plan = (overrides = {}) => JSON.stringify({ contextMode: 'new', outputCount: 1, outputs: [{ brief: '绘制 EVA 十三号机与碇真嗣、渚薰，避免初号机特征。' }], action: 'generate', brief: '绘制 EVA 十三号机与碇真嗣、渚薰，避免初号机特征。', summary: '先明确十三号机和两位驾驶员，检查角色与人数。', checks: ['机体是十三号机', '驾驶员为碇真嗣与渚薰，共两人'], visualContext: { version: 1, items: [], clarificationRequired: false }, releasedAssetIds: [], ...overrides });
const context = { version: 1 as const, libraryId: 'library', projectId: 'project', brief: '', canvas: { width: 1080, height: 1440, currentImageAssetIds: [] as string[] }, attachmentAssetIds: [] as string[], userMessage: '', baseRevisionId: null };
const fixture = (overrides: Partial<AgentTaskServiceOptions> = {}) => {
  const runtime = createTaskRuntime();
  const chat = vi.fn(async () => ({ text: plan(), cost: null }));
  const analyzeVision = vi.fn(async (_request: import('../providers/adapter').VisionRequest, _signal?: AbortSignal) => { void _request; void _signal; return { text: JSON.stringify({ verdict: 'passed', summary: '机体与驾驶员符合要求。', issues: [] }), cost: null }; });
  const generateImage = vi.fn(async () => ({ images: [{ base64: 'aW1hZ2U=', mimeType: 'image/png' }], cost: null }));
  const editImage = vi.fn(async () => ({ images: [{ base64: 'bmV3', mimeType: 'image/png' }], cost: null }));
  const persistGeneratedImages = vi.fn(async () => ['output']);
  const service = createAgentTaskService({ runtime, resolveAdapter: async () => ({ chat, generateImage, editImage }), resolveDrawingReasoner: async () => ({ chat, analyzeVision }), generatedImageForReview: async (image) => ({ base64: image.base64!, mimeType: 'image/png' }), resolveDesignContext: async () => context, persistGeneratedImages, loadContextImage: async () => ({ name: 'reference', mimeType: 'image/png', bytes: new Uint8Array([1]) }), ...overrides });
  return { service, runtime, chat, analyzeVision, generateImage, editImage, persistGeneratedImages };
};
const input = { libraryId: 'library', projectId: 'project', connectionId: 'images', message: 'EVA 十三号机和两位驾驶员海报' };

it('plans internally, executes without confirmation, and checks the actual image', async () => {
  const f = fixture();
  const description = '海报以紫色机体为主体，碇真嗣与渚薰并列在前景，采用红黑色背景。';
  f.analyzeVision.mockResolvedValue({ text: JSON.stringify({ verdict: 'passed', summary: '机体与驾驶员符合要求。', resultDescription: description, issues: [] }), cost: null });
  const task = await f.service.submitDrawingTurn(input);
  await f.service.flush();
  expect(f.generateImage).toHaveBeenCalledWith(expect.objectContaining({ prompt: expect.stringContaining('避免初号机特征') }), expect.any(AbortSignal));
  expect(f.analyzeVision).toHaveBeenCalledWith(expect.objectContaining({ images: [expect.objectContaining({ base64: 'aW1hZ2U=' })], prompt: expect.stringContaining('驾驶员为碇真嗣与渚薰') }), expect.any(AbortSignal));
  expect(f.service.getTask(task.id)).toMatchObject({ state: 'completed', agentPlan: { action: 'generate' }, generationSlots: [{ review: { verdict: 'passed' } }] });
  expect(f.service.getTask(task.id)?.result?.text).toContain(description);
  expect(f.service.getTask(task.id)?.result?.text).toContain('已生成 1 张图片');
  expect(f.chat).toHaveBeenCalledOnce();
  const restored = createTaskRuntime({ initialTasks: f.service.listTasks() });
  expect(restored.get(task.id)?.result?.text).toBe(f.service.getTask(task.id)?.result?.text);
});

it('asks a material clarification without calling the image model', async () => {
  const f = fixture();
  f.chat.mockResolvedValue({ text: plan({ action: 'clarify', message: '要修改左图还是右图？', question: { options: ['左图', '右图'] }, visualContext: { version: 1, items: [], clarificationRequired: true } }), cost: null });
  const task = await f.service.submitDrawingTurn(input);
  await f.service.flush();
  expect(f.generateImage).not.toHaveBeenCalled();
  expect(f.service.getTask(task.id)).toMatchObject({ state: 'completed', agentPlan: { action: 'clarify' }, result: { text: '要修改左图还是右图？' } });
});

it('corrects one failed visual check and preserves the final output when still imperfect', async () => {
  const f = fixture();
  f.analyzeVision.mockResolvedValueOnce({ text: JSON.stringify({ verdict: 'needs-review', summary: '驾驶员不符', issues: ['驾驶员不符'], resultDescription: '修正前的画面' }), cost: null });
  f.analyzeVision.mockResolvedValue({ text: JSON.stringify({ verdict: 'needs-review', summary: '驾驶员不符', issues: ['驾驶员不符'], resultDescription: '修正后的画面保留紫色机体与双人布局。' }), cost: null });
  const task = await f.service.submitDrawingTurn(input);
  await f.service.flush();
  expect(f.generateImage).toHaveBeenCalledTimes(1);
  expect(f.editImage).toHaveBeenCalledTimes(1);
  expect(f.analyzeVision).toHaveBeenCalledTimes(2);
  expect(f.persistGeneratedImages).toHaveBeenCalledTimes(1);
  expect(f.service.getTask(task.id)).toMatchObject({ state: 'completed', generationSlots: [{ review: { verdict: 'needs-review', issues: ['驾驶员不符'] } }], result: { assetIds: ['output'] } });
  expect(f.service.getTask(task.id)?.result?.text).toContain('修正后的画面保留紫色机体与双人布局。');
  expect(f.service.getTask(task.id)?.result?.text).not.toContain('修正前的画面');
});

it('preserves the image with an unverified status when review fails', async () => {
  const f = fixture();
  f.analyzeVision.mockRejectedValue(new Error('PROVIDER_UNAVAILABLE'));
  const task = await f.service.submitDrawingTurn(input);
  await f.service.flush();
  expect(f.editImage).not.toHaveBeenCalled();
  expect(f.service.getTask(task.id)).toMatchObject({ state: 'completed', generationSlots: [{ review: { verdict: 'unverified' } }], result: { assetIds: ['output'] } });
  expect(f.service.getTask(task.id)?.result?.text).not.toContain('本轮需求：');
  expect(f.service.getTask(task.id)?.result?.text).toContain('未完成视觉检查');
});

it('answers discussion without creating image slots', async () => {
  const f = fixture();
  f.chat.mockResolvedValue({ text: plan({ action: 'discuss', message: '可以增加留白和强化标题层级。' }), cost: null });
  const task = await f.service.submitDrawingTurn({ ...input, message: '海报构图应该怎么优化？' });
  await f.service.flush();
  expect(f.generateImage).not.toHaveBeenCalled();
  expect(f.service.getTask(task.id)).toMatchObject({ state: 'completed', result: { text: '可以增加留白和强化标题层级。' } });
  expect(f.service.getTask(task.id)?.generationSlots).toBeUndefined();
});

it('rejects invented assets and clarification without options before charging an image call', async () => {
  for (const invalid of [plan({ visualContext: { version: 1, items: [{ assetId: 'invented', roles: ['edit-target'], confidence: 1 }], clarificationRequired: false } }), plan({ action: 'clarify', message: '哪张？' })]) {
    const f = fixture();
    f.chat.mockResolvedValue({ text: invalid, cost: null });
    const task = await f.service.submitDrawingTurn(input);
    await f.service.flush();
    expect(f.generateImage).not.toHaveBeenCalled();
    expect(f.service.getTask(task.id)?.errorCode).toBe('DRAWING_PLAN_INVALID');
  }
});

it('retains original context after an option answer and honors the chosen size reference', async () => {
  const f = fixture({ loadImageDimensions: async ({ assetId }) => assetId === 'layout' ? { width: 1600, height: 900 } : { width: 800, height: 800 } });
  const items = [{ assetId: 'subject', roles: ['content-source'], confidence: 1 }, { assetId: 'layout', roles: ['visual-reference'], confidence: 1 }];
  f.chat.mockResolvedValueOnce({ text: plan({ action: 'clarify', message: '请选择布局', question: { options: ['横版', '方版'], recommendedOption: '横版' }, visualContext: { version: 1, items, clarificationRequired: true } }), cost: null });
  const first = await f.service.submitDrawingTurn({ ...input, referencedAssetIds: ['subject', 'layout'] });
  await f.service.flush();
  f.chat.mockResolvedValue({ text: plan({ contextMode: 'continue', relatedTaskId: first.id, visualContext: { version: 1, items, clarificationRequired: false, sizeReferenceAssetId: 'layout' } }), cost: null });
  const answer = await f.service.submitDrawingTurn({ ...input, message: '横版', conversationParentTaskId: first.id });
  await f.service.flush();
  expect(f.generateImage).toHaveBeenCalledWith(expect.objectContaining({ size: '1600x900' }), expect.any(AbortSignal));
  expect(f.service.getTask(answer.id)).toMatchObject({ contextAssetIds: ['subject', 'layout'], state: 'completed' });
  expect(JSON.stringify(f.chat.mock.calls[1])).toContain('请选择布局');
  expect(f.analyzeVision.mock.calls[0]?.[0].images).toHaveLength(3);
});

it('stops during planning and fences a late plan from an immediate retry', async () => {
  const f = fixture();
  let finish!: (value: { text: string; cost: null }) => void;
  f.chat.mockImplementationOnce(async () => new Promise((resolve) => { finish = resolve; }));
  const task = await f.service.submitDrawingTurn(input);
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  f.service.cancel(task.id);
  await vi.waitFor(() => expect(f.service.getTask(task.id)?.state).toBe('cancelled'));
  const retried = await f.service.retry(task.id);
  expect(retried).toBeDefined();
  await vi.waitFor(() => expect(f.generateImage).toHaveBeenCalledTimes(1));
  finish({ text: plan({ action: 'discuss', message: '旧结果' }), cost: null });
  await f.service.flush();
  expect(f.service.getTask(retried!.id)).toMatchObject({ state: 'completed', agentPlan: { action: 'generate' }, attempt: 2, generationSlots: [{ attempt: 1 }] });
  await vi.waitFor(() => expect(f.service.getTask(task.id)?.state).toBe('cancelled'));
});

it('stops during review without persisting a late result', async () => {
  const f = fixture();
  let finish!: (value: { text: string; cost: null }) => void;
  f.analyzeVision.mockImplementationOnce(async () => new Promise((resolve) => { finish = resolve; }));
  const task = await f.service.submitDrawingTurn(input);
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  f.service.cancel(task.id);
  finish({ text: JSON.stringify({ verdict: 'passed', summary: '旧结果', issues: [] }), cost: null });
  await f.service.flush();
  expect(f.persistGeneratedImages).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(f.service.getTask(task.id)?.state).toBe('cancelled'));
});

it('preserves the first image and its issues if automatic correction fails', async () => {
  const f = fixture();
  f.analyzeVision.mockResolvedValue({ text: JSON.stringify({ verdict: 'needs-review', summary: '人数不符', issues: ['缺少一位驾驶员'] }), cost: null });
  f.editImage.mockRejectedValue(new Error('PROVIDER_UNAVAILABLE'));
  const task = await f.service.submitDrawingTurn(input);
  await f.service.flush();
  expect(f.persistGeneratedImages).toHaveBeenCalledWith(expect.objectContaining({ images: [expect.objectContaining({ base64: 'aW1hZ2U=' })] }), expect.any(AbortSignal));
  expect(f.service.getTask(task.id)).toMatchObject({ state: 'completed', generationSlots: [{ review: { verdict: 'needs-review', issues: ['缺少一位驾驶员'] } }] });
});
