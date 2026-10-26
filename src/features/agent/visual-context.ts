export const visualContextRoles = [
  'edit-target',
  'visual-anchor',
  'content-source',
  'visual-reference',
] as const;

export type VisualContextRole = typeof visualContextRoles[number];

export type VisualContextItem = {
  assetId: string;
  roles: VisualContextRole[];
  confidence: number;
};

export type VisualContextPlan = {
  version: 1;
  items: VisualContextItem[];
  clarificationRequired: boolean;
  sizeReferenceAssetId?: string;
};

export type ParsedVisualContextEnvelope = {
  brief: string;
  visualContextPlan: VisualContextPlan;
  releasedAssetIds: string[];
};

const rolePriority: Record<VisualContextRole, number> = {
  'edit-target': 0,
  'visual-anchor': 1,
  'content-source': 2,
  'visual-reference': 3,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasOnlyKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const allowed = new Set(keys);
  return Object.keys(value).every((key) => allowed.has(key));
};

const parseAnalysisJson = (text: string): unknown => {
  const source = text.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/iu.exec(source);
  return JSON.parse(fenced?.[1] ?? source);
};

export const isVisualContextPlan = (value: unknown): value is VisualContextPlan => {
  if (!isRecord(value)
    || !hasOnlyKeys(value, ['version', 'items', 'clarificationRequired', 'sizeReferenceAssetId'])
    || value.version !== 1
    || typeof value.clarificationRequired !== 'boolean'
    || !Array.isArray(value.items)) return false;

  const assetIds = new Set<string>();
  let editTargetCount = 0;
  const itemsValid = value.items.every((candidate) => {
    if (!isRecord(candidate)
      || !hasOnlyKeys(candidate, ['assetId', 'roles', 'confidence'])
      || typeof candidate.assetId !== 'string'
      || !candidate.assetId.trim()
      || assetIds.has(candidate.assetId)) return false;
    if (!Array.isArray(candidate.roles)
      || candidate.roles.length === 0
      || new Set(candidate.roles).size !== candidate.roles.length) return false;
    if (!candidate.roles.every((role) => typeof role === 'string'
      && (visualContextRoles as readonly string[]).includes(role))) return false;
    if (typeof candidate.confidence !== 'number'
      || !Number.isFinite(candidate.confidence)
      || candidate.confidence < 0
      || candidate.confidence > 1) return false;
    if (candidate.roles.includes('edit-target')) editTargetCount += 1;
    assetIds.add(candidate.assetId);
    return true;
  });
  return itemsValid && editTargetCount <= 1
    && (value.sizeReferenceAssetId === undefined
      || (typeof value.sizeReferenceAssetId === 'string' && assetIds.has(value.sizeReferenceAssetId)));
};

export const parseVisualContextEnvelope = (text: string): ParsedVisualContextEnvelope | null => {
  let parsed: unknown;
  try {
    parsed = parseAnalysisJson(text);
  } catch {
    return null;
  }
  const hasReleasedAssetIds = isRecord(parsed) && Object.prototype.hasOwnProperty.call(parsed, 'releasedAssetIds');
  const hasReleasedAssets = isRecord(parsed) && Object.prototype.hasOwnProperty.call(parsed, 'releasedAssets');
  const releasedAssetIds = isRecord(parsed)
    ? parsed.releasedAssetIds ?? parsed.releasedAssets
    : undefined;
  const visualContext = isRecord(parsed) && isRecord(parsed.visualContext)
    ? {
        ...parsed.visualContext,
        items: Array.isArray(parsed.visualContext.items)
          ? (() => {
              const normalizedItems: unknown[] = [];
              const byAsset = new Map<string, Record<string, unknown>>();
              for (const item of parsed.visualContext.items) {
                if (!isRecord(item)) {
                  normalizedItems.push(item);
                  continue;
                }
                const normalized: Record<string, unknown> = {
                  ...item,
                  ...(item.roles === undefined && typeof item.role === 'string' ? { roles: [item.role] } : {}),
                  ...(!Object.prototype.hasOwnProperty.call(item, 'confidence') ? { confidence: 0 } : {}),
                };
                delete normalized.role;
                const assetId = typeof normalized.assetId === 'string' ? normalized.assetId : undefined;
                const previous = assetId ? byAsset.get(assetId) : undefined;
                if (!previous) {
                  normalizedItems.push(normalized);
                  if (assetId) byAsset.set(assetId, normalized);
                  continue;
                }
                if (Array.isArray(previous.roles) && Array.isArray(normalized.roles)) {
                  previous.roles = [...new Set([...previous.roles, ...normalized.roles])];
                }
                if (typeof previous.confidence === 'number' && typeof normalized.confidence === 'number') {
                  previous.confidence = Math.min(previous.confidence, normalized.confidence);
                }
              }
              return normalizedItems;
            })()
          : parsed.visualContext.items,
      }
    : undefined;
  if (!isRecord(parsed)
    || !hasOnlyKeys(parsed, ['brief', 'visualContext', 'releasedAssetIds', 'releasedAssets'])
    || (hasReleasedAssetIds && hasReleasedAssets)
    || typeof parsed.brief !== 'string'
    || !parsed.brief.trim()
    || !isVisualContextPlan(visualContext)
    || !Array.isArray(releasedAssetIds)
    || !releasedAssetIds.every((id) => typeof id === 'string' && id.trim())
    || new Set(releasedAssetIds).size !== releasedAssetIds.length) return null;

  return {
    brief: parsed.brief.trim(),
    visualContextPlan: structuredClone(visualContext),
    releasedAssetIds: [...releasedAssetIds],
  };
};

export const extractAnalysisBrief = (text: string): string | null => {
  let parsed: unknown;
  try {
    parsed = parseAnalysisJson(text);
  } catch {
    return null;
  }
  return isRecord(parsed) && typeof parsed.brief === 'string' && parsed.brief.trim()
    ? parsed.brief.trim()
    : null;
};

export const normalizeAnalysisText = (text: string): string => extractAnalysisBrief(text) ?? text;

export const buildVisualContextAnalysisInstruction = (input: {
  knownAssetIds: readonly string[];
  previousPlan?: VisualContextPlan;
}): string => [
  'Return JSON only with keys brief, visualContext, and releasedAssetIds.',
  'visualContext must contain version: 1, items, and clarificationRequired.',
  'When images are supplied, also set sizeReferenceAssetId to the image whose original dimensions should define the output when original size is selected. Choose it from items independently of content-source or edit-target roles.',
  'Follow the user\'s explicit size reference. Otherwise use the edit target for edits, or the layout/composition reference for a new composition. Subject/color references do not define the output size. Use the supplied original pixel dimensions, never infer dimensions from the resized image preview.',
  'Allowed roles: edit-target, visual-anchor, content-source, visual-reference.',
  'Every item must include a numeric confidence from 0 to 1; use 0 when uncertain.',
  'Every currently supplied image must appear in items. One image may have multiple roles.',
  'Keep previous visual-anchor roles unless the user explicitly asks to stop using them.',
  'Keep the previous sizeReferenceAssetId unless the user changes the size reference or releases that image.',
  'Only list an existing asset in releasedAssetIds when the current user message explicitly releases it.',
  'First distinguish creating a new composition from editing one existing image.',
  'For a new composition, assign layout/style images visual-reference or visual-anchor, and subject/material images content-source. No edit-target is required; set clarificationRequired false when their uses are clear.',
  'For editing, assign edit-target only to the single image whose existing composition must be modified. Other images may supply content, style, or layout references.',
  'If no single edit target can be determined and an edit target is required, set clarificationRequired true. Ask one clarification question in brief.',
  'Never require clarification solely because multiple reference images were supplied. Do not invent an edit-target for a new composition.',
  'Response shape when images are supplied: {"brief":"Actionable design direction or a clarification question","visualContext":{"version":1,"items":[{"assetId":"one of the known asset IDs","roles":["visual-reference"],"confidence":1}],"sizeReferenceAssetId":"one of the item asset IDs","clarificationRequired":false},"releasedAssetIds":[]}',
  `Known asset IDs: ${input.knownAssetIds.join(', ') || 'none'}`,
  `Previous plan: ${JSON.stringify(input.previousPlan ?? null)}`,
].join('\n');

export const mergeVisualContextPlan = (input: {
  previous?: VisualContextPlan;
  proposed: VisualContextPlan;
  releasedAssetIds: readonly string[];
  requiredAssetIds: readonly string[];
  knownAssetIds: readonly string[];
}): VisualContextPlan => {
  const known = new Set(input.knownAssetIds);
  const previousIds = new Set(input.previous?.items.map((item) => item.assetId) ?? []);
  const released = new Set(input.releasedAssetIds.filter((id) => known.has(id) && previousIds.has(id)));
  const merged = new Map(
    input.proposed.items
      .filter((item) => known.has(item.assetId))
      .map((item) => [item.assetId, structuredClone(item)]),
  );

  for (const previous of input.previous?.items ?? []) {
    if (released.has(previous.assetId) || !known.has(previous.assetId)) continue;
    const current = merged.get(previous.assetId);
    if (!current && previous.roles.includes('visual-anchor')) {
      merged.set(previous.assetId, {
        ...structuredClone(previous),
        roles: previous.roles.filter((role) => role !== 'edit-target'),
      });
    } else if (current && previous.roles.includes('visual-anchor') && !current.roles.includes('visual-anchor')) {
      current.roles.push('visual-anchor');
    }
  }

  for (const assetId of input.requiredAssetIds) {
    if (known.has(assetId) && !merged.has(assetId)) {
      merged.set(assetId, { assetId, roles: ['visual-reference'], confidence: 0 });
    }
  }

  const sizeReferenceAssetId = input.proposed.sizeReferenceAssetId ?? input.previous?.sizeReferenceAssetId;
  return {
    version: 1,
    items: [...merged.values()],
    clarificationRequired: input.proposed.clarificationRequired,
    ...(sizeReferenceAssetId && merged.has(sizeReferenceAssetId) && !released.has(sizeReferenceAssetId)
      ? { sizeReferenceAssetId }
      : {}),
  };
};

export const deriveConservativeVisualContextPlan = (input: {
  previous?: VisualContextPlan;
  initialAttachmentAssetIds: readonly string[];
  currentAssetIds: readonly string[];
  canvasAssetIds: readonly string[];
}): VisualContextPlan => {
  const items = new Map((input.previous?.items ?? []).map((item) => [item.assetId, structuredClone(item)]));
  const current = [...new Set(input.currentAssetIds)];

  if (current.length > 0) {
    for (const item of items.values()) {
      item.roles = item.roles.filter((role) => role !== 'edit-target');
    }
    for (const assetId of current) {
      const item = items.get(assetId) ?? { assetId, roles: [], confidence: 0 };
      item.roles = current.length === 1
        ? [...new Set<VisualContextRole>(['edit-target', ...item.roles])]
        : [...new Set<VisualContextRole>([...item.roles, 'visual-reference'])];
      items.set(assetId, item);
    }
  }

  for (const assetId of new Set(input.initialAttachmentAssetIds)) {
    const item = items.get(assetId) ?? { assetId, roles: [], confidence: 0 };
    item.roles = [...new Set<VisualContextRole>([...item.roles, 'visual-anchor', 'visual-reference'])];
    items.set(assetId, item);
  }

  if (![...items.values()].some((item) => item.roles.includes('edit-target'))
    && current.length === 0
    && new Set(input.canvasAssetIds).size === 1) {
    const assetId = input.canvasAssetIds[0]!;
    const item = items.get(assetId) ?? { assetId, roles: [], confidence: 0 };
    item.roles = [...new Set<VisualContextRole>(['edit-target', 'visual-anchor', ...item.roles])];
    items.set(assetId, item);
  }

  const result = [...items.values()];
  return {
    version: 1,
    items: result,
    ...(input.previous?.sizeReferenceAssetId && items.has(input.previous.sizeReferenceAssetId)
      ? { sizeReferenceAssetId: input.previous.sizeReferenceAssetId }
      : {}),
    clarificationRequired: result.length > 0
      && result.filter((item) => item.roles.includes('edit-target')).length !== 1,
  };
};

export const orderedVisualContextItems = (plan: VisualContextPlan): VisualContextItem[] =>
  [...plan.items].sort((left, right) => (
    Math.min(...left.roles.map((role) => rolePriority[role]))
    - Math.min(...right.roles.map((role) => rolePriority[role]))
    || left.assetId.localeCompare(right.assetId)
  ));

export const imageContextLabel = (item: VisualContextItem, origin: string): string =>
  `[DesignHub image: assetId=${item.assetId}; origin=${origin}; roles=${item.roles.join(',')}]`;

export const buildGenerationVisualManifest = (items: readonly VisualContextItem[]): string => [
  'Visual input manifest:',
  ...items.map((item, index) => `Image ${index + 1}: assetId=${item.assetId}; roles=${item.roles.join(',')}`),
].join('\n');
