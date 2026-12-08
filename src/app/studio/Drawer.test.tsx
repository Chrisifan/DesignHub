import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';

import { Drawer } from './Drawer';

it('closes a labelled drawer by button, backdrop, and Escape', () => {
  const onClose = vi.fn();
  render(<Drawer open title="素材详情" onClose={onClose}><p>内容</p></Drawer>);

  expect(screen.getByRole('dialog', { name: '素材详情' })).toHaveClass('ui-dialog', 'ui-dialog--drawer');
  fireEvent.click(screen.getByRole('button', { name: '关闭' }));
  fireEvent.click(screen.getByTestId('drawer-backdrop'));
  fireEvent.keyDown(document, { key: 'Escape' });

  expect(onClose).toHaveBeenCalledTimes(3);
});

it('focuses the drawer itself on open instead of showing the close button tooltip', () => {
  render(<Drawer open title="设计师信息" onClose={() => undefined}><p>设计师档案</p></Drawer>);

  expect(screen.getByRole('dialog', { name: '设计师信息' })).toHaveFocus();
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
});

it('mounts the open drawer inside the studio work-area host', () => {
  const { container } = render(
    <div data-drawer-host>
      <Drawer open title="连接配置" onClose={() => undefined}>
        <p>内容</p>
      </Drawer>
    </div>,
  );

  const host = container.firstElementChild;
  expect(host).toHaveAttribute('data-drawer-host');
  expect(host?.querySelector('.ui-drawer-root')).toBeInTheDocument();
  expect(document.body.querySelector(':scope > .ui-drawer-root')).not.toBeInTheDocument();
});

it('renders footer actions outside the independently scrolling content region', () => {
  render(
    <Drawer
      open
      title="连接配置"
      onClose={() => undefined}
      footer={<button type="button">保存配置</button>}
    >
      <p>长内容</p>
    </Drawer>,
  );

  const dialog = screen.getByRole('dialog', { name: '连接配置' });
  const footer = screen.getByRole('button', { name: '保存配置' }).closest('.ui-drawer__footer');
  expect(footer).toBeInTheDocument();
  expect(footer?.parentElement).toBe(dialog);
  expect(footer).not.toBe(dialog.querySelector('.ui-drawer__content'));
});

it('does not render an empty footer when no actions are provided', () => {
  render(<Drawer open title="素材详情" onClose={() => undefined}><p>内容</p></Drawer>);
  expect(screen.getByRole('dialog', { name: '素材详情' }).querySelector('.ui-drawer__footer')).not.toBeInTheDocument();
});

it('applies a content width class to the drawer panel', () => {
  render(<Drawer open title="作品集分析" className="ui-drawer--wide" onClose={() => undefined}><p>内容</p></Drawer>);
  expect(screen.getByRole('dialog', { name: '作品集分析' })).toHaveClass('ui-drawer--wide');
});

it('resets content scrolling when the drawer step changes', () => {
  const { rerender } = render(
    <Drawer open title="作品集分析" contentScrollKey="analyse" onClose={() => undefined}>
      <div style={{ height: 2000 }}>分析结果</div>
    </Drawer>,
  );
  const content = screen.getByRole('dialog', { name: '作品集分析' }).querySelector<HTMLElement>('.ui-drawer__content');
  expect(content).not.toBeNull();
  content!.scrollTop = 640;

  rerender(
    <Drawer open title="作品集分析" contentScrollKey="avatar" onClose={() => undefined}>
      <div style={{ height: 2000 }}>形象生成</div>
    </Drawer>,
  );

  expect(content).toHaveProperty('scrollTop', 0);
});

it('restores focus to the trigger after close', () => {
  const { rerender } = render(<button>春间标志</button>);
  const trigger = screen.getByRole('button', { name: '春间标志' });
  trigger.focus();

  rerender(<><button>春间标志</button><Drawer open title="素材详情" onClose={vi.fn()}><p>内容</p></Drawer></>);
  rerender(<><button>春间标志</button><Drawer open={false} title="素材详情" onClose={vi.fn()}><p>内容</p></Drawer></>);

  expect(screen.getByRole('button', { name: '春间标志' })).toHaveFocus();
});

it('focuses the requested field when the drawer opens', () => {
  render(
    <Drawer
      open
      title="新建项目"
      initialFocusSelector="[data-drawer-initial-focus]"
      onClose={() => undefined}
    >
      <input aria-label="项目名称" data-drawer-initial-focus />
    </Drawer>,
  );

  expect(screen.getByRole('textbox', { name: '项目名称' })).toHaveFocus();
});

it('keeps editing focus across parent updates and uses the latest close callback', () => {
  const previousClose = vi.fn();
  const nextClose = vi.fn();
  const { rerender } = render(<Drawer open title="连接配置" onClose={previousClose}><input aria-label="模型" defaultValue="existing-model" /></Drawer>);
  const input = screen.getByRole('textbox', { name: '模型' });
  input.focus();
  rerender(<Drawer open title="连接配置" onClose={nextClose}><input aria-label="模型" defaultValue="existing-model" /></Drawer>);
  expect(input).toHaveFocus();
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(nextClose).toHaveBeenCalledOnce();
  expect(previousClose).not.toHaveBeenCalled();
});

it('restores focus after a closed drawer opens inside a portal host', () => {
  const Harness = () => {
    const [open, setOpen] = useState(false);
    return (
      <div data-drawer-host>
        <button type="button" onClick={() => setOpen(true)}>新建项目</button>
        <Drawer
          open={open}
          title="新建项目"
          initialFocusSelector="[data-drawer-initial-focus]"
          onClose={() => setOpen(false)}
        >
          <input aria-label="项目名称" data-drawer-initial-focus />
        </Drawer>
      </div>
    );
  };
  render(<Harness />);

  const trigger = screen.getByRole('button', { name: '新建项目' });
  trigger.focus();
  fireEvent.click(trigger);
  expect(screen.getByRole('textbox', { name: '项目名称' })).toHaveFocus();
  fireEvent.keyDown(document, { key: 'Escape' });

  expect(trigger).toHaveFocus();
});
