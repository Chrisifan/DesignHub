export type ModelContextMetadata = { modelId: string; contextWindow: number; maxInputTokens?: number; maxOutputTokens?: number; fetchedAt: string };
export type ModelNameMatch = { canonicalModelId?: string; displayName: string; match: 'exact' | 'normalized' | 'fuzzy' | 'ambiguous' | 'none'; candidates?: string[] };
export type ModelContextResolution = ModelNameMatch & { modelId: string; source: 'provider' | 'catalog' | 'fallback'; contextWindow?: number; maxInputTokens?: number; maxOutputTokens?: number; sourceUrl?: string; reviewedAt?: string };
export type PublicModelContext = { id: string; name: string; aliases?: readonly string[]; contextWindow?: number; maxInputTokens?: number; maxOutputTokens?: number; sourceUrl?: string; reviewedAt?: string };

const reviewedAt = '2026-12-14';
const openai = (id: string, name: string, contextWindow: number, maxOutputTokens: number, aliases?: string[]): PublicModelContext => ({ id, name, contextWindow, maxOutputTokens, aliases, sourceUrl: `https://developers.openai.com/api/docs/models/${id}`, reviewedAt });
const claude = (id: string, name: string, contextWindow = 200000, maxOutputTokens = 64000, aliases?: string[]): PublicModelContext => ({ id, name, contextWindow, maxOutputTokens, aliases, sourceUrl: 'https://platform.claude.com/docs/en/about-claude/models/overview', reviewedAt });
const gemini = (id: string, name: string, maxOutputTokens = 65536): PublicModelContext => ({ id, name, contextWindow: 1048576, maxOutputTokens, sourceUrl: `https://ai.google.dev/gemini-api/docs/models/${id}`, reviewedAt });

/** API capacities, not the different defaults used by hosted chat products. */
export const publicModelContexts: readonly PublicModelContext[] = [
  openai('gpt-6.1-sol', 'ChatGPT 6.1 Sol', 1050000, 128000),
  { ...openai('gpt-6.2-sol', 'ChatGPT 6.2 Sol', 1050000, 128000), maxInputTokens: 922000 },
  { ...openai('gpt-6.2-astra', 'ChatGPT 6.2 Astra', 1050000, 128000), maxInputTokens: 922000 },
  openai('gpt-5.2', 'GPT-5.2', 400000, 128000),
  openai('gpt-5.1', 'GPT-5.1', 400000, 128000),
  openai('gpt-5', 'GPT-5', 400000, 128000),
  openai('gpt-5-mini', 'GPT-5 Mini', 400000, 128000),
  openai('gpt-5-nano', 'GPT-5 Nano', 400000, 128000),
  openai('gpt-4.1', 'GPT-4.1', 1047576, 32768, ['gpt-4.1-2025-04-14']),
  openai('gpt-4.1-mini', 'GPT-4.1 Mini', 1047576, 32768, ['gpt-4.1-mini-2025-04-14']),
  openai('gpt-4.1-nano', 'GPT-4.1 Nano', 1047576, 32768),
  openai('gpt-4o', 'GPT-4o', 128000, 16384),
  openai('gpt-4o-mini', 'GPT-4o Mini', 128000, 16384),
  openai('o3', 'OpenAI o3', 200000, 100000),
  openai('o4-mini', 'OpenAI o4 Mini', 200000, 100000),
  claude('claude-sonnet-4-5', 'Claude Sonnet 4.5', 200000, 64000, ['claude-sonnet-4-5-20250929']),
  claude('claude-sonnet-5-5', 'Claude Sonnet 5.5', 1000000, 128000),
  claude('claude-opus-5-5', 'Claude Opus 5.5', 1000000, 128000),
  claude('claude-haiku-5-5', 'Claude Haiku 5.5', 1000000, 128000),
  claude('claude-haiku-4-5', 'Claude Haiku 4.5', 200000, 64000, ['claude-haiku-4-5-20251001']),
  claude('claude-opus-4-1', 'Claude Opus 4.1', 200000, 32000, ['claude-opus-4-1-20250805']),
  claude('claude-sonnet-4', 'Claude Sonnet 4', 200000, 64000, ['claude-sonnet-4-20250514']),
  claude('claude-opus-4', 'Claude Opus 4', 200000, 32000, ['claude-opus-4-20250514']),
  gemini('gemini-2.5-pro', 'Gemini 2.5 Pro'),
  gemini('gemini-2.5-flash', 'Gemini 2.5 Flash'),
  gemini('gemini-2.5-flash-lite', 'Gemini 2.5 Flash Lite'),
  gemini('gemini-2.0-flash', 'Gemini 2.0 Flash', 8192),
];

const cleanName = (value: string) => value.normalize('NFKC').trim().replace(/^models[/:]/iu, '').replace(/^\[(?:openai|anthropic|google|azure)\]\s*/iu, '').replace(/^(?:openai|anthropic|google|azure)[\s/:_.-]+/iu, '').replace(/chat\s*gpt/giu, 'gpt')
  .replace(/([a-z0-9])([A-Z])/gu, '$1 $2').toLowerCase();
const parts = (value: string) => {
  const clean = cleanName(value);
  const words: string[] = [...(clean.match(/[a-z]+/gu) ?? [])];
  // Major 41 and version 4.1 are distinct. Calendar-date presentation may
  // normalize only when it still matches an explicitly registered snapshot.
  const dated = clean.replace(/(20\d{2})[-_/](\d{2})[-_/](\d{2})(?!\d)/gu, '$1$2$3');
  const numbers = (dated.match(/\d+/gu) ?? []).join('.');
  return { clean, words, numbers, compact: clean.replace(/[^a-z0-9]/gu, ''), key: [...words].sort().join('-') + ':' + numbers };
};
const variants = new Set(['sol', 'astra', 'mini', 'nano', 'pro', 'flash', 'lite', 'preview', 'exp', 'experimental', 'thinking', 'reasoning', 'instruct', 'max', 'ultra', 'opus', 'sonnet', 'haiku', 'fable', 'mythos']);
const distance = (left: string, right: string): number => {
  const rows = Array.from({ length: left.length + 1 }, (_, index) => [index, ...Array<number>(right.length).fill(0)]);
  rows[0] = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let a = 1; a <= left.length; a++) for (let b = 1; b <= right.length; b++) {
    rows[a]![b] = Math.min(rows[a - 1]![b]! + 1, rows[a]![b - 1]! + 1, rows[a - 1]![b - 1]! + Number(left[a - 1] !== right[b - 1]));
    if (a > 1 && b > 1 && left[a - 1] === right[b - 2] && left[a - 2] === right[b - 1]) rows[a]![b] = Math.min(rows[a]![b]!, rows[a - 2]![b - 2]! + 1);
  }
  return rows[left.length]![right.length]!;
};

/** Matching changes lookup identity only; API requests retain the exact configured ID. */
export const matchModelName = (modelId: string, catalog: readonly PublicModelContext[] = publicModelContexts): ModelNameMatch => {
  const none: ModelNameMatch = { displayName: modelId, match: 'none' };
  if (!modelId.trim() || modelId.length > 200 || /[\u0000-\u001f\u007f]/u.test(modelId)) return none;
  const input = parts(modelId);
  const names = catalog.flatMap(model => [model.id, model.name, ...(model.aliases ?? [])].map(name => ({ model, name, ...parts(name) })));
  const result = (model: PublicModelContext, match: ModelNameMatch['match']): ModelNameMatch => ({ canonicalModelId: model.id, displayName: model.name, match });
  const exact = names.find(item => item.name.toLowerCase() === modelId.trim().toLowerCase());
  if (exact) return result(exact.model, 'exact');
  const normalized = [...new Map(names.filter(item => item.numbers === input.numbers && (item.compact === input.compact || item.key === input.key)).map(item => [item.model.id, item.model])).values()];
  if (normalized.length === 1) return result(normalized[0]!, 'normalized');
  if (normalized.length > 1) return { ...none, match: 'ambiguous', candidates: normalized.map(model => model.name) };
  const compatible = names.filter(item => item.numbers === input.numbers && input.words.filter(word => variants.has(word)).every(word => item.words.includes(word)));
  const ranked = compatible.flatMap(item => {
    const score = Math.min(distance(input.compact, item.compact), distance(input.key, item.key));
    const length = Math.min(input.compact.length, item.compact.length);
    return length >= 6 && score <= (length >= 14 ? 2 : 1) ? [{ model: item.model, score }] : [];
  }).sort((a, b) => a.score - b.score);
  const best = [...new Map(ranked.filter(item => item.score === ranked[0]?.score).map(item => [item.model.id, item.model])).values()];
  if (best.length === 1) return result(best[0]!, 'fuzzy');
  if (best.length > 1) return { ...none, match: 'ambiguous', candidates: best.map(model => model.name) };
  const family = input.words.find(word => ['gpt', 'claude', 'gemini'].includes(word));
  const candidates = [...new Map(compatible.filter(item => family && item.words.includes(family)).map(item => [item.model.id, item.model])).values()];
  return candidates.length > 1 ? { ...none, match: 'ambiguous', candidates: candidates.map(model => model.name) } : none;
};

export const normalizeModelContextMetadata = (value: unknown): ModelContextMetadata | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const data = value as Record<string, unknown>;
  const validLimit = (input: unknown): input is number => Number.isSafeInteger(input) && Number(input) >= 256 && Number(input) <= 2000000;
  if (Object.keys(data).some(key => !['modelId', 'contextWindow', 'maxInputTokens', 'maxOutputTokens', 'fetchedAt'].includes(key)) || typeof data.modelId !== 'string' || !data.modelId.trim() || data.modelId.length > 200 || /[\u0000-\u001f\u007f]/u.test(data.modelId)
    || !validLimit(data.contextWindow) || data.contextWindow < 2048 || data.maxInputTokens !== undefined && !validLimit(data.maxInputTokens) || data.maxOutputTokens !== undefined && !validLimit(data.maxOutputTokens) || typeof data.fetchedAt !== 'string' || !Number.isFinite(Date.parse(data.fetchedAt))) return undefined;
  return { modelId: data.modelId, contextWindow: data.contextWindow, ...(data.maxInputTokens === undefined ? {} : { maxInputTokens: data.maxInputTokens as number }), ...(data.maxOutputTokens === undefined ? {} : { maxOutputTokens: data.maxOutputTokens as number }), fetchedAt: data.fetchedAt };
};

export const resolveModelContext = ({ modelId, metadata }: { modelId: string; metadata?: ModelContextMetadata }): ModelContextResolution => {
  const match = matchModelName(modelId);
  const deployment = normalizeModelContextMetadata(metadata);
  if (deployment?.modelId === modelId) return { ...match, modelId, source: 'provider', contextWindow: deployment.contextWindow, maxInputTokens: deployment.maxInputTokens, maxOutputTokens: deployment.maxOutputTokens, reviewedAt: deployment.fetchedAt };
  const model = publicModelContexts.find(item => item.id === match.canonicalModelId);
  return model?.contextWindow ? { ...match, modelId, source: 'catalog', contextWindow: model.contextWindow, maxInputTokens: model.maxInputTokens, maxOutputTokens: model.maxOutputTokens, sourceUrl: model.sourceUrl, reviewedAt: model.reviewedAt } : { ...match, modelId, source: 'fallback' };
};
