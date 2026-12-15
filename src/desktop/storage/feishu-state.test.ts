// @vitest-environment node
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createFeishuStateStore } from './feishu-state';

const roots: string[] = [];
const directory = async () => { const root = await mkdtemp(join(tmpdir(), 'feishu-state-')); roots.push(root); return root; };
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

it('serializes concurrent receipts and preserves them across reopening without accepting secret fields', async () => {
  const root = await directory(); const store = createFeishuStateStore(root);
  await Promise.all(['a', 'b', 'c'].map((id) => store.update((state) => { state.receipts.push({ id, status: 'pending' }); })));
  expect((await createFeishuStateStore(root).load()).receipts.map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
  await expect(store.update((state) => { Object.assign(state, { appSecret: 'do-not-save' }); })).rejects.toThrow('FEISHU_STATE_INVALID');
  expect(await readFile(join(root, 'feishu-state.json'), 'utf8')).not.toContain('do-not-save');
});

it('rejects corrupt and symlinked state instead of resetting an owner or message history', async () => {
  const root = await directory(); const file = join(root, 'feishu-state.json');
  await writeFile(file, '{"version":1,"enabled":true,"ownerId":""}');
  await expect(createFeishuStateStore(root).load()).rejects.toThrow('FEISHU_STATE_INVALID');
  await rm(file);
  await writeFile(join(root, 'other.json'), '{}'); await symlink(join(root, 'other.json'), file);
  await expect(createFeishuStateStore(root).load()).rejects.toThrow('FEISHU_STATE_INVALID');
});

it('rejects an oversized update before replacing the last readable state', async () => {
  const root = await directory(); const store = createFeishuStateStore(root);
  await store.update((state) => { state.appId = 'cli_saved'; state.ownerId = 'owner'; });
  await expect(store.update((state) => {
    state.bindings = Array.from({ length: 150 }, (_, index) => ({
      chatId: 'chat-' + index, libraryId: 'library', projectId: 'project-' + index, active: true,
      sentKeys: Array.from({ length: 100 }, () => 'x'.repeat(200)),
    }));
  })).rejects.toThrow('FEISHU_STATE_INVALID');
  expect(await store.load()).toMatchObject({ appId: 'cli_saved', ownerId: 'owner', bindings: [] });
});

it('restores optional reply and thread mappings while retaining compatibility with old bindings', async () => {
  const root = await directory(); const store = createFeishuStateStore(root);
  await store.update(state => { state.bindings.push({ chatId: 'chat', libraryId: 'library', projectId: 'old', active: true, sentKeys: [] }); });
  expect((await createFeishuStateStore(root).load()).bindings[0].messageLinks).toBeUndefined();
  await store.update(state => { state.bindings[0].messageLinks = [{ messageId: 'message', runId: 'run' }]; state.bindings[0].threadIds = ['thread']; });
  expect((await createFeishuStateStore(root).load()).bindings[0]).toMatchObject({ messageLinks: [{ messageId: 'message', runId: 'run' }], threadIds: ['thread'] });
  await expect(store.update(state => { state.bindings[0].messageLinks = [{ messageId: '' }]; })).rejects.toThrow('FEISHU_STATE_INVALID');
});

it('preserves scoped interaction tokens and consumption across restart and rejects malformed records', async () => {
  const root = await directory(); const store = createFeishuStateStore(root);
  const interaction = { token: 'fi-' + 'a'.repeat(32), runId: 'run', kind: 'approval' as const, targetId: 'approval', fingerprint: 'b'.repeat(64), appId: 'cli_test', ownerId: 'owner', messageId: 'prompt', status: 'pending' as const };
  await store.update(state => { state.bindings.push({ chatId: 'chat', libraryId: 'library', projectId: 'project', runId: 'run', active: true, sentKeys: [], interactions: [interaction] }); });
  await createFeishuStateStore(root).update(state => { state.bindings[0].interactions![0].status = 'consumed'; });
  expect((await store.load()).bindings[0].interactions![0]).toEqual({ ...interaction, status: 'consumed' });
  await expect(store.update(state => { state.bindings[0].interactions![0].fingerprint = 'not-a-hash'; })).rejects.toThrow('FEISHU_STATE_INVALID');
  await expect(store.update(state => { state.bindings[0].interactions!.push(interaction); })).rejects.toThrow('FEISHU_STATE_INVALID');
});
