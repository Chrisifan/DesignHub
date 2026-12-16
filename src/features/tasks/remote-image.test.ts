// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createProviderAdapterResolver } from '../../desktop/provider-adapter-resolver';
import { createAgentTaskService } from '../agent/task-service';
import type { ProviderConfig } from '../providers/config';
import { createTaskRuntime } from './runtime';
import { canRecoverRemoteImage, type TaskRecord } from './state';

const queued = { id: 'resp_1', status: 'queued', background: true };
const completed = { id: 'resp_1', status: 'completed', output: [{ type: 'image_generation_call', result: 'YQ==' }] };
const generation = { requestId: 'unique', projectId: 'project', connectionId: 'openai-compatible', prompt: 'Poster' };
const config: ProviderConfig = {
  conversation: { baseUrl: '', models: {} },
  image: {
    baseUrl: 'https://example.test/v1', imageTransport: 'responses',
    models: { 'image-generation': 'poster', 'image-editing': 'poster' },
    modelCapabilities: { poster: { background: true, idempotency: true } },
  },
};
const fixture = (fetcher: typeof fetch, initialTasks: TaskRecord[] = [], providerConfig = config, timeout = 5_000) => {
  let saved: TaskRecord[] = [];
  const runtime = createTaskRuntime({ initialTasks, persist: async (tasks) => { saved = JSON.parse(JSON.stringify(tasks)); } });
  const loadSourceImage = vi.fn(async ({ assetId }: { assetId: string }) => new Blob([assetId], { type: 'image/png' }));
  const persistGeneratedImages = vi.fn(async () => ['asset']);
  const service = createAgentTaskService({
    runtime, imageRetryDelayMs: 0, providerTimeoutMs: timeout,
    resolveAdapter: createProviderAdapterResolver({ connectionId: 'openai-compatible', getCredential: async () => 'private-credential', config: providerConfig, fetch: fetcher }),
    persistGeneratedImages, loadSourceImage,
  });
  return { service, loadSourceImage, persistGeneratedImages, saved: () => saved };
};

it('persists the handle before polling, then retrieves a completed generation on restart with no new charge', async () => {
  const first = fixture(async (_, init) => {
    if (init?.method === 'POST') {
      const key = new Headers(init.headers).get('Idempotency-Key');
      expect(key).toBeTruthy();
      expect(first.saved()[0]?.imageOperations?.image?.idempotencyKey).toBe(key);
      return Response.json(queued);
    }
    expect(first.saved()[0]?.remoteRequestId).toBe('resp_1');
    return Response.json({}, { status: 503 });
  });
  const task = await first.service.submitImageGeneration(generation);
  await first.service.flush();
  const saved = first.saved();
  expect(saved[0]).toMatchObject({ state: 'unknown', errorCode: 'PROVIDER_RESULT_UNKNOWN', remoteSupportsStatusQuery: true });
  expect(canRecoverRemoteImage(saved[0]!)).toBe(true);
  expect(JSON.stringify(saved)).not.toContain('private-credential');
  const fetcher = vi.fn(async () => Response.json(completed));
  const restarted = fixture(fetcher, saved);
  const retried = await restarted.service.retry(task.id);
  await restarted.service.flush();
  expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://example.test/v1/responses/resp_1', expect.objectContaining({ method: 'GET' }));
  expect(restarted.service.getTask(retried!.id)).toMatchObject({ state: 'completed', result: { assetIds: ['asset'] } });
  expect(restarted.persistGeneratedImages).toHaveBeenCalledOnce();
  await expect(restarted.service.retry(task.id)).rejects.toThrow('TASK_RETRY_SUPERSEDED');
});

it('polls an edit and cancels a background request once, independently of local abort', async () => {
  const calls: string[] = [];
  const f = fixture(async (url, init) => {
    calls.push(init?.method + ' ' + url);
    if (String(url).endsWith('/cancel')) return Response.json({ ...queued, status: 'cancelled' });
    if (init?.method === 'GET') return new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)));
    return Response.json(queued);
  });
  const task = await f.service.submitImageEdit({ ...generation, sourceAssetId: 'source' });
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  f.service.cancel(task.id);
  f.service.cancel(task.id);
  await f.service.flush();
  expect(calls).toEqual([
    'POST https://example.test/v1/responses',
    'GET https://example.test/v1/responses/resp_1',
    'POST https://example.test/v1/responses/resp_1/cancel',
  ]);
  expect(f.service.getTask(task.id)?.state).toBe('cancelled');
  expect(f.persistGeneratedImages).not.toHaveBeenCalled();
});

it.each(['identity', 'deployment', 'deadline'])('keeps a failed %s check unknown without resubmitting', async (failure) => {
  const first = fixture(async (_, init) => init?.method === 'POST' ? Response.json(queued) : Response.json({}, { status: 503 }));
  const task = await first.service.submitImageGeneration(generation);
  await first.service.flush();
  const fetcher = vi.fn(async () => failure === 'deadline' ? new Promise<Response>(() => undefined) : Response.json({ ...completed, id: 'resp_other' }));
  const restarted = fixture(fetcher, first.saved(), failure === 'deployment' ? { ...config, image: { ...config.image, baseUrl: 'https://other.test' } } : config, 100);
  const retry = await restarted.service.retry(task.id);
  await restarted.service.flush();
  expect(fetcher).toHaveBeenCalledTimes(failure === 'deployment' ? 0 : 1);
  expect(restarted.service.getTask(retry!.id)?.state).toBe('unknown');
  expect(restarted.persistGeneratedImages).not.toHaveBeenCalled();
});

it('uses stable idempotency on explicit Images retry, with ordered, project-bound generation references', async () => {
  const keys: Array<string | null> = [];
  const files: string[][] = [];
  const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    keys.push(new Headers(init?.headers).get('Idempotency-Key'));
    const form = init!.body as FormData;
    files.push(await Promise.all(form.getAll('image[]').map((blob) => (blob as Blob).text())));
    if (keys.length === 1) return Response.json({}, { status: 504 });
    return Response.json({ data: [{ b64_json: 'YQ==' }], id: 'images_1', supportsRemoteCancellation: true, supportsStatusQuery: true });
  });
  const images: ProviderConfig = { ...config, image: { ...config.image, imageTransport: 'images', modelCapabilities: { poster: { idempotency: true } } } };
  const first = fixture(fetcher, [], images);
  const task = await first.service.submitImageGeneration({ ...generation, referenceAssetIds: ['second', 'first'] });
  await first.service.flush();
  expect(first.saved()[0]).toMatchObject({ state: 'unknown', contextAssetIds: ['second', 'first'] });
  const restarted = fixture(fetcher, first.saved(), images);
  const retried = await restarted.service.retry(task.id);
  await restarted.service.flush();
  expect(restarted.loadSourceImage).toHaveBeenCalledWith({ projectId: 'project', assetId: 'first' }, expect.any(AbortSignal));
  expect(restarted.service.getTask(retried!.id)).toMatchObject({ state: 'completed', remoteSupportsStatusQuery: false, remoteSupportsCancellation: false });
  expect(files).toEqual([['second', 'first'], ['second', 'first']]);
  expect(keys).toEqual([expect.any(String), keys[0]]);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([['a', 'a'], [' '], Array.from({ length: 9 }, (_, i) => String(i))])('rejects invalid generation references before dispatch (%s)', async (...ids) => {
  const fetcher = vi.fn();
  const f = fixture(fetcher);
  const task = await f.service.submitImageGeneration({ ...generation, referenceAssetIds: ids });
  await f.service.flush();
  expect(f.service.getTask(task.id)?.state).toBe('failed');
  expect(fetcher).not.toHaveBeenCalled();
});
