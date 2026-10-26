import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { AnalysisPanel } from './AnalysisPanel';

const task = (progressText: string) => ({
  id: 'analysis-1',
  requestId: 'request-1',
  state: 'running' as const,
  cancelRequested: false,
  attempt: 1,
  capability: 'conversation' as const,
  progressText,
});

const attachment = {
  assetId: 'asset-1',
  name: 'reference.png',
  mimeType: 'image/png',
  bytes: new Uint8Array([1, 2, 3]),
  previewUrl: 'data:image/png;base64,AQID',
};

const renderPanel = (progressText: string) => render(
  <AnalysisPanel
    locale="zh-CN"
    message="生成一个春季市集主视觉"
    attachments={[]}
    task={task(progressText)}
    canGenerate={false}
    onGenerate={vi.fn()}
  />,
);

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  vi.useRealTimers();
});

it('renders streamed markdown as structured analysis content', () => {
  renderPanel('## 设计方向\n\n使用 **暖色** 层次。\n\n- 保留留白\n- 强化标题\n\n---\n\n#### 结构化建议\n\n```text\n活动时间\n9月15日—9月17日 17:00\n```');

  expect(screen.getByRole('heading', { level: 2, name: '设计方向' })).toBeInTheDocument();
  expect(screen.getByText('暖色')).toBeInTheDocument();
  expect(screen.getByText('暖色').tagName).toBe('STRONG');
  expect(screen.getByRole('list')).toBeInTheDocument();
  expect(screen.getByRole('list').querySelectorAll('li')).toHaveLength(2);
  expect(screen.getByRole('separator')).toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 4, name: '结构化建议' })).toBeInTheDocument();
  const code = document.querySelector('.workbench-analysis-panel__markdown pre code');
  expect(code).toBeInTheDocument();
  expect(code?.textContent).toBe('活动时间\n9月15日—9月17日 17:00');
  expect(screen.queryByText('## 设计方向')).not.toBeInTheDocument();
});

it('renders image references as previewable links and hides raw asset ids', () => {
  render(
    <AnalysisPanel
      locale="zh-CN"
      message="attachment diagnostic"
      attachments={[attachment]}
      task={task('以图一（asset-1）为编辑目标。')}
      canGenerate={false}
      onGenerate={vi.fn()}
    />,
  );

  const reference = screen.getByRole('link', { name: '图一' });
  expect(reference).toBeInTheDocument();
  expect(screen.queryByText('asset-1')).not.toBeInTheDocument();

  fireEvent.mouseEnter(reference);
  expect(document.querySelector('.ui-tooltip')).toContainElement(document.querySelector('.ui-tooltip img'));
  expect(document.querySelector('.ui-tooltip img')).toHaveAttribute('alt', 'reference.png');
});

it('turns a bare asset id into a readable image name reference', () => {
  render(
    <AnalysisPanel
      locale="zh-CN"
      message="attachment diagnostic"
      attachments={[attachment]}
      task={task('参考 asset-1 的构图。')}
      canGenerate={false}
      onGenerate={vi.fn()}
    />,
  );

  expect(screen.getByRole('link', { name: 'reference.png' })).toBeInTheDocument();
  expect(screen.queryByText('asset-1')).not.toBeInTheDocument();
});

it('renders the brief instead of a persisted structured response envelope', () => {
  renderPanel(JSON.stringify({
    brief: '将人物抠图置于真实、绚丽的极光夜空前。',
    visualContext: {
      version: 1,
      items: [
        { assetId: 'asset-person', roles: ['edit-target', 'visual-anchor', 'visual-reference'], confidence: 0.92 },
        { assetId: 'asset-background', roles: ['edit-target', 'visual-reference'], confidence: 1 },
      ],
      clarificationRequired: false,
    },
    releasedAssets: [],
  }));

  expect(screen.getByText('将人物抠图置于真实、绚丽的极光夜空前。')).toBeInTheDocument();
  expect(screen.queryByText(/visualContext/)).not.toBeInTheDocument();
  expect(screen.queryByText(/releasedAssets/)).not.toBeInTheDocument();
});

it('keeps the analysis view following the latest streamed content', () => {
  const { rerender } = renderPanel('第一段');
  expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();

  vi.mocked(HTMLElement.prototype.scrollIntoView).mockClear();
  rerender(
    <AnalysisPanel
      locale="zh-CN"
      message="生成一个春季市集主视觉"
      attachments={[]}
      task={task('第一段\n\n第二段')}
      canGenerate={false}
      onGenerate={vi.fn()}
    />,
  );

  expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();
});

it('smooths a newly received stream chunk instead of replacing the whole analysis at once', () => {
  vi.useFakeTimers();
  const { rerender } = renderPanel('第一段');
  rerender(
    <AnalysisPanel
      locale="zh-CN"
      message="生成一个春季市集主视觉"
      attachments={[]}
      task={task('第一段\n\n第二段完整内容')}
      canGenerate={false}
      onGenerate={vi.fn()}
    />,
  );

  expect(screen.getByText('第一段')).toBeInTheDocument();
  expect(screen.queryByText('第二段完整内容')).not.toBeInTheDocument();
  act(() => { vi.advanceTimersByTime(500); });
  expect(screen.getByText('第二段完整内容')).toBeInTheDocument();
});

it('keeps the body as the independently scrolling analysis region', () => {
  renderPanel('一段很长的分析');
  const body = document.querySelector('.workbench-analysis-panel__body');
  expect(body).toBeInTheDocument();
  expect(body).toHaveAttribute('aria-live', 'polite');
});

it('offers explicit single and multi-image generation actions', () => {
  const onGenerate = vi.fn();
  render(
    <AnalysisPanel
      locale="zh-CN"
      message="生成一个春季市集主视觉"
      attachments={[]}
      task={task('分析完成')}
      canGenerate
      onGenerate={onGenerate}
    />,
  );

  expect(screen.getByRole('button', { name: '生成单张' })).toHaveClass('workbench-analysis-panel__generate');
  expect(screen.getByRole('button', { name: '生成多张' })).toHaveClass('workbench-analysis-panel__generate');
  fireEvent.click(screen.getByRole('button', { name: '生成单张' }));
  fireEvent.click(screen.getByRole('button', { name: '生成多张' }));
  expect(onGenerate).toHaveBeenNthCalledWith(1, 1);
  expect(onGenerate).toHaveBeenNthCalledWith(2, 3);
});

it('explains missing image roles instead of promising generation after analysis completes', () => {
  const onRetry = vi.fn();
  render(<AnalysisPanel locale="zh-CN" message="参考两张图新建海报" attachments={[]}
    task={{ ...task('海报设计说明'), state: 'completed', result: { text: '海报设计说明' }, visualContextPlan: { version: 1, items: [], clarificationRequired: true } }}
    canGenerate={false} onGenerate={vi.fn()} onRetry={onRetry} />);

  expect(screen.getByRole('status')).toHaveTextContent('请在对话框说明');
  expect(screen.getByRole('status')).toHaveTextContent('新建设计');
  expect(screen.queryByText('对话理解完成，可以生成设计稿。')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '生成单张' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '重新分析' }));
  expect(onRetry).toHaveBeenCalledOnce();
});

it('does not promise generation when a completed analysis has no design brief', () => {
  render(<AnalysisPanel locale="zh-CN" message="需求" attachments={[]}
    task={{ ...task(''), state: 'completed' }} canGenerate={false} onGenerate={vi.fn()} />);
  expect(screen.getByRole('status')).toHaveTextContent('未返回有效设计说明');
  expect(screen.queryByText('对话理解完成，可以生成设计稿。')).not.toBeInTheDocument();
});

it.each(['zh-CN', 'en'] as const)('explains why completed analysis is waiting for image generation (%s)', (locale) => {
  render(<AnalysisPanel locale={locale} message="需求" attachments={[]}
    task={{ ...task('设计说明'), state: 'completed', result: { text: '设计说明' } }}
    canGenerate={false} generationBusy onGenerate={vi.fn()} />);
  expect(screen.getByRole('status')).toHaveTextContent(locale === 'zh-CN' ? '图片正在生成' : 'generation is in progress');
  expect(screen.getByRole('button', { name: locale === 'zh-CN' ? '生成单张' : 'Generate one' })).toBeDisabled();
});

it('shows the stable failure reason for a failed analysis task', () => {
  render(
    <AnalysisPanel
      locale="zh-CN"
      message="生成一个春季市集主视觉"
      attachments={[]}
      task={{ ...task(''), state: 'failed', errorCode: 'EMPTY_PROVIDER_RESPONSE' }}
      canGenerate={false}
      onGenerate={vi.fn()}
      onRetry={vi.fn()}
    />,
  );

  expect(screen.getByText('模型返回空响应（EMPTY_PROVIDER_RESPONSE）')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
});

it('does not expose an unknown task error code', () => {
  render(
    <AnalysisPanel
      locale="zh-CN"
      message="生成一个春季市集主视觉"
      attachments={[]}
      task={{ ...task(''), state: 'failed', errorCode: 'UPSTREAM_PRIVATE_DETAIL' }}
      canGenerate={false}
      onGenerate={vi.fn()}
      onRetry={vi.fn()}
    />,
  );

  expect(screen.queryByText(/UPSTREAM_PRIVATE_DETAIL/u)).not.toBeInTheDocument();
  expect(screen.getByText('分析失败，当前线程仍可重试。')).toBeInTheDocument();
});

it('shows one request line until the user expands its text and images', () => {
  render(
    <AnalysisPanel
      locale="zh-CN"
      message={'第一行需求\n第二行补充'}
      attachments={[attachment]}
      task={task('分析内容')}
      canGenerate={false}
      onGenerate={vi.fn()}
      onCopyRequest={vi.fn()}
    />,
  );

  expect(screen.getByText('第一行需求 第二行补充')).toHaveClass('workbench-analysis-panel__request-line');
  expect(screen.queryByRole('img', { name: 'reference.png' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '展开本轮输入' }).querySelector('.ui-icon')).toHaveStyle({
    maskImage: 'url(./icons/chevron-down.svg)',
  });

  fireEvent.click(screen.getByRole('button', { name: '展开本轮输入' }));

  expect(screen.getByTestId('analysis-request-details')).toHaveTextContent('第一行需求 第二行补充');
  expect(screen.getByRole('img', { name: 'reference.png' })).toBeVisible();
});

it('copies the current request payload without rendering a panel collapse button', () => {
  const onCopyRequest = vi.fn();
  render(
    <AnalysisPanel
      locale="zh-CN"
      message="生成春季主视觉"
      attachments={[attachment]}
      task={task('分析内容')}
      canGenerate={false}
      onGenerate={vi.fn()}
      onCopyRequest={onCopyRequest}
    />,
  );

  fireEvent.click(screen.getByRole('button', { name: '复制到对话框' }));

  expect(onCopyRequest).toHaveBeenCalledWith({ message: '生成春季主视觉', attachments: [attachment] });
  expect(screen.queryByRole('button', { name: '收起本轮分析' })).not.toBeInTheDocument();
});

it('uses small icons for the two analysis header actions', () => {
  render(
    <AnalysisPanel
      locale="zh-CN"
      message="生成春季主视觉"
      attachments={[]}
      task={task('分析内容')}
      canGenerate={false}
      onGenerate={vi.fn()}
      onCopyRequest={vi.fn()}
    />,
  );

  const header = document.querySelector('.workbench-analysis-panel__header');
  expect(header).not.toBeNull();

  const actions = within(header as HTMLElement).getAllByRole('button');
  expect(actions).toHaveLength(2);
  actions.forEach((action) => {
    expect(action.querySelector('.ui-icon')).toHaveStyle({ width: '12px', height: '12px' });
  });
});

it('uses the static dots themselves to expand the collapsed panel', () => {
  const onExpand = vi.fn();
  render(
    <AnalysisPanel
      locale="zh-CN"
      message="生成春季主视觉"
      attachments={[]}
      task={task('分析内容')}
      canGenerate={false}
      onGenerate={vi.fn()}
      collapsed
      onExpand={onExpand}
    />,
  );

  const dots = screen.getByTestId('collapsed-analysis-dots');
  expect(dots.children).toHaveLength(3);
  expect(dots).toHaveClass('workbench-analysis-panel__streaming--static');
  expect(dots.closest('.workbench-analysis-panel')).toHaveClass('workbench-analysis-panel--collapsed');
  expect(screen.queryByText('分析内容')).not.toBeInTheDocument();
  const expandButton = screen.getByRole('button', { name: '展开本轮分析' });
  expect(expandButton).toContainElement(dots);
  expect(expandButton.querySelector('.ui-icon')).not.toBeInTheDocument();
  fireEvent.click(expandButton);
  expect(onExpand).toHaveBeenCalledOnce();
});
