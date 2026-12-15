import { createHash } from 'node:crypto';
import { normalizeModelContextMetadata, type ModelContextMetadata } from '../../features/providers/model-context';
import type { ProviderConnectionId } from '../../features/providers/config';
type Scope = { connectionId: ProviderConnectionId; baseUrl: string; apiKey: string };
export const createProviderModelContextCache = () => {
  const entries = new Map<string, { at: number; limits: Record<string, ModelContextMetadata> }>();
  const key = (scope: Scope) => createHash('sha256').update(JSON.stringify([scope.connectionId, scope.baseUrl.trim().replace(/\/+$/u, ''), scope.apiKey])).digest('hex');
  return {
    scopeId: key,
    remember: (scope: Scope, limits: Readonly<Record<string, ModelContextMetadata>>) => {
      const checked = Object.entries(limits).slice(0, 200).flatMap(([id, value]) => { const limit = normalizeModelContextMetadata(value); return limit?.modelId === id ? [[id, limit] as const] : []; });
      entries.delete(key(scope)); entries.set(key(scope), { at: Date.now(), limits: structuredClone(Object.fromEntries(checked)) });
      if (entries.size > 32) entries.delete(entries.keys().next().value!);
    },
    read: (scope: Scope): Record<string, ModelContextMetadata> | undefined => {
      const entry = entries.get(key(scope));
      if (!entry || Date.now() - entry.at > 3600000) { entries.delete(key(scope)); return undefined; }
      return structuredClone(entry.limits);
    },
  };
};
