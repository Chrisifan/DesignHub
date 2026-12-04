import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import type { Locale } from '../i18n';
import type { ConversationImageAttachment } from '../../features/agent/task-service';
import type { TaskRecord } from '../../features/tasks/state';
import { normalizeAnalysisText } from '../../features/agent/visual-context';
import { Button, Icon, IconButton } from './ui';
import { taskFailureMessage } from './task-errors';
import { Tooltip } from './Tooltip';

export type AnalysisPanelAttachment = ConversationImageAttachment & {
  assetId?: string;
  previewUrl: string;
};

export type AnalysisPanelRequest = {
  message: string;
  attachments: AnalysisPanelAttachment[];
};

export type AnalysisPanelProps = {
  locale: Locale;
  message: string;
  attachments: AnalysisPanelAttachment[];
  task?: TaskRecord;
  canGenerate: boolean;
  generationBusy?: boolean;
  collapsed?: boolean;
  onGenerate: (count: 1 | 3) => void;
  onRetry?: () => void;
  onCopyRequest?: (request: AnalysisPanelRequest) => void;
  onExpand?: () => void;
};

type AnalysisBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; items: string[] }
  | { type: 'rule' }
  | { type: 'code'; language?: string; text: string };

const chineseNumerals: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

const imageReferencePattern = /(?:图片|图)\s*(?:[一二三四五六七八九十]|\d+)(?:\s*[（(]\s*asset-[\w-]+\s*[）)])?|asset-[\w-]+/u;

const imageReferenceParts = (value: string): { label: string; ordinal: number; assetId?: string } | undefined => {
  const match = /^(图片|图)\s*([一二三四五六七八九十]|\d+)(?:\s*[（(]\s*(asset-[\w-]+)\s*[）)])?$/u.exec(value);
  if (!match) return undefined;
  const number = /^\d+$/u.test(match[2]!) ? Number(match[2]) : chineseNumerals[match[2]!];
  return Number.isFinite(number) ? { label: `${match[1]}${match[2]}`, ordinal: number, ...(match[3] ? { assetId: match[3] } : {}) } : undefined;
};

const shortAssetId = (assetId: string): string => assetId.length > 22
  ? `${assetId.slice(0, 13)}…${assetId.slice(-5)}`
  : assetId;

const findImageAttachment = (value: string, attachments: AnalysisPanelAttachment[]): AnalysisPanelAttachment | undefined => {
  const parts = imageReferenceParts(value);
  if (parts?.assetId) return attachments.find((candidate) => candidate.assetId === parts.assetId);
  if (parts) return attachments[parts.ordinal - 1];
  return attachments.find((candidate) => candidate.assetId === value);
};

const renderImageReference = (
  value: string,
  attachments: AnalysisPanelAttachment[],
  key: string,
): ReactNode => {
  const parts = imageReferenceParts(value);
  const attachment = findImageAttachment(value, attachments);
  if (!attachment) return value;

  const label = parts?.label ?? (attachment.name || shortAssetId(attachment.assetId ?? value));
  const preview = (
    <span className="workbench-analysis-panel__image-tooltip">
      <img src={attachment.previewUrl} alt={attachment.name} />
      <span>{attachment.name}</span>
    </span>
  );
  return (
    <Tooltip key={key} asChild content={preview}>
      <span
        className="workbench-analysis-panel__image-reference"
        role="link"
        tabIndex={0}
        aria-label={label}
        title={attachment.name}
      >{label}</span>
    </Tooltip>
  );
};

const isRule = (line: string): boolean => /^\s*(?:---+|\*\s*\*\s*\*|___+)\s*$/u.test(line);

const parseAnalysisMarkdown = (value: string): AnalysisBlock[] => {
  const sourceLines = value.replace(/\r\n?/gu, '\n').split('\n');
  const blocks: AnalysisBlock[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];
  let codeLanguage: string | null = null;
  let codeLines: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ type: 'paragraph', text: paragraph.join('\n').trim() });
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list.length > 0) {
      blocks.push({ type: 'list', items: list });
      list = [];
    }
  };

  sourceLines.forEach((line) => {
    const trimmed = line.trim();
    if (codeLanguage !== null) {
      if (/^```\s*$/u.test(trimmed)) {
        blocks.push({ type: 'code', language: codeLanguage || undefined, text: codeLines.join('\n') });
        codeLanguage = null;
        codeLines = [];
      } else {
        codeLines.push(line);
      }
      return;
    }

    const codeFence = /^```(?:\s*(\S+))?\s*$/u.exec(trimmed);
    if (codeFence) {
      flushParagraph();
      flushList();
      codeLanguage = codeFence[1] ?? '';
      codeLines = [];
      return;
    }

    const heading = /^(#{1,6})\s+(.+)$/u.exec(trimmed);
    const listItem = /^(?:[-*+]|\d+[.)])\s+(.+)$/u.exec(trimmed);

    if (!trimmed) {
      flushParagraph();
      flushList();
    } else if (heading) {
      flushParagraph();
      flushList();
      blocks.push({ type: 'heading', level: heading[1].length as 1 | 2 | 3 | 4 | 5 | 6, text: heading[2] });
    } else if (isRule(trimmed)) {
      flushParagraph();
      flushList();
      blocks.push({ type: 'rule' });
    } else if (listItem) {
      flushParagraph();
      list.push(listItem[1]);
    } else {
      flushList();
      paragraph.push(line);
    }
  });

  flushParagraph();
  flushList();
  if (codeLanguage !== null) {
    blocks.push({ type: 'code', language: codeLanguage || undefined, text: codeLines.join('\n') });
  }
  return blocks;
};

const renderInlineMarkdown = (value: string, attachments: AnalysisPanelAttachment[]): ReactNode[] => {
  const imageTokens = value.match(new RegExp(imageReferencePattern.source, 'gu')) ?? [];
  const hasResolvedImageReference = imageTokens.some((token) => Boolean(findImageAttachment(token, attachments)));
  if (!hasResolvedImageReference && !/(?:\*\*[^*]+\*\*|`[^`]+`)/u.test(value)) {
    return [<span key={`plain-${value}`}>{value}</span>];
  }
  const parts = value.split(new RegExp('(\\*\\*[^*]+\\*\\*|`[^`]+`|' + imageReferencePattern.source + ')', 'gu'));
  return parts.map((part, index) => {
    if (imageReferencePattern.test(part)) {
      return renderImageReference(part, attachments, `${index}-${part}`);
    }
    if (/^\*\*[^*]+\*\*$/u.test(part)) {
      const inner = part.slice(2, -2);
      return <strong key={`${index}-${part}`}>{imageReferencePattern.test(inner) ? renderInlineMarkdown(inner, attachments) : inner}</strong>;
    }
    if (/^`[^`]+`$/u.test(part)) {
      return <code key={`${index}-${part}`}>{part.slice(1, -1)}</code>;
    }
    return <span key={`${index}-${part}`}>{part}</span>;
  });
};

const renderAnalysisBlock = (block: AnalysisBlock, index: number, attachments: AnalysisPanelAttachment[]): ReactNode => {
  if (block.type === 'heading') {
    const Heading = `h${block.level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
    return <Heading key={`${block.type}-${index}`}>{renderInlineMarkdown(block.text, attachments)}</Heading>;
  }
  if (block.type === 'list') {
    return <ul key={`${block.type}-${index}`}>{block.items.map((item, itemIndex) => <li key={`${itemIndex}-${item}`}>{renderInlineMarkdown(item, attachments)}</li>)}</ul>;
  }
  if (block.type === 'rule') {
    return <hr key={`${block.type}-${index}`} role="separator" />;
  }
  if (block.type === 'code') {
    return <pre key={`${block.type}-${index}`} data-language={block.language}><code>{block.text}</code></pre>;
  }
  return <p key={`${block.type}-${index}`}>{renderInlineMarkdown(block.text, attachments)}</p>;
};

export const AnalysisMessageBody = ({ text }: { text: string }) => <div className="workbench-analysis-panel__markdown">{parseAnalysisMarkdown(normalizeAnalysisText(text)).map((block, index) => renderAnalysisBlock(block, index, []))}</div>;

export const AnalysisPanel = ({ locale, message, attachments, task, canGenerate, generationBusy = false, collapsed = false, onGenerate, onRetry, onCopyRequest, onExpand }: AnalysisPanelProps) => {
  const [expanded, setExpanded] = useState(false);
  const [requestExpanded, setRequestExpanded] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const progress = normalizeAnalysisText(task?.progressText || task?.result?.text || '');
  const [visibleProgress, setVisibleProgress] = useState(progress);
  const failed = task?.state === 'failed';
  const failureMessage = task ? taskFailureMessage(locale, task) : undefined;
  const running = task?.state === 'queued' || task?.state === 'running';
  const smoothing = visibleProgress !== progress;
  const enhancedRequest = Boolean(onCopyRequest);
  const requestSummary = message.replace(/\s+/gu, ' ').trim();
  const statusId = useId();
  const needsClarification = task?.visualContextPlan?.clarificationRequired === true;
  const missingBrief = !task?.result?.text?.trim();
  const completedStatus = locale === 'zh-CN'
    ? needsClarification
      ? '分析已完成，需确认图片用途后才能生成。请在对话框说明要修改哪张图，或使用参考图新建设计。'
      : missingBrief
        ? '分析未返回有效设计说明，请重新分析。'
        : generationBusy
          ? '分析已完成，图片正在生成，请稍候。'
          : canGenerate ? '分析已完成，可以生成设计稿。' : '分析已完成，暂时无法生成设计稿。'
    : needsClarification
      ? 'Analysis complete, but image roles still need confirmation. Specify which image to edit, or confirm creating a new design from the references. You can also analyze again.'
      : missingBrief
        ? 'No usable design brief was returned. Analyze again.'
        : generationBusy
          ? 'Analysis complete. Image generation is in progress; please wait.'
          : canGenerate ? 'Analysis complete. Ready to generate a design.' : 'Analysis complete. Design generation is currently unavailable.';

  useEffect(() => setRequestExpanded(false), [task?.id]);

  useEffect(() => {
    if (visibleProgress === progress) return undefined;
    if (!progress.startsWith(visibleProgress)) {
      setVisibleProgress(progress);
      return undefined;
    }
    let timer = 0;
    timer = window.setInterval(() => {
      setVisibleProgress((current) => {
        if (current === progress) {
          window.clearInterval(timer);
          return current;
        }
        if (!progress.startsWith(current)) {
          window.clearInterval(timer);
          return progress;
        }
        const remaining = progress.length - current.length;
        const step = Math.max(1, Math.min(12, Math.ceil(remaining / 4)));
        const next = progress.slice(0, current.length + step);
        if (next === progress) window.clearInterval(timer);
        return next;
      });
    }, 16);
    return () => window.clearInterval(timer);
  }, [progress]);

  useLayoutEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
    const bottom = bottomRef.current;
    if (bottom && typeof bottom.scrollIntoView === 'function') {
      bottom.scrollIntoView({ block: 'end' });
    }
  }, [expanded, progress, requestExpanded, visibleProgress, task?.state]);

  const blocks = visibleProgress ? parseAnalysisMarkdown(visibleProgress) : [];
  const streaming = running || smoothing;
  if (collapsed) {
    return (
      <aside className="workbench-analysis-panel workbench-analysis-panel--collapsed" aria-label={locale === 'zh-CN' ? '本轮分析已收起' : 'Current analysis collapsed'}>
        <button type="button" className="workbench-analysis-panel__collapsed-trigger" aria-label={locale === 'zh-CN' ? '展开本轮分析' : 'Expand current analysis'} onClick={onExpand}>
          <span className="workbench-analysis-panel__streaming workbench-analysis-panel__streaming--static" data-testid="collapsed-analysis-dots" aria-hidden="true"><span /><span /><span /></span>
        </button>
      </aside>
    );
  }
  return (
    <aside className="workbench-analysis-panel" aria-label={locale === 'zh-CN' ? '设计分析' : 'Design analysis'}>
      {enhancedRequest ? <>
        <div className="workbench-analysis-panel__header">
          <div className="workbench-analysis-panel__request">
            <p>{locale === 'zh-CN' ? '本轮分析' : 'Current analysis'}</p>
            <strong className="workbench-analysis-panel__request-line" title={message}>{requestSummary ? (() => {
              return imageReferencePattern.test(requestSummary) || /(?:\*\*[^*]+\*\*|`[^`]+`)/u.test(requestSummary)
                ? renderInlineMarkdown(requestSummary, attachments)
                : requestSummary;
            })() : (locale === 'zh-CN' ? '等待输入' : 'Waiting for input')}</strong>
          </div>
          {onCopyRequest && <IconButton name="copy" iconSize={12} label={locale === 'zh-CN' ? '复制到对话框' : 'Copy to conversation'} onClick={() => onCopyRequest({ message, attachments })} />}
          <IconButton
            name="chevron-down"
            iconSize={12}
            className={`workbench-analysis-panel__request-toggle${requestExpanded ? ' is-expanded' : ''}`}
            label={locale === 'zh-CN' ? (requestExpanded ? '收起本轮输入' : '展开本轮输入') : (requestExpanded ? 'Collapse current request' : 'Expand current request')}
            aria-expanded={requestExpanded}
            onClick={() => setRequestExpanded((value) => !value)}
          />
        </div>
        {requestExpanded && <div className="workbench-analysis-panel__request-details" data-testid="analysis-request-details">
          <p>{message}</p>
          {attachments.length > 0 && <div className="workbench-analysis-panel__attachments">{attachments.map((attachment) => <img key={attachment.assetId ?? attachment.previewUrl} src={attachment.previewUrl} alt={attachment.name} />)}</div>}
        </div>}
      </> : <>
        <div className="workbench-analysis-panel__header">
          <div>
            <p>{locale === 'zh-CN' ? '本轮分析' : 'Current analysis'}</p>
            <strong title={message}>{message || (locale === 'zh-CN' ? '等待输入' : 'Waiting for input')}</strong>
          </div>
          {attachments.length > 0 && <IconButton name={expanded ? 'chevron-up' : 'chevron-down'} label={locale === 'zh-CN' ? '展开参考图' : 'Toggle reference images'} onClick={() => setExpanded((value) => !value)} />}
        </div>
      </>}
      {!enhancedRequest && expanded && attachments.length > 0 && (
        <div className="workbench-analysis-panel__attachments">
          {attachments.map((attachment) => <img key={attachment.previewUrl} src={attachment.previewUrl} alt={attachment.name} />)}
        </div>
      )}
      <div ref={bodyRef} className="workbench-analysis-panel__body" aria-live="polite" aria-busy={streaming}>
        {running && !visibleProgress && <div className="workbench-analysis-panel__streaming"><span /><span /><span /></div>}
        {visibleProgress ? <div className="workbench-analysis-panel__markdown">{blocks.map((block, index) => renderAnalysisBlock(block, index, attachments))}{streaming && <span className="workbench-analysis-panel__streaming-caret" aria-hidden="true">▍</span>}</div> : !running && <p className="workbench-analysis-panel__empty">{locale === 'zh-CN' ? '发送需求后，这里会显示设计分析。' : 'Send a request to see the design analysis here.'}</p>}
        {failed && <div className="workbench-analysis-panel__error"><Icon name="circle-alert" size={15} /><span>{failureMessage ?? (locale === 'zh-CN' ? '分析失败，当前线程仍可重试。' : 'Analysis failed. This thread can be retried.')}</span>{onRetry && <Button variant="ghost" icon="rotate-ccw" onClick={onRetry}>{locale === 'zh-CN' ? '重试' : 'Retry'}</Button>}</div>}
        <div ref={bottomRef} aria-hidden="true" />
      </div>
      <div className="workbench-analysis-panel__footer">
        {task?.state === 'completed' && <p id={statusId} className={`workbench-analysis-panel__state${needsClarification || missingBrief ? ' workbench-analysis-panel__state--blocked' : ''}`} role="status">{completedStatus}</p>}
        <div className="workbench-analysis-panel__generate-group">
          {task?.state === 'completed' && (needsClarification || missingBrief) && onRetry && <Button className="workbench-analysis-panel__retry" variant="ghost" icon="rotate-ccw" onClick={onRetry}>{locale === 'zh-CN' ? '重新分析' : 'Analyze again'}</Button>}
          <Button className="workbench-analysis-panel__generate" aria-label={locale === 'zh-CN' ? '生成单张' : 'Generate one'} aria-describedby={task?.state === 'completed' ? statusId : undefined} variant="secondary" icon="image" disabled={!canGenerate} onClick={() => onGenerate(1)}>{locale === 'zh-CN' ? '生成单张' : 'Generate one'}</Button>
          <Button className="workbench-analysis-panel__generate" aria-label={locale === 'zh-CN' ? '生成多张' : 'Generate three'} aria-describedby={task?.state === 'completed' ? statusId : undefined} variant="primary" icon="sparkles" disabled={!canGenerate} onClick={() => onGenerate(3)}>{locale === 'zh-CN' ? '生成多张' : 'Generate three'}</Button>
        </div>
      </div>
    </aside>
  );
};
