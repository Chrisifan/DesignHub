import { expect, it } from 'vitest';
import { agentDeliveryOutputs, resolveAgentDelivery, resolvePlannedAgentDelivery } from './run-delivery';
import { createAgentRunRuntime } from './run-runtime';
import { isAgentRun, type AgentRun, type AgentRunTool } from './run-model';

const discuss: AgentRunTool = { name: 'discuss', validate: () => true, execute: async ({step}) => ({ summary: String(step.params.message) }) };
const setup = (tools: AgentRunTool[] = []) => createAgentRunRuntime({
  initializeDelivery: resolveAgentDelivery, tools: [discuss, ...tools],
  persist: async run => { if (!isAgentRun(run)) throw Error('INVALID_RECORD'); },
  planner: async () => ({ type: 'final', text: '已导出 PNG。' }),
});
const input = { libraryId: 'lib', projectId: 'project' };
const request = (text: string) => ({goal:text, messages:[{id:'m1', text, assetIds:['first','second']}],steps:[],artifacts:[]} as unknown as AgentRun);

it('keeps reference counts and ordinals out of output quantities', () => {
  const run = request('参考这两张图，生成一张海报');
  expect(resolveAgentDelivery(run)?.expectedImageCount).toBe(1);
  expect(resolvePlannedAgentDelivery(run,{ expectedImageCount:1,slots:[{id:'poster',brief:'one'}] }).slots).toHaveLength(1);
  expect(resolveAgentDelivery(request('把第二张图片的背景换成蓝色，只输出一张'))?.slots).toMatchObject([{ sourceAssetId:'second' }]);
  expect(resolveAgentDelivery(request('生成一张图，里面画三个人'))?.expectedImageCount).toBe(1);
});
it('persists individual sizes, required text and formats before dispatch', async () => {
  const runtime = setup();
  const started = await runtime.submit({...input, goal:'参考两张产品图，设计一个统一风格的新品发布系列，分别制作横版 16:9、竖版 9:16 和小红书 3:4 海报。保留产品外观，标题必须是「春日新生」，最后分别导出 PNG。'});
  await runtime.flush();
  const run = runtime.get(started.id)!;
  expect(run.delivery?.slots.map(slot=>slot.ratio)).toEqual(['16:9','9:16','3:4']);
  expect(run.delivery?.slots[0]).toMatchObject({ requiredText:['春日新生'], formats:['png'], visual:true });
  expect(run.plan?.items).toHaveLength(3);
  expect(run.state).toBe('waiting-input');
  expect(isAgentRun(run)).toBe(true);
});
it('rejects a final claim with no actual export even for an export-only request', async () => {
  const runtime = setup();
  const run = await runtime.submit({...input,goal:'把当前图片导出为 PNG',contextAssetIds:['source']});
  await runtime.flush();
  expect(runtime.get(run.id)).toMatchObject({ state:'waiting-input', steps:[], pauseReason:'AGENT_DELIVERY_INCOMPLETE' });
});
it('does not dispatch a paid tool when generation is expressly forbidden', async () => {
  let calls=0;
  const runtime=setup([{name:'generate-image', paid:true, validate:()=>true,execute:async()=>{calls++;return {};}}]);
  const run=await runtime.submit({...input,goal:'不要生成图片，只给我改进意见',steps:[{id:'draw',tool:'generate-image',params:{prompt:'poster'}}]});
  await runtime.flush();
  expect(calls).toBe(0);
  expect(runtime.get(run.id)?.budget.used.imageCalls).toBe(0);
});

it('retains sibling outputs across restore and edits only the requested series item', async () => {
  const issued: string[] = [];
  const saved = new Map<string, AgentRun>();
  const makeTool = (name: string): AgentRunTool => ({
    name, paid: true, validate: () => true,
    execute: async ({run, step}) => {
      issued.push(step.id);
      return { artifacts: [{id: 'art-' + step.id, projectId: run.projectId, kind: 'image', assetId: 'asset-' + step.id, title: step.id}] };
    },
  });
  const options = {
    initializeDelivery: resolveAgentDelivery,
    tools: [makeTool('generate-image'), makeTool('edit-image')],
    persist: async (run: AgentRun) => { expect(isAgentRun(run)).toBe(true); saved.set(run.id, structuredClone(run)); },
    planner: async (run: AgentRun) => {
      const revision = run.delivery?.slots.find(slot => slot.sourceAssetId && !slot.retainedArtifactId);
      if (revision && !agentDeliveryOutputs(run).has(revision.id)) return { type: 'tool' as const, step: {
        id: 'change-portrait', tool: 'edit-image', params: { sourceAssetId: revision.sourceAssetId, prompt: 'Change background' },
      } };
      return {type: 'complete' as const};
    },
  };
  const runtime = createAgentRunRuntime(options);
  const initial = await runtime.submit({...input, goal: '制作横版 16:9、竖版 9:16 和小红书 3:4 海报', steps:
    ['landscape','portrait','social'].map(id => ({ id, tool: 'generate-image', params: { prompt: id } })) });
  await runtime.flush();
  expect(runtime.get(initial.id)?.state).toBe('completed');
  await runtime.shutdown();
  const restored = createAgentRunRuntime({ ...options, initialRuns: [...saved.values()] });
  await restored.sendMessage(initial.id, '只修改 9:16 竖版背景', undefined, undefined, 'revision');
  await restored.flush();
  await restored.sendMessage(initial.id, '只修改 9:16 竖版背景', undefined, undefined, 'revision');
  await restored.flush();
  const current = restored.get(initial.id)!;
  expect(current.state).toBe('completed');
  expect([...agentDeliveryOutputs(current).values()].map(artifact => artifact.id).sort()).toEqual(['art-change-portrait', 'art-landscape', 'art-social']);
  expect(issued).toEqual(['landscape','portrait','social','change-portrait']);
  expect(current.execution?.imageCalls).toBe(0);
  await restored.shutdown();
});
