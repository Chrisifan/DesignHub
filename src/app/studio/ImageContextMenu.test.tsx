import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ImageContextMenu } from './ImageContextMenu';
it('supports keyboard navigation, skips disabled tools and closes before running an action', () => {
  const close = vi.fn();
  const run = vi.fn(() => expect(close).toHaveBeenCalledOnce());
  render(<ImageContextMenu locale="zh-CN" title="图片 2" point={{ x: 200, y: 200 }} onClose={close} actions={[{ id: 'export', label: '导出', icon: 'image', run }, { id: 'disabled', label: '禁用', icon: 'image', disabled: true, run }, { id: 'edit', label: '编辑', icon: 'image', run }]} />);
  expect(screen.getByRole('menuitem', { name: '导出' })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });
  expect(screen.getByRole('menuitem', { name: '编辑' })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Home' });
  expect(screen.getByRole('menuitem', { name: '导出' })).toHaveFocus();
  fireEvent.click(screen.getByRole('menuitem', { name: '导出' }));
  expect(run).toHaveBeenCalledOnce();
});
it('dismisses on Escape and outside presses without triggering an action', () => {
  const close = vi.fn();
  const run = vi.fn();
  render(<ImageContextMenu locale="en" title="Image" point={{ x: 200, y: 200 }} onClose={close} actions={[{ id: 'edit', label: 'Edit', icon: 'image', run }]} />);
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  expect(close).toHaveBeenCalledOnce();
  fireEvent.pointerDown(document.body);
  expect(close).toHaveBeenCalledTimes(2);
  expect(run).not.toHaveBeenCalled();
});
