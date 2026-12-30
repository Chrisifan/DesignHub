import { maxProviderAttachmentBytes } from '../../features/providers/image-input-policy';
import { drawingImageCounts, isDrawingImageCount, type DrawingImageCount } from '../../features/agent/drawing-count';
import { useId, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type RefObject } from 'react';

import type { ConversationImageAttachment } from '../../features/agent/task-service';
import type { AgentBudgetKey, AgentBudgetLimits, AgentContextUsage } from '../../features/agent/run-model';
import { isProjectGenerationRatio, projectGenerationRatios, type ProjectGenerationRatio } from '../../features/projects/size';
import type { Locale } from '../i18n';
import { PersonaArtwork } from './PersonaArtwork';
import { localize, type PersonaProfile } from './personas';
import { Icon, IconButton, Modal, Select, t } from './ui';
import { OverlayPresence, PopoverPresence } from './overlay';
import './conversation-dock.css';
import { readImageFile as readSharedImageFile } from '../../features/assets/image-input';
import { ContextUsageMeter } from './ContextUsageMeter';
import type { ProjectDesign } from '../../features/projects/metadata';

export type ConversationDockVariant = 'compact' | 'expanded';

export type ConversationDockAttachment = ConversationImageAttachment & {
  previewUrl: string;
  /** Existing project assets are referenced by ID instead of re-uploaded. */
  assetId?: string;
};

export type ConversationDockApproval = { runId: string; approvalId: string; label: string; currentLimits?: Partial<AgentBudgetLimits>; requestedLimits?: Partial<AgentBudgetLimits> };

type ConversationDockProps = {
  variant: ConversationDockVariant;
  locale: Locale;
  value: string;
  attachments: ConversationDockAttachment[];
  contextUsage?: AgentContextUsage;
  readOnly: boolean;
  busy?: boolean;
  allowBusySubmit?: boolean;
  onStop?: () => void;
  conversationConnected: boolean;
  designer: PersonaProfile | null;
  designerOptions?: PersonaProfile[];
  textareaLabel: string;
  placeholder: string;
  submitLabel: string;
  busyLabel?: string;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  defaultImageCount?: DrawingImageCount;
  onDefaultImageCountChange?: (count: DrawingImageCount) => void;
  generationRatio?: ProjectGenerationRatio;
  onGenerationRatioChange?: (ratio: ProjectGenerationRatio) => void;
  /** Kept for callers that still track managed references; references are intentionally quiet in the dock. */
  referencedAssetCount?: number;
  showGenerate?: boolean;
  generateDisabled?: boolean;
  onValueChange: (value: string) => void;
  onAttachmentsChange: (attachments: ConversationDockAttachment[]) => void;
  onImportImages?: (files: readonly File[]) => Promise<void>;
  canvasDesigns?: readonly ProjectDesign[];
  onCanvasReference?: (design: ProjectDesign, range: { start: number; end: number }) => void;
  onSubmit: () => void;
  onDesignerChange?: (designerId: string) => void;
  onOpenTasks?: () => void;
  onOpenHistory?: () => void;
  onGenerate?: () => void;
  notify: (message: string) => void;
};

export const maxAttachmentCount = 8;
const maxAttachmentBytes = maxProviderAttachmentBytes;

export const ConversationDock = ({
  variant,
  locale,
  value,
  attachments,
  contextUsage,
  readOnly,
  busy = false,
  allowBusySubmit = false,
  onStop,
  designer,
  designerOptions = [],
  textareaLabel,
  placeholder,
  submitLabel,
  busyLabel,
  textareaRef,
  defaultImageCount = 1,
  onDefaultImageCountChange,
  generationRatio = 'original',
  onGenerationRatioChange,
  showGenerate = false,
  generateDisabled = false,
  onValueChange,
  onAttachmentsChange,
  onImportImages,
  canvasDesigns,
  onCanvasReference,
  onSubmit,
  onDesignerChange,
  onOpenTasks,
  onOpenHistory,
  onGenerate,
  notify,
}: ConversationDockProps) => {
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const [previewAttachment, setPreviewAttachment] = useState<ConversationDockAttachment | null>(null);
  const [importing, setImporting] = useState(0);
  const [cursor, setCursor] = useState<number>();
  const [activeReference, setActiveReference] = useState(0);
  const referenceListId = useId();
  const query = canvasDesigns && cursor !== undefined
    ? /(?<![a-zA-Z0-9._%+-])[@＠]([^\s@＠\[\]]*)$/u.exec(value.slice(0, cursor))
    : null;
  const referenceOptions = query ? canvasDesigns!.filter((design) => design.title.toLowerCase().includes(query[1]!.toLowerCase())) : [];
  const activeIndex = Math.min(activeReference, referenceOptions.length - 1);
  const chooseReference = (design: ProjectDesign): void => {
    if (!query || cursor === undefined) return;
    setCursor(undefined);
    onCanvasReference?.(design, { start: query.index, end: cursor });
  };
  const compact = variant === 'compact';
  const showStop = busy && Boolean(onStop) && !value.trim();
  const submitDisabled = busy && !allowBusySubmit || readOnly || importing > 0 || !value.trim();

  const addFiles = async (files: readonly File[]): Promise<void> => {
    const imageFiles = files.filter((file) => file.type.startsWith('image/'));
    if (imageFiles.length !== files.length) {
      notify(t(locale, '只能添加图片文件。', 'Only image files can be attached.'));
    }
    const accepted = (onImportImages ? imageFiles : imageFiles.slice(0, Math.max(0, maxAttachmentCount - attachments.length)))
      .filter((file) => {
        if (file.size <= maxAttachmentBytes) return true;
        notify(t(locale, '图片不能超过 100 MiB。', 'Images must be 100 MiB or smaller.'));
        return false;
      });
    if (!accepted.length) return;
    if (onImportImages) setImporting((count) => count + 1);
    try {
      if (onImportImages) await onImportImages(accepted);
      else {
        const next = await Promise.all(accepted.map(async (file) => {
          const image = await readSharedImageFile(file);
          return { name: image.name, mimeType: image.mimeType, bytes: image.bytes, previewUrl: image.previewUrl } satisfies ConversationDockAttachment;
        }));
        onAttachmentsChange([...attachments, ...next]);
      }
    } catch {
      notify(t(locale, '无法读取图片。', 'The image could not be read.'));
    } finally {
      if (onImportImages) setImporting((count) => count - 1);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (submitDisabled) return;
    onSubmit();
  };
  const paste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = Array.from(event.clipboardData.files);
    if (readOnly || !files.length) return;
    event.preventDefault();
    void addFiles(files);
  };
  const drop = (event: DragEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!readOnly) void addFiles(Array.from(event.dataTransfer.files));
  };
  const availableDesigners = [
    ...(designer && !designerOptions.some((profile) => profile.id === designer.id) ? [designer] : []),
    ...designerOptions.filter((profile) => profile.status !== 'archived'),
  ];
  const renderDesignerAvatar = (profile?: PersonaProfile) => profile
    ? <PersonaArtwork locale={locale} personaId={profile.id} profile={profile} crop="avatar" />
    : <span className="conversation-dock__designer-placeholder"><Icon name="users" size={14} /></span>;
  const designerSelectOptions = [
    {
      value: '',
      label: <span className="conversation-dock__designer-option">{renderDesignerAvatar()}<span>{t(locale, '未设置设计师', 'No designer selected')}</span></span>,
    },
    ...availableDesigners.map((profile) => ({
      value: profile.id,
      label: <span className="conversation-dock__designer-option">{renderDesignerAvatar(profile)}<span>{localize(locale, profile.name)}</span></span>,
    })),
  ];
  return (
    <>
      <form
        className={`conversation-dock conversation-dock--${variant}`}
        aria-label={t(locale, 'AI 操作坞', 'AI command dock')}
        aria-busy={busy}
        onSubmit={submit}
        onDragOver={(event) => event.preventDefault()}
        onDrop={drop}
      >
        {attachments.length > 0 && (
          <div className="conversation-dock__attachments" aria-label={t(locale, '已添加图片', 'Attached images')}>
            {attachments.map((attachment, index) => (
              <div className="conversation-dock__attachment" key={`${attachment.previewUrl}-${index}`}>
                <button
                  type="button"
                  className="conversation-dock__attachment-preview"
                  aria-label={t(locale, `预览 ${attachment.name}`, `Preview ${attachment.name}`)}
                  onClick={() => setPreviewAttachment(attachment)}
                >
                  <img src={attachment.previewUrl} alt="" />
                  <span>{attachment.name}</span>
                </button>
                <IconButton
                  name="x"
                  label={t(locale, `删除 ${attachment.name}`, `Remove ${attachment.name}`)}
                  onClick={() => {
                    onAttachmentsChange(attachments.filter((entry) => entry !== attachment));
                    if (previewAttachment === attachment) setPreviewAttachment(null);
                  }}
                />
              </div>
            ))}
          </div>
        )}
        <div className="conversation-dock__input-wrap">
          <PopoverPresence>{Boolean(query) && !readOnly && (
            <div className="conversation-dock__references" id={referenceListId} role="listbox" aria-label={t(locale, '引用画布图片', 'Reference canvas image')}>
              {referenceOptions.length ? referenceOptions.map((design, index) => (
                <button
                  type="button"
                  key={design.id}
                  id={`${referenceListId}-${index}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={index === activeIndex}
                  title={design.title}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseReference(design)}
                >
                  <Icon name="image" size={14} />
                  <span>{design.title}</span>
                  <small>{design.kind === 'reference' ? t(locale, '参考图', 'Reference') : t(locale, '设计稿', 'Design')}</small>
                </button>
              )) : <span className="conversation-dock__references-empty" role="status">{t(locale, '没有匹配的画布图片', 'No matching canvas images')}</span>}
            </div>
          )}</PopoverPresence>
          <textarea
            ref={textareaRef}
            rows={3}
            value={value}
            disabled={readOnly}
            aria-label={textareaLabel}
            placeholder={placeholder}
            aria-autocomplete={canvasDesigns ? 'list' : undefined}
            aria-controls={query ? referenceListId : undefined}
            aria-activedescendant={query && activeIndex >= 0 ? `${referenceListId}-${activeIndex}` : undefined}
            onChange={(event) => {
              onValueChange(event.currentTarget.value);
              setCursor(event.currentTarget.selectionEnd);
              setActiveReference(0);
            }}
            onSelect={(event) => setCursor(event.currentTarget.selectionStart === event.currentTarget.selectionEnd ? event.currentTarget.selectionEnd : undefined)}
            onBlur={() => setCursor(undefined)}
            onPaste={paste}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (query && event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setCursor(undefined);
                return;
              }
              if (query && referenceOptions.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                event.preventDefault();
                const next = (activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + referenceOptions.length) % referenceOptions.length;
                setActiveReference(next);
                document.getElementById(`${referenceListId}-${next}`)?.scrollIntoView?.({ block: 'nearest' });
                return;
              }
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                if (query) {
                  if (activeIndex >= 0) chooseReference(referenceOptions[activeIndex]!);
                  return;
                }
                if (!submitDisabled) onSubmit();
              }
            }}
          />
        </div>
        {busy && busyLabel && <div className="conversation-dock__status" role="status">{busyLabel}</div>}
        <div className="conversation-dock__toolbar">
          <div className="conversation-dock__toolbar-leading">
            <input
              ref={attachmentInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              disabled={readOnly}
              aria-label={t(locale, '选择图片文件', 'Choose image files')}
              onChange={(event) => {
                void addFiles(Array.from(event.currentTarget.files ?? []));
                event.currentTarget.value = '';
              }}
            />
            <IconButton
              name="plus"
              label={t(locale, '添加图片', 'Add image')}
              disabled={readOnly}
              onClick={() => attachmentInputRef.current?.click()}
            />
            <Select
              className="conversation-dock__ratio-select"
              menuWidth={86}
              menuClassName="conversation-dock__ratio-menu"
              ariaLabel={t(locale, '设计稿比例', 'Design ratio')}
              value={generationRatio}
              options={projectGenerationRatios.map((ratio) => ({
                value: ratio,
                label: ratio === 'original' ? t(locale, '原图', 'Original') : ratio.replace(':', ' : '),
              }))}
              disabled={readOnly}
              onChange={(value) => {
                if (isProjectGenerationRatio(value)) onGenerationRatioChange?.(value);
              }}
            />
            <Select className="conversation-dock__count-select" menuWidth={88} menuClassName="conversation-dock__count-menu" ariaLabel={t(locale, '默认生成张数', 'Default image count')} value={String(defaultImageCount)} options={drawingImageCounts.map((count) => ({ value: String(count), label: t(locale, `${count} 张`, `${count} image${count === 1 ? '' : 's'}`) }))} disabled={readOnly || busy} onChange={(value) => { const count = Number(value); if (isDrawingImageCount(count)) onDefaultImageCountChange?.(count); }} />
            <Select
              className="conversation-dock__designer-select"
              menuWidth={174}
              menuClassName="conversation-dock__designer-menu"
              ariaLabel={t(locale, '设计师', 'Designer')}
              value={designer?.id ?? ''}
              options={designerSelectOptions}
              disabled={readOnly || !onDesignerChange}
              onChange={(value) => onDesignerChange?.(value)}
              renderValue={(option) => renderDesignerAvatar(availableDesigners.find((profile) => profile.id === option?.value))}
            />
          </div>
          <div className="conversation-dock__toolbar-actions">
            {compact && onOpenTasks && <IconButton name="list" label={t(locale, '模型任务', 'Model tasks')} onClick={onOpenTasks} />}
            {compact && onOpenHistory && <IconButton name="history" label={t(locale, '版本历史', 'Version history')} onClick={onOpenHistory} />}
            {compact && showGenerate && onGenerate && (
              <IconButton name="sparkles" label={t(locale, '生成', 'Generate')} disabled={generateDisabled} onClick={onGenerate} />
            )}
            {contextUsage && <ContextUsageMeter usage={contextUsage} locale={locale} />}
            {showStop ? (
              <IconButton className="conversation-dock__send-control" name="square" label={t(locale, '停止', 'Stop')} disabled={readOnly} onClick={onStop} />
            ) : compact ? (
              <IconButton className="conversation-dock__send-control" name="arrow-up" label={submitLabel} disabled={submitDisabled} onClick={onSubmit} />
            ) : (
              <button className="conversation-dock__submit conversation-dock__send-control" type="submit" disabled={submitDisabled} aria-label={submitLabel}>
                <Icon name="arrow-up" size={19} />
              </button>
            )}
          </div>
        </div>
      </form>
      <OverlayPresence>{previewAttachment && (
        <Modal locale={locale} title={previewAttachment.name} onClose={() => setPreviewAttachment(null)} wide>
          <img className="conversation-dock__attachment-full" src={previewAttachment.previewUrl} alt={previewAttachment.name} />
        </Modal>
      )}</OverlayPresence>
    </>
  );
};

const approvalBudgetLabels: Record<AgentBudgetKey, [string, string]> = {
  toolExecutions: ['工具执行', 'Tool executions'], imageCalls: ['图片请求', 'Image requests'], reasoningCalls: ['推理请求', 'Reasoning requests'],
  searches: ['搜索', 'Searches'], extracts: ['页面提取', 'Page extracts'], correctionsPerImage: ['每张修正次数', 'Corrections per image'],
};

export const ConversationApprovalTray = ({ locale, approvals, readOnly, notify, onResolveApproval }: {
  locale: Locale;
  approvals: ConversationDockApproval[];
  readOnly: boolean;
  notify: (message: string) => void;
  onResolveApproval: (approval: ConversationDockApproval, approved: boolean) => Promise<void>;
}) => {
  const [resolvingApprovalId, setResolvingApprovalId] = useState<string>();
  if (!approvals.length) return null;
  const resolveApproval = async (approval: ConversationDockApproval, approved: boolean) => {
    if (resolvingApprovalId || readOnly) return;
    setResolvingApprovalId(approval.approvalId);
    try { await onResolveApproval(approval, approved); }
    catch { notify(t(locale, '确认操作失败，请重试。', 'Could not update the approval. Try again.')); }
    finally { setResolvingApprovalId(undefined); }
  };
  return <div className="project-canvas-approval-tray" role="region" aria-label={t(locale, '待确认操作', 'Actions awaiting approval')}>
    {approvals.map((approval) => <section className="project-canvas-approval-tray__item" key={approval.approvalId}>
      <div className="project-canvas-approval-tray__copy">
        <strong>{approval.label}</strong>
        {approval.requestedLimits && <ul>{(Object.entries(approval.requestedLimits) as Array<[AgentBudgetKey, number]>).map(([key, value]) => <li key={key}>{t(locale, ...approvalBudgetLabels[key])} · {approval.currentLimits?.[key] ?? '–'} → {value}</li>)}</ul>}
      </div>
      <div className="project-canvas-approval-tray__actions">
        <button type="button" disabled={Boolean(resolvingApprovalId) || readOnly} onClick={() => { void resolveApproval(approval, true); }}>{resolvingApprovalId === approval.approvalId ? t(locale, '处理中…', 'Working…') : t(locale, '确认', 'Approve')}</button>
        <button type="button" disabled={Boolean(resolvingApprovalId) || readOnly} onClick={() => { void resolveApproval(approval, false); }}>{t(locale, '拒绝', 'Decline')}</button>
      </div>
    </section>)}
  </div>;
};
