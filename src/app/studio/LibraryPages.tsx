import {
  lazy,
  Suspense,
  useCallback,
  useMemo,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type ReactNode,
} from 'react';

import type { Locale } from '../i18n';
import type { PageProps, Theme, View } from './types';
import { DesignerLibrary } from './DesignerLibrary';
import { AppUpdateSettings } from './AppUpdateSettings';
import { ProviderImageSettings } from './ProviderImageSettings';
import { ExportSettings } from './ExportSettings';
import { ConversationSettings } from './ConversationSettings';
import { FeishuConnectionSettings } from '../../features/feishu/FeishuConnectionSettings';
import { Drawer } from './Drawer';
import { OverlayPresence } from './overlay';
import { PageToolbarSlot } from './PageToolbar';
import type { PersonaProfile } from './personas';
import {
  ArtworkPreview,
  Badge,
  Button,
  EmptyState,
  Field,
  Icon,
  IconButton,
  PageHeader,
  Select,
  t,
  type BadgeTone,
} from './ui';
import { getDesktopApi } from '../../platform/runtime';
import type { ManagedAsset } from '../../features/assets/import-assets';
import { ProviderSettings, type ProviderSettingsActions } from '../../features/providers/ProviderSettings';
import type { ProviderConnection } from '../../features/providers/connection';
import { removeModelPurpose } from '../../features/providers/model-configuration';
import { providerConnectionIds, providerCredentialAccount, providerProfiles, type ProviderConfigMap, type ProviderProfile } from '../../features/providers/config';
import { getProviderProfileStatus, mergeProviderConnectionStatus, type ProviderConnectionStatusMap } from '../../features/providers/status';
import type { DesignGenerationSlotId, TaskRecord } from '../../features/tasks/state';
import type { TrashedProject } from '../../features/workspace/project-store';
import { BACKUP_CHECK_INTERVAL_MS, runtimeBackupScheduler, type BackupSchedule } from '../../features/workspace/backup-schedule';
import type { WorkspaceSettings } from '../../features/workspace/settings';
import { defaultAgentSettings, type AgentSettings } from '../../platform/agent-contracts';
import type { BatchImageTool, ImageToolJob, ImageToolItem } from '../../features/image-tools/jobs';
import { TaskResultDrawer } from './TaskResultDrawer';
import { taskFailureMessage, taskLoadErrorMessage } from './task-errors';
import { SettingsRow } from './SettingsRow';
import './library.css';

const ImageToolsPage = lazy(async () => {
  const module = await import('../../features/image-tools/ImageToolsPage');
  return { default: module.ImageToolsPage };
});

type LibraryPagesProps = PageProps & {
  view: Exclude<View, 'projects'>;
  theme: Theme;
  onThemeChange: (value: Theme) => void;
  onLocaleChange: (value: Locale) => void;
  onUseForNew?: (personaId: string) => void;
  libraryId?: string;
  readOnly?: boolean;
  projectId?: string;
  operatorName?: string;
  onOperatorNameChange?: (name: string) => void;
  onAssetAction?: (input: { assetId: string; mode: 'place' | 'reference' | 'replace'; projectId?: string }) => void | Promise<void>;
  preview?: boolean;
  initialAssets?: AssetItem[];
  initialProfiles?: PersonaProfile[];
  active?: boolean;
  connectionsDialogOpen?: boolean;
  onConnectionsDialogClose?: () => void;
  designerCreateRequestId?: number;
  onDesignerProfilesChange?: (profiles: PersonaProfile[]) => void;
};

type Localized = { zh: string; en: string };
type AssetType = 'all' | 'image' | 'logo' | 'texture';
type AssetItem = {
  id: string;
  name: Localized;
  type: Exclude<AssetType, 'all'>;
  typeName: Localized;
  meta: Localized;
  source: Localized;
  usage: Localized;
  artwork: 'market' | 'objects' | 'type' | 'blank';
  managed?: boolean;
};
type StorageTab = 'trash' | 'backup';
type TaskCategory = 'all' | 'queued' | 'running' | 'completed' | 'failed';
type BackupPreferences = { destinationParentDirectory: string | null; schedule: BackupSchedule; lastRunAt: string | null; lastArtifactPath: string | null };

// The bridge identifies one application runtime. Keep preferences here even if
// the optional browser cache is full or unavailable, including across remounts.
const runtimeBackupPreferences = new WeakMap<ReturnType<typeof getDesktopApi>, Map<string, BackupPreferences>>();
const getRuntimeBackupPreferences = (): Map<string, BackupPreferences> => {
  const api = getDesktopApi();
  let preferences = runtimeBackupPreferences.get(api);
  if (!preferences) {
    preferences = new Map();
    runtimeBackupPreferences.set(api, preferences);
  }
  return preferences;
};
const backupPreferencesKey = (libraryId: string): string => `designhub.backup.${libraryId}`;
const readBackupPreferences = (libraryId: string): BackupPreferences => {
  const runtime = getRuntimeBackupPreferences();
  const current = runtime.get(libraryId);
  if (current) return current;
  const fallback: BackupPreferences = { destinationParentDirectory: null, schedule: 'manual', lastRunAt: null, lastArtifactPath: null };
  try {
    const value = JSON.parse(localStorage.getItem(backupPreferencesKey(libraryId)) ?? '') as Partial<BackupPreferences>;
    const preferences: BackupPreferences = {
      destinationParentDirectory: typeof value.destinationParentDirectory === 'string' ? value.destinationParentDirectory : null,
      schedule: value.schedule === 'daily' || value.schedule === 'weekly' ? value.schedule : 'manual',
      lastRunAt: typeof value.lastRunAt === 'string' ? value.lastRunAt : null,
      lastArtifactPath: typeof value.lastArtifactPath === 'string' ? value.lastArtifactPath : null,
    };
    runtime.set(libraryId, preferences);
    return preferences;
  } catch { return fallback; }
};
const writeBackupPreferences = (libraryId: string, preferences: BackupPreferences): void => {
  getRuntimeBackupPreferences().set(libraryId, { ...preferences });
  try { localStorage.setItem(backupPreferencesKey(libraryId), JSON.stringify(preferences)); } catch { /* in-memory fallback */ }
};

const toWorkspaceSettings = (preferences: BackupPreferences): WorkspaceSettings => ({
  formatVersion: 1,
  backup: { ...preferences },
});

const persistBackupPreferences = (libraryId: string, preferences: BackupPreferences): void => {
  writeBackupPreferences(libraryId, preferences);
  void (getDesktopApi().saveWorkspaceSettings?.(libraryId, toWorkspaceSettings(preferences)) ?? Promise.resolve()).catch(() => undefined);
};

const availableConnections: readonly ProviderConnection[] = [
  { id: 'openai-compatible', label: 'OpenAI 兼容接口', status: 'not-configured', capabilities: ['conversation', 'vision-analysis', 'image-generation', 'image-editing'] },
  { id: 'openai', label: 'OpenAI', status: 'not-configured', capabilities: ['conversation', 'vision-analysis'] },
  { id: 'anthropic', label: 'Anthropic', status: 'not-configured', capabilities: ['conversation', 'vision-analysis'] },
  { id: 'gemini', label: 'Google Gemini', status: 'not-configured', capabilities: ['conversation', 'vision-analysis'] },
];

const managedAssetToItem = (asset: ManagedAsset): AssetItem => {
  const dimensions = asset.decode?.width && asset.decode?.height ? ` · ${asset.decode.width} × ${asset.decode.height}` : '';
  return {
    id: asset.id,
    name: { zh: asset.name, en: asset.name },
    type: 'image',
    typeName: { zh: asset.externalReference ? '外部引用' : '图像', en: asset.externalReference ? 'External' : 'Image' },
    meta: { zh: `${asset.format}${dimensions}`, en: `${asset.format}${dimensions}` },
    source: asset.externalReference ? { zh: '外部链接 · 未受管', en: 'External URL · unmanaged' } : { zh: '本机导入 · 受管副本', en: 'Local import · managed copy' },
    usage: { zh: '当前项目', en: 'Current project' },
    artwork: 'blank',
    managed: !asset.externalReference,
  };
};

const localize = (locale: Locale, value: Localized): string =>
  t(locale, value.zh, value.en);

const DetailRow = ({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) => (
  <div className="detail-row">
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

const AssetVisual = ({ item, locale, previewUrl }: { item: AssetItem; locale: Locale; previewUrl?: string }) =>
  previewUrl ? <img className="asset-image-preview" src={previewUrl} alt={localize(locale, item.name)} /> : item.type === 'logo' ? (
    <div className="asset-logo">
      <span>{t(locale, '春', 'S')}</span>
      <i />
    </div>
  ) : (
    <ArtworkPreview kind={item.artwork} className="asset-artwork" />
  );

const AssetsPage = ({
  locale,
  query,
  type,
  layout,
  selectedId,
  onQueryChange,
  onTypeChange,
  onLayoutChange,
  onSelect,
  libraryId,
  projectId,
  readOnly,
  notify,
  onAssetAction,
  active,
  preview = false,
  initialAssets = [],
}: {
  locale: Locale;
  query: string;
  type: AssetType;
  layout: 'grid' | 'list';
  selectedId: string;
  onQueryChange: (value: string) => void;
  onTypeChange: (value: AssetType) => void;
  onLayoutChange: (value: 'grid' | 'list') => void;
  onSelect: (value: string) => void;
  libraryId?: string;
  projectId?: string;
  readOnly?: boolean;
  notify?: (message: string) => void;
  onAssetAction?: (input: { assetId: string; mode: 'place' | 'reference' | 'replace'; projectId?: string }) => void;
  active: boolean;
  preview?: boolean;
  initialAssets?: AssetItem[];
}) => {
  const [managedAssets, setManagedAssets] = useState<ManagedAsset[]>([]);
  const [assetsLoadFailed, setAssetsLoadFailed] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string>();
  const [importing, setImporting] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const inputId = 'asset-import-input';
  const readFile = async (file: File): Promise<ArrayBuffer> => {
    if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
    return new Response(file).arrayBuffer();
  };
  useEffect(() => {
    if (!libraryId || !projectId) { setManagedAssets([]); setAssetsLoadFailed(false); return undefined; }
    let cancelled = false;
    setManagedAssets([]);
    setAssetsLoadFailed(false);
    const request = getDesktopApi().listAssets?.({ libraryId, projectId });
    if (!request) { setAssetsLoadFailed(true); return () => { cancelled = true; }; }
    void request?.then((result) => {
      if (!cancelled && result) {
        const hiddenPurposes = new Set(['conversation-reference', 'project-cover']);
        setManagedAssets(result.filter((asset) => !hiddenPurposes.has(String(asset.metadata?.purpose ?? ''))));
      }
    }).catch(() => { if (!cancelled) { setAssetsLoadFailed(true); notify?.(t(locale, '素材读取失败', 'Could not load assets')); } });
    return () => { cancelled = true; };
  }, [locale, notify, projectId, libraryId]);
  const importFiles = async (files: FileList | File[] | null): Promise<void> => {
    if (!files || !libraryId || !projectId || readOnly) return;
    setImporting(true);
    try {
      const items = await Promise.all(Array.from(files).map(async (file) => ({ name: file.name, mimeType: file.type || undefined, data: await readFile(file) })));
      const results = await getDesktopApi().importAssets?.({ libraryId, projectId, items });
      if (results) {
        const imported = results.filter((result): result is Extract<typeof result, { status: 'success' }> => result.status === 'success').map((result) => result.asset);
        if (imported.length) setManagedAssets((current) => [...current, ...imported.filter((asset) => !current.some((entry) => entry.id === asset.id))]);
        const failed = results.filter((result) => result.status === 'error').length;
        notify?.(failed ? t(locale, `${imported.length} 项已导入，${failed} 项失败`, `${imported.length} imported, ${failed} failed`) : t(locale, `${imported.length} 项已导入`, `${imported.length} imported`));
      }
    } catch {
      notify?.(t(locale, '素材导入失败', 'Could not import assets'));
    } finally { setImporting(false); }
  };
  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    void importFiles(event.dataTransfer.files);
  };
  const handlePaste = (event: ClipboardEvent<HTMLDivElement>): void => {
    const files = Array.from(event.clipboardData.files);
    if (!files.length) return;
    event.preventDefault();
    void importFiles(files.map((file) => {
      if (file.name) return file;
      const extension = file.type === 'image/jpeg' ? 'jpg' : file.type.split('/')[1] || 'png';
      return new File([file], `clipboard.${extension}`, { type: file.type || 'image/png' });
    }));
  };
  const usingManagedAssets = Boolean(libraryId && projectId);
  const displayAssets = libraryId ? (usingManagedAssets ? managedAssets.map(managedAssetToItem) : []) : preview ? initialAssets : [];
  const filteredAssets = useMemo(
    () =>
      displayAssets.filter(
        (item) =>
          (type === 'all' || item.type === type) &&
          localize(locale, item.name)
            .toLocaleLowerCase()
            .includes(query.toLocaleLowerCase()),
      ),
    [displayAssets, locale, query, type],
  );
  const selected = displayAssets.find((item) => item.id === selectedId) ?? displayAssets[0];
  const assetTypes: readonly { value: AssetType; label: string }[] = [
    { value: 'all', label: t(locale, '全部', 'All') },
    { value: 'image', label: t(locale, '图像', 'Images') },
    { value: 'logo', label: t(locale, '标志', 'Logos') },
    { value: 'texture', label: t(locale, '纹理', 'Textures') },
  ];
  useEffect(() => {
    let cancelled = false;
    setPreviewUrl(undefined);
    if (!selected || !libraryId || !projectId || selected.managed === false) return () => { cancelled = true; };
    const request = getDesktopApi().readAsset?.({ libraryId, projectId, assetId: selected.id });
    void request?.then((bytes) => {
      if (!bytes || cancelled || typeof URL === 'undefined') return;
      const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: 'image/*' }));
      setPreviewUrl(url);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [projectId, selected?.id, selected?.managed, libraryId]);
  return (
    <section className="page-content library-page">
      <PageHeader
        title={t(locale, '素材库', 'Assets')}
        eyebrow={t(locale, '受管素材', 'Managed assets')}
        description={t(
          locale,
          libraryId ? (usingManagedAssets ? '浏览当前项目素材的来源、格式、用途与受管状态。' : '选择项目后可浏览其受管素材。') : preview ? '浏览示例素材的来源、格式、用途与受管状态。' : '导入素材后会显示在这里。',
          libraryId ? (usingManagedAssets ? 'Browse source, format, usage and managed state for this project.' : 'Select a project to browse its managed assets.') : preview ? 'Browse source, format, usage and managed state for example assets.' : 'Import assets to see them here.',
        )}
      />
      <PageToolbarSlot active={active}>
        <div className="toolbar-segmented" role="group" aria-label={t(locale, '类型', 'Type')}>
          {assetTypes.map((option) => (
            <button
              type="button"
              key={option.value}
              className={type === option.value ? 'is-active' : ''}
              aria-pressed={type === option.value}
              onClick={() => onTypeChange(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <label className="toolbar-search">
          <Icon name="search" size={16} />
          <span className="sr-only">
            {t(locale, '搜索素材', 'Search assets')}
          </span>
          <input
            type="search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder={t(locale, '搜索名称', 'Search by name')}
          />
        </label>
        <div
          className="view-toggle"
          role="group"
          aria-label={t(locale, '视图', 'View')}
        >
          <IconButton
            name="layout-grid"
            label={t(locale, '网格', 'Grid')}
            aria-pressed={layout === 'grid'}
            onClick={() => onLayoutChange('grid')}
          />
          <IconButton
            name="list"
            label={t(locale, '列表', 'List')}
            aria-pressed={layout === 'list'}
            onClick={() => onLayoutChange('list')}
          />
        </div>
        {usingManagedAssets && <>
          <input id={inputId} type="file" multiple hidden onChange={(event) => { void importFiles(event.target.files); event.currentTarget.value = ''; }} />
          <IconButton name="upload" label={importing ? t(locale, '导入中', 'Importing') : t(locale, '导入', 'Import')} disabled={readOnly || importing} onClick={() => document.getElementById(inputId)?.click()} />
        </>}
      </PageToolbarSlot>
      <p className="asset-result-count">
        {filteredAssets.length} {t(locale, '项', 'items')}
      </p>
      <div
        className="library-split"
        aria-label={t(locale, '素材导入区域', 'Asset import area')}
        onDragOver={(event) => event.preventDefault()}
        onDrop={handleDrop}
        onPaste={handlePaste}
        tabIndex={0}
      >
        <div className={`asset-collection asset-collection--${layout} ${!assetsLoadFailed && filteredAssets.length === 0 ? 'asset-collection--empty' : ''}`}>
      {assetsLoadFailed ? <div className="details-panel asset-details"><EmptyState icon="alert-triangle" title={t(locale, '素材读取失败', 'Could not load assets')} description={t(locale, '请检查工作区权限后重新进入此页面。', 'Check workspace permissions and reopen this page.')} /></div> : filteredAssets.length ? (
            filteredAssets.map((item) => (
              <button
                type="button"
                className={`asset-card ${selected.id === item.id ? 'is-selected' : ''}`}
                key={item.id}
                onClick={() => { onSelect(item.id); setDrawerOpen(true); }}
                aria-pressed={selected.id === item.id}
                aria-label={`${localize(locale, item.name)} · ${localize(locale, item.meta)}`}
              >
                <AssetVisual item={item} locale={locale} />
                <span className="asset-card-copy">
                  <strong>{localize(locale, item.name)}</strong>
                  <small>{localize(locale, item.meta)}</small>
                </span>
                <Badge>{localize(locale, item.typeName)}</Badge>
              </button>
            ))
          ) : displayAssets.length ? (
            <div className="page-empty-state">
              <EmptyState
                icon="search"
                title={t(locale, '没有匹配素材', 'No matching assets')}
                description={t(
                  locale,
                  '调整名称或类型筛选。',
                  'Change the name or type filter.',
                )}
              />
            </div>
          ) : (
            <div className="page-empty-state">
              <EmptyState
                icon="image"
                title={t(locale, '暂无素材', 'No assets yet')}
                description={t(locale, '导入素材后会显示在这里。', 'Import assets to see them here.')}
              />
            </div>
          )}
        </div>
        <OverlayPresence>{assetsLoadFailed ? null : selected && <Drawer
          open={drawerOpen}
          title={t(locale, '素材详情', 'Asset details')}
          locale={locale}
          onClose={() => setDrawerOpen(false)}
          footer={usingManagedAssets && selected.managed !== false && onAssetAction ? (
            <div className="asset-detail-actions" role="group" aria-label={t(locale, '素材操作', 'Asset actions')} title={readOnly ? t(locale, '当前工作区只读，无法修改画布。', 'This workspace is read-only; the canvas cannot be changed.') : undefined}>
              <Button icon="image" disabled={readOnly} onClick={() => onAssetAction({ assetId: selected.id, mode: 'place', projectId })}>{t(locale, '放入画布', 'Place on canvas')}</Button>
              <Button icon="eye" disabled={readOnly} onClick={() => onAssetAction({ assetId: selected.id, mode: 'reference', projectId })}>{t(locale, '作为参考', 'Use as reference')}</Button>
              <Button icon="rotate-ccw" disabled={readOnly} onClick={() => onAssetAction({ assetId: selected.id, mode: 'replace', projectId })}>{t(locale, '替换选中图像', 'Replace selected image')}</Button>
            </div>
          ) : undefined}
        ><div
          className="details-panel asset-details"
        >
          <div className="asset-detail-visual">
            <AssetVisual item={selected} locale={locale} previewUrl={previewUrl} />
          </div>
          <p className="section-kicker">
            {localize(locale, selected.typeName)}
          </p>
          <h2>{localize(locale, selected.name)}</h2>
          <dl className="details-list">
            <DetailRow label={t(locale, '格式', 'Format')}>
              {localize(locale, selected.meta)}
            </DetailRow>
            <DetailRow label={t(locale, '来源', 'Source')}>
              {localize(locale, selected.source)}
            </DetailRow>
            <DetailRow label={t(locale, '用途', 'Usage')}>
              {localize(locale, selected.usage)}
            </DetailRow>
            <DetailRow label={t(locale, '状态', 'Status')}>
              <Badge tone={selected.managed === false ? 'warning' : 'success'}>
                {selected.managed === false ? t(locale, '外部引用', 'External reference') : t(locale, '受管副本', 'Managed copy')}
              </Badge>
            </DetailRow>
          </dl>
          {!libraryId && preview && <p className="panel-note">
            <Icon name="lock" size={15} />
            {t(
              locale,
              '此页只浏览示例元数据，不读取或写入本机文件。',
              'This page only browses example metadata and does not read or write local files.',
            )}
          </p>}
        </div></Drawer>}</OverlayPresence>
      </div>
    </section>
  );
};

const ConnectionsPage = ({
  locale,
  libraryId,
  dialogOpen,
  onDialogClose,
}: Pick<PageProps, 'locale'> & { libraryId?: string; dialogOpen?: boolean; onDialogClose?: () => void }) => {
  const [connectionState, setConnectionState] = useState<Record<string, boolean>>({});
  const [providerConfigs, setProviderConfigs] = useState<ProviderConfigMap>({});
  const providerConfigsRef = useRef(providerConfigs);
  const [providerStatuses, setProviderStatuses] = useState<ProviderConnectionStatusMap>({});
  const [providerActions, setProviderActions] = useState<ProviderSettingsActions | null>(null);
  const [activeProfile, setActiveProfile] = useState<ProviderProfile>('conversation');
  const [agentSettings, setAgentSettings] = useState<AgentSettings>(structuredClone(defaultAgentSettings));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const statusAware = Boolean(getDesktopApi().loadProviderConnectionStatuses);
  const isDialogOpen = dialogOpen ?? drawerOpen;
  const openDialog = (profile: ProviderProfile) => {
    setActiveProfile(profile);
    if (onDialogClose) return;
    setDrawerOpen(true);
  };
  const closeDialog = () => {
    if (onDialogClose) onDialogClose();
    else setDrawerOpen(false);
  };
  const checkCredential = useCallback(
    async (connectionId: string) => getDesktopApi().hasCredential?.(connectionId) ?? false,
    [],
  );
  useEffect(() => {
    let cancelled = false;
    const checks = availableConnections.flatMap((connection) => providerProfiles.map(async (profile) => {
      const account = providerCredentialAccount(connection.id, profile);
      return [account, await getDesktopApi().hasCredential?.(account) ?? false] as const;
    }));
    void Promise.all([
      Promise.all(checks),
      getDesktopApi().loadProviderConfigs?.() ?? Promise.resolve(null),
      getDesktopApi().loadProviderConnectionStatuses?.() ?? Promise.resolve(null),
      getDesktopApi().loadAgentSettings?.() ?? Promise.resolve(null),
    ]).then(([entries, configs, statuses, settings]) => {
      if (cancelled) return;
      setConnectionState(Object.fromEntries(entries));
      setProviderConfigs(configs ?? {});
      providerConfigsRef.current = configs ?? {};
      setProviderStatuses(statuses ?? {});
      if (settings) {
        const nextSettings = { ...structuredClone(defaultAgentSettings), ...settings };
        setAgentSettings(nextSettings);
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  const connections = availableConnections.map((connection) => {
    const profileStatuses = Object.fromEntries(providerProfiles.map((profile) => [
      profile,
      statusAware
        ? getProviderProfileStatus(providerStatuses, connection.id as typeof providerConnectionIds[number], profile, providerConfigs)
        : connectionState[providerCredentialAccount(connection.id, profile)] ? 'connected' : 'unknown',
    ])) as Record<ProviderProfile, ReturnType<typeof getProviderProfileStatus>>;
    const connected = providerProfiles.some((profile) => connectionState[providerCredentialAccount(connection.id, profile)] && profileStatuses[profile] === 'connected');
    const failed = providerProfiles.some((profile) => connectionState[providerCredentialAccount(connection.id, profile)] && profileStatuses[profile] === 'error');
    return { ...connection, profileStatuses, status: connected ? 'connected' as const : failed ? 'error' as const : 'not-configured' as const };
  });
  const hasConnected = connections.some((connection) => connection.status === 'connected');
  const hasFailure = connections.some((connection) => connection.status === 'error');
  const recordProviderStatus = async (connectionId: string, profile: ProviderProfile, status: 'connected' | 'error'): Promise<void> => {
    const next = mergeProviderConnectionStatus(providerStatuses, connectionId as typeof providerConnectionIds[number], profile, status, providerConfigsRef.current);
    setProviderStatuses(next);
    await (getDesktopApi().saveProviderConnectionStatuses?.(next) ?? Promise.resolve(false)).catch(() => undefined);
  };
  const profileRows: readonly { profile: ProviderProfile; icon: string; label: string }[] = [
    { profile: 'conversation', icon: 'message-square', label: t(locale, '对话与视觉', 'Conversation and vision') },
    { profile: 'image', icon: 'image', label: t(locale, '图片生成与编辑', 'Image generation and editing') },
  ];
  return (
  <section className="page-content library-page">
    <PageHeader
      title={t(locale, '模型连接', 'Model connections')}
      eyebrow={t(locale, '本机能力', 'Local capability')}
      description={!libraryId ? t(
        locale,
        '连接由本机适配器提供；项目与密钥不会进入示例数据。',
        'Connections are provided by local adapters; projects and keys never enter example data.',
      ) : ''}
    />
    <div className="connection-layout connection-layout--status-first">
      <div className="page-empty-state">
        <EmptyState
          icon="plug"
          title={hasConnected ? t(locale, '模型已连接', 'Models connected') : hasFailure ? t(locale, '模型连接失败', 'Model connection failed') : t(locale, '尚未连接模型', 'No models connected')}
          description={hasConnected
            ? t(locale, '启动自检已验证模型连接可用。', 'Startup checks verified that the model connection is available.')
            : hasFailure
              ? t(locale, '最近一次连接测试失败，请检查地址、密钥和模型。', 'The latest connection test failed. Check the URL, key and model.')
            : !libraryId ? t(
              locale,
              '当前仍可浏览示例和编辑画布。连接模型后即可提交真实任务。',
              'You can still browse the example and edit the canvas. Connect a model to submit real tasks.',
            ) : ''}
        />
      </div>
      <Drawer
        open={isDialogOpen}
        title={t(locale, '连接配置', 'Connection configuration')}
        className="provider-connection-dialog"
        locale={locale}
        onClose={closeDialog}
        footer={providerActions ? (
          <div className="provider-profile-actions-row provider-profile-actions-row--compact">
            {providerActions.showTestConversation && <Button type="button" variant="ai" icon="plug" busy={providerActions.testBusy} disabled={providerActions.testBusy || !providerActions.canTestConversation} onClick={providerActions.testConversation}>{providerActions.testBusy ? t(locale, '测试中…', 'Testing…') : t(locale, '测试连接', 'Test connection')}</Button>}
            {providerActions.showTestImage && <Button type="button" variant="ai" icon="image" busy={providerActions.testBusy} disabled={providerActions.testBusy || !providerActions.canTestImage} onClick={providerActions.testImageGeneration}>{providerActions.testBusy ? t(locale, '测试中…', 'Testing…') : t(locale, '测试生成', 'Test generation')}</Button>}
            {providerActions.canSaveConfig && <Button type="button" variant="secondary" icon="save" onClick={providerActions.saveConfig}>{t(locale, '保存配置', 'Save config')}</Button>}
          </div>
        ) : undefined}
      >
        <div className="connection-dialog-content">
          <div className="connection-profile-switcher" role="group" aria-label={t(locale, '配置类别', 'Configuration group')}>
            {profileRows.map(({ profile, icon, label }) => {
              return (
                <button
                  type="button"
                  className={`connection-profile-switcher__button${activeProfile === profile ? ' is-selected' : ''}`}
                  key={profile}
                  aria-pressed={activeProfile === profile}
                  onClick={() => setActiveProfile(profile)}
                >
                  <Icon name={icon} size={17} />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
          {activeProfile === 'conversation' && <details><summary>{t(locale, '对话与搜索设置', 'Conversation and search settings')}</summary><ConversationSettings locale={locale} libraryId={libraryId} /></details>}
          <ProviderSettings
            locale={locale}
            connections={connections}
            configs={providerConfigs}
            activeProfile={activeProfile}
            defaultProviderId={agentSettings.providerId}
            onSetDefaultProvider={async (connectionId) => {
              const next = { ...agentSettings, providerId: connectionId as AgentSettings['providerId'] };
              const saved = await (getDesktopApi().saveAgentSettings?.(next) ?? false);
              if (saved) { setAgentSettings(next); window.dispatchEvent(new Event('designhub:provider-settings-changed')); }
              return saved;
            }}
            onDiscoverModels={async (connectionId, draft) => getDesktopApi().discoverProviderModels?.(connectionId as typeof providerConnectionIds[number], draft) ?? null}
            onTestNativeSearch={async (connectionId) => getDesktopApi().probeProviderSearch?.(connectionId as typeof providerConnectionIds[number]) ?? null}
            onActionsChange={setProviderActions}
            onActiveProfileChange={openDialog}
            onSaveProviderConfig={async (connectionId, config) => {
              const saved = await (getDesktopApi().saveProviderConfig?.({ connectionId: connectionId as typeof providerConnectionIds[number], config }) ?? false);
              if (saved) {
                const nextConfigs = { ...providerConfigsRef.current, [connectionId]: config };
                providerConfigsRef.current = nextConfigs;
                setProviderConfigs(nextConfigs);
                window.dispatchEvent(new Event('designhub:provider-settings-changed'));
              }
              return saved;
            }}
            onTestConversation={libraryId ? async (connectionId, input) => {
              try {
                const result = await (getDesktopApi().testConversation?.({ libraryId, connectionId, ...input }) ?? null);
                if (!result) throw new Error('CONVERSATION_TEST_FAILED');
                await recordProviderStatus(connectionId, 'conversation', 'connected');
                return result;
              } catch (error) {
                await recordProviderStatus(connectionId, 'conversation', 'error');
                throw error;
              }
            } : undefined}
            onTestImageGeneration={libraryId ? async (connectionId, input) => {
              try {
                const result = await (getDesktopApi().testImageGeneration?.({ libraryId, connectionId, ...input }) ?? null);
                if (!result?.image) throw new Error('IMAGE_TEST_FAILED');
                await recordProviderStatus(connectionId, 'image', 'connected');
                return result;
              } catch (error) {
                await recordProviderStatus(connectionId, 'image', 'error');
                throw error;
              }
            } : undefined}
            onCheckCredential={checkCredential}
            onStoreCredential={async (connectionId, secret) => {
              const stored = await (getDesktopApi().storeCredential?.(connectionId, secret) ?? false);
              if (stored) setConnectionState((current) => ({ ...current, [connectionId]: true }));
              return stored;
            }}
            onDeleteCredential={async (connectionId) => {
              const deleted = await (getDesktopApi().deleteCredential?.(connectionId) ?? false);
              if (deleted) setConnectionState((current) => ({ ...current, [connectionId]: false }));
              return deleted;
            }}
          />
        </div>
      </Drawer>
      <div className="capability-matrix">
        <div className="matrix-heading">
          <span>{t(locale, '配置类别', 'Configuration group')}</span>
          <span>{t(locale, '连接状态', 'Connection state')}</span>
        </div>
        {profileRows.map(({ profile, icon, label }) => {
          const profileStatus = connections[0]?.profileStatuses?.[profile] ?? 'unknown';
          const connected = profileStatus === 'connected'
            && Boolean(connectionState[providerCredentialAccount('openai-compatible', profile)]);
          const failed = profileStatus === 'error'
            && Boolean(connectionState[providerCredentialAccount('openai-compatible', profile)]);
          return (
            <button
              type="button"
              className={`matrix-row matrix-profile-button ${activeProfile === profile ? 'is-selected' : ''}`}
              key={profile}
              aria-label={label}
              aria-pressed={activeProfile === profile}
              onClick={() => openDialog(profile)}
            >
              <span>
                <Icon name={icon} size={17} />
                {label}
              </span>
              <Badge tone={connected ? 'success' : failed ? 'error' : ''}>{connected ? t(locale, '已连接', 'Connected') : failed ? t(locale, '连接失败', 'Connection failed') : t(locale, '未配置', 'Not configured')}</Badge>
            </button>
          );
        })}
      </div>
    </div>
    {!isDialogOpen && <ConversationSettings locale={locale} libraryId={libraryId} />}
    {!isDialogOpen && <FeishuConnectionSettings locale={locale} libraryId={libraryId} />}
    {!libraryId && <p className="page-footnote">
      <Icon name="lock" size={15} />
      {t(
        locale,
        '此页面不收集密钥，也不会伪装连接检测。状态只显示本机安全存储中的配置结果。',
        'This page does not collect keys or simulate checks. Status reflects configuration in local secure storage.',
      )}
    </p>}
  </section>
  );
};

const TasksPage = ({
  locale,
  navigate,
  libraryId,
  active,
}: Pick<PageProps, 'locale' | 'navigate'> & { libraryId?: string; active: boolean }) => {
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [loadRequest, setLoadRequest] = useState(0);
  const [category, setCategory] = useState<TaskCategory>('all');
  const [selectedResultTaskId, setSelectedResultTaskId] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let loading = false;
    setLoadError(null);
    if (!libraryId || !active) {
      setTasks([]);
      return () => { cancelled = true; };
    }
    const load = async (): Promise<void> => {
      if (loading) return;
      loading = true;
      try {
        const stored = await getDesktopApi().listTasks?.(libraryId);
        if (cancelled) return;
        if (!stored) {
          setLoadError(new Error('TASK_LIST_UNAVAILABLE'));
          return;
        }
        setLoadError(null);
        setTasks(stored);
      } catch (error) {
        if (!cancelled) setLoadError(error);
      } finally {
        loading = false;
      }
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, 500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [active, libraryId, loadRequest]);
  const matchesCategory = (task: TaskRecord, value: TaskCategory): boolean => {
    if (value === 'all') return true;
    if (value === 'failed') return task.state === 'failed' || task.state === 'cancelled' || task.state === 'unknown';
    return task.state === value;
  };
  const taskCategories: Array<{ value: TaskCategory; label: string }> = [
    { value: 'all', label: t(locale, '全部', 'All') },
    { value: 'queued', label: t(locale, '排队', 'Queued') },
    { value: 'running', label: t(locale, '处理中', 'Running') },
    { value: 'completed', label: t(locale, '已完成', 'Completed') },
    { value: 'failed', label: t(locale, '失败', 'Failed') },
  ];
  const taskCounts = taskCategories.reduce<Record<TaskCategory, number>>((counts, option) => {
    counts[option.value] = tasks.filter((task) => matchesCategory(task, option.value)).length;
    return counts;
  }, { all: 0, queued: 0, running: 0, completed: 0, failed: 0 });
  const taskTimestamp = (task: TaskRecord): number => {
    const value = task.updatedAt ?? task.createdAt;
    if (!value) return Number.NEGATIVE_INFINITY;
    const timestamp = Date.parse(value);
    return Number.isNaN(timestamp) ? Number.NEGATIVE_INFINITY : timestamp;
  };
  const visibleTasks = tasks
    .filter((task) => matchesCategory(task, category))
    .sort((left, right) => taskTimestamp(right) - taskTimestamp(left) || right.id.localeCompare(left.id));
  const taskTimeFormatter = useMemo(() => new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }), [locale]);
  const taskTimeTitleFormatter = useMemo(() => new Intl.DateTimeFormat(locale, {
    dateStyle: 'full',
    timeStyle: 'long',
  }), [locale]);
  const taskTime = (task: TaskRecord): { label: string; title?: string } => {
    const timestamp = taskTimestamp(task);
    if (!Number.isFinite(timestamp)) return { label: '—' };
    const date = new Date(timestamp);
    return {
      label: taskTimeFormatter.format(date),
      title: taskTimeTitleFormatter.format(date),
    };
  };
  const stopTask = async (taskId: string): Promise<void> => {
    if (!libraryId) return;
    try {
      const stopped = await getDesktopApi().cancelTask?.(libraryId, taskId);
      if (stopped) setTasks((current) => current.map((task) => task.id === taskId
        ? { ...task, cancelRequested: true, updatedAt: new Date().toISOString() }
        : task));
      const latest = await getDesktopApi().listTasks?.(libraryId);
      if (latest) setTasks(latest);
    } catch (error) { setLoadError(error); }
  };
  const retryTask = async (taskId: string): Promise<void> => {
    if (!libraryId) return;
    const retried = await getDesktopApi().retryTask?.(libraryId, taskId);
    if (!retried) return;
    setTasks((current) => [...current, retried]);
  };
  const retryGenerationSlot = async (taskId: string, slotId: DesignGenerationSlotId): Promise<void> => {
    if (!libraryId) return;
    const retried = await getDesktopApi().retryDesignGenerationSlot?.({ libraryId, taskId, slotId });
    if (!retried) return;
    setTasks((current) => current.map((task) => task.id === taskId ? retried : task));
  };
  const generationProgress = (task: TaskRecord): string | undefined => {
    if (!task.generationSlots?.length) return undefined;
    const completed = task.generationSlots.filter((slot) => slot.state === 'completed').length;
    return t(locale, `候选 ${completed}/${task.generationSlots.length}`, `Candidates ${completed}/${task.generationSlots.length}`);
  };
  const taskCapabilityLabel = (task: TaskRecord): string => task.capability === 'vision-analysis' && task.sourceAssetId && !task.portfolio ? t(locale, '水印识别', 'Watermark detection') : ({
    conversation: t(locale, '对话', 'Conversation'),
    'design-generation': t(locale, '设计生成', 'Design generation'),
    'image-generation': t(locale, '图片生成', 'Image generation'),
    'image-editing': t(locale, '图片编辑', 'Image editing'),
    'local-transform': t(locale, '本地转换', 'Local transform'),
    'vision-analysis': t(locale, '作品集分析', 'Portfolio analysis'),
  })[task.capability ?? ''] ?? task.capability ?? t(locale, '模型任务', 'Model task');
  const taskStateLabel = (task: TaskRecord): string => task.cancelRequested && ['queued', 'running'].includes(task.state) ? t(locale, '正在停止', 'Stopping') : task.state === 'queued'
    ? t(locale, '排队', 'Queued')
    : task.state === 'running'
      ? t(locale, '处理中', 'Running')
      : task.state === 'completed'
        ? t(locale, '已完成', 'Completed')
        : task.state === 'cancelled'
          ? t(locale, '已取消', 'Cancelled')
          : task.state === 'unknown'
            ? t(locale, '结果未知', 'Result unknown')
            : t(locale, '失败', 'Failed');
  const taskTone = (task: TaskRecord): BadgeTone => task.state === 'unknown'
    ? 'warning'
    : task.state === 'failed'
      ? 'error'
      : task.state === 'cancelled'
        ? 'warning'
        : task.state === 'completed'
          ? 'success'
          : '';
  const taskSummary = (task: TaskRecord): string => {
    const guidance = task.state === 'failed' || task.state === 'cancelled'
      ? task.capability === 'vision-analysis'
        ? task.sourceAssetId && !task.portfolio ? t(locale, '请从原图重新识别水印', 'Detect watermarks again from the source image') : t(locale, '请重新选择作品集来源', 'Select portfolio sources again')
        : task.capability === 'image-editing' && (!task.sourceAssetId || task.hasMask !== false || task.region)
          ? t(locale, '请重新选择原图', 'Select the source image again')
          : undefined
      : undefined;
    return [task.requestText, taskFailureMessage(locale, task), guidance].filter(Boolean).join(' · ')
      || task.source?.id
      || task.requestId
      || t(locale, '模型任务', 'Model task');
  };
  const taskResult = (task: TaskRecord): { label: string; title: string; inspectable: boolean } => {
    const progress = generationProgress(task);
    const candidateCount = task.result?.candidates?.length ?? (task.result?.candidate ? 1 : 0);
    const candidateSummary = progress || candidateCount === 0
      ? undefined
      : t(locale, `候选 ${candidateCount}`, `${candidateCount} ${candidateCount === 1 ? 'candidate' : 'candidates'}`);
    const resultAssetCount = new Set([
      ...(task.result?.assetIds ?? []),
      task.result?.sceneAssetId,
      task.result?.toolCandidate?.resultAssetId,
    ].filter((assetId): assetId is string => Boolean(assetId))).size;
    const resolvedImageCount = task.result?.imageCount ?? (candidateCount === 0 && resultAssetCount > 0 ? resultAssetCount : undefined);
    const imageCount = resolvedImageCount === undefined
      ? undefined
      : t(locale, `${resolvedImageCount} 张图`, `${resolvedImageCount} images`);
    const cost = task.result?.cost === undefined || task.result.cost === null
      ? undefined
      : t(locale, `费用 ${task.result.cost.toFixed(2)}`, `Cost ${task.result.cost.toFixed(2)}`);
    const details = [progress, candidateSummary, imageCount, cost].filter((value): value is string => Boolean(value));
    return {
      label: progress ?? candidateSummary ?? imageCount ?? cost ?? '—',
      title: details.join(' · ') || '—',
      inspectable: Boolean(
        task.generationSlots?.length
        || task.result?.candidate
        || task.result?.candidates?.length
        || task.result?.assetIds?.length
        || task.result?.sceneAssetId
        || task.result?.toolCandidate?.resultAssetId
      ),
    };
  };
  const selectedResultTask = selectedResultTaskId
    ? tasks.find((task) => task.id === selectedResultTaskId) ?? null
    : null;
  return <section className="page-content library-page">
    <PageHeader
      title={t(locale, '模型任务', 'Model tasks')}
      eyebrow={t(locale, '运行记录', 'Run history')}
      description={t(
        locale,
        '查看由项目或草稿提交的模型计算任务。停止会中断本地请求与后续步骤；服务商已开始的计算可能仍会继续。',
        'Review model compute tasks submitted by projects or drafts. Stopping interrupts local requests and later steps; provider computation already started may continue.',
      )}
    />
    <PageToolbarSlot active={active}>
      <div className="toolbar-segmented" role="group" aria-label={t(locale, '任务状态', 'Task status')}>
        {taskCategories.map((option) => (
          <button type="button" key={option.value} className={category === option.value ? 'is-active' : ''} aria-pressed={category === option.value} onClick={() => setCategory(option.value)}>
            {option.label}<span>{taskCounts[option.value]}</span>
          </button>
        ))}
      </div>
    </PageToolbarSlot>
    {loadError ? <div className="page-empty-state"><EmptyState
      icon="circle-alert"
      title={t(locale, '任务读取失败', 'Could not load tasks')}
      description={taskLoadErrorMessage(locale, loadError)}
    >
      <Button variant="secondary" icon="rotate-ccw" onClick={() => setLoadRequest((value) => value + 1)}>
        {t(locale, '重试读取', 'Retry loading')}
      </Button>
    </EmptyState></div> : tasks.length > 0 && visibleTasks.length > 0 ? <div className="task-list" role="list" aria-label={t(locale, '任务列表', 'Task list')}>
      <div className="task-row task-row--header" role="listitem" aria-label={t(locale, '表头', 'Header')}>
        <span className="task-row__cell task-row__type">{t(locale, '任务类型', 'Task type')}</span>
        <span className="task-row__cell task-row__state">{t(locale, '状态', 'Status')}</span>
        <span className="task-row__cell task-row__summary">{t(locale, '任务摘要', 'Task summary')}</span>
        <span className="task-row__cell task-row__result">{t(locale, '结果', 'Result')}</span>
        <span className="task-row__cell task-row__time">{t(locale, '时间', 'Time')}</span>
        <span className="task-row__actions">{t(locale, '操作', 'Actions')}</span>
      </div>
      {visibleTasks.map((task) => {
        const summary = taskSummary(task);
        const result = taskResult(task);
        const time = taskTime(task);
        const canRetry = !task.generationSlots?.length && (task.state === 'failed' || task.state === 'cancelled' || task.state === 'unknown') && task.capability !== 'vision-analysis' && !(task.capability === 'image-editing' && (!task.sourceAssetId || task.hasMask !== false || task.region));
        const capabilityLabel = taskCapabilityLabel(task);
        return <article className="task-row" aria-label={task.id} key={task.id}>
          <strong className="task-row__cell task-row__type" title={capabilityLabel}>{capabilityLabel}</strong>
          <span className="task-row__cell task-row__state"><Badge tone={taskTone(task)}>{taskStateLabel(task)}</Badge></span>
          <span className="task-row__cell task-row__summary" title={summary}>{summary}</span>
          <span className="task-row__cell task-row__result" title={result.title}>{result.inspectable
            ? <button
                type="button"
                className="task-result-button"
                aria-haspopup="dialog"
                data-selected={selectedResultTaskId === task.id || undefined}
                onClick={() => setSelectedResultTaskId(task.id)}
              >{result.label}</button>
            : result.label}</span>
          <time className="task-row__cell task-row__time" dateTime={task.updatedAt ?? task.createdAt} title={time.title}>{time.label}</time>
          <span className="task-row__actions">
            {(task.state === 'queued' || task.state === 'running') && <IconButton name="x" label={task.cancelRequested ? t(locale, '正在停止…', 'Stopping…') : t(locale, '停止', 'Stop')} disabled={task.cancelRequested} onClick={() => { void stopTask(task.id); }} />}
            {canRetry && <IconButton name="rotate-ccw" label={t(locale, '重试', 'Retry')} onClick={() => { void retryTask(task.id); }} />}
          </span>
        </article>;
      })}
    </div> : tasks.length > 0 ? <div className="page-empty-state"><EmptyState
      icon="clock"
      title={t(locale, '没有匹配任务', 'No matching tasks')}
      description={t(locale, '当前分类没有任务记录。', 'No task records match this category.')}
    /></div> : <div className="page-empty-state"><EmptyState
      icon="clock"
      title={t(locale, '没有模型任务', 'No model tasks')}
      description={!libraryId ? t(
        locale,
        '示例不会提交真实生成请求。连接模型后，任务会显示来源、提供方、上传范围和可验证状态。',
        'The example does not submit real generation requests. Once connected, tasks show their source, provider, upload scope and verified state.',
      ) : ''}
    >
      <Button
        variant="secondary"
        icon="plug"
        onClick={() => navigate('connections')}
      >
        {t(locale, '连接模型', 'Connect models')}
      </Button>
    </EmptyState></div>}
    <TaskResultDrawer
      locale={locale}
      libraryId={libraryId}
      task={selectedResultTask}
      onClose={() => setSelectedResultTaskId(null)}
      onRetrySlot={(taskId, slotId) => { void retryGenerationSlot(taskId, slotId); }}
    />
  </section>;
};

const StoragePage = ({
  locale,
  active,
  tab,
  onTabChange,
  libraryId,
  readOnly = false,
  notify,
}: {
  locale: Locale;
  active: boolean;
  tab: StorageTab;
  onTabChange: (tab: StorageTab) => void;
  libraryId?: string;
  readOnly?: boolean;
  notify?: (message: string) => void;
}) => {
  const [trash, setTrash] = useState<TrashedProject[]>([]);
  const [loadingTrash, setLoadingTrash] = useState(false);
  const [backupPath, setBackupPath] = useState<string | null>(null);
  const [backupDestination, setBackupDestination] = useState<string | null>(null);
  const [backupSchedule, setBackupSchedule] = useState<BackupSchedule>('manual');
  const [backupLastRunAt, setBackupLastRunAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [preferencesReadyFor, setPreferencesReadyFor] = useState<string | null>(null);
  const currentLibraryId = useRef(libraryId);
  const setStorageBusy = useCallback((next: boolean): void => {
    busyRef.current = next;
    setBusy(next);
  }, []);
  useEffect(() => {
    let cancelled = false;
    if (!libraryId || readOnly) {
      setTrash([]);
      return () => { cancelled = true; };
    }
    setLoadingTrash(true);
    void getDesktopApi().listTrashedProjects?.(libraryId).then((entries) => {
      if (!cancelled) setTrash(entries ?? []);
    }).catch(() => {
      if (!cancelled) notify?.(t(locale, '废纸篓读取失败', 'Could not load trash'));
    }).finally(() => {
      if (!cancelled) setLoadingTrash(false);
    });
    return () => { cancelled = true; };
  }, [locale, notify, readOnly, libraryId]);
  useEffect(() => {
    currentLibraryId.current = libraryId;
    setPreferencesReadyFor(null);
    if (!libraryId) {
      setBackupPath(null);
      setBackupDestination(null);
      setBackupSchedule('manual');
      setBackupLastRunAt(null);
      return;
    }
    const preferences = readBackupPreferences(libraryId);
    const applyPreferences = (next: BackupPreferences): void => {
      setBackupPath(next.lastArtifactPath);
      setBackupDestination(next.destinationParentDirectory);
      setBackupSchedule(next.schedule);
      setBackupLastRunAt(next.lastRunAt);
    };
    applyPreferences(preferences);
    let cancelled = false;
    void (getDesktopApi().loadWorkspaceSettings?.(libraryId) ?? Promise.resolve(null)).then((stored) => {
      if (cancelled || !stored) return;
      const next = stored.backup;
      applyPreferences(next);
      writeBackupPreferences(libraryId, next);
    }).catch(() => undefined).finally(() => {
      if (!cancelled) setPreferencesReadyFor(libraryId);
    });
    return () => { cancelled = true; };
  }, [libraryId]);
  const restore = async (projectId: string): Promise<void> => {
    if (!libraryId || readOnly) return;
    setStorageBusy(true);
    try {
      const result = await getDesktopApi().restoreProjectFromTrash?.({ libraryId, projectId });
      if (result) {
        setTrash((current) => current.filter((entry) => entry.projectId !== projectId));
        notify?.(t(locale, '项目已恢复', 'Project restored'));
      }
    } catch {
      notify?.(t(locale, '恢复失败，请重试', 'Restore failed; try again'));
    } finally { setStorageBusy(false); }
  };
  const purge = async (projectId: string): Promise<void> => {
    if (!libraryId || readOnly || !window.confirm(t(locale, '永久删除此项目？', 'Permanently delete this project?'))) return;
    setStorageBusy(true);
    try {
      const result = await getDesktopApi().purgeProjectFromTrash?.({ libraryId, projectId });
      if (result) {
        setTrash((current) => current.filter((entry) => entry.projectId !== projectId));
        notify?.(t(locale, '项目已删除', 'Project deleted'));
      }
    } catch {
      notify?.(t(locale, '删除失败，项目可能仍被引用', 'Delete failed; the project may still be referenced'));
    } finally { setStorageBusy(false); }
  };
  const performBackup = useCallback(async (destinationParentDirectory: string): Promise<boolean> => {
    if (!libraryId || readOnly || busyRef.current) return false;
    setStorageBusy(true);
    try {
      const artifact = await getDesktopApi().createWorkspaceBackup?.(libraryId, destinationParentDirectory);
      if (artifact) {
        const lastRunAt = artifact.createdAt;
        if (currentLibraryId.current === libraryId) {
          setBackupPath(artifact.directory);
          setBackupLastRunAt(lastRunAt);
        }
        persistBackupPreferences(libraryId, { ...readBackupPreferences(libraryId), lastRunAt, lastArtifactPath: artifact.directory });
        notify?.(t(locale, '备份已创建', 'Backup created'));
        return true;
      }
    } catch {
      notify?.(t(locale, '备份失败，请重试', 'Backup failed; try again'));
    } finally { setStorageBusy(false); }
    return false;
  }, [locale, notify, readOnly, libraryId, setStorageBusy]);
  useEffect(() => {
    if (!libraryId || preferencesReadyFor !== libraryId || readOnly) return;
    const check = (): void => {
      const preferences = readBackupPreferences(libraryId);
      const destination = preferences.destinationParentDirectory;
      if (!destination || busyRef.current) return;
      void runtimeBackupScheduler.check({
        libraryId,
        schedule: preferences.schedule,
        lastRunAt: preferences.lastRunAt,
        run: () => performBackup(destination),
      });
    };
    const unsubscribe = runtimeBackupScheduler.subscribe(libraryId, check);
    check();
    const timer = window.setInterval(check, BACKUP_CHECK_INTERVAL_MS);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [backupDestination, backupSchedule, libraryId, performBackup, preferencesReadyFor, readOnly]);
  useEffect(() => {
    if (active && libraryId) runtimeBackupScheduler.requestCheck(libraryId);
  }, [active, libraryId]);
  const chooseBackupDestination = async (): Promise<void> => {
    if (!libraryId || readOnly || busy) return;
    setStorageBusy(true);
    try {
      const destination = await getDesktopApi().chooseWorkspaceBackupDirectory?.('destination');
      if (!destination) return;
      const preferences = { ...readBackupPreferences(libraryId), destinationParentDirectory: destination, schedule: backupSchedule };
      setBackupDestination(destination);
      persistBackupPreferences(libraryId, preferences);
      notify?.(t(locale, '备份位置已更新', 'Backup destination updated'));
    } catch {
      notify?.(t(locale, '无法选择备份位置', 'Could not choose a backup destination'));
    } finally { setStorageBusy(false); }
  };
  const createBackup = async (): Promise<void> => {
    if (!libraryId || readOnly) return;
    const destination = backupDestination;
    if (!destination) {
      notify?.(t(locale, '请先在备份设置中选择目标目录', 'Choose a backup destination in settings first'));
      return;
    }
    if (!destination) return;
    setBackupDestination(destination);
    const preferences = readBackupPreferences(libraryId);
    persistBackupPreferences(libraryId, { ...preferences, destinationParentDirectory: destination, schedule: backupSchedule });
    await runtimeBackupScheduler.run(libraryId, () => performBackup(destination));
  };
  const updateBackupSchedule = (schedule: BackupSchedule): void => {
    if (!libraryId) return;
    setBackupSchedule(schedule);
    const preferences = readBackupPreferences(libraryId);
    persistBackupPreferences(libraryId, { ...preferences, schedule });
  };
  const restoreBackup = async (): Promise<void> => {
    if (!libraryId || readOnly || busy) return;
    setStorageBusy(true);
    try {
      const api = getDesktopApi();
      const backupDirectory = await api.chooseWorkspaceBackupDirectory?.('source');
      if (!backupDirectory) return;
      const destinationParentDirectory = await api.chooseWorkspaceBackupDirectory?.('destination');
      if (!destinationParentDirectory) return;
      const result = await api.restoreWorkspaceBackup?.({ backupDirectory, destinationParentDirectory });
      if (!result) throw new Error('BACKUP_RESTORE_FAILED');
      notify?.(t(locale, `备份已恢复到 ${result.directory}`, `Backup restored to ${result.directory}`));
    } catch {
      notify?.(t(locale, '恢复失败，请重试', 'Restore failed; try again'));
    } finally { setStorageBusy(false); }
  };
  const hasWorkspace = Boolean(libraryId);
  return (
  <section className="page-content library-page">
    <PageHeader
      title={t(locale, '废纸篓与备份', 'Trash & backups')}
      eyebrow={t(locale, '本地内容', 'Local content')}
      description={t(
        locale,
        hasWorkspace ? '检查废纸篓与本地备份状态。' : '打开工作区后管理废纸篓与备份。',
        hasWorkspace ? 'Review trash and local backup state.' : 'Open a workspace to manage trash and backups.',
      )}
    />
    <div
      className="tab-bar"
      aria-label={t(locale, '废纸篓与备份', 'Trash & backups')}
    >
      <button
        type="button"
        aria-pressed={tab === 'trash'}
        onClick={() => onTabChange('trash')}
      >
        <Icon name="trash-2" size={17} />
        {t(locale, '废纸篓', 'Trash')}
      </button>
      <button
        type="button"
        aria-pressed={tab === 'backup'}
        onClick={() => onTabChange('backup')}
      >
        <Icon name="hard-drive" size={17} />
        {t(locale, '备份', 'Backup')}
      </button>
    </div>
    {tab === 'trash' ? (
      <div className="storage-panel">
        {!hasWorkspace || readOnly ? <div className="page-empty-state"><EmptyState
          icon="trash-2"
          title={readOnly ? t(locale, '只读工作区', 'Read-only workspace') : t(locale, '废纸篓为空', 'Trash is empty')}
          description={t(
            locale,
            readOnly ? '只读模式下不能修改废纸篓。' : '删除的项目、图片和素材会显示原位置、删除时间与引用限制。',
            readOnly ? 'Trash cannot be modified in read-only mode.' : 'Deleted projects, images and assets show their original location, deletion time and reference limits.',
          )}
        /></div> : loadingTrash ? <p className="storage-loading">{t(locale, '读取中', 'Loading')}</p> : trash.length === 0 ? <div className="page-empty-state"><EmptyState
          icon="trash-2"
          title={t(locale, '废纸篓为空', 'Trash is empty')}
          description={t(locale, '删除的项目不会自动过期。', 'Deleted projects do not expire automatically.')}
        /></div> : <div className="trash-list" aria-label={t(locale, '废纸篓项目', 'Trash items')}>
          {trash.map((entry) => <article className="trash-row" key={entry.projectId}>
            <div><strong>{entry.projectId}</strong><small>{entry.originalRelativePath}</small><small>{new Date(entry.deletedAt).toLocaleString(locale === 'zh-CN' ? 'zh-CN' : 'en')}</small></div>
            <div className="trash-actions"><Button variant="secondary" icon="rotate-ccw" disabled={busy} onClick={() => { void restore(entry.projectId); }}>{t(locale, '恢复', 'Restore')}</Button><Button variant="ghost" icon="trash-2" disabled={busy} onClick={() => { void purge(entry.projectId); }}>{t(locale, '删除', 'Delete')}</Button></div>
          </article>)}
        </div>}
      </div>
    ) : (
      <div className="storage-panel backup-panel">
        <div className="backup-status">
          <span className="storage-icon">
            <Icon name="hard-drive" size={24} />
          </span>
          <div>
            <p className="section-kicker">
              {t(locale, '本地备份', 'Local backup')}
            </p>
            <h2>
              {backupDestination ? t(locale, '备份已就绪', 'Backup ready') : t(locale, '尚未配置备份位置', 'No backup destination configured')}
            </h2>
            <p>
              {t(
                locale,
                backupPath ?? t(locale, '备份默认不上传云端。', 'Backups are not uploaded by default.'),
                backupPath ?? 'Backups are not uploaded by default.',
              )}
            </p>
          </div>
          <Badge>{backupLastRunAt ? t(locale, '已验证', 'Verified') : backupDestination ? t(locale, '已配置', 'Configured') : t(locale, '未配置', 'Not configured')}</Badge>
        </div>
        <dl className="details-list backup-facts">
          <DetailRow label={t(locale, '上次成功', 'Last success')}>
            {backupLastRunAt ? new Date(backupLastRunAt).toLocaleString(locale === 'zh-CN' ? 'zh-CN' : 'en-US') : t(locale, '无记录', 'No record')}
          </DetailRow>
          <DetailRow label={t(locale, '目标位置', 'Destination')}>
            {backupDestination ?? t(locale, '未选择', 'Not selected')}
          </DetailRow>
          <DetailRow label={t(locale, '备份周期', 'Schedule')}>
            {backupSchedule === 'daily' ? t(locale, '每天', 'Daily') : backupSchedule === 'weekly' ? t(locale, '每周', 'Weekly') : t(locale, '手动', 'Manual')}
          </DetailRow>
        </dl>
        <div className="backup-settings">
          <Field label={t(locale, '备份周期', 'Backup schedule')}>
            <Select ariaLabel={t(locale, '备份周期', 'Backup schedule')} value={backupSchedule} disabled={!hasWorkspace || readOnly || busy} onChange={(value) => updateBackupSchedule(value as BackupSchedule)} options={[{ value: 'manual', label: t(locale, '手动', 'Manual') }, { value: 'daily', label: t(locale, '每天', 'Daily') }, { value: 'weekly', label: t(locale, '每周', 'Weekly') }]} />
          </Field>
        </div>
        <div className="storage-actions">
          <Button icon="folder-open" disabled={!hasWorkspace || readOnly || busy} onClick={() => { void chooseBackupDestination(); }}>{t(locale, '选择备份位置', 'Choose backup destination')}</Button>
          <Button icon="download" disabled={!hasWorkspace || readOnly || busy} onClick={() => { void createBackup(); }}>{t(locale, '创建备份', 'Create backup')}</Button>
          <Button icon="upload" disabled={!hasWorkspace || readOnly || busy} onClick={() => { void restoreBackup(); }}>{t(locale, '恢复备份', 'Restore backup')}</Button>
        </div>
      </div>
    )}
  </section>
  );
};

const ThemeChoice = ({
  locale,
  value,
  current,
  icon,
  onChange,
}: {
  locale: Locale;
  value: Theme;
  current: Theme;
  icon: string;
  onChange: (theme: Theme) => void;
}) => {
  const label =
    value === 'system'
      ? t(locale, '跟随系统', 'System')
      : value === 'dark'
        ? t(locale, '深色', 'Dark')
        : t(locale, '浅色', 'Light');
  return (
    <label className={`theme-choice ${current === value ? 'is-selected' : ''}`}>
      <input
        type="radio"
        name="theme"
        value={value}
        checked={current === value}
        onChange={() => onChange(value)}
      />
      <span>
        <Icon name={icon} size={19} />
        {label}
      </span>
      {current === value && <Icon name="circle-check" size={16} />}
    </label>
  );
};

const SettingsPage = ({
  locale,
  theme,
  navigate,
  onThemeChange,
  onLocaleChange,
  notify,
  libraryId,
  readOnly,
  operatorName = '',
  onOperatorNameChange,
}: Pick<
  LibraryPagesProps,
  'locale' | 'theme' | 'navigate' | 'onThemeChange' | 'onLocaleChange'
> & { notify?: (message: string) => void; libraryId?: string; readOnly?: boolean; operatorName?: string; onOperatorNameChange?: (name: string) => void }) => {
  const [hasConnectedModel, setHasConnectedModel] = useState(false);
  const [settingsSection, setSettingsSection] = useState<'models' | 'appearance' | 'general' | 'agent' | 'feishu'>('models');
  useEffect(() => {
    let cancelled = false;
    const api = getDesktopApi();
    void Promise.all([
      Promise.all(providerProfiles.map(async (profile) => getDesktopApi().hasCredential?.(providerCredentialAccount('openai-compatible', profile)) ?? false)),
      api.loadProviderConfigs?.() ?? Promise.resolve(null),
      api.loadProviderConnectionStatuses?.() ?? Promise.resolve(null),
    ])
      .then(([entries, configs, statuses]) => {
        if (cancelled) return;
        const connected = api.loadProviderConnectionStatuses
          ? providerProfiles.some((profile, index) => entries[index] && getProviderProfileStatus(statuses, 'openai-compatible', profile, configs ?? undefined) === 'connected')
          : entries.some(Boolean);
        setHasConnectedModel(connected);
      })
      .catch(() => { if (!cancelled) setHasConnectedModel(false); });
    return () => { cancelled = true; };
  }, [libraryId]);
  const exportDiagnostics = async (): Promise<void> => {
    const path = await getDesktopApi().exportDiagnostics?.({ runtime: 'Electron', errorCode: null });
    if (path) notify?.(t(locale, `诊断包已导出到 ${path}`, `Diagnostics exported to ${path}`));
  };
  return (
  <section className="settings-hub">
    <nav className="settings-hub-nav" aria-label={t(locale, '设置', 'Settings')}>
      <h2>{t(locale, '设置', 'Settings')}</h2>
      <button type="button" aria-current={settingsSection === 'models' ? 'page' : undefined} className={settingsSection === 'models' ? 'is-current' : ''} onClick={() => setSettingsSection('models')}><span>{t(locale, '模型设置', 'Models')}</span></button>
      <button type="button" aria-current={settingsSection === 'agent' ? 'page' : undefined} className={settingsSection === 'agent' ? 'is-current' : ''} onClick={() => setSettingsSection('agent')}>{t(locale, '对话与搜索', 'Conversation & search')}</button>
      <button type="button" aria-current={settingsSection === 'feishu' ? 'page' : undefined} className={settingsSection === 'feishu' ? 'is-current' : ''} onClick={() => setSettingsSection('feishu')}>{t(locale, '飞书连接', 'Feishu')}</button>
      <button type="button" aria-current={settingsSection === 'appearance' ? 'page' : undefined} className={settingsSection === 'appearance' ? 'is-current' : ''} onClick={() => setSettingsSection('appearance')}><span>{t(locale, '外观', 'Appearance')}</span></button>
      <button type="button" aria-current={settingsSection === 'general' ? 'page' : undefined} className={settingsSection === 'general' ? 'is-current' : ''} onClick={() => setSettingsSection('general')}><span>{t(locale, '常规', 'General')}</span></button>
    </nav>
    <main className="settings-hub-main">
      <header className="settings-hub-heading"><h1>{settingsSection === 'models' ? t(locale, '模型设置', 'Models') : settingsSection === 'appearance' ? t(locale, '外观', 'Appearance') : settingsSection === 'agent' ? t(locale, '对话与搜索', 'Conversation & search') : settingsSection === 'feishu' ? t(locale, '飞书连接', 'Feishu connection') : t(locale, '常规', 'General')}</h1>{(settingsSection === 'agent' || settingsSection === 'feishu') && <p>{settingsSection === 'agent' ? t(locale, '管理工具协议、上下文额度和联网搜索。', 'Manage tool protocols, context limits and web search.') : t(locale, '通过飞书私聊使用本机设计助手。', 'Use your local design agent from Feishu direct messages.')}</p>}</header>
      <div className="settings-hub-body">
      <div hidden={settingsSection !== 'models'}><SettingsModelProviders locale={locale} libraryId={libraryId} /></div>
      {settingsSection === 'agent' && <ConversationSettings locale={locale} libraryId={libraryId} readOnly={readOnly} embedded />}
      {settingsSection === 'feishu' && <FeishuConnectionSettings locale={locale} libraryId={libraryId} embedded />}
      {settingsSection === 'appearance' ? <div className="settings-layout settings-row-list">
        <SettingsRow label={t(locale, '主题', 'Theme')}>
          <div className="theme-grid" role="radiogroup" aria-label={t(locale, '主题', 'Theme')}>
            <ThemeChoice locale={locale} value="system" current={theme} icon="monitor" onChange={onThemeChange} />
            <ThemeChoice locale={locale} value="dark" current={theme} icon="moon" onChange={onThemeChange} />
            <ThemeChoice locale={locale} value="light" current={theme} icon="sun" onChange={onThemeChange} />
          </div>
        </SettingsRow>
        <SettingsRow label={t(locale, '语言', 'Language')}>
          <Select ariaLabel={t(locale, '语言', 'Language')} value={locale} onChange={(value) => onLocaleChange(value as Locale)} options={[{ value: 'zh-CN', label: t(locale, '简体中文', 'Simplified Chinese') }, { value: 'en', label: 'English' }]} />
        </SettingsRow>
      </div> : settingsSection === 'general' ? <div className="settings-layout settings-row-list">
        <AppUpdateSettings locale={locale} />
        <ExportSettings locale={locale} />
        <ProviderImageSettings key={libraryId} locale={locale} libraryId={libraryId} readOnly={readOnly} />
        <SettingsRow label={t(locale, '本机操作者', 'Local operator')} htmlFor="settings-operator">
          <input id="settings-operator" aria-label={t(locale, '本机操作者', 'Local operator')} value={operatorName} onChange={(event) => onOperatorNameChange?.(event.target.value)} />
        </SettingsRow>
        <SettingsRow label={t(locale, '模型连接', 'Model connections')}>
          <span className="settings-row__value">{t(locale, hasConnectedModel ? '已配置' : '未配置', hasConnectedModel ? 'Configured' : 'Not configured')}</span>
          <Button onClick={() => navigate('connections')}>{t(locale, '详细配置', 'Connection details')}</Button>
        </SettingsRow>
        <SettingsRow label={t(locale, '本地诊断包', 'Local diagnostics')}>
          <Button icon="download" onClick={() => { void exportDiagnostics(); }}>{t(locale, '导出', 'Export')}</Button>
        </SettingsRow>
      </div> : null}
      </div>
    </main>
  </section>
  );
};

const SettingsModelProviders = ({ locale, libraryId }: { locale: Locale; libraryId?: string }) => {
  const [configs, setConfigs] = useState<ProviderConfigMap>({});
  const [agentSettings, setAgentSettings] = useState<AgentSettings>(structuredClone(defaultAgentSettings));
  useEffect(() => {
    let active = true;
    let revision = 0;
    const refresh = () => {
      const token = ++revision;
      void Promise.all([getDesktopApi().loadProviderConfigs?.(), getDesktopApi().loadAgentSettings?.()]).then(([loaded, settings]) => {
        if (!active || token !== revision) return;
        if (loaded) setConfigs(loaded);
        if (settings) setAgentSettings({ ...structuredClone(defaultAgentSettings), ...settings });
      }).catch(() => undefined);
    };
    refresh();
    window.addEventListener('designhub:provider-settings-changed', refresh);
    return () => { active = false; window.removeEventListener('designhub:provider-settings-changed', refresh); };
  }, []);
  const configsRef = useRef(configs);
  configsRef.current = configs;
  const recordStatus = async (id: string, profile: ProviderProfile, status: 'connected' | 'error', snapshot: ProviderConfigMap) => {
    const api = getDesktopApi();
    const statuses = await api.loadProviderConnectionStatuses?.() ?? {};
    await api.saveProviderConnectionStatuses?.(mergeProviderConnectionStatus(statuses, id as typeof providerConnectionIds[number], profile, status, snapshot));
    window.dispatchEvent(new Event('designhub:provider-settings-changed'));
  };
  const connections = availableConnections.map((connection) => ({ ...connection, status: configs[connection.id as keyof ProviderConfigMap]?.conversation.models.conversation ? 'connected' as const : 'not-configured' as const }));
  return <ProviderSettings
    locale={locale}
    connections={connections}
    configs={configs}
    conversationOnly
    modelManagementMode
    defaultProviderId={agentSettings.providerId}
    onStoreCredential={async (account, secret) => getDesktopApi().storeCredential?.(account, secret) ?? false}
    onDeleteCredential={async (account) => getDesktopApi().deleteCredential?.(account) ?? false}
    onCheckCredential={async (account) => getDesktopApi().hasCredential?.(account) ?? false}
    onSaveProviderConfig={async (connectionId, config) => {
      const saved = await (getDesktopApi().saveProviderConfig?.({ connectionId: connectionId as typeof providerConnectionIds[number], config }) ?? false);
      if (saved) { configsRef.current = { ...configsRef.current, [connectionId]: config }; setConfigs(configsRef.current); window.dispatchEvent(new Event('designhub:provider-settings-changed')); }
      return saved;
    }}
    onSetDefaultProvider={async (connectionId) => {
      const current = await getDesktopApi().loadAgentSettings?.() ?? agentSettings;
      const next = { ...current, providerId: connectionId as AgentSettings['providerId'] };
      const saved = await (getDesktopApi().saveAgentSettings?.(next) ?? false);
      if (saved) { setAgentSettings(next); window.dispatchEvent(new Event('designhub:provider-settings-changed')); }
      return saved;
    }}
    onRemoveProvider={async (connectionId, profile = 'conversation', purpose) => {
      const id = connectionId as typeof providerConnectionIds[number];
      const previous = configs[id] ?? { conversation: { baseUrl: '', models: {} }, image: { baseUrl: '', imageTransport: 'images' as const, models: {} } };
      const config = purpose ? removeModelPurpose(previous, purpose) : profile === 'image' ? { ...previous, image: { baseUrl: '', imageTransport: previous.image.imageTransport, models: {} } } : { ...previous, conversation: { baseUrl: '', models: {} } };
      if (profile === 'conversation' && (!purpose || purpose === 'conversation')) delete config.nativeSearch;
      const saved = await (getDesktopApi().saveProviderConfig?.({ connectionId: id, config }) ?? false);
      if (!saved) return false;
      try {
        const hasKey = await (getDesktopApi().hasCredential?.(providerCredentialAccount(id, profile)) ?? false);
        if (hasKey && !Object.keys(config[profile].models).length && !await (getDesktopApi().deleteCredential?.(providerCredentialAccount(id, profile)) ?? false)) throw new Error('KEY_DELETE_FAILED');
      } catch {
        await getDesktopApi().saveProviderConfig?.({ connectionId: id, config: previous });
        return false;
      }
      setConfigs((current) => ({ ...current, [id]: config }));
      if (profile === 'conversation' && (!purpose || purpose === 'conversation') && agentSettings.providerId === id) {
        const fallback = providerConnectionIds.find((candidate) => candidate !== id && configs[candidate]?.conversation.models.conversation) ?? 'openai-compatible';
        const current = await getDesktopApi().loadAgentSettings?.() ?? agentSettings;
        const nextSettings = { ...current, providerId: fallback };
        if (await (getDesktopApi().saveAgentSettings?.(nextSettings) ?? false)) setAgentSettings(nextSettings);
      }
      window.dispatchEvent(new Event('designhub:provider-settings-changed'));
      return true;
    }}
    onDiscoverModels={async (connectionId, draft) => getDesktopApi().discoverProviderModels?.(connectionId as typeof providerConnectionIds[number], draft) ?? null}
    onTestNativeSearch={async (connectionId) => getDesktopApi().probeProviderSearch?.(connectionId as typeof providerConnectionIds[number]) ?? null}
    onTestConversation={libraryId ? async (connectionId, input) => {
      const snapshot = configsRef.current;
      try {
        const result = await getDesktopApi().testConversation?.({ libraryId, connectionId, ...input });
        if (!result) throw new Error('CONVERSATION_TEST_FAILED');
        await recordStatus(connectionId, 'conversation', 'connected', snapshot);
        return result;
      } catch (error) { await recordStatus(connectionId, 'conversation', 'error', snapshot); throw error; }
    } : undefined}
    onTestImageGeneration={libraryId ? async (connectionId, input) => {
      const snapshot = configsRef.current;
      try {
        const result = await getDesktopApi().testImageGeneration?.({ libraryId, connectionId, ...input });
        if (!result?.image) throw new Error('IMAGE_TEST_FAILED');
        await recordStatus(connectionId, 'image', 'connected', snapshot);
        return result;
      } catch (error) { await recordStatus(connectionId, 'image', 'error', snapshot); throw error; }
    } : undefined}
  />;
};

export const LibraryPages = ({
  view,
  locale,
  notify,
  navigate,
  theme,
  onThemeChange,
  onLocaleChange,
  onUseForNew,
  libraryId,
  preview = false,
  readOnly = false,
  projectId,
  operatorName,
  onOperatorNameChange,
  onAssetAction,
  initialAssets = [],
  initialProfiles = [],
  active = true,
  connectionsDialogOpen,
  onConnectionsDialogClose,
  designerCreateRequestId,
  onDesignerProfilesChange,
}: LibraryPagesProps) => {
  useEffect(() => {
    if (view === 'settings' && active && libraryId) runtimeBackupScheduler.requestCheck(libraryId);
  }, [active, libraryId, view]);
  const [imageToolJobs, setImageToolJobs] = useState<Array<{ job: ImageToolJob; items: ImageToolItem[] }>>([]);
  const refreshImageToolJobs = useCallback(async (): Promise<void> => {
    const api = getDesktopApi();
    if (!libraryId || !api.listImageToolJobs) return;
    const loaded = await api.listImageToolJobs(libraryId);
    if (loaded) setImageToolJobs(loaded);
  }, [libraryId]);
  useEffect(() => {
    if (!(view === 'image-tools' || view.startsWith('image-tool-'))) return;
    void refreshImageToolJobs();
    const timer = window.setInterval(() => { void refreshImageToolJobs(); }, 1000);
    return () => window.clearInterval(timer);
  }, [refreshImageToolJobs, view]);
  const [assetQuery, setAssetQuery] = useState('');
  const [assetType, setAssetType] = useState<AssetType>('all');
  const [assetLayout, setAssetLayout] = useState<'grid' | 'list'>('grid');
  const [selectedAsset, setSelectedAsset] = useState('');
  const [storageTab, setStorageTab] = useState<StorageTab>('trash');
  const renderImageToolsPage = (tool?: BatchImageTool): ReactNode => !active ? null : (
    <Suspense fallback={<EmptyState icon="loader-circle" title={t(locale, '正在加载图像工具', 'Loading image tools')} description={t(locale, '正在准备批量处理工作台。', 'Preparing the batch image workbench.')} />}>
      <ImageToolsPage
      locale={locale}
      tool={tool}
      jobs={imageToolJobs}
      onChooseInput={async () => getDesktopApi().chooseImageToolInput?.() ?? null}
      onChooseOutput={async () => getDesktopApi().chooseImageToolOutput?.() ?? null}
      onOpenConnections={() => navigate('connections')}
      onScan={async (input) => {
        if (!libraryId) return null;
        const result = await getDesktopApi().scanImageToolSources?.({ libraryId, ...input });
        return result ? { accepted: result.accepted.map((item) => ({ relativePath: item.relativePath })), rejected: result.rejected } : null;
      }}
      onCreate={async (input) => {
        const api = getDesktopApi();
        if (!libraryId || !api.createImageToolJob) return;
        await api.createImageToolJob({ libraryId, ...input });
        await refreshImageToolJobs();
      }}
      onPause={async (jobId) => { if (libraryId) { await getDesktopApi().pauseImageToolJob?.({ libraryId, jobId }); await refreshImageToolJobs(); } }}
      onResume={async (jobId) => { if (libraryId) { await getDesktopApi().resumeImageToolJob?.({ libraryId, jobId }); await refreshImageToolJobs(); } }}
      onCancel={async (jobId) => { if (libraryId) { await getDesktopApi().cancelImageToolJob?.({ libraryId, jobId }); await refreshImageToolJobs(); } }}
      onRetryItem={async (jobId, itemId) => { if (libraryId) { await getDesktopApi().retryImageToolItem?.({ libraryId, jobId, itemId }); await refreshImageToolJobs(); } }}
      onCancelItem={async (jobId, itemId) => { if (libraryId) { await getDesktopApi().cancelImageToolItem?.({ libraryId, jobId, itemId }); await refreshImageToolJobs(); } }}
      onReadResult={async (path, jobId) => {
        if (!libraryId) return null;
        return getDesktopApi().readImageToolResult?.({ libraryId, jobId, path }) ?? null;
      }}
      onOpenResult={async (path, jobId) => { if (libraryId) await getDesktopApi().openImageToolResult?.({ libraryId, jobId, path }); }}
      onRevealResult={async (path, jobId) => { if (libraryId) await getDesktopApi().revealImageToolResult?.({ libraryId, jobId, path }); }}
      onOpenOutput={async (path, jobId) => { if (libraryId) await getDesktopApi().openImageToolOutput?.({ libraryId, jobId, path }); }}
      onImportResult={async (path, jobId) => { if (libraryId && projectId) await getDesktopApi().importImageToolResult?.({ libraryId, projectId, jobId, path }); }}
      />
    </Suspense>
  );
  const pages: Record<Exclude<View, 'projects'>, ReactNode> = {
    designers: (
      <DesignerLibrary
        locale={locale}
        notify={notify}
        onUseForNew={onUseForNew}
        libraryId={libraryId}
        preview={preview}
        initialProfiles={initialProfiles}
        readOnly={readOnly}
        toolbarActive={active}
        createRequestId={designerCreateRequestId}
        onProfilesChange={onDesignerProfilesChange}
      />
    ),
    assets: (
      <AssetsPage
        locale={locale}
        query={assetQuery}
        type={assetType}
        layout={assetLayout}
        selectedId={selectedAsset}
        onQueryChange={setAssetQuery}
        onTypeChange={setAssetType}
        onLayoutChange={setAssetLayout}
        onSelect={setSelectedAsset}
        libraryId={libraryId}
        preview={preview}
        initialAssets={initialAssets}
        projectId={projectId}
        readOnly={readOnly}
        notify={notify}
        onAssetAction={onAssetAction}
        active={active}
      />
    ),
    connections: <ConnectionsPage
      locale={locale}
      libraryId={libraryId}
      dialogOpen={connectionsDialogOpen}
      onDialogClose={onConnectionsDialogClose}
    />,
    tasks: <TasksPage locale={locale} navigate={navigate} libraryId={libraryId} active={active} />,
    'image-tools': renderImageToolsPage(),
    'image-tool-remove-background': renderImageToolsPage('remove-background'),
    'image-tool-upscale': renderImageToolsPage('upscale'),
    'image-tool-resize': renderImageToolsPage('resize'),
    'image-tool-format-convert': renderImageToolsPage('format-convert'),
    storage: (
      <StoragePage
        locale={locale}
        active={active}
        tab={storageTab}
        onTabChange={setStorageTab}
        libraryId={libraryId}
        readOnly={readOnly}
        notify={notify}
      />
    ),
    settings: (
      <SettingsPage
        locale={locale}
        theme={theme}
        navigate={navigate}
        onThemeChange={onThemeChange}
        onLocaleChange={onLocaleChange}
        notify={notify}
        operatorName={operatorName}
        onOperatorNameChange={onOperatorNameChange}
        libraryId={libraryId}
        readOnly={readOnly}
      />
    ),
  };
  return (
    <>
      {pages[view]}
    </>
  );
};
