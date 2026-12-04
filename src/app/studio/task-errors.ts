import type { Locale } from '../i18n';
import { isSafeProviderCode, type TaskProviderFailure, type TaskRecord } from '../../features/tasks/state';

const bridgeErrorCodes = [
  'INVALID_TASK_STATE',
  'DOCUMENT_SCHEMA_REMOVED',
  'PROJECT_LIBRARY_NOT_OPEN',
  'SYSTEM_CREDENTIAL_STORE_READ_FAILED',
  'PROVIDER_API_KEY_REQUIRED',
  'PROVIDER_NOT_CONFIGURED',
  'INVALID_PROVIDER_CONFIG',
  'SIZE_REFERENCE_UNRESOLVED',
] as const;

export type TaskBridgeErrorCode = typeof bridgeErrorCodes[number];

export const taskBridgeErrorCode = (error: unknown): TaskBridgeErrorCode | null => {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return bridgeErrorCodes.find((code) => new RegExp(`(?:^|[^A-Z0-9_])${code}(?:$|[^A-Z0-9_])`, 'u').test(message)) ?? null;
};

export const taskLoadErrorMessage = (locale: Locale, error: unknown): string => {
  const code = taskBridgeErrorCode(error);
  if (code === 'INVALID_TASK_STATE') {
    return locale === 'zh-CN'
      ? '任务历史格式异常（INVALID_TASK_STATE）。原文件未被覆盖，请重试读取或导出诊断。'
      : 'Task history has an invalid format (INVALID_TASK_STATE). The source file was not overwritten; retry or export diagnostics.';
  }
  if (code === 'DOCUMENT_SCHEMA_REMOVED') {
    return locale === 'zh-CN'
      ? '检测到不再支持的旧文档任务（DOCUMENT_SCHEMA_REMOVED）。原文件未被修改。'
      : 'Unsupported legacy document tasks were detected (DOCUMENT_SCHEMA_REMOVED). The source file was not modified.';
  }
  return locale === 'zh-CN'
    ? '任务读取失败（TASK_LIST_UNAVAILABLE）。原有任务不会被覆盖。'
    : 'Could not load tasks (TASK_LIST_UNAVAILABLE). Existing task records were not overwritten.';
};

export const taskSubmissionErrorMessage = (locale: Locale, error: unknown): string => {
  const code = taskBridgeErrorCode(error);
  if (code === 'SIZE_REFERENCE_UNRESOLVED') {
    return locale === 'zh-CN'
      ? '无法确认“原图”对应哪张参考图，本次尚未生成。请重新分析并明确尺寸参考图，或选择固定比例。'
      : 'The original-size reference could not be determined; generation has not started. Reanalyze with an explicit size reference or select a fixed ratio.';
  }
  if (code === 'INVALID_TASK_STATE') {
    return locale === 'zh-CN'
      ? '任务历史格式异常（INVALID_TASK_STATE），本次请求尚未发送到模型。'
      : 'Task history has an invalid format (INVALID_TASK_STATE); this request was not sent to the model.';
  }
  if (code === 'DOCUMENT_SCHEMA_REMOVED') {
    return locale === 'zh-CN'
      ? '检测到不兼容的旧文档任务（DOCUMENT_SCHEMA_REMOVED），本次请求尚未发送到模型。'
      : 'Unsupported legacy document tasks were detected (DOCUMENT_SCHEMA_REMOVED); this request was not sent to the model.';
  }
  if (code === 'PROJECT_LIBRARY_NOT_OPEN') {
    return locale === 'zh-CN'
      ? '项目库未打开（PROJECT_LIBRARY_NOT_OPEN），任务未提交。'
      : 'The project library is not open (PROJECT_LIBRARY_NOT_OPEN); the task was not submitted.';
  }
  if (code === 'SYSTEM_CREDENTIAL_STORE_READ_FAILED' || code === 'PROVIDER_API_KEY_REQUIRED') {
    return locale === 'zh-CN'
      ? `无法读取模型凭据（${code}），本次请求尚未发送到模型。请重新保存密钥。`
      : `Model credentials could not be read (${code}); this request was not sent. Save the key again.`;
  }
  if (code === 'PROVIDER_NOT_CONFIGURED' || code === 'INVALID_PROVIDER_CONFIG') {
    return locale === 'zh-CN'
      ? `模型连接配置无效（${code}），本次请求尚未发送。`
      : `The model connection configuration is invalid (${code}); this request was not sent.`;
  }
  return locale === 'zh-CN'
    ? '任务提交失败（TASK_SUBMISSION_FAILED）。连接测试通过不代表本次请求成功，请重试或查看任务记录。'
    : 'Task submission failed (TASK_SUBMISSION_FAILED). A passed connection test does not guarantee this request succeeded; retry or inspect the task history.';
};

const taskErrorMessages: Record<string, [string, string]> = {
  PROVIDER_API_KEY_REQUIRED: ['无法读取模型密钥，请检查对话与生图连接配置', 'Model credentials unavailable; check conversation and image connections'],
  PROVIDER_NOT_CONFIGURED: ['模型未配置，请检查对话与生图连接', 'Model not configured; check conversation and image connections'],
  INVALID_PROVIDER_CONFIG: ['模型连接配置无效，请检查设置', 'Invalid model connection configuration; check settings'],
  SYSTEM_CREDENTIAL_STORE_READ_FAILED: ['无法读取模型凭据，请重新保存密钥', 'Could not read model credentials; save the key again'],
  IMAGE_CAPABILITY_UNAVAILABLE: ['当前连接不支持所需的生图或编辑能力', 'The connection does not support the required image generation or editing capability'],
  DRAWING_PLAN_INVALID: ['模型未返回有效的作图计划，请重试', 'The model returned an invalid drawing plan; retry'],
  SIZE_REFERENCE_UNRESOLVED: ['无法读取尺寸参考图，请重新选择', 'Could not read the size reference; select it again'],
  PROVIDER_UNAVAILABLE: ['模型服务不可用', 'Model provider unavailable'],
  PROVIDER_REQUEST_FAILED: ['模型请求失败', 'Model request failed'],
  EMPTY_PROVIDER_RESPONSE: ['模型返回空响应', 'The model returned an empty response'],
  DESIGN_GENERATION_ALL_FAILED: ['所有候选设计生成失败', 'All design candidates failed'],
  RESULT_DIMENSIONS_INVALID: ['返回图片尺寸与目标尺寸不一致，请重试', 'Returned image dimensions do not match the target; retry'],
  RESULT_ASPECT_RATIO_INVALID: ['模型返回图片与所选输出比例不一致，请重试', 'The model returned an image with a different aspect ratio from the selected output; retry'],
  WATERMARK_REMOVAL_INCOMPLETE: ['图片仍有水印残留，请手动框选后重试', 'Watermarks remain; select regions and retry'],
  WATERMARK_VERIFICATION_FAILED: ['无法确认水印是否已去除，请手动框选后重试', 'Watermark removal could not be verified; select regions and retry'],
  MASK_DIMENSIONS_INVALID: ['遮罩与原图尺寸不一致，请重新框选', 'Mask dimensions do not match the source; select regions again'],
  RESULT_UNKNOWN_AFTER_RESTART: ['应用重启后无法确认远端结果', 'The remote result could not be confirmed after restart'],
  RESULT_UNKNOWN_AFTER_CANCEL: ['取消后无法确认远端结果', 'The remote result could not be confirmed after cancellation'],
  PROVIDER_RESULT_UNKNOWN: ['模型请求超时，远端结果未知。请确认后再重试', 'Image request timed out; the remote result is unknown. Check before retrying'],
  GENERATED_IMAGE_DOWNLOAD_TIMEOUT: ['结果图片下载超时，可重试下载，无需重新生图', 'The result download timed out; retry to download without generating again'],
  PROVIDER_STAGE_TIMEOUT: ['模型响应超时，请重试', 'The model response timed out; retry the task'],
  TASK_CHECKPOINT_MISSING: ['恢复文件缺失，请重新提交需求', 'Recovery file is missing; submit the request again'],
  TASK_SERVICE_CLOSING: ['项目库正在关闭，请稍后重试', 'The library is closing; try again later'],
  CANCELLED: ['任务已取消', 'Task cancelled'],
};

const safeTaskErrorCode = (value: unknown): string | null => typeof value === 'string'
  && Object.hasOwn(taskErrorMessages, value)
  ? value
  : null;

const providerFailureMessage = (locale: Locale, failure: TaskProviderFailure): string => {
  const details = [
    failure.status === undefined ? undefined : `HTTP ${failure.status}`,
    isSafeProviderCode(failure.providerCode) ? failure.providerCode : undefined,
  ].filter((value): value is string => Boolean(value)).join(locale === 'zh-CN' ? '，' : ', ');
  const suffix = details ? `（${details}）` : '';
  if (failure.providerCode === 'insufficient_user_quota' || failure.providerCode === 'insufficient_quota') return locale === 'zh-CN' ? `模型账户额度不足${suffix}，请补充额度或切换连接后重试。` : `Model account quota exhausted${suffix}. Add quota or switch connections before retrying.`;
  if (failure.status === 403) return locale === 'zh-CN' ? `服务拒绝访问${suffix}，请检查账户额度及模型权限。` : `Access denied${suffix}. Check account quota and model permissions.`;
  if (failure.kind === 'rate_limited') {
    return locale === 'zh-CN'
      ? `服务请求受限${suffix}${failure.retryAfterSeconds === undefined ? '' : `，${failure.retryAfterSeconds} 秒后可重试`}`
      : `Provider rate limit${details ? ` (${details})` : ''}${failure.retryAfterSeconds === undefined ? '' : `; retry in ${failure.retryAfterSeconds}s`}`;
  }
  if (failure.kind === 'invalid_response') return locale === 'zh-CN' ? `服务返回了无法解析的结果${suffix}` : `Provider returned an unreadable result${details ? ` (${details})` : ''}`;
  if (failure.kind === 'cancelled') return locale === 'zh-CN' ? '服务请求已取消' : 'Provider request was cancelled';
  return locale === 'zh-CN' ? `服务请求被拒绝${suffix}` : `Provider request was rejected${details ? ` (${details})` : ''}`;
};

export const taskErrorCodeMessage = (locale: Locale, code: string): string => {
  const message = taskErrorMessages[code];
  if (!message) return code;
  const label = locale === 'zh-CN' ? message[0] : message[1];
  return `${label}（${code}）`;
};

export const taskFailureMessage = (locale: Locale, task: TaskRecord): string | undefined => {
  const dimensionFailure = task.generationSlots?.find((slot) => slot.state === 'failed' && slot.errorCode === 'RESULT_ASPECT_RATIO_INVALID' && slot.diagnostic);
  const dimensions = dimensionFailure?.diagnostic;
  const validSize = (width?: number, height?: number): boolean => Number.isSafeInteger(width) && Number.isSafeInteger(height) && Number(width) > 0 && Number(height) > 0 && Number(width) <= 100_000 && Number(height) <= 100_000;
  if (dimensions && validSize(dimensions.expectedWidth, dimensions.expectedHeight) && validSize(dimensions.actualWidth, dimensions.actualHeight)) {
    const target = `${dimensions.expectedWidth} × ${dimensions.expectedHeight}`;
    const actual = `${dimensions.actualWidth} × ${dimensions.actualHeight}`;
    const frame = validSize(dimensions.providerWidth, dimensions.providerHeight) ? `${dimensions.providerWidth} × ${dimensions.providerHeight}` : undefined;
    const original = task.designContext?.generationRatio === 'original';
    return locale === 'zh-CN'
      ? `模型返回 ${actual}，无法安全适配${original ? '原图' : '目标'} ${target}${frame ? `（适配画布 ${frame}）` : ''}。原图未修改，可重试或选择其他输出比例。`
      : `The model returned ${actual}, which cannot be safely fitted to the ${original ? 'original' : 'target'} ${target}${frame ? ` (provider canvas ${frame})` : ''}. The source is unchanged; retry or choose another output ratio.`;
  }
  const failure = task.providerFailure
    ?? task.generationSlots?.find((slot) => slot.state === 'failed' && slot.providerFailure)?.providerFailure;
  const code = safeTaskErrorCode(task.generationSlots?.find((slot) => slot.state === 'failed' && safeTaskErrorCode(slot.errorCode))?.errorCode) ?? safeTaskErrorCode(task.errorCode);
  const codeMessage = code ? taskErrorCodeMessage(locale, code) : undefined;
  const providerMessage = failure ? providerFailureMessage(locale, failure) : undefined;
  return [codeMessage, providerMessage].filter((value): value is string => Boolean(value)).join(' · ') || undefined;
};
