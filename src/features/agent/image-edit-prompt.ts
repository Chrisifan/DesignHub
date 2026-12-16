/** Bind user attachment numbers before the provider reorders images source-first. */
export const bindImageEditPrompt = (
  prompt: string,
  sourceAssetId: string,
  referenceAssetIds: readonly string[],
  attachmentAssetIds: readonly string[],
): string => {
  if (!referenceAssetIds.length) return prompt;
  const roles = new Map([sourceAssetId, ...referenceAssetIds].map((assetId, index) => [assetId, index === 0 ? 'BASE_IMAGE' : `REFERENCE_IMAGE_${index}`]));
  const aliases = new Map<string, string>();
  const digits = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  attachmentAssetIds.forEach((assetId, index) => {
    const role = roles.get(assetId);
    if (!role) return;
    const number = index + 1;
    aliases.set(String(number), role);
    if (number < 100) aliases.set(`${number >= 20 ? digits[Math.floor(number / 10)] : ''}${number >= 10 ? '十' : ''}${digits[number % 10]}`, role);
  });
  return prompt.replace(/图\s*(\d+|(?:[零〇二两三四五六七八九十百千万]|一(?!致|样|模一样|同|并))+)|\bimage\s+(\d+)\b/giu,
    (label: string, chinese: string | undefined, english: string | undefined) => {
      const role = aliases.get(chinese ?? english!);
      if (role) return role;
      // 一 can begin the next word (一切/一直), rather than extend a numeral.
      if (chinese?.endsWith('一') && !/^(?:[一二三四五六七八九]|[一二三四五六七八九]?十[一二三四五六七八九]?)$/u.test(chinese)) {
        const prefix = aliases.get(chinese.slice(0, -1));
        if (prefix) return `${prefix}一`;
      }
      return label;
    });
};
