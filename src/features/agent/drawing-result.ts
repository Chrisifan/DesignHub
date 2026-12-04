import type { TaskRecord } from '../tasks/state';

const concise = (value: string): string => {
  const line = value.replace(/\s+/gu, ' ').trim();
  return line.length > 320 ? `${line.slice(0, 319)}…` : line;
};

export const omitDrawingRequestText = (value: string): string => value.split(/\n\s*\n/u)
  .filter((paragraph) => !/^(?:(?:图片|Image) [1-8][：:]\s*)?(?:本轮需求：|Request:)/u.test(paragraph.trim()))
  .join('\n\n');

// Use observed output descriptions, never turn planning intentions into claims of success.
export const drawingResultText = (task: TaskRecord, language?: 'zh-CN' | 'en'): string | undefined => {
  if (!task.agentTurn || !['completed', 'cancelled'].includes(task.state)) return undefined;
  const slots = task.generationSlots ?? [];
  const completed = slots.filter((slot) => slot.state === 'completed' && slot.assetId);
  const count = slots.length ? completed.length : task.result?.imageCount ?? task.result?.assetIds?.length ?? 0;
  if (!count) return undefined;
  const total = slots.length || task.count || count;
  const zh = language ? language === 'zh-CN' : /[\p{Script=Han}]/u.test(task.requestText ?? task.agentPlan?.brief ?? '');
  const edited = task.agentPlan?.action === 'edit' || !task.agentPlan && task.visualContextPlan?.items.some((item) => item.roles.includes('edit-target'));
  const quantity = count === total ? `${count}` : `${count}/${total}`;
  const paragraphs = [zh
    ? `${edited ? '已完成' : '已生成'} ${quantity} 张图片${edited ? '的修改' : ''}，可在下方查看并定位到画布。`
    : `${edited ? 'Updated' : 'Created'} ${quantity} image${count === 1 ? '' : 's'}. View them below or open them on the canvas.`];
  completed.forEach((slot) => {
    const index = slots.indexOf(slot) + 1;
    const description = slot.review?.resultDescription;
    const detail = description ? concise(description) : '';
    if (detail) paragraphs.push(`${total > 1 ? `${zh ? '图片' : 'Image'} ${index}：` : ''}${detail}`);
  });
  const warnings: string[] = [];
  slots.forEach((slot, index) => {
    const label = `${zh ? '图片' : 'Image'} ${index + 1}`;
    if (slot.state === 'failed') warnings.push(zh ? `${label} 生成失败，可重试` : `${label} failed; you can retry it`);
    else if (slot.state === 'cancelled') warnings.push(zh ? `${label} 已停止` : `${label} was stopped`);
    else if (slot.state === 'completed' && slot.assetId && slot.review?.verdict === 'needs-review') warnings.push(zh ? `${label} 仍有细节需调整，详见缩略图的「需留意」` : `${label} needs adjustments; see its review badge`);
    else if (slot.state === 'completed' && slot.assetId && (!slot.review || slot.review.verdict === 'unverified')) warnings.push(zh ? `${label} 未完成视觉检查，请查看实际效果` : `${label} could not be visually verified; please review the image`);
  });
  if (warnings.length) paragraphs.push(warnings.join(zh ? '；' : '; ') + (zh ? '。' : '.'));
  return paragraphs.join('\n\n');
};
