export const splitCanvasMentions = (value: string): string[] => value.split(/(@\[[^\]\n]+\])/u);

export const canvasMentionToken = (title: string, assetId: string, mentions: Map<string, string>): string => {
  for (const [token, referencedAssetId] of mentions) {
    if (referencedAssetId === assetId) return token;
  }
  const label = title.replace(/[\[\]\s]+/gu, ' ').trim() || assetId;
  let token = `@[${label}]`;
  for (let suffix = 2; mentions.has(token) && mentions.get(token) !== assetId; suffix += 1) {
    token = `@[${label} (${suffix})]`;
  }
  mentions.set(token, assetId);
  return token;
};
