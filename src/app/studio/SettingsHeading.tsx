import type { ReactNode } from 'react';
import type { Locale } from '../i18n';
import { Tooltip } from './Tooltip';
import { Icon, t } from './ui';

export const SettingsHelp = ({ locale, title, children }: { locale: Locale; title: string; children: ReactNode }) => (
  <Tooltip content={children} asChild>
    <button type="button" className="settings-help" aria-label={t(locale, `${title}说明`, `About ${title}`)}>
      <Icon name="circle-help" size={14} />
    </button>
  </Tooltip>
);

export const SettingsHeading = ({ locale, icon, title, children }: { locale: Locale; icon: string; title: string; children: ReactNode }) => (
  <div className="settings-section-heading">
    <span className="settings-icon"><Icon name={icon} size={19} /></span>
    <div className="settings-section-title">
      <h2>{title}</h2>
      <SettingsHelp locale={locale} title={title}>{children}</SettingsHelp>
    </div>
    <p className="settings-section-description">{children}</p>
  </div>
);
