import { useEffect, useRef, useState } from 'react';
import { defaultAgentContext, defaultAgentSettings, type AgentSettings } from '../../platform/agent-contracts';
import { getDesktopApi } from '../../platform/runtime';
import type { Locale } from '../i18n';
import { Button, Field, Select, t } from './ui';
import { SettingsHeading } from './SettingsHeading';
import './settings-rows.css';

type Props = { locale: Locale; libraryId?: string; readOnly?: boolean; embedded?: boolean };
type Status = 'loading' | 'ready' | 'saving' | 'saved' | 'load-error' | 'save-error';
const initialSettings = (): AgentSettings => ({ ...structuredClone(defaultAgentSettings), enabled: true, context: { ...defaultAgentContext } });
const contextFields = [
  ['maxInputTokens', '输入上下文上限', 'Input context limit'],
  ['modelContextTokens', '模型上下文窗口', 'Model context window'],
  ['reservedOutputTokens', '预留输出额度', 'Reserved output tokens'],
] as const;

export const ConversationSettings = ({ locale, libraryId, readOnly = false, embedded = false }: Props) => {
  const [settings, setSettings] = useState(initialSettings);
  const [secret, setSecret] = useState('');
  const [status, setStatus] = useState<Status>('loading');
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  const saving = useRef(false);
  const currentScope = useRef(libraryId);
  currentScope.current = libraryId;
  useEffect(() => {
    const token = ++generation.current;
    saving.current = false;
    setStatus('loading'); setSettings(initialSettings()); setSecret('');
    void Promise.resolve().then(async () => {
      const api = getDesktopApi();
      if (!api.loadAgentSettings) throw new Error('SETTINGS_UNAVAILABLE');
      return api.loadAgentSettings();
    }).then((loaded) => {
      if (generation.current !== token || currentScope.current !== libraryId) return;
      if (!loaded) throw new Error('SETTINGS_UNAVAILABLE');
      setSettings({ ...defaultAgentSettings, ...loaded, enabled: true, context: { ...(loaded.context ?? defaultAgentContext) } });
      setStatus('ready');
    }).catch(() => { if (generation.current === token && currentScope.current === libraryId) setStatus('load-error'); });
    return () => { generation.current++; };
  }, [libraryId, retry]);
  const disabled = readOnly || status === 'loading' || status === 'load-error' || status === 'saving';
  const save = async () => {
    if (disabled || saving.current) return;
    const token = generation.current;
    const isCurrent = () => generation.current === token && currentScope.current === libraryId;
    const api = getDesktopApi();
    saving.current = true; setStatus('saving');
    try {
      if (secret.trim()) {
        if (!await api.storeCredential?.('tavily:search', secret.trim())) throw new Error('CREDENTIAL_SAVE_FAILED');
        if (!isCurrent()) return;
        // Once stored, a key is never retained while retrying the separate settings write.
        setSecret('');
      }
      if (!isCurrent()) return;
      if (!await api.saveAgentSettings?.({ ...settings, enabled: true })) throw new Error('SETTINGS_SAVE_FAILED');
      if (isCurrent()) setStatus('saved');
    } catch { if (isCurrent()) setStatus('save-error'); }
    finally { if (isCurrent()) saving.current = false; }
  };
  return <section className="settings-section conversation-settings" aria-label={t(locale, '对话与搜索', 'Conversation and search')}>
    {!embedded && <SettingsHeading locale={locale} icon="message-square" title={t(locale, '对话与搜索', 'Conversation and search')}>
      {t(locale, '设置对话使用的工具协议、上下文额度和联网搜索。', 'Configure tools, context limits and web search for conversations.')}
    </SettingsHeading>}
    <form className="provider-profile-section settings-form-rows" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      {embedded && <h2 className="settings-group-title">{t(locale, '工具与上下文', 'Tools & context')}</h2>}
      <Field label={t(locale, '模型工具协议', 'Model tool protocol')}>
        <Select ariaLabel={t(locale, '模型工具协议', 'Model tool protocol')} disabled={disabled} value={settings.toolMode} onChange={(value) => { setSettings({ ...settings, toolMode: value as AgentSettings['toolMode'] }); setStatus('ready'); }} options={[
          { value: 'structured', label: t(locale, '结构化动作', 'Structured actions') },
          { value: 'native', label: t(locale, '原生工具调用', 'Native tool calls') },
        ]} />
      </Field>
      <div className="provider-model-grid">{contextFields.map(([field, zh, en]) => <Field key={field} label={t(locale, zh, en)}>
        <input aria-label={t(locale, zh, en)} type="number" min={256} max={2000000} step={1} required disabled={disabled} value={Number.isNaN(settings.context?.[field]) ? '' : settings.context?.[field] ?? defaultAgentContext[field]} onChange={(event) => { setSettings({ ...settings, context: { ...(settings.context ?? defaultAgentContext), [field]: event.target.valueAsNumber } }); setStatus('ready'); }} />
      </Field>)}</div>
      {embedded && <h2 className="settings-group-title settings-group-title--separated">{t(locale, '联网搜索', 'Web search')}</h2>}
      <Field label={t(locale, '启用联网搜索', 'Enable web search')}><input className="settings-switch" aria-label={t(locale, '启用联网搜索', 'Enable web search')} type="checkbox" disabled={disabled} checked={settings.search.enabled} onChange={(event) => { setSettings({ ...settings, search: { ...settings.search, enabled: event.target.checked } }); setStatus('ready'); }} /></Field>
      <Field label={t(locale, 'Tavily 服务地址', 'Tavily service URL')}>
        <input aria-label={t(locale, 'Tavily 服务地址', 'Tavily service URL')} type="url" required disabled={disabled} value={settings.search.baseUrl} onChange={(event) => { setSettings({ ...settings, search: { ...settings.search, baseUrl: event.target.value } }); setStatus('ready'); }} />
      </Field>
      <Field label={t(locale, 'Tavily API 密钥', 'Tavily API key')} helpLabel={t(locale, 'Tavily 密钥说明', 'About the Tavily key')} help={t(locale, '密钥仅保存在系统凭据库；留空保留已有密钥。', 'Keys are stored only in the operating system credential store. Leave blank to keep the saved key.')}>
        <input aria-label={t(locale, 'Tavily API 密钥', 'Tavily API key')} placeholder={t(locale, '留空保留已有密钥', 'Leave blank to keep the saved key')} type="password" autoComplete="new-password" disabled={disabled} value={secret} onChange={(event) => { setSecret(event.target.value); setStatus('ready'); }} />
      </Field>
      {(status === 'load-error' || status === 'save-error') && <p role="alert">{status === 'load-error' ? t(locale, '读取对话设置失败，请重试。', 'Could not load conversation settings. Try again.') : t(locale, '保存对话设置失败，请重试。', 'Could not save conversation settings. Try again.')}</p>}
      <div className="provider-profile-actions-row">
        <Button type="submit" variant="primary" icon="save" disabled={disabled}>{t(locale, '保存设置', 'Save settings')}</Button>
        {status === 'load-error' && <Button type="button" onClick={() => setRetry((value) => value + 1)}>{t(locale, '重试', 'Retry')}</Button>}
        <span role="status">{status === 'loading' ? t(locale, '正在读取设置…', 'Loading settings…') : status === 'saving' ? t(locale, '正在保存…', 'Saving…') : status === 'saved' ? t(locale, '已保存', 'Saved') : ''}</span>
      </div>
    </form>
  </section>;
};
