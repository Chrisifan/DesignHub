import type { AgentContextUsage } from '../../features/agent/run-model';
import type { Locale } from '../i18n';
import { t } from './ui';

const circumference = 2 * Math.PI * 13;

export const ContextUsageMeter = ({ usage, locale }: { usage: AgentContextUsage; locale: Locale }) => {
  const limit = usage.inputBudget ?? usage.contextWindow;
  const percent = Math.min(100, Math.round(usage.inputTokens / limit * 100));
  const number = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'zh-CN');
  const used = `${usage.source === 'estimated' ? '~' : ''}${number.format(usage.inputTokens)}`;
  const capacity = usage.capacitySource !== 'provider' && usage.capacitySource !== 'catalog' ? t(locale, '模型窗口未核验', 'Model capacity unverified') : t(locale, `模型窗口 ${number.format(usage.contextWindow)}`, `Model window ${number.format(usage.contextWindow)}`);
  const label = usage.inputBudget ? t(locale,
    `输入预算 ${used} / ${number.format(limit)} tokens，${percent}%，${usage.source === 'provider' ? '模型实报' : '本地估算'}；${capacity}`,
    `Input budget ${used} / ${number.format(limit)} tokens, ${percent}%, ${usage.source === 'provider' ? 'provider reported' : 'estimated'}; ${capacity}`) : t(locale,
    `上下文 ${used} / ${number.format(usage.contextWindow)} tokens，${percent}%，${usage.source === 'provider' ? '模型实报' : '本地估算'}`,
    `Context ${used} / ${number.format(usage.contextWindow)} tokens, ${percent}%, ${usage.source === 'provider' ? 'provider reported' : 'estimated'}`);
  return <div className="conversation-dock__context-meter" role="status" aria-label={label} title={label}>
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <circle className="conversation-dock__context-meter-track" cx="16" cy="16" r="13" />
      <circle className="conversation-dock__context-meter-value" cx="16" cy="16" r="13" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - percent / 100)} />
    </svg>
    <span aria-hidden="true">{percent}%</span>
  </div>;
};
