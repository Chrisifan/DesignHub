const subjectPreservation = /(?:不要|别|禁止)\s*(?:改变|改动|修改|重绘|动|改)\s*(?:原图(?:的)?)?(?:人物|主体|模特|人)(?=$|[\s，。！？、；,.!?;])|(?:人物|主体|模特)\s*(?:完全|严格)?\s*(?:保持原样|保持不变|不变|不动)|(?:保持|保留)\s*(?:原图(?:的)?)?(?:人物|主体|模特)\s*(?:完全不变|不变|原样)|\b(?:do not|don't|never)\s+(?:change|alter|modify|redraw|touch)\s+(?:the\s+)?(?:person|subject|model)(?=$|\s*(?:[,.!?;]|at all\b))|\b(?:keep|preserve|leave)\s+(?:the\s+)?(?:person|subject|model)\s+(?:exactly as is|unchanged|intact|untouched)\b/giu;

export const preservesImageSubject = (request: string): boolean =>
  request.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/gu, '').matchAll(subjectPreservation).next().done === false;

export const omitImageSubjectConstraints = (request: string): string => request.replace(subjectPreservation, ' ');

export const isFaceOnlyEdit = (params: Record<string, unknown>): boolean => {
  if (params.editScope === 'face-only') return true;
  if (typeof params.prompt !== 'string') return false;
  const instruction = params.prompt.replace(/(?:不要|禁止|无需|不必)(?:进行)?(?:局部)?换脸|\b(?:do not|don't|no|without)\s+(?:a\s+)?face[ -]?swap\b/giu, '');
  return /局部换脸|(?:只|仅)[^。！？\n]{0,24}(?:换脸|替换[^。！？\n]{0,12}(?:人脸|脸部|面部|面容))|\bface[ -]?swap\b/iu.test(instruction);
};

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
