export type AgentContextSection = { id: string; text: string; priority?: number };
export type AgentContextInput = {
  required: readonly AgentContextSection[];
  optional: readonly AgentContextSection[];
  maxInputTokens?: number;
  modelContextTokens?: number;
  reservedOutputTokens?: number;
  imageTokens?: number;
  countTokens?: (text: string) => number;
};
/** One token per UTF-8 byte is a conservative fallback for unknown tokenizers. */
export const estimateContextTokens = (text: string): number => new TextEncoder().encode(text).byteLength;
export const buildAgentContext = (input: AgentContextInput): { text: string; includedIds: string[]; omittedIds: string[]; estimatedTokens: number; estimated: boolean } => {
  const maxInput = input.maxInputTokens ?? 16000;
  const reserved = input.reservedOutputTokens ?? 4096;
  const imageTokens = input.imageTokens ?? 0;
  const modelContext = input.modelContextTokens ?? maxInput + reserved;
  if (![maxInput, reserved, imageTokens, modelContext].every((value) => Number.isSafeInteger(value) && value >= 0) || maxInput === 0 || modelContext === 0) throw new Error('CONTEXT_BUDGET_INVALID');
  const limit = Math.min(maxInput, modelContext - reserved);
  const all = [...input.required, ...input.optional];
  if (new Set(all.map((section) => section.id)).size !== all.length || all.some((section) => !section.id.trim() || typeof section.text !== 'string' || section.priority !== undefined && !Number.isFinite(section.priority))) throw new Error('CONTEXT_SECTION_INVALID');
  const count = (text: string): number => {
    const tokens = (input.countTokens ?? estimateContextTokens)(text);
    if (!Number.isSafeInteger(tokens) || tokens < 0) throw new Error('CONTEXT_COUNTER_INVALID');
    return tokens + imageTokens;
  };
  let output = input.required.map((section) => section.text).join('\n\n');
  if (count(output) > limit) throw new Error('CONTEXT_REQUIRED_TOO_LARGE');
  const includedIds = input.required.map((section) => section.id);
  const omittedIds: string[] = [];
  for (const section of [...input.optional].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))) {
    const candidate = [output, section.text].filter(Boolean).join('\n\n');
    if (count(candidate) <= limit) { output = candidate; includedIds.push(section.id); }
    else omittedIds.push(section.id);
  }
  return { text: output, includedIds, omittedIds, estimatedTokens: count(output), estimated: !input.countTokens };
};
