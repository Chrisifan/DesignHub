import { JSONParser } from '@streamparser/json';
import type { ChatStreamEvent } from '../providers/adapter';

export type PlanTextPreview = { text: string; kind?: 'thinking' | 'reply'; stepId?: string };
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));

/** Extracts only public discuss messages. Draft tool arguments never install or execute a step. */
export const createPlanTextStream = (mode: 'native' | 'structured') => {
  let total = 0;
  let failed = false;
  let nativeName = '';
  let root: unknown;
  let publicText: string | undefined;
  let discussText: string | undefined;
  let purpose: unknown;
  const parser = new JSONParser({ emitPartialTokens: true, emitPartialValues: true });
  parser.onError = () => { failed = true; };
  parser.onValue = ({ key, value, stack }) => {
    root = stack.length > 1 ? stack[1].value : value;
    const path = [...stack.slice(1).map((entry) => entry.key), key];
    if (mode === 'structured' && path.length === 1 && key === 'text' && typeof value === 'string') publicText = value.slice(0, 12000);
    const prefix = mode === 'structured' ? ['params'] : [];
    if (path.length === prefix.length + 1 && prefix.every((entry, index) => path[index] === entry)) {
      if (key === 'message' && typeof value === 'string') discussText = value.slice(0, 12000);
      if (key === 'purpose') purpose = value;
    }
  };
  const preview = (): PlanTextPreview | undefined => {
    if (failed) return;
    const isDiscuss = mode === 'native' ? nativeName === 'discuss' : object(root) && root.tool === 'discuss';
    if (!isDiscuss || !discussText) return publicText ? { text: publicText } : undefined;
    return { text: discussText, ...(purpose === 'reply' || purpose === 'progress' ? { kind: purpose === 'reply' ? 'reply' as const : 'thinking' as const } : {}) };
  };
  return { write: (event: ChatStreamEvent): PlanTextPreview | undefined => {
    if (failed) return;
    const chunks = mode === 'structured' ? [event.structuredDelta ?? ''] : (event.toolCallDeltas ?? []).filter((entry) => entry.index === 0).map((entry) => { nativeName += entry.name ?? ''; return entry.arguments; });
    try {
      for (const chunk of chunks) { total += chunk.length; if (total > 256_000) { failed = true; return; } if (chunk) parser.write(chunk); }
    } catch { failed = true; }
    return preview();
  } };
};
