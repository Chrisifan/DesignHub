export type PsdExportScope = { libraryId: string; projectId: string; requestId: string };
export type PsdExportProgress = { stage: 'choosing' | 'analysis' | 'layers' | 'review' | 'writing' | 'completed' | 'cancelled' | 'failed'; completed: number; total: number; layerName?: string };
export type PsdExportResult = { path: string; sha256: string; archived?: boolean; archiveError?: string; layerCount?: number; warnings?: string[] };
export type PsdExportJob = PsdExportScope & { designId: string; title: string; createdAt?: string; progress: PsdExportProgress; result?: PsdExportResult; error?: string };
export const isPsdExportActive = (job: PsdExportJob): boolean => !['completed', 'cancelled', 'failed'].includes(job.progress.stage);

export const psdExportError = (error: unknown, english = false): string => {
  const code = error instanceof Error ? error.message : String(error);
  const messages: Array<[string, string, string]> = [
    ['AGENT_EXPORT_DIRECTORY_REQUIRED', '请先在设置中选择导出目录。', 'Choose an export folder in Settings first.'],
    ['AGENT_EXPORT_DIRECTORY_INVALID', '导出目录无法使用，请在设置中重新选择。', 'The export folder is unavailable. Choose it again in Settings.'],
    ['PSD_CANCELLED', '已取消 PSD 导出。', 'PSD export cancelled.'],
    ['PSD_PLAN_INVALID', '无法可靠识别图片图层，请重试。', 'Could not identify the image layers. Try again.'],
    ['PSD_NO_LAYERS', '没有识别出可拆分的元素，未导出单图层文件。', 'No separable elements found; no flattened file was exported.'],
    ['PSD_TRANSPARENCY_REQUIRED', '主体分层没有返回有效透明背景，请检查生图模型是否支持透明输出。', 'Layer extraction needs real transparent output. Check the image model.'],
    ['PSD_SIZE_INVALID', '模型返回的图层尺寸或比例不正确，请重试。', 'The model returned incorrect layer dimensions. Try again.'],
    ['PSD_TOO_LARGE', '图片或图层总量过大，请先缩小图片。', 'The image or layer data is too large. Resize the image first.'],
    ['PSD_BUSY', '已有 PSD 正在导出，请等待完成。', 'Another PSD export is running. Please wait.'],
    ['TARGET_EXISTS', '目标文件已存在，请选择新的文件名。', 'The destination exists. Choose a new filename.'],
    ['PROVIDER_', '请检查视觉分析和图片编辑模型的连接及能力配置。', 'Check the vision and image-editing connections and capabilities.'],
  ];
  const match = messages.find(([key]) => code.includes(key));
  return match ? match[english ? 2 : 1] : english ? 'PSD export failed. Check model connections and try again.' : 'PSD 导出失败，请检查模型连接后重试。';
};
