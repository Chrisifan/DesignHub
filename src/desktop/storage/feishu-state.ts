import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export type FeishuInteraction = { token: string; runId: string; kind: 'approval' | 'input' | 'acceptance' | 'clarification'; targetId: string; fingerprint: string; appId: string; ownerId: string; messageId?: string; status: 'pending' | 'consumed' };
export type FeishuBinding = { chatId: string; libraryId: string; projectId: string; runId?: string; active: boolean; messageLinks?: { messageId: string; runId?: string }[]; threadIds?: string[]; sentKeys: string[]; interactions?: FeishuInteraction[] };
export type FeishuState = { version: 1; enabled: boolean; appId?: string; ownerId?: string; bindings: FeishuBinding[]; receipts: { id: string; status: 'pending' | 'done' }[] };
export type FeishuStateStore = { load: () => Promise<FeishuState>; update: (change: (state: FeishuState) => void) => Promise<FeishuState> };
const emptyState = (): FeishuState => ({ version: 1, enabled: false, bindings: [], receipts: [] });
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 240 && !/[\u0000-\u001f\u007f]/u.test(value);
const keys = (value: Record<string, unknown>, allowed: string[]) => Object.keys(value).every((key) => allowed.includes(key));
const valid = (value: unknown): value is FeishuState => {
  if (!record(value) || !keys(value, ['version', 'enabled', 'appId', 'ownerId', 'bindings', 'receipts']) || value.version !== 1 || typeof value.enabled !== 'boolean') return false;
  if (value.appId !== undefined && (!text(value.appId) || !/^cli_[a-z0-9_-]+$/iu.test(value.appId))) return false;
  if (value.ownerId !== undefined && !text(value.ownerId)) return false;
  if (!Array.isArray(value.bindings) || value.bindings.length > 200 || !value.bindings.every((binding) => record(binding)
    && keys(binding, ['chatId', 'libraryId', 'projectId', 'runId', 'active', 'sentKeys', 'messageLinks', 'threadIds', 'interactions'])
    && [binding.chatId, binding.libraryId, binding.projectId].every(text) && (binding.runId === undefined || text(binding.runId))
    && (binding.threadIds === undefined || Array.isArray(binding.threadIds) && binding.threadIds.length <= 128 && binding.threadIds.every(text))
    && (binding.messageLinks === undefined || Array.isArray(binding.messageLinks) && binding.messageLinks.length <= 256 && binding.messageLinks.every(link => record(link) && keys(link, ['messageId', 'runId']) && text(link.messageId) && (link.runId === undefined || text(link.runId))))
    && (binding.interactions === undefined || Array.isArray(binding.interactions) && binding.interactions.length <= 512 && binding.interactions.every(entry => record(entry) && keys(entry, ['token', 'runId', 'kind', 'targetId', 'fingerprint', 'appId', 'ownerId', 'messageId', 'status']) && [entry.token, entry.runId, entry.targetId, entry.fingerprint, entry.appId, entry.ownerId].every(text) && /^fi-[a-f0-9]{32}$/u.test(String(entry.token)) && /^[a-f0-9]{64}$/u.test(String(entry.fingerprint)) && ['approval', 'input', 'acceptance', 'clarification'].includes(String(entry.kind)) && ['pending', 'consumed'].includes(String(entry.status)) && (entry.messageId === undefined || text(entry.messageId))) && new Set(binding.interactions.map(entry => entry.token)).size === binding.interactions.length)
    && typeof binding.active === 'boolean' && Array.isArray(binding.sentKeys) && binding.sentKeys.length <= 1024 && binding.sentKeys.every(text))) return false;
  return Array.isArray(value.receipts) && value.receipts.length <= 2000 && value.receipts.every((receipt) => record(receipt)
    && keys(receipt, ['id', 'status']) && text(receipt.id) && ['pending', 'done'].includes(String(receipt.status)));
};

export const createFeishuStateStore = (directory: string): FeishuStateStore => {
  const path = join(directory, 'feishu-state.json');
  let queue: Promise<unknown> = Promise.resolve();
  const check = async () => {
    try { const stat = await lstat(path); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2_000_000) throw new Error('FEISHU_STATE_INVALID'); }
    catch (error) { if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') throw error; }
  };
  const load = async (): Promise<FeishuState> => {
    await check();
    try { const value: unknown = JSON.parse(await readFile(path, 'utf8')); if (!valid(value)) throw new Error('FEISHU_STATE_INVALID'); return value; }
    catch (error) { if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return emptyState(); throw new Error('FEISHU_STATE_INVALID'); }
  };
  return {
    load: async () => { await queue.catch(() => undefined); return load(); },
    update: (change) => {
      const pending = queue.catch(() => undefined).then(async () => {
        const state = await load(); change(state);
        if (!valid(state)) throw new Error('FEISHU_STATE_INVALID');
        const serialized = JSON.stringify(state);
        if (Buffer.byteLength(serialized, 'utf8') > 2_000_000) throw new Error('FEISHU_STATE_INVALID');
        await mkdir(directory, { recursive: true });
        const temporary = path + '.' + randomUUID() + '.tmp';
        try { await writeFile(temporary, serialized, { flag: 'wx', mode: 0o600 }); await check(); await rename(temporary, path); }
        finally { await rm(temporary, { force: true }); }
        return structuredClone(state);
      });
      queue = pending;
      return pending;
    },
  };
};
