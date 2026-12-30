import { useEffect, useRef, useState } from 'react';
import { defaultAgentContext, defaultAgentSettings, type AgentSettings } from '../../platform/agent-contracts';
import { agentContextMode, resolveAgentContext } from '../../features/agent/context-policy';
import type { AgentPricedOperation } from '../../features/agent/run-model';
import { publicModelContexts } from '../../features/providers/model-context';
import type { ProviderConfigMap } from '../../features/providers/config';
import { getDesktopApi } from '../../platform/runtime';
import type { Locale } from '../i18n';
import { Button, Field, Select, t } from './ui';
import { SettingsHeading } from './SettingsHeading';
import { LoadingIndicator } from './overlay';
import './settings-rows.css';

type Props = { locale: Locale; libraryId?: string; readOnly?: boolean; embedded?: boolean };
type Status = 'loading' | 'ready' | 'saving' | 'saved' | 'load-error' | 'save-error';
const initialSettings = (): AgentSettings => ({ ...structuredClone(defaultAgentSettings), enabled: true, contextMode: 'auto', context: { ...defaultAgentContext } });
const contextFields = [
  ['maxInputTokens', '输入上下文上限', 'Input context limit'],
  ['modelContextTokens', '模型上下文窗口', 'Model context window'],
  ['reservedOutputTokens', '预留输出额度', 'Reserved output tokens'],
] as const;
const costFields: [AgentPricedOperation, string, string][] = [
  ['reasoningCalls', '单次推理', 'Per reasoning call'], ['imageCalls', '单次图像任务', 'Per image task'],
  ['searches', '单次搜索', 'Per search'], ['extracts', '单次来源读取', 'Per source read'],
];

export const ConversationSettings = ({ locale, libraryId, readOnly = false, embedded = false }: Props) => {
  const [settings, setSettings] = useState(initialSettings);
  const [secret, setSecret] = useState('');
  const [providers, setProviders] = useState<ProviderConfigMap>({});
  const [status, setStatus] = useState<Status>('loading');
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  const saving = useRef(false);
  const currentScope = useRef(libraryId);
  currentScope.current = libraryId;
  useEffect(() => {
    const token = ++generation.current;
    let modelRequest = 0;
    let selectedProvider: AgentSettings['providerId'] | undefined;
    const isCurrent = () => generation.current === token && currentScope.current === libraryId;
    const refreshModels = async (refreshSelection = false) => {
      const request = ++modelRequest;
      let configs: ProviderConfigMap | null | undefined;
      let activeSettings: AgentSettings | null | undefined;
      try {
        const api = getDesktopApi();
        [configs, activeSettings] = await Promise.all([
          Promise.resolve(api.loadProviderConfigs?.()).catch(() => null),
          refreshSelection ? Promise.resolve(api.loadAgentSettings?.()).catch(() => null) : Promise.resolve(undefined),
        ]);
      } catch { configs = null; }
      if (isCurrent() && modelRequest === request) {
        setProviders(configs ?? {});
        if (activeSettings) {
          const providerId = activeSettings.providerId;
          selectedProvider = providerId;
          setSettings(current => current.providerId === providerId ? current : { ...current, providerId });
        }
      }
    };
    const refreshProvider = () => { void refreshModels(true); };
    window.addEventListener('focus', refreshProvider);
    window.addEventListener('designhub:provider-config-changed', refreshProvider);
    saving.current = false;
    setStatus('loading'); setSettings(initialSettings()); setSecret(''); setProviders({});
    void Promise.resolve().then(async () => {
      const api = getDesktopApi();
      if (!api.loadAgentSettings) throw new Error('SETTINGS_UNAVAILABLE');
      const [loaded] = await Promise.all([api.loadAgentSettings(), refreshModels()]);
      return loaded;
    }).then((loaded) => {
      if (generation.current !== token || currentScope.current !== libraryId) return;
      if (!loaded) throw new Error('SETTINGS_UNAVAILABLE');
      setSettings({ ...defaultAgentSettings, ...loaded, providerId: selectedProvider ?? loaded.providerId, enabled: true, contextMode: agentContextMode(loaded), context: { ...(loaded.context ?? defaultAgentContext) } });
      setStatus('ready');
    }).catch(() => { if (generation.current === token && currentScope.current === libraryId) setStatus('load-error'); });
    return () => { generation.current++; window.removeEventListener('focus', refreshProvider); window.removeEventListener('designhub:provider-config-changed', refreshProvider); };
  }, [libraryId, retry]);
  const disabled = readOnly || status === 'loading' || status === 'load-error' || status === 'saving';
  const mode = agentContextMode(settings);
  const profile = providers[settings.providerId]?.conversation;
  const modelId = profile?.models.conversation ?? '';
  const resolved = resolveAgentContext(settings, { modelId, metadata: profile?.modelLimits?.[modelId] });
  const displayedContext = mode === 'auto' ? resolved.context : settings.context ?? defaultAgentContext;
  const capacitySource = resolved.capacitySource === 'provider' ? t(locale, '服务商声明', 'Provider-declared limits')
    : resolved.capacitySource === 'catalog' ? t(locale, '官方模型资料表', 'Official model catalog')
    : t(locale, '容量未验证，当前使用保守预算。', 'Capacity unverified; using a conservative budget.');
  const setExecutionLimit = (field: 'maxDurationSeconds' | 'maxCostMicros' | AgentPricedOperation, value: number) => {
    const executionLimits = { ...settings.executionLimits };
    const limit = Number.isFinite(value) ? (field === 'maxDurationSeconds' ? value : Math.round(value * 1_000_000)) : undefined;
    if (field === 'maxDurationSeconds' || field === 'maxCostMicros') {
      if (limit === undefined) delete executionLimits[field];
      else executionLimits[field] = limit;
    } else {
      const rates = { ...executionLimits.ratesMicros };
      if (limit === undefined) delete rates[field];
      else rates[field] = limit;
      if (Object.keys(rates).length) executionLimits.ratesMicros = rates;
      else delete executionLimits.ratesMicros;
    }
    const next = { ...settings };
    if (Object.keys(executionLimits).length) next.executionLimits = executionLimits;
    else delete next.executionLimits;
    setSettings(next); setStatus('ready');
  };
  const dollarInput = (micros: number | undefined) => micros === undefined ? '' : micros / 1_000_000;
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
      <Field label={t(locale, '上下文额度', 'Context sizing')}>
        <Select ariaLabel={t(locale, '上下文额度', 'Context sizing')} disabled={disabled} value={mode} onChange={value => {
          const contextMode = value === 'manual' ? 'manual' : 'auto';
          const customized = agentContextMode({ ...settings, contextMode: undefined }) === 'manual';
          setSettings({ ...settings, contextMode, ...(contextMode === 'manual' && !customized ? { context: { ...resolved.context } } : {}) }); setStatus('ready');
        }} options={[{ value: 'auto', label: t(locale, '自动识别模型', 'Automatic model detection') }, { value: 'manual', label: t(locale, '手动设置（高级）', 'Manual limits (advanced)') }]} />
      </Field>
      {status !== 'loading' && <div className="settings-field-help" aria-live="polite">
        <p><strong>{resolved.displayName || t(locale, '尚未选择规划模型', 'No planning model selected')}</strong>{modelId && ` · API: ${modelId}`}</p>
        <p>{mode === 'manual' && t(locale, '手动预算 · 参考来源：', 'Manual budget · Reference: ')}{capacitySource}{resolved.reviewedAt && ` · ${resolved.reviewedAt.slice(0, 10)}`}{resolved.match === 'fuzzy' && t(locale, ' · 近似名称匹配', ' · Approximate name match')}</p>
        {resolved.match === 'ambiguous' && <p>{t(locale, '名称存在多个可能结果，暂不自动套用容量：', 'Multiple possible model identities; no catalog limit was assumed: ')}{resolved.candidates?.join(' / ')}</p>}
        {mode === 'manual' && <p>{t(locale, '有效输入上限：', 'Effective input limit: ')}{resolved.context.maxInputTokens.toLocaleString()} · {t(locale, '预留输出：', 'Reserved output: ')}{resolved.context.reservedOutputTokens.toLocaleString()}</p>}
      </div>}
      <div className="provider-model-grid">{contextFields.map(([field, zh, en]) => <Field key={field} label={t(locale, zh, en)}>
        <input aria-label={t(locale, zh, en)} type="number" min={256} max={2000000} step={1} required disabled={disabled || mode === 'auto'} value={Number.isNaN(displayedContext[field]) ? '' : displayedContext[field]} onChange={(event) => { setSettings({ ...settings, context: { ...(settings.context ?? defaultAgentContext), [field]: event.target.valueAsNumber } }); setStatus('ready'); }} />
      </Field>)}</div>
      <details className="settings-field-help"><summary>{t(locale, '查看内置模型资料', 'View built-in model catalog')}</summary>
        <div style={{ maxHeight: 260, overflow: 'auto' }}><table><thead><tr><th>{t(locale, '模型', 'Model')}</th><th>{t(locale, '上下文窗口', 'Context window')}</th><th>{t(locale, '最大输出', 'Maximum output')}</th></tr></thead><tbody>{publicModelContexts.map(model => <tr key={model.id} title={model.sourceUrl}><td>{model.name}</td><td>{model.contextWindow?.toLocaleString() ?? t(locale, '未核验', 'Unverified')}</td><td>{model.maxOutputTokens?.toLocaleString() ?? '—'}</td></tr>)}</tbody></table></div>
        <p>{t(locale, '资料表包含历史型号，用于识别和推荐预算，不代表服务商当前可用；服务商声明的限制优先。', 'The catalog includes historical models and does not guarantee current availability; provider-declared limits take precedence.')}</p>
      </details>
      <details className="settings-field-help">
        <summary>{t(locale, '每轮执行上限', 'Per-request limits')}</summary>
        <Field label={t(locale, '最长时间（秒）', 'Time limit (seconds)')}>
          <input aria-label={t(locale, '最长时间（秒）', 'Time limit (seconds)')} type="number" min={1} max={86400} step={1} disabled={disabled}
            value={settings.executionLimits?.maxDurationSeconds ?? ''} onChange={event => setExecutionLimit('maxDurationSeconds', event.target.valueAsNumber)} />
        </Field>
        <Field label={t(locale, '费用上限（美元）', 'Cost cap (USD)')}>
          <input aria-label={t(locale, '费用上限（美元）', 'Cost cap (USD)')} type="number" min={0} max={1_000_000} step={0.000001} disabled={disabled}
            value={dollarInput(settings.executionLimits?.maxCostMicros)} onChange={event => setExecutionLimit('maxCostMicros', event.target.valueAsNumber)} />
        </Field>
        <p>{t(locale, '时间从发送本轮请求起算。启用费用上限时，请按服务商价目填写每项调用的最高费用。没有费率的调用会暂停，预留金额与账单可能不同。',
          'Time is measured from the start of the request. When using a cost cap, enter upper bounds from your provider prices. Calls without a rate pause, and reservations may differ from the final bill.')}</p>
        <div className="provider-model-grid">{costFields.map(([key, zh, en]) => <Field key={key} label={t(locale, `${zh}费用上限（美元）`, `${en} ceiling (USD)`)}>
          <input aria-label={t(locale, `${zh}费用上限（美元）`, `${en} ceiling (USD)`)} type="number" min={0} max={1_000_000} step={0.000001} disabled={disabled}
            value={dollarInput(settings.executionLimits?.ratesMicros?.[key])} onChange={event => setExecutionLimit(key, event.target.valueAsNumber)} />
        </Field>)}</div>
      </details>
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
        {status === 'loading' || status === 'saving' ? <LoadingIndicator>
          {status === 'loading' ? t(locale, '正在读取设置…', 'Loading settings…') : t(locale, '正在保存…', 'Saving…')}
        </LoadingIndicator> : <span role="status">{status === 'saved' ? t(locale, '已保存', 'Saved') : ''}</span>}
      </div>
    </form>
  </section>;
};
