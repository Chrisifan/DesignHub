import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Field, IconButton, Modal, Select } from './ui';

const popoverDescriptors = ['showPopover', 'hidePopover'].map((key) => [key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)] as const);
beforeEach(() => {
  // jsdom does not implement the top-layer API used by Electron's Chromium.
  for (const [key] of popoverDescriptors) Object.defineProperty(HTMLElement.prototype, key, { configurable: true, value: vi.fn() });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const [key, descriptor] of popoverDescriptors) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, key, descriptor);
    else Reflect.deleteProperty(HTMLElement.prototype, key);
  }
});

it('keeps the base icon button appearance when a custom class is provided', () => {
  render(<IconButton name="copy" label="Copy" className="custom-control" />);

  const button = screen.getByRole('button', { name: 'Copy' });
  expect(button).toHaveClass('icon-button', 'custom-control');
  expect(button).toHaveAttribute('aria-label', 'Copy');
  expect(button).not.toHaveAttribute('title');
  fireEvent.mouseEnter(button);
  expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent('Copy');
});

it('keeps modal content and actions inside the dedicated scroll surface', () => {
  render(
    <Modal title="Tool" locale="en" onClose={vi.fn()} footer={<div className="dialog-actions"><button type="button">Run</button></div>}>
      <div data-testid="long-content">Content</div>
    </Modal>,
  );

  const dialog = screen.getByRole('dialog');
  const content = dialog.querySelector('.dialog-content');
  expect(dialog).toHaveClass('ui-dialog');
  expect(content).toContainElement(screen.getByTestId('long-content'));
  expect(content?.querySelector('.dialog-actions')).not.toBeInTheDocument();
  expect(dialog.querySelector('.dialog-footer .dialog-actions')).toBeInTheDocument();
  expect(dialog.querySelector('.dialog-heading')).toBeInTheDocument();
});

it('renders an open select menu outside the modal scroll surface', () => {
  render(
    <Modal title="Tool" locale="en" onClose={vi.fn()}>
      <Select
        ariaLabel="Source"
        value="description"
        options={[{ value: 'description', label: 'Description' }, { value: 'asset', label: 'Asset' }]}
        onChange={vi.fn()}
      />
    </Modal>,
  );

  fireEvent.click(screen.getByRole('combobox', { name: 'Source' }));
  const menu = document.querySelector('.ui-select__menu--portal');
  expect(menu).not.toBeNull();
  const portalMenu = menu as HTMLElement;
  expect(portalMenu).toHaveClass('ui-select__menu--portal');
  expect(portalMenu).toHaveAttribute('popover', 'manual');
  expect(portalMenu.parentElement).toBe(screen.getByRole('dialog'));
  expect(portalMenu.closest('.dialog-content')).not.toBeInTheDocument();
});

it('opens a portal select upward when the trigger is near the viewport bottom', () => {
  render(
    <Select
      ariaLabel="Ratio"
      value="original"
      options={[{ value: 'original', label: 'Original' }, { value: 'square', label: '1 : 1' }]}
      onChange={vi.fn()}
    />,
  );

  const trigger = screen.getByRole('combobox', { name: 'Ratio' });
  vi.spyOn(trigger.parentElement!, 'getBoundingClientRect').mockReturnValue({
    x: 100, y: 650, top: 650, right: 160, bottom: 680, left: 100, width: 60, height: 30,
    toJSON: () => ({}),
  });
  vi.stubGlobal('innerHeight', 720);

  fireEvent.click(trigger);

  const menu = document.querySelector('.ui-select__menu--portal') as HTMLElement;
  expect(menu).toHaveClass('is-above');
  expect(Number.parseFloat(menu.style.top)).toBe(650);
});

it('keeps an explicit portal menu width after leaving the select root', () => {
  render(
    <Select
      ariaLabel="Designer"
      value="one"
      options={[{ value: 'one', label: 'One' }, { value: 'two', label: 'Two' }]}
      menuWidth={174}
      menuClassName="designer-menu"
      onChange={vi.fn()}
    />,
  );

  fireEvent.click(screen.getByRole('combobox', { name: 'Designer' }));

  const menu = document.querySelector('.ui-select__menu--portal') as HTMLElement;
  expect(menu).toHaveClass('designer-menu');
  expect(menu.style.width).toBe('174px');
});

it('renders required markers and help triggers for reusable fields', () => {
  render(<Field label="Width" required help="Target width" helpLabel="Show width help"><input aria-label="Width" /></Field>);

  expect(screen.getByText('Width').closest('.ui-field')).toHaveAttribute('data-required', 'true');
  expect(screen.getByRole('img', { name: 'Show width help' })).toBeInTheDocument();
});
