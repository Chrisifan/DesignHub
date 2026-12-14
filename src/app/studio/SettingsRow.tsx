import type { ReactNode } from 'react';
import './settings-rows.css';

export const SettingsRow = ({ label, htmlFor, children }: { label: ReactNode; htmlFor?: string; children: ReactNode }) => (
  <div className="settings-row">
    {htmlFor ? <label className="settings-row__label" htmlFor={htmlFor}>{label}</label> : <span className="settings-row__label">{label}</span>}
    <div className="settings-row__control">{children}</div>
  </div>
);
