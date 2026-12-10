import { useEffect, useState } from 'react';
import type { Locale } from '../i18n';
import { t } from './ui';

const formatElapsed = (milliseconds: number, locale: Locale): string => {
  const totalSeconds = Math.floor(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds % 3600 / 60);
  const seconds = totalSeconds % 60;
  if (locale === 'zh-CN') {
    if (hours) return `${hours}小时 ${minutes}分 ${seconds}秒`;
    if (minutes) return `${minutes}分 ${seconds}秒`;
    return `${seconds}秒`;
  }
  const clock = [hours, minutes, seconds].slice(hours ? 0 : 1).map((part, index) => String(part).padStart(index === 0 && !hours ? 1 : 2, '0')).join(':');
  return clock;
};

export const RunElapsedTime = ({ startedAt: startTime, locale, active }: { startedAt: string; locale: Locale; active: boolean }) => {
  const [now, setNow] = useState(Date.now);
  const startedAt = Date.parse(startTime);
  useEffect(() => {
    if (!active || !Number.isFinite(startedAt)) return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [active, startedAt]);
  if (!active || !Number.isFinite(startedAt)) return null;
  const elapsed = formatElapsed(Math.max(0, now - startedAt), locale);
  const label = t(locale, `已运行 ${elapsed}`, `Running for ${elapsed}`);
  return <small className="conversation-run__elapsed" role="timer" aria-label={label}>{label}</small>;
};
