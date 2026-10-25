import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ToolInspector } from './ToolInspector';

it('renders tool controls from explicit definitions', () => {
  render(<ToolInspector tool="resize" params={{ width: 100, height: 100 }} onToolChange={() => undefined} onParamsChange={() => undefined} />);
  expect(screen.getByRole('spinbutton', { name: /width/i })).toBeTruthy();
  expect(screen.getByRole('spinbutton', { name: /height/i })).toBeTruthy();
});

it('shows a mask editor for regional tools and forwards an applied region', () => {
  const onApply = vi.fn();
  render(<ToolInspector tool="remove-object" params={{}} image={{ width: 100, height: 100 }} onApplyRegion={onApply} onToolChange={() => undefined} onParamsChange={() => undefined} />);
  expect(screen.getByRole('form', { name: /mask editor/i })).toBeTruthy();
  const x = screen.getByLabelText(/x/i);
  expect(x).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/width/i), { target: { value: '20' } });
  fireEvent.change(screen.getByLabelText(/height/i), { target: { value: '20' } });
  fireEvent.click(screen.getByRole('button', { name: /apply mask/i }));
  expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ width: 20, height: 20 }));
});

it('localizes enum values in the parameter controls', () => {
  render(<ToolInspector
    tool="replace-background"
    locale="zh-CN"
    params={{ source: 'description', lighting: 'match-original' }}
    onToolChange={() => undefined}
    onParamsChange={() => undefined}
  />);

  expect(screen.getByLabelText('背景来源')).toHaveAttribute('aria-valuetext', '描述');
  expect(screen.getByLabelText('光线')).toHaveAttribute('aria-valuetext', '匹配原图');
  expect(screen.queryByText('description')).not.toBeInTheDocument();
  expect(screen.queryByText('match-original')).not.toBeInTheDocument();
});

it('only renders the replacement background control for the selected source', () => {
  const { rerender } = render(<ToolInspector
    tool="replace-background"
    locale="zh-CN"
    params={{ source: 'description', prompt: 'A studio', lighting: 'match-original' }}
    onToolChange={() => undefined}
    onParamsChange={() => undefined}
  />);

  expect(screen.getByLabelText('描述')).toBeInTheDocument();
  expect(screen.queryByLabelText('背景素材')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('背景颜色')).not.toBeInTheDocument();

  rerender(<ToolInspector
    tool="replace-background"
    locale="zh-CN"
    params={{ source: 'solid-color', backgroundColor: '#ffffff', lighting: 'match-original' }}
    onToolChange={() => undefined}
    onParamsChange={() => undefined}
  />);

  expect(screen.getByLabelText('背景颜色')).toBeInTheDocument();
  expect(screen.queryByLabelText('描述')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('背景素材')).not.toBeInTheDocument();
});

it('offers existing assets and local image selection for the asset source', () => {
  const onParamsChange = vi.fn();
  const onChooseImage = vi.fn();
  const file = new File(['image'], 'background.png', { type: 'image/png' });
  render(<ToolInspector {...({
    tool: 'replace-background',
    locale: 'zh-CN',
    params: { source: 'asset', lighting: 'match-original' },
    assetOptions: [{ id: 'asset-existing', label: '已有背景' }],
    onChooseImage,
    onToolChange: () => undefined,
    onParamsChange,
  } as Parameters<typeof ToolInspector>[0])} />);

  const assetSelect = screen.getByLabelText('背景素材');
  fireEvent.click(assetSelect);
  const assetMenu = document.querySelector('.ui-select__menu--portal');
  expect(assetMenu).not.toBeNull();
  fireEvent.click((assetMenu as HTMLElement).querySelectorAll('button')[1] as HTMLButtonElement);
  expect(onParamsChange).toHaveBeenCalledWith(expect.objectContaining({ backgroundAssetId: 'asset-existing' }));

  fireEvent.change(screen.getByLabelText('选择图片'), { target: { files: [file] } });
  expect(onChooseImage).toHaveBeenCalledWith(file);
});

it('automatically removes detected watermarks and shows the result actions', async () => {
  const onAutoRunWatermarks = vi.fn(async () => ({ assetId: 'asset-result', url: 'data:image/png;base64,result' }));
  const onConfirmWatermark = vi.fn();
  render(<ToolInspector
    tool="remove-watermark"
    params={{ rightsConfirmed: 'confirmed', feather: 10 }}
    image={{ width: 1000, height: 500 }}
    onToolChange={() => undefined}
    onParamsChange={() => undefined}
    onDetectWatermarks={async () => [{ x: 0.1, y: 0.2, width: 0.3, height: 0.1 }]}
    onAutoRunWatermarks={onAutoRunWatermarks}
    onConfirmWatermark={onConfirmWatermark}
    imagePreviewUrl="data:image/png;base64,preview"
  />);

  const result = await screen.findByRole('img', { name: 'Watermark removal result' });
  expect(result).toHaveAttribute('src', 'data:image/png;base64,result');
  expect(onAutoRunWatermarks).toHaveBeenCalledWith([{ x: 100, y: 100, width: 300, height: 50 }]);
  expect(screen.getByRole('button', { name: 'Adjust region' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Confirm and add to canvas' })).toBeInTheDocument();
  expect(screen.queryByRole('form', { name: 'Mask editor' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm and add to canvas' }));
  expect(onConfirmWatermark).toHaveBeenCalledOnce();
});

it('reveals manual adjustment only after the result action is selected', async () => {
  const onApplyRegion = vi.fn();
  const onAutoRunWatermarks = vi.fn(async () => ({ assetId: 'asset-result', url: 'data:image/png;base64,result' }));
  render(<ToolInspector
    tool="remove-watermark"
    params={{ rightsConfirmed: 'confirmed', feather: 10 }}
    image={{ width: 1000, height: 500 }}
    imagePreviewUrl="data:image/png;base64,preview"
    onToolChange={() => undefined}
    onParamsChange={() => undefined}
    onApplyRegion={onApplyRegion}
    onDetectWatermarks={async () => [{ x: 0.1, y: 0.2, width: 0.3, height: 0.1 }]}
    onAutoRunWatermarks={onAutoRunWatermarks}
  />);

  expect(await screen.findByRole('img', { name: 'Watermark removal result' })).toBeInTheDocument();
  expect(onAutoRunWatermarks).toHaveBeenCalledWith([{ x: 100, y: 100, width: 300, height: 50 }]);
  expect(screen.getByRole('button', { name: 'Adjust region' })).toBeInTheDocument();
  expect(screen.queryByRole('form', { name: 'Mask editor' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Adjust region' }));
  expect(screen.getByRole('form', { name: 'Mask editor' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Select watermark region 1' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Select watermark region 1' }));
  expect(onApplyRegion).toHaveBeenCalledWith({ x: 100, y: 100, width: 300, height: 50 });
});

it('shows an AI recognition overlay while detection is running', async () => {
  let resolveDetection: ((regions: { x: number; y: number; width: number; height: number }[]) => void) | undefined;
  const onDetectWatermarks = vi.fn(() => new Promise<{ x: number; y: number; width: number; height: number }[]>((resolve) => { resolveDetection = resolve; }));
  render(<ToolInspector
    tool="remove-watermark"
    params={{ rightsConfirmed: 'confirmed', feather: 10 }}
    image={{ width: 1000, height: 500 }}
    imagePreviewUrl="data:image/png;base64,preview"
    onToolChange={() => undefined}
    onParamsChange={() => undefined}
    onDetectWatermarks={onDetectWatermarks}
  />);
  expect(await screen.findByRole('status')).toHaveTextContent('Removing watermarks with AI');
  resolveDetection?.([]);
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('No watermark detected'));
});

it('keeps manual selection available when AI detection returns no candidates', async () => {
  render(<ToolInspector
    tool="remove-watermark"
    params={{ rightsConfirmed: 'confirmed', feather: 10 }}
    image={{ width: 100, height: 100 }}
    onToolChange={() => undefined}
    onParamsChange={() => undefined}
    onDetectWatermarks={async () => []}
  />);
  expect(await screen.findByRole('status')).toHaveTextContent('No watermark detected');
  expect(screen.getByRole('form', { name: 'Mask editor' })).toBeInTheDocument();
});

it('localizes expansion and crop modes', () => {
  const { unmount } = render(<ToolInspector
    tool="expand"
    locale="zh-CN"
    params={{ mode: 'original-scene', top: 0, right: 0, bottom: 0, left: 0 }}
    onToolChange={() => undefined}
    onParamsChange={() => undefined}
  />);
  expect(screen.getByLabelText('模式')).toHaveAttribute('aria-valuetext', '保持原场景');
  unmount();

  render(<ToolInspector
    tool="smart-crop"
    locale="zh-CN"
    params={{ width: 100, height: 100, focus: 'subject' }}
    onToolChange={() => undefined}
    onParamsChange={() => undefined}
  />);
  expect(screen.getByLabelText('焦点')).toHaveAttribute('aria-valuetext', '主体');
});

it('marks parameter and mask sections so regional controls can keep a stable layout', () => {
  const { container } = render(<ToolInspector
    tool="remove-object"
    locale="zh-CN"
    params={{ feather: 10 }}
    image={{ width: 100, height: 100 }}
    onToolChange={() => undefined}
    onParamsChange={() => undefined}
  />);

  expect(container.querySelector('.tool-inspector')).toBeInTheDocument();
  expect(container.querySelector('.tool-inspector__fields')).toBeInTheDocument();
  expect(container.querySelector('.canvas-mask-editor')).toHaveClass('tool-inspector__mask-editor');
});

it('marks required parameters and exposes localized help tooltips', () => {
  render(<ToolInspector
    tool="smart-crop"
    locale="zh-CN"
    params={{ width: 100, height: 100, focus: 'subject' }}
    onToolChange={() => undefined}
    onParamsChange={() => undefined}
  />);

  expect(screen.getByLabelText('宽度').closest('.ui-field')).toHaveAttribute('data-required', 'true');
  expect(screen.getByLabelText('高度').closest('.ui-field')).toHaveAttribute('data-required', 'true');
  const help = screen.getByRole('img', { name: '查看宽度帮助' });
  fireEvent.mouseEnter(help);
  expect(document.querySelector('[role="tooltip"]')).toHaveTextContent('输出图片的目标宽度。');
});

it('can render its fields without putting actions into the scrollable content', () => {
  const { container } = render(<ToolInspector
    tool="resize"
    params={{ width: 100, height: 100 }}
    hideActions
    onToolChange={() => undefined}
    onParamsChange={() => undefined}
  />);

  expect(container.querySelector('.tool-inspector .dialog-actions')).not.toBeInTheDocument();
});
