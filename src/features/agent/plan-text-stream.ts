import { JSONParser } from '@streamparser/json';
import type { ChatStreamEvent } from '../providers/adapter';
import { isAgentIdentifier } from './run-model';

export type PlanTextPreview = { text: string; kind?: 'thinking' | 'reply'; stepId?: string };
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));

/** Extracts only public message fields. Draft data never installs or executes a plan. */
export const createPlanTextStream = (mode: 'native' | 'structured') => {
  const candidates = new Map<number, { step: Record<string, unknown>; text: string }>();
  let total = 0;
  let failed = false;
  let nativeName = '';
  let root: unknown;
  let publicText: string | undefined;
  const parser = new JSONParser({ emitPartialTokens: true, emitPartialValues: true });
  parser.onError = () => { failed = true; };
  parser.onValue = ({ key, value, parent, stack }) => {
    root = stack.length > 1 ? stack[1].value : stack.length === 1 ? parent : value;
    if (mode === 'structured' && stack.length === 1 && key === 'text' && typeof value === 'string') publicText = value.slice(0, 4000);
    const prefix = mode === 'native' ? [] : ['toolCalls', 0, 'arguments'];
    const path = [...stack.slice(1).map((entry) => entry.key), key];
    const base = prefix.length;
    if (path.length !== base + 4 || !prefix.every((entry, index) => path[index] === entry) || path[base] !== 'steps' || typeof path[base + 1] !== 'number' || path[base + 2] !== 'params' || key !== 'message' || typeof value !== 'string') return;
    const step = stack.at(-1)?.value;
    if (object(step)) candidates.set(Number(path[base + 1]), { step, text: value.slice(0, 12_000) });
  };
  const preview = (): PlanTextPreview | undefined => {
    if (failed || mode === 'native' && nativeName !== 'propose_steps') return;
    const fallback: PlanTextPreview | undefined = publicText ? { text: publicText } : undefined;
    if (mode === 'structured' && (!object(root) || !Array.isArray(root.toolCalls) || !object(root.toolCalls[0]) || root.toolCalls[0].name !== 'propose_steps')) return fallback;
    const candidate = [...candidates.entries()].sort(([a], [b]) => b - a).find(([, entry]) => entry.step.tool === 'discuss')?.[1];
    if (!candidate) return fallback;
    const params = candidate.step.params;
    const purpose = object(params) ? params.purpose : undefined;
    return { text: candidate.text, ...(purpose === 'reply' || purpose === 'progress' ? { kind: purpose === 'reply' ? 'reply' as const : 'thinking' as const } : {}), ...(isAgentIdentifier(candidate.step.id) ? { stepId: candidate.step.id } : {}) };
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
