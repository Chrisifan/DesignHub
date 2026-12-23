import { agentExportRequested } from './export-intent';
import { omitImageSubjectConstraints, preservesImageSubject } from './image-edit-prompt';
import type { AgentRun, AgentRequestSpec } from './run-model';

const number = (word: string) => {
  if (/^\d+$/u.test(word)) return Number(word);
  const digits = '零一二三四五六七八九';
  const [left, right] = word.replace('两', '二').split('十');
  if (right !== undefined) return (left ? digits.indexOf(left) : 1) * 10 + Math.max(0, digits.indexOf(right));
  return digits.indexOf(left!);
};
const unquote = (text: string) => text.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/gu, '');
const reviewOnly = /(?:先(?:帮我)?(?:看看|看一下|检查一下|评估一下)[^。！？\n]{0,40}(?:要不要|需不需要|是否需要|有没有必要|怎么|如何)(?:再)?(?:修改|调整|改|设计)|(?:要不要|需不需要|是否需要|有没有必要)(?:再)?(?:修改|调整|改)[^。！？\n]*[？?]|\b(?:should (?:I|we)|do (?:I|we) need to)\s+(?:edit|change|redesign|modify)\b[^.!?]*\?)/iu;
const replacementPattern = /替换|更换|换成|\b(?:replace|swap)\b/iu;
export const requestsImageEdit = (request: string) => {
  const text = unquote(request);
  return replacementPattern.test(text) ||
    /修改|编辑|调整|修正|修复|纠正|换.*背景|移除.*背景|重做|改成|改为|(?:只|仅|单独)改|回到|恢复到|\b(?:edit|fix|correct|repair|resize|remove|upscale|change)\b/iu.test(text);
};
const countOutputs = (text: string) => {
  const quantities = [...text.matchAll(/([0-9]{1,3}|[一二两三四五六七八九十]+)\s*(?:张|幅|份(?:独立)?文件)/gu)].filter(match => {
    const prefix = text.slice(0,match.index);
    const clause = prefix.split(/[，。；,;\n]/u).at(-1)!;
    return !/(?:第|参考(?:这|前)?|保留(?:前)?|上传(?:的)?|基于(?:这)?|使用(?:这)?|各)\s*$/u.test(prefix)
      && !/(?:画面|图中|海报|里面|画里)[^。；\n]{0,35}(?:包含|放|摆|有|加|展示)|(?:包含|摆着|画上)\s*$/u.test(clause)
      && !/^(?:参考图|素材|原图|输入图|桌|椅|床|脸|嘴|票)/u.test(text.slice(match.index! + match[0].length));
  });
  if (quantities.length) return number(quantities.at(-1)![1]!);
  if (/\b(?:edit|adjust|change|fix|correct|repair|update|resize|export|generate|create|make)\s+both\s+(?:images|pictures|posters)\b/iu.test(text)) return 2;
  const match = [...text.matchAll(/\b([0-9]{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:(?:independent|separate|product|different|portrait|landscape)\s+)*(?:images?|posters?|pictures?|files?|illustrations?|sizes|versions|variants)\b/giu)]
    .filter(m => !/(?:using|reference|from|with)\s+(?:these\s+)?$/iu.test(text.slice(0,m.index))).at(-1);
  if (match) return /^\d+$/u.test(match[1]!) ? Number(match[1]) : 'zero one two three four five six seven eight nine ten'.split(' ').indexOf(match[1]!.toLowerCase());
  return undefined;
};

export const parseRequest = (run: Pick<AgentRun,'messages'|'goal'>): AgentRequestSpec => {
  const raw = run.messages?.at(-1)?.text ?? run.goal;
  const text = unquote(raw);
  const ratios = [...text.matchAll(/(?<![\d.])([1-9]\d?)\s*[:：∶比]\s*([1-9]\d?)(?![\d.])/gu)]
    .filter(m => !/(?:原图|参考图|素材|时间|日期|不要|不是|不用|别用|time|date|avoid|not)(?:的)?(?:比例)?\s*(?:是|为|[:：])?\s*$/iu.test(text.slice(0,m.index)))
    .map(m => m[1] + ':' + m[2]).slice(0,64);
  const sizes = [...text.matchAll(/(?<!\d)([1-9]\d{1,4})\s*[x×*]\s*([1-9]\d{1,4})(?!\d)/giu)]
    .filter(m => !/(?:原图|参考图|素材|不要(?:使用|用)?|不是|不用|别用|original|source|reference|not|avoid)(?:(?:的)?(?:尺寸|分辨率)|\s+(?:size|resolution))?\s*(?:是|为|is|[:：])?\s*$/iu.test(text.slice(0,m.index)))
    .map(m=>({width:Number(m[1]),height:Number(m[2])})).slice(0,64);
  const multiple = Math.max(ratios.length,sizes.length);
  const series = /系列|统一风格|同一风格|\bseries\b|consistent style/iu.test(text);
  const separate = multiple > 1 && (series || /分别|各|每种|两版|和|、|each|\band\b/iu.test(text));
  const ordinal = /第([0-9]{1,3}|[一二两三四五六七八九十]+)\s*(?:张|幅|版)/u.exec(text);
  const forbidsImages = reviewOnly.test(text) || /(?:不要|无需|不用|(?<!分)别|禁止)(?:再)?(?:生成|生图|画|制作|修改|编辑)|只(?:需|要)?(?:分析|讨论|检查|给我.*意见)|\b(?:do not|don't|never)\s+(?:generate|draw|create|edit|modify|change|alter)|\b(?:analysis|review|discussion) only\b|\bjust discuss\b/iu.test(omitImageSubjectConstraints(text));
  const create = /生成|生图|绘制|画(?:一|张|[二三四五六七八九十0-9])|制作|重绘|设计|做(?:一|张|[二三四五六七八九十0-9])|\b(?:generate|draw|create|make|design)\b/iu.test(text);
  const preserveSubject = preservesImageSubject(text);
  const edit = requestsImageEdit(text) || preserveSubject;
  const review = /检查|核对|验收|\b(?:check|review|inspect)\b/iu.test(text);
  const exporting = agentExportRequested(run);
  const formats = exporting ? [...new Set((text.match(/png|jpe?g|webp|pdf|psd/giu) ?? []).map(s=>s.toLowerCase().replace(/^jpg$/u,'jpeg')))] : [];
  const requiredText = [...raw.matchAll(/(?:标题|文字|文案|写上|标语|落款|title|headline|exact text|caption)[^，。\n“「『"]{0,16}[“「『"]([^”」』"\n]{1,2000})[”」』"]/giu)].map(m=>m[1]!).slice(0,24);
  const constraints = text.split(/[，。；\n,;]/u).map(s=>s.trim()).filter(s=>/保留|保持|不要|不变|锁定|统一|禁止|preserve|unchanged|\bkeep\b|\bavoid\b/iu.test(s)).slice(0,16);
  const target = ordinal ? number(ordinal[1]!) : undefined;
  const count = countOutputs(text) ?? (separate ? multiple : target ? 1 : undefined);
  const intent = forbidsImages ? 'discuss' : review && edit ? 'review' : edit ? 'edit' : create ? 'create' : exporting ? 'export' : review ? 'review' : 'discuss';
  const referenceReplacement = replacementPattern.test(text) && (run.messages?.at(-1)?.assetIds?.length ?? 0) > 1;
  return { intent, forbidsImages, target, count, ratios: separate ? ratios : ratios.slice(-1), sizes: separate ? sizes : sizes.slice(-1),
    series, exporting, formats, requiredText, constraints, visual: exporting || series || referenceReplacement || preserveSubject || review && (create || edit) ||
      /保留(?:产品|主体|人物)|主体不变|局部|preserve (?:the )?(?:subject|product)/iu.test(text) };
};
