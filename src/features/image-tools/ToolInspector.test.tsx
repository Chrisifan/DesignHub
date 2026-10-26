import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ToolInspector } from './ToolInspector';

it('renders tool controls from explicit definitions', () => {
  render(<ToolInspector tool="resize" params={{ width: 100, height: 100 }} onToolChange={() => undefined} onParamsChange={() => undefined} />);
  expect(screen.getByRole('spinbutton', { name: /width/i })).toBeTruthy();
  expect(screen.getByRole('spinbutton', { name: /height/i })).toBeTruthy();
});

it('renders descriptive tool fields as multiline textareas', () => {
  render(<ToolInspector tool="inpaint" params={{ prompt: 'Keep the sky' }} onToolChange={() => undefined} onParamsChange={() => undefined} />);
  expect(screen.getByRole('textbox', { name: 'Prompt' }).tagName).toBe('TEXTAREA');
});

it('shows a multi-region editor for regional tools', () => {
  const onApply = vi.fn();
  render(<ToolInspector tool="inpaint" params={{}} image={{ width: 100, height: 100 }} onApplyRegion={onApply} onToolChange={() => undefined} onParamsChange={() => undefined} />);
  expect(screen.getByRole('form', { name: 'Region selection' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Select regions' }));
  expect(screen.getByText(/Drag on the image/)).toBeInTheDocument();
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
  fireEvent.click(screen.getByRole('option', { name: '已有背景' }));
  expect(onParamsChange).toHaveBeenCalledWith(expect.objectContaining({ backgroundAssetId: 'asset-existing' }));

  fireEvent.change(screen.getByLabelText('选择图片'), { target: { files: [file] } });
  expect(onChooseImage).toHaveBeenCalledWith(file);
});

it('keeps the watermark fallback image hidden until region selection is opened', () => {
  render(<ToolInspector
    tool="remove-watermark"
    params={{ rightsConfirmed: 'confirmed', feather: 10 }}
    image={{ width: 1000, height: 500 }}
    imagePreviewUrl="data:image/png;base64,preview"
    onToolChange={() => undefined}
    onParamsChange={() => undefined}
  />);
  expect(screen.queryByRole('img', { name: 'Source image for region selection' })).not.toBeInTheDocument();
  expect(screen.queryByRole('img', { name: 'Source image' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Select regions' }));
  expect(screen.getByRole('img', { name: 'Source image for region selection' })).toHaveAttribute('src', 'data:image/png;base64,preview');
  fireEvent.click(screen.getByRole('button', { name: 'Select regions' }));
  expect(screen.queryByRole('img', { name: 'Source image for region selection' })).not.toBeInTheDocument();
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
    tool="inpaint"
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
