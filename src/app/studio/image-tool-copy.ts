import type { ImageTool } from '../../features/image-tools/target';

export const imageToolCopy: Record<ImageTool, { zh: string; en: string; icon: string; prompt: string }> = {
  'remove-background': { zh: '去除背景', en: 'Remove background', icon: 'image-tool-remove-background', prompt: 'Remove the background and preserve the subject with clean edges' },
  'replace-background': { zh: '替换背景', en: 'Replace background', icon: 'image-tool-replace-background', prompt: 'Replace the background while preserving the original subject' },
  inpaint: { zh: '局部重绘', en: 'Inpaint', icon: 'image-tool-inpaint', prompt: 'Inpaint the selected region according to the requested direction' },
  expand: { zh: '扩展图片', en: 'Expand image', icon: 'image-tool-expand', prompt: 'Expand the image edges while preserving the primary composition' },
  'smart-crop': { zh: '智能裁切', en: 'Smart crop', icon: 'image-tool-smart-crop', prompt: 'Smart crop while preserving the primary subject' },
  upscale: { zh: '放大图像', en: 'Upscale image', icon: 'image-tool-upscale', prompt: 'Upscale the image while preserving important details' },
  resize: { zh: '调整尺寸', en: 'Resize', icon: 'image-tool-resize', prompt: 'Resize the image' },
  'remove-watermark': { zh: '移除水印', en: 'Remove watermark', icon: 'image-tool-remove-watermark', prompt: 'Remove a watermark only from an explicitly selected region' },
};

