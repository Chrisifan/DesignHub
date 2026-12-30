// Settings layout and model setup adapted from OneLoop. See THIRD_PARTY_NOTICES.md.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Button, IconButton, Modal, Select, t } from '../../app/studio/ui';
import { LoadingIndicator, OverlayPresence, PopoverPresence } from '../../app/studio/overlay';
import { providerCredentialAccount, type ProviderConfig, type ProviderModelConfig, type ImageTransport, type ProviderProfile, type ProviderConnectionId } from './config';
import type { ProviderSettingsProps } from './ProviderSettings';
import './provider-model-manager.css';
import { configurationModels, modelPurposes, modelPurposeProfile, updateModelPurpose, type ModelPurpose } from './model-configuration';
import { providerSearchFeedback } from './search-feedback';

type Mode = 'catalog' | 'custom';
type Editor = { id: ProviderConnectionId; existing: boolean; mode: Mode; profile: ProviderProfile; purpose: ModelPurpose };
type ConnectionDraft = { providerId: ProviderConnectionId; name: string; baseUrl: string; apiKey: string; models: string[]; defaultModel: string; visionModel: string; imageTransport: ImageTransport; query: string };
const defaults: Record<ProviderConnectionId, string> = {
  openai: 'https://api.openai.com/v1', anthropic: 'https://api.anthropic.com/v1', gemini: 'https://generativelanguage.googleapis.com/v1beta', 'openai-compatible': '',
};
export const ProviderModelManager = (props: ProviderSettingsProps) => {
  const { locale, connections, configs = {}, defaultProviderId, onCheckCredential, onSetDefaultProvider, onRemoveProvider } = props;
  const [keys, setKeys] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState('');
  const [editor, setEditor] = useState<Editor>();
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; profile: ProviderProfile; purpose: ModelPurpose }>();
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const checkRef = useRef(onCheckCredential);
  checkRef.current = onCheckCredential;
  const ids = connections.map(({ id }) => id).join('|');
  useEffect(() => {
    let active = true;
    setLoading(true);
    void Promise.all(ids.split('|').filter(Boolean).flatMap((id) => (['conversation', 'image'] as const).map(async (profile) => { const account = providerCredentialAccount(id, profile); return [account, await checkRef.current?.(account) ?? false] as const; }))).then((entries) => {
      if (active) { setKeys(Object.fromEntries(entries)); setLoading(false); }
    }).catch(() => { if (active) { setFailure(t(locale, '无法读取系统密钥存储。', 'Could not read secure credential storage.')); setLoading(false); } });
    return () => { active = false; };
  }, [ids, revision, locale]);
  const configured = connections.flatMap((connection) => modelPurposes.flatMap((purpose) => {
    const config = configs[connection.id as ProviderConnectionId];
    const profile = modelPurposeProfile(purpose.id);
    // Credentials and endpoints can remain after migration or removal without an assigned model.
    const assigned = purpose.id === 'image-generation'
      ? config?.image.models['image-generation'] || config?.image.models['image-editing']
      : config?.conversation.models[purpose.id];
    return assigned ? [{ connection, profile, purpose, config }] : [];
  }));
  const changed = () => { setRevision((value) => value + 1); setFailure(''); };
  const action = async (operation: () => Promise<boolean> | undefined) => {
    if (busy) return;
    setBusy(true); setFailure('');
    try { if (!await operation()) throw new Error(); changed(); }
    catch { setFailure(t(locale, '操作未完成，请重试。', 'The change could not be saved. Try again.')); }
    finally { setBusy(false); }
  };
  const renderEditor = () => editor && <ModelEditor key={`${editor.existing}-${editor.id}-${editor.purpose}`} {...props} selection={editor} savedKeys={keys} onClose={() => setEditor(undefined)} onSaved={() => { setEditor(undefined); changed(); }} />;
  return <div className="model-settings-page">
    <div className="model-provider-list" aria-label={t(locale, '已配置的服务商', 'Configured providers')}>
      {failure && <p role="alert" className="model-test-error">{failure}</p>}
      {loading && <LoadingIndicator>{t(locale, '正在读取本机设置…', 'Reading local settings…')}</LoadingIndicator>}
      {configured.map(({ connection, profile, purpose, config }) => {
        const assignments: ProviderModelConfig = config?.[profile].models ?? {};
        const assignedModels = [...new Set(profile === 'image' ? [assignments['image-generation'], assignments['image-editing']] : [assignments[purpose.id]])].filter((id): id is string => Boolean(id));
        const hasKey = keys[providerCredentialAccount(connection.id, profile)];
        const roleLabel = t(locale, purpose.zh, purpose.en);
        const rowName = `${config?.displayName ?? connection.label} · ${roleLabel}`;
        return <div className="model-configuration" key={`${connection.id}-${purpose.id}`}><section className="model-provider-row" aria-label={rowName} data-purpose={purpose.id}>
          <div className="model-provider-main">
            <strong>{roleLabel}</strong>
            <span className={`connection-dot${hasKey ? ' connected' : ''}`} role="img" aria-label={hasKey ? t(locale, '密钥已保存', 'Key saved') : t(locale, '缺少密钥', 'Missing key')} />
            <span className="model-provider-name" title={config?.displayName ?? connection.label}>{config?.displayName ?? connection.label}</span>
          </div>
          <div className="model-assignment-summary">{assignedModels.length > 0 && <span><small>{t(locale, '当前模型', 'Selected model')}</small><code title={assignedModels.join(' / ')}>{assignedModels.join(' / ')}</code></span>}</div>
          <div className="model-provider-actions">
            {purpose.id === 'conversation' && connection.id === defaultProviderId && config?.conversation.models.conversation ? <span className="model-provider-default" aria-label={t(locale, '默认服务商', 'Default provider')} role="img">★</span> : purpose.id === 'conversation' && config?.conversation.models.conversation ? <IconButton name="star" label={t(locale, '设为默认服务商', 'Make default provider')} disabled={!!editor || busy || !hasKey || !config?.conversation.models.conversation || !onSetDefaultProvider} onClick={() => void action(() => onSetDefaultProvider?.(connection.id))} /> : null}
            <Button variant="secondary" disabled={!!editor || busy} onClick={() => setEditor({ id: connection.id as ProviderConnectionId, existing: true, profile, purpose: purpose.id, mode: connection.id === 'openai-compatible' || config?.displayName && config.displayName !== connection.label || config?.conversation.baseUrl !== defaults[connection.id as ProviderConnectionId] ? 'custom' : 'catalog' })}>{t(locale, '编辑', 'Edit')}</Button>
            <IconButton name="trash-2" label={t(locale, `移除 ${rowName}`, `Remove ${rowName}`)} disabled={!!editor || busy || !onRemoveProvider} onClick={() => setDeleteTarget({ id: connection.id, profile, purpose: purpose.id })} />
          </div>
        </section>
        {editor?.existing && editor.id === connection.id && editor.purpose === purpose.id && renderEditor()}
        </div>;
      })}
      <Button aria-label={t(locale, '添加模型配置', 'Add model configuration')} className="model-add-provider" disabled={loading || !!editor || busy} onClick={() => setEditor({ id: 'openai', existing: false, profile: 'conversation', purpose: 'conversation', mode: 'catalog' })}>＋ {t(locale, '添加模型配置', 'Add model configuration')}</Button>
    </div>
    {editor && !editor.existing && renderEditor()}
    <OverlayPresence>{deleteTarget && <Modal size="compact" title={t(locale, '移除模型配置？', 'Remove model configuration?')} locale={locale} onClose={() => { if (!busy) setDeleteTarget(undefined); }} footer={<div className="dialog-actions"><Button variant="ghost" disabled={busy} onClick={() => setDeleteTarget(undefined)}>{t(locale, '取消', 'Cancel')}</Button><Button busy={busy} disabled={busy} onClick={() => void action(async () => { const removed = await onRemoveProvider?.(deleteTarget.id, deleteTarget.profile, deleteTarget.purpose); if (removed) setDeleteTarget(undefined); return removed ?? false; })}>{t(locale, '移除', 'Remove')}</Button></div>}>
      <p>{t(locale, '移除此用途的模型配置和密钥，其他用途的配置会保留。', 'Remove this model profile and key. Other model profiles are kept.')}</p>
    </Modal>}</OverlayPresence>
  </div>;
};

type EditorProps = ProviderSettingsProps & { selection: Editor; savedKeys: Record<string, boolean>; onClose: () => void; onSaved: () => void };
const ModelEditor = ({ selection, savedKeys, onClose, onSaved, ...props }: EditorProps) => {
  const { locale, configs = {}, connections, onDiscoverModels, onSaveProviderConfig, onStoreCredential } = props;
  const [providerId, setProviderId] = useState(selection.id);
  const [mode, setMode] = useState(selection.mode);
  const [profile, setProfile] = useState(selection.profile);
  const [purpose, setPurpose] = useState<ModelPurpose>(selection.purpose);
  const primaryRole = purpose;
  const secondaryRole = 'image-editing';
  const [imageTransport, setImageTransport] = useState<ImageTransport>(configs[selection.id]?.image.imageTransport ?? 'images');
  const account = providerCredentialAccount(providerId, profile);
  const [storedKeyId, setStoredKeyId] = useState<string>();
  const hasKey = (savedKeys[account] ?? false) || storedKeyId === account;
  const existingConfig = configs[providerId];
  const duplicate = !selection.existing && storedKeyId !== account && Boolean(profile === 'image' ? Object.keys(existingConfig?.image.models ?? {}).length : existingConfig?.conversation.models[purpose as 'conversation' | 'vision-analysis']);
  const initial = configs[selection.id];
  const label = connections.find(({ id }) => id === providerId)?.label ?? providerId;
  const [name, setName] = useState(initial?.displayName ?? (selection.existing ? label : 'OpenAI'));
  const [baseUrl, setBaseUrl] = useState(initial?.[selection.profile].baseUrl ?? defaults[selection.id]);
  const [apiKey, setApiKey] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [models, setModels] = useState(() => configurationModels(initial, selection.profile));
  const [defaultModel, setDefaultModel] = useState((selection.profile === 'image' ? initial?.image.models['image-generation'] : initial?.conversation.models[selection.purpose as 'conversation' | 'vision-analysis']) ?? '');
  const [visionModel, setVisionModel] = useState((selection.profile === 'image' ? initial?.image.models['image-editing'] : undefined) ?? '');
  const [discovered, setDiscovered] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [busy, setBusy] = useState<'fetch' | 'save' | 'probe' | 'test'>();
  const locked = busy === 'save' || busy === 'probe' || busy === 'test';
  const [failure, setFailure] = useState('');
  const [feedback, setFeedback] = useState('');
  const [preview, setPreview] = useState<string>();
  const [previewOpen, setPreviewOpen] = useState(false);
  const request = useRef(0);
  const saving = useRef(false);
  const editorRoot = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { const target = selection.existing ? editorRoot.current?.parentElement : editorRoot.current; target?.scrollIntoView?.({ block: 'start' }); }, [selection.existing]);
  const anchor = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [menuPlacement, setMenuPlacement] = useState({ above: false, maxHeight: 200 });
  const formId = useId();
  const drafts = useRef<Record<string, ConnectionDraft>>({});
  const showModes = !selection.existing && profile !== 'image';
  useEffect(() => { request.current++; setPreview(undefined); setPreviewOpen(false); setDiscovered([]); setMenuOpen(false); setFeedback(''); setBusy((current) => current === 'fetch' ? undefined : current); }, [baseUrl, providerId, apiKey, profile, mode]);
  useEffect(() => () => { request.current++; }, []);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: PointerEvent) => { if (!anchor.current?.contains(event.target as Node)) setMenuOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menuOpen]);
  const visible = discovered.filter((id) => id.toLowerCase().includes(query.trim().toLowerCase()));
  useLayoutEffect(() => {
    if (!menuOpen) return;
    const scroller = anchor.current?.closest('.settings-hub-body');
    const place = () => {
      const bounds = anchor.current?.getBoundingClientRect();
      if (!bounds) return;
      const container = scroller?.getBoundingClientRect();
      const below = Math.min(container?.bottom ?? innerHeight, innerHeight) - bounds.bottom - 9;
      const above = bounds.top - Math.max(container?.top ?? 0, 0) - 9;
      const upwards = below < 160 && above > below;
      setMenuPlacement({ above: upwards, maxHeight: Math.max(60, Math.min(200, upwards ? above : below)) });
    };
    place(); window.addEventListener('resize', place); scroller?.addEventListener('scroll', place);
    return () => { window.removeEventListener('resize', place); scroller?.removeEventListener('scroll', place); };
  }, [menuOpen, visible.length]);
  useEffect(() => {
    const option = menu.current?.children[activeIndex] as HTMLElement | undefined;
    const list = menu.current;
    if (!menuOpen || !list || !option) return;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
  }, [activeIndex, menuOpen]);
  const add = (value: string) => {
    const id = value.trim();
    if (!id || id.length > 128 || /[\u0000-\u001F]/u.test(id)) return;
    if (models.includes(id)) { setFeedback(t(locale, `${id} 已添加。`, `${id} is already added.`)); return; }
    setModels((current) => [...current, id]); setDefaultModel((current) => current || id); if (profile === 'image' && !selection.existing) setVisionModel((current) => current || id); setQuery(''); setMenuOpen(false); setActiveIndex(-1);
    setFeedback(t(locale, `已添加 ${id}`, `Added ${id}`)); inputRef.current?.focus({ preventScroll: true });
  };
  const changeProvider = (id: ProviderConnectionId, nextPurpose = purpose) => {
    const nextProfile = modelPurposeProfile(nextPurpose);
    const saved = configs[id];
    setProviderId(id); setName(saved?.displayName ?? connections.find((item) => item.id === id)?.label ?? id);
    setBaseUrl(saved?.[nextProfile].baseUrl || defaults[id]); setApiKey('');
    setModels(configurationModels(saved, nextProfile));
    setDefaultModel(nextProfile === 'image' ? saved?.image.models['image-generation'] ?? '' : saved?.conversation.models[nextPurpose as 'conversation' | 'vision-analysis'] ?? '');
    setVisionModel(nextProfile === 'image' ? saved?.image.models['image-editing'] ?? '' : ''); setFailure('');
  };
  const chooseMode = (next: Mode) => {
    if (locked || next === mode) return;
    drafts.current[`${purpose}:${mode}`] = { providerId, name, baseUrl, apiKey, models: [...models], defaultModel, visionModel, imageTransport, query };
    request.current++;
    setMode(next);
    const draft = drafts.current[`${purpose}:${next}`];
    if (draft) {
      setProviderId(draft.providerId); setName(draft.name); setBaseUrl(draft.baseUrl); setApiKey(draft.apiKey);
      setModels(draft.models); setDefaultModel(draft.defaultModel); setVisionModel(draft.visionModel); setImageTransport(draft.imageTransport); setQuery(draft.query);
    } else {
      changeProvider(next === 'custom' || profile === 'image' ? 'openai-compatible' : 'openai');
      setQuery('');
      if (next === 'custom' && !configs['openai-compatible']?.[profile].baseUrl) { setName(''); setBaseUrl(''); }
    }
  };
  const changePurpose = (next: ModelPurpose) => {
    const nextProfile = modelPurposeProfile(next);
    if (nextProfile !== profile) {
      setProfile(nextProfile); setMode(nextProfile === 'image' ? 'custom' : 'catalog');
      changeProvider(nextProfile === 'image' ? 'openai-compatible' : 'openai', next);
    }
    else { setDefaultModel(existingConfig?.conversation.models[next as 'conversation' | 'vision-analysis'] ?? ''); setVisionModel(''); }
    setPurpose(next);
  };
  const fetchModels = async () => {
    if (!onDiscoverModels) return;
    const sequence = ++request.current;
    setBusy('fetch'); setFailure(''); setDiscovered([]); setMenuOpen(false);
    try {
      const loaded = await onDiscoverModels(providerId, { baseUrl, ...(profile === 'image' ? { profile } : {}), ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) });
      if (sequence !== request.current) return;
      if (!loaded) throw new Error();
      const clean = [...new Set(loaded.filter((id) => id.trim() && id.length <= 128))];
      setDiscovered(clean); setMenuOpen(true); setActiveIndex(-1);
      if (!clean.length) setFailure(t(locale, '服务没有返回模型。可以手动添加模型。', 'The provider returned no models. You can add a model manually.'));
    } catch (error) {
      if (sequence !== request.current) return;
      const status = error instanceof Error ? error.message.match(/HTTP_(\d{3})/u)?.[1] : undefined;
      setFailure(status ? t(locale, `获取模型失败（HTTP ${status}），请检查地址和密钥。`, `Could not fetch models (HTTP ${status}). Check the endpoint and key.`) : t(locale, '无法获取模型，请检查地址、密钥和网络，或手动添加模型。', 'Could not fetch models. Check the endpoint, key and network, or add a model manually.'));
    } finally { if (sequence === request.current) setBusy(undefined); }
  };
  const save = async () => {
    if (saving.current) return;
    if (duplicate) return;
    const previous = configs[providerId];
    let config: ProviderConfig;
    try {
      config = updateModelPurpose(previous, purpose, { baseUrl, catalog: models, assignments: { ...(defaultModel ? { [primaryRole]: defaultModel } : {}), ...(visionModel ? { [secondaryRole]: visionModel } : {}) }, imageTransport, keyChanged: !!apiKey.trim() });
      config = { ...config, displayName: name.trim() };
      if (!name.trim() || !baseUrl.trim() || !models.length || !defaultModel && !visionModel || !hasKey && !apiKey.trim()) throw new Error();
    } catch { setFailure(t(locale, '请补全地址、密钥，并为至少一个模型选择用途。', 'Enter an endpoint and key, and assign at least one model purpose.')); return; }
    saving.current = true; request.current++; setBusy('save'); setFailure(''); setMenuOpen(false);
    try {
      if (!await onSaveProviderConfig?.(providerId, config)) throw new Error('CONFIG_SAVE_FAILED');
      if (apiKey.trim()) {
        try {
          if (!await onStoreCredential(account, apiKey.trim())) throw new Error('KEY_SAVE_FAILED');
          setStoredKeyId(account);
        } catch (error) {
          if (!await onSaveProviderConfig?.(providerId, previous ?? { conversation: { baseUrl: '', models: {} }, image: { baseUrl: '', imageTransport: 'images', models: {} } })) throw new Error('ROLLBACK_FAILED');
          throw error;
        }
      }
      setApiKey('');
      if (purpose === 'conversation' && defaultModel && (!configs[props.defaultProviderId as ProviderConnectionId]?.conversation.models.conversation || !savedKeys[providerCredentialAccount(props.defaultProviderId ?? '', 'conversation')]) && props.onSetDefaultProvider) {
        if (!await props.onSetDefaultProvider(providerId)) throw new Error('DEFAULT_SAVE_FAILED');
      }
      window.dispatchEvent(new Event('designhub:provider-config-changed'));
      onSaved();
    } catch (error) { setFailure(error instanceof Error && error.message === 'ROLLBACK_FAILED'
      ? t(locale, '密钥保存失败，恢复原配置也未完成。请检查系统密钥存储后重新保存。', 'The key could not be saved and the previous settings could not be restored. Check secure storage and save again.')
      : error instanceof Error && error.message === 'DEFAULT_SAVE_FAILED'
        ? t(locale, '模型已保存，但设为默认服务失败。请重试保存。', 'The model was saved, but could not be selected as default. Retry saving.')
        : t(locale, '保存未完成，请重试。当前填写的内容已保留。', 'Could not save. Your draft is preserved; try again.')); }
    finally { saving.current = false; setBusy(undefined); }
  };
  const testConnection = async () => {
    if (busy) return;
    setBusy('test'); setFailure(''); setFeedback(''); setPreview(undefined); setPreviewOpen(false);
    try {
      if (profile === 'image') {
        const result = await props.onTestImageGeneration?.(providerId, { model: defaultModel, prompt: 'A small blue circle on a white background.' });
        if (!result?.image) throw new Error();
        setPreview(result.image.base64 ? result.image.base64.startsWith('data:') ? result.image.base64 : `data:${result.image.mimeType ?? 'image/png'};base64,${result.image.base64}` : result.image.url);
        setFeedback(t(locale, '生图成功', 'Image test passed'));
      } else {
        const result = await props.onTestConversation?.(providerId, { model: defaultModel });
        if (!result) throw new Error();
        setFeedback(t(locale, '连接成功', 'Connection succeeded'));
      }
    } catch { setFailure(t(locale, '连接测试失败，请检查服务地址、密钥和模型。', 'Connection test failed. Check the endpoint, key and model.')); }
    finally { setBusy(undefined); }
  };
  const probeSearch = async () => {
    if (!props.onTestNativeSearch || !existingConfig || busy) return;
    setBusy('probe'); setFailure(''); setFeedback('');
    try {
      const result = await props.onTestNativeSearch(providerId);
      if (!result || !await onSaveProviderConfig?.(providerId, { ...existingConfig, nativeSearch: { model: defaultModel, status: result.status, testedAt: new Date().toISOString(), ...(result.reason ? { reason: result.reason } : {}) } })) throw new Error();
      setFeedback(providerSearchFeedback(locale, result));
    } catch { setFailure(t(locale, '原生搜索测试失败，请检查服务配置后重试。', 'Native search test failed. Check the saved provider settings and retry.')); }
    finally { setBusy(undefined); }
  };
  const canTest = selection.existing && Boolean(profile === 'image' ? props.onTestImageGeneration : props.onTestConversation);
  const canProbe = selection.existing && purpose === 'conversation' && providerId !== 'openai-compatible' && Boolean(props.onTestNativeSearch);
  const savedModel = profile === 'image' ? existingConfig?.image.models['image-generation'] : existingConfig?.conversation.models[purpose as 'conversation' | 'vision-analysis'];
  const testDisabled = busy !== undefined || !!apiKey.trim() || baseUrl.trim() !== existingConfig?.[profile].baseUrl || defaultModel !== savedModel || !hasKey || !defaultModel;
  const savedSearchStatus = canProbe && existingConfig?.nativeSearch?.model === defaultModel ? existingConfig.nativeSearch.status : undefined;
  const actionError = failure || (duplicate ? t(locale, '此用途已有配置，请编辑已有模型。', 'This purpose is already configured. Edit the existing model.') : '');
  const actionStatus = actionError || (busy === 'test' || busy === 'probe' ? t(locale, '正在测试…', 'Testing…') : feedback || (savedSearchStatus ? providerSearchFeedback(locale, { status: savedSearchStatus, reason: existingConfig?.nativeSearch?.reason }) : ''));
  return <section ref={editorRoot} className="model-editor" aria-label={t(locale, selection.existing ? '编辑模型配置' : '添加模型配置', selection.existing ? 'Edit model configuration' : 'Add model configuration')}>
    <div className="model-editor-fields">
      {!selection.existing && <label className="model-field"><span>{t(locale, '模型用途', 'Model purpose')}</span><Select ariaLabel={t(locale, '模型用途', 'Model purpose')} value={purpose} disabled={locked || selection.existing} onChange={value => changePurpose(value as ModelPurpose)} options={modelPurposes.map(({ id, zh, en }) => ({ value: id, label: t(locale, zh, en) }))} /></label>}
      {showModes && <div className="model-mode-switch" role="tablist" aria-label={t(locale, '添加方式', 'Add method')} onKeyDown={(event) => {
        if (locked || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 'catalog' : event.key === 'End' ? 'custom' : mode === 'catalog' ? 'custom' : 'catalog';
        chooseMode(next);
        event.currentTarget.querySelector<HTMLButtonElement>(`[data-mode="${next}"]`)?.focus();
      }}>
        <Button id={`${formId}-catalog`} data-mode="catalog" role="tab" aria-selected={mode === 'catalog'} aria-controls={`${formId}-connection`} tabIndex={mode === 'catalog' ? 0 : -1} variant="ghost" disabled={locked} onClick={() => chooseMode('catalog')}>{t(locale, '服务商预设', 'Provider presets')}</Button>
        <Button id={`${formId}-custom`} data-mode="custom" role="tab" aria-selected={mode === 'custom'} aria-controls={`${formId}-connection`} tabIndex={mode === 'custom' ? 0 : -1} variant="ghost" disabled={locked} onClick={() => chooseMode('custom')}>{t(locale, '自定义接口', 'Custom API')}</Button>
      </div>}
      <div className="model-connection-panel" id={`${formId}-connection`} role={showModes ? 'tabpanel' : undefined} aria-labelledby={showModes ? `${formId}-${mode}` : undefined} tabIndex={showModes ? 0 : undefined}>
      {showModes && <p className="model-connection-hint">{mode === 'catalog'
        ? t(locale, '选择服务商预设，填写对应密钥，再选择模型。', 'Choose a provider preset, enter its key, and select a model.')
        : t(locale, '填写自己的 API 地址和协议。显示名称用于区分服务，实际调用的模型由下方模型 ID 决定。', 'Enter your API address and protocol. The display name identifies the service; the model ID below selects the actual model.')}</p>}
      {mode === 'catalog' && profile !== 'image' && !selection.existing && <label className="model-field"><span>{t(locale, '服务商', 'Provider')}</span><Select ariaLabel={t(locale, '服务商', 'Provider')} value={providerId} disabled={locked} onChange={(value) => { if (value !== providerId) changeProvider(value as ProviderConnectionId); }} options={connections.filter(({ id }) => id !== 'openai-compatible').map(({ id, label }) => ({ value: id, label }))} /></label>}
      {mode === 'custom' && <>
        <label className="model-field"><span>{t(locale, '显示名称', 'Display name')}<small id={`${formId}-name-help`} className="model-name-help">{t(locale, '显示在模型列表中', 'Shown in the model list')}</small></span><input aria-label={t(locale, '显示名称', 'Display name')} aria-describedby={`${formId}-name-help`} placeholder={t(locale, '例如：我的中转服务', 'For example: My relay service')} value={name} maxLength={100} autoComplete="off" disabled={locked} onChange={(event) => setName(event.target.value)} /></label>
        <label className="model-field"><span>{t(locale, 'API 地址', 'API address')}</span><input aria-label={t(locale, 'API 地址', 'API address')} value={baseUrl} type="url" placeholder="https://api.example.com/v1" spellCheck={false} autoComplete="url" disabled={locked} onChange={(event) => setBaseUrl(event.target.value)} /></label>
        {profile !== 'image' && <label className="model-field"><span>{t(locale, 'API 协议', 'API protocol')}</span><Select ariaLabel={t(locale, 'API 协议', 'API protocol')} value={providerId} disabled={selection.existing || locked} onChange={(value) => { setProviderId(value as ProviderConnectionId); setApiKey(''); }} options={[{ value: 'openai-compatible', label: 'OpenAI Chat Completions' }, { value: 'openai', label: 'OpenAI Responses' }, { value: 'anthropic', label: 'Anthropic Messages' }, { value: 'gemini', label: 'Google Generative AI' }]} /></label>}
      </>}
      <label className="model-field"><span>{t(locale, 'API 密钥', 'API key')}</span><div className="model-key-field"><input aria-label={t(locale, 'API 密钥', 'API key')} type={revealed ? 'text' : 'password'} autoComplete="new-password" spellCheck={false} value={apiKey} disabled={locked} placeholder={hasKey ? t(locale, '留空继续使用已保存的密钥', 'Leave blank to keep the saved key') : t(locale, '输入 API 密钥', 'Enter your API key')} onChange={(event) => setApiKey(event.target.value)} /><IconButton name={revealed ? 'eye-off' : 'eye'} label={revealed ? t(locale, '隐藏密钥', 'Hide key') : t(locale, '显示密钥', 'Show key')} onClick={() => setRevealed((current) => !current)} /></div></label>
        {profile === 'image' && <label className="model-field"><span>{t(locale, '图片传输模式', 'Image transport')}</span><Select ariaLabel={t(locale, '图片传输模式', 'Image transport')} value={imageTransport} disabled={locked} onChange={value => setImageTransport(value as ImageTransport)} options={[{ value: 'images', label: t(locale, '图片 API', 'Images API') }, { value: 'responses', label: 'Responses API' }]} /></label>}
        {mode === 'catalog' && <label className="model-field"><span>{t(locale, 'API 地址', 'API address')}</span><input aria-label={t(locale, 'API 地址', 'API address')} value={baseUrl} type="url" spellCheck={false} disabled={locked} onChange={(event) => setBaseUrl(event.target.value)} /></label>}
        <div className="model-field"><span>{t(locale, '模型', 'Model')}</span><div className="model-combobox-row">
          <div className="model-combobox" ref={anchor}>
            <div className="model-combobox-anchor"><input ref={inputRef} aria-label={t(locale, '输入模型 ID', 'Enter a model ID')} role="combobox" aria-autocomplete="list" aria-expanded={menuOpen} aria-controls={`${formId}-models`} aria-activedescendant={menuOpen && activeIndex >= 0 ? `${formId}-option-${activeIndex}` : undefined} autoComplete="off" value={query} placeholder={t(locale, '输入模型 ID', 'Enter a model ID')} disabled={busy !== undefined} onFocus={() => { if (discovered.length) setMenuOpen(true); }} onChange={(event) => { setQuery(event.target.value); setMenuOpen(true); setActiveIndex(-1); }} onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape' && menuOpen) { event.preventDefault(); event.stopPropagation(); setMenuOpen(false); }
              if (event.key === 'Tab') setMenuOpen(false);
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault(); setMenuOpen(true);
                const direction = event.key === 'ArrowDown' ? 1 : -1;
                let next = activeIndex;
                for (let i = 0; i < visible.length; i++) { next = (next + direction + visible.length) % visible.length; if (!models.includes(visible[next]!)) { setActiveIndex(next); break; } }
              }
              if (event.key === 'Enter') { event.preventDefault(); add(menuOpen ? (activeIndex >= 0 ? visible[activeIndex] : visible.find((id) => !models.includes(id))) ?? query : query); }
            }} /><IconButton name="chevron-down" label={t(locale, '显示可用模型', 'Show available models')} disabled={busy !== undefined} onMouseDown={(event) => event.preventDefault()} onClick={() => { setMenuOpen((current) => !current); inputRef.current?.focus(); }} /></div>
            <PopoverPresence>{menuOpen && <div ref={menu} className="model-combobox-content" style={{ maxHeight: menuPlacement.maxHeight, ...(menuPlacement.above ? { top: 'auto', bottom: 'calc(100% + 5px)' } : {}) }} id={`${formId}-models`} role="listbox" aria-label={t(locale, '可用模型', 'Available models')} onMouseDown={(event) => event.preventDefault()}>
              {visible.map((id, index) => <button type="button" role="option" id={`${formId}-option-${index}`} aria-label={id} aria-selected={activeIndex === index} disabled={models.includes(id)} key={id} onClick={() => add(id)}><span>{id}</span>{models.includes(id) && <small>{t(locale, '已添加', 'Added')}</small>}</button>)}
              {!visible.length && <p>{t(locale, discovered.length ? '没有匹配模型。' : '获取模型后可在此选择，或输入模型 ID 按 Enter 添加。', discovered.length ? 'No matching models.' : 'Fetch models to choose here, or type a model ID and press Enter.')}</p>}
            </div>}</PopoverPresence>
          </div>
          <div className="model-combobox-actions"><Button variant="secondary" busy={busy === "fetch"} disabled={busy !== undefined || !baseUrl.trim() || !name.trim() || !hasKey && !apiKey.trim() || !onDiscoverModels} onClick={() => void fetchModels()}>{busy === 'fetch' ? t(locale, '正在获取…', 'Fetching…') : t(locale, '获取可用模型', 'Fetch available models')}</Button><IconButton name="plus" label={t(locale, '添加模型', 'Add model')} disabled={busy !== undefined || !query.trim() || models.includes(query.trim())} onClick={() => add(query)} /></div>
        </div><fieldset className="configured-model-list" aria-label={t(locale, '已添加的模型', 'Added models')}>
          {models.map((id) => <div className="configured-model-row" key={id}><label><input type="radio" name={`${formId}-default`} checked={defaultModel === id} disabled={locked} onChange={() => setDefaultModel(id)} /><code>{id}</code>{profile === 'image' && <span>{t(locale, '生图', 'Generate')}</span>}</label>{profile === 'image' && <label className="model-purpose-choice"><input type="checkbox" aria-label={t(locale, `${id} 用于${'图片编辑'}`, `Use ${id} for ${'image editing'}`)} checked={visionModel === id} disabled={locked} onChange={event => setVisionModel(event.target.checked ? id : '')} /><span>{t(locale, profile === 'image' ? '编辑' : '视觉', profile === 'image' ? 'Edit' : 'Vision')}</span></label>}<IconButton name="trash-2" label={t(locale, `移除 ${id}`, `Remove ${id}`)} disabled={locked} onClick={() => { setModels((current) => current.filter((item) => item !== id)); if (defaultModel === id) setDefaultModel(''); if (visionModel === id) setVisionModel(''); }} /></div>)}
          {!models.length && <p className="model-empty-state">{t(locale, '还没有模型。可以手动添加，或从服务读取。', 'No models yet. Add one manually or fetch from the provider.')}</p>}
        </fieldset></div>
      </div>
      <div className="model-editor-actions">
        <div className="model-editor-feedback">
          {preview && <Button className="model-result-preview" variant="ghost" aria-label={t(locale, '查看测试图片', 'View test image')} onClick={() => setPreviewOpen(true)}><img src={preview} alt="" /></Button>}
          <span className={`model-editor-result${actionError ? ' model-test-error' : ''}`} role={actionError ? 'alert' : 'status'}>{actionStatus}</span>
        </div>
        <div className="model-editor-controls">
          {canTest && <Button variant="secondary" disabled={testDisabled} title={testDisabled && !busy ? t(locale, '保存修改后可测试', 'Save changes before testing') : undefined} onClick={() => void testConnection()}>{busy === 'test' ? t(locale, '正在测试…', 'Testing…') : t(locale, profile === 'image' ? '测试生成' : '测试连接', profile === 'image' ? 'Test generation' : 'Test connection')}</Button>}
          {canProbe && <Button variant="secondary" disabled={testDisabled} title={t(locale, '使用已保存的模型发送固定搜索查询', 'Send a fixed search query with the saved model')} onClick={() => void probeSearch()}>{busy === 'probe' ? t(locale, '正在测试…', 'Testing…') : t(locale, '测试联网搜索', 'Test web search')}</Button>}
          <Button variant="ghost" disabled={locked} onClick={onClose}>{t(locale, '取消', 'Cancel')}</Button>
          <Button variant="primary" busy={busy === "save"} disabled={duplicate || busy !== undefined || !name.trim() || !baseUrl.trim() || (!models.includes(defaultModel) && !models.includes(visionModel)) || !hasKey && !apiKey.trim()} onClick={() => void save()}>{busy === 'save' ? t(locale, '正在保存…', 'Saving…') : t(locale, '保存', 'Save')}</Button>
        </div>
      </div>
      <OverlayPresence>{previewOpen && preview ? <Modal size="large" title={t(locale, '测试生成结果', 'Image test result')} locale={locale} onClose={() => setPreviewOpen(false)}><img className="model-test-preview" src={preview} alt={t(locale, '连接测试结果', 'Connection test result')} /></Modal> : null}</OverlayPresence>
    </div>
  </section>;
};
