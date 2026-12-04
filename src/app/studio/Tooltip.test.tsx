import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { Tooltip } from './Tooltip';

it('shows complete content on hover without a native title', () => {
  render(<Tooltip content="完整规则">省略规则</Tooltip>);
  const trigger = screen.getByText('省略规则');

  expect(trigger).not.toHaveAttribute('title');
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

  fireEvent.mouseEnter(trigger);
  const tooltip = screen.getByRole('tooltip', { hidden: true });
  expect(tooltip).toHaveTextContent('完整规则');
  expect(trigger).toHaveAttribute('aria-describedby', tooltip.id);

  fireEvent.mouseLeave(trigger);
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
});

it('supports keyboard focus and Escape dismissal', () => {
  render(<Tooltip content="完整规则">省略规则</Tooltip>);
  const trigger = screen.getByText('省略规则');

  fireEvent.focus(trigger);
  expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent('完整规则');

  fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

  fireEvent.focus(trigger);
  fireEvent.blur(trigger);
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
});

it('marks side tooltips for toolbar positioning', () => {
  render(<Tooltip content="工具说明" placement="right">工具</Tooltip>);
  const trigger = screen.getByText('工具');

  fireEvent.mouseEnter(trigger);

  expect(screen.getByRole('tooltip', { hidden: true })).toHaveClass('ui-tooltip--right');
});


it('keeps a hoverable tooltip open while moving onto its content and dismisses with Escape', () => {
  vi.useFakeTimers();
  try {
    render(<Tooltip content="长检查说明" hoverable tooltipClassName="review-tooltip">已检查</Tooltip>);
    const trigger = screen.getByText('已检查');
    fireEvent.mouseEnter(trigger);
    const tooltip = screen.getByRole('tooltip', { hidden: true });
    expect(tooltip).toHaveClass('review-tooltip', 'ui-tooltip--hoverable');
    fireEvent.mouseLeave(trigger);
    fireEvent.mouseEnter(tooltip);
    vi.advanceTimersByTime(250);
    expect(screen.getByRole('tooltip', { hidden: true })).toBeInTheDocument();
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull();
  } finally { vi.useRealTimers(); }
});
