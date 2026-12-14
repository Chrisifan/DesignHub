import type { Locale } from '../../app/i18n';
import { t } from '../../app/studio/ui';
import type { ProviderSearchCapability, ProviderSearchReason } from './config';

const reasons: Record<ProviderSearchReason, [string, string]> = {
  'no-search-call': ['未验证：响应中没有已完成的原生搜索调用。', 'Unverified: no completed native search call was returned.'],
  'no-sources': ['未验证：已调用搜索，但没有返回有效来源。', 'Unverified: search returned no usable sources.'],
  'invalid-json': ['未验证：服务返回的内容不是有效 JSON。', 'Unverified: the response is not valid JSON.'],
  'unexpected-response': ['未验证：返回结构与所选 API 协议不匹配。', 'Unverified: the response does not match the selected API protocol.'],
};

export const providerSearchFeedback = (locale: Locale, result: Pick<ProviderSearchCapability, 'status' | 'reason'> & { sourceCount?: number }): string => {
  if (result.status === 'supported') return result.sourceCount
    ? t(locale, `搜索已验证（${result.sourceCount} 个来源）`, `Search verified (${result.sourceCount} sources)`)
    : t(locale, '搜索已验证', 'Search verified');
  if (result.status === 'unsupported') return t(locale, '不支持原生联网搜索', 'Native web search unsupported');
  const reason = result.reason && Object.hasOwn(reasons, result.reason) ? reasons[result.reason] : undefined;
  return reason ? t(locale, ...reason) : t(locale, '搜索能力未验证', 'Web search unverified');
};
