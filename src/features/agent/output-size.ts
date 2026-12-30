import { isProjectGenerationRatio, resolveGenerationRatioSize } from '../projects/size';
import type { AgentDeliverySlot, AgentRun } from './run-model';

type Ratio = { width: number; height: number } | 'original';

const explicitRatio = (message: string): Ratio | undefined => {
  const choices: Array<{ index: number; ratio: Ratio }> = [];
  for (const match of message.matchAll(/(?<![\d.])([1-9]\d{0,2})\s*([:：∶/]|比)\s*([1-9]\d{0,2})(?![\d.])/gu)) {
    const width = Number(match[1]); const height = Number(match[3]);
    const prefix = message.slice(0, match.index);
    const suffix = message.slice(match.index! + match[0].length);
    const preset = isProjectGenerationRatio(`${width}:${height}`);
    const ratioContext = /(?:比例|宽高比|竖版|横版|aspect(?:\s+ratio)?|ratio)\s*(?:(?:为|是|改为|调整为|设为|of|to|is|=|:|：)\s*)?$/iu.test(prefix)
      || /^\s*(?:的)?(?:竖版|横版|比例|portrait|landscape)/iu.test(suffix);
    const describesSource = /(?:原图|参考图|素材)(?:的)?(?:比例)?\s*(?:是|为|[:：])?\s*$/u.test(prefix);
    const negated = /(?:不要|不是|不用|别用|不使用|not|avoid)\s*$/iu.test(prefix);
    if (!describesSource && !negated && !/(?:时间|日期|time|date)\s*[:：]?\s*$/iu.test(prefix) && (preset || ratioContext)) choices.push({ index: match.index!, ratio: { width, height } });
  }
  for (const match of message.matchAll(/(?:保持|保留|沿用|使用|按|恢复|改回).{0,4}(?:原图|原始)(?:尺寸|比例)|(?:use|keep|restore)\s+(?:the\s+)?original\s+(?:size|ratio|aspect ratio)/giu)) choices.push({ index: match.index!, ratio: 'original' });
  return choices.sort((a, b) => a.index - b.index).at(-1)?.ratio;
};

/** Resolve user-authored messages only. Attachment text and model tool prompts are not instructions. */
export const agentOutputSizeRequirement = (run: Pick<AgentRun, 'goal' | 'messages' | 'preferences'>, originalSize?: { width: number; height: number }): { width: number; height: number } | undefined => {
  let ratio: Ratio | undefined;
  for (const message of [...(run.messages?.map(({ text }) => text) ?? [run.goal])].reverse()) {
    ratio = explicitRatio(message);
    if (ratio !== undefined) break;
  }
  const selected = run.preferences?.generationRatio;
  if (ratio === undefined && isProjectGenerationRatio(selected)) return selected === 'original' ? undefined : resolveGenerationRatioSize(selected);
  if (ratio === 'original') return originalSize;
  if (ratio === undefined) return undefined;
  const preset = `${ratio.width}:${ratio.height}`;
  if (isProjectGenerationRatio(preset)) return resolveGenerationRatioSize(preset);
  const scale = 1080 / Math.min(ratio.width, ratio.height);
  const width = Math.round(ratio.width * scale); const height = Math.round(ratio.height * scale);
  return Math.max(width, height) <= 30000 ? { width, height } : undefined;
};

export const slotSize = (run:AgentRun, slot?:AgentDeliverySlot, original?:{width:number;height:number}) => {
  if (slot?.size) return slot.size;
  if (slot?.ratio) return agentOutputSizeRequirement({goal:'ratio ' + slot.ratio});
  if (slot?.scoped) return agentOutputSizeRequirement({goal:slot.brief, preferences:run.preferences},original);
  if (run.delivery?.mode === 'create') return agentOutputSizeRequirement({goal:run.messages?.at(-1)?.text ?? run.goal, preferences:run.preferences},original);
  return agentOutputSizeRequirement(run,original);
};
