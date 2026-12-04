import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DrawingQuestionCard } from './DrawingQuestion';
const question = { options: ['修改左图', '修改右图'], recommendedOption: '修改左图' };
it('selects an option before sending and retains it when submission fails', async () => {
  const onAnswer = vi.fn().mockResolvedValue(false);
  render(<DrawingQuestionCard locale="zh-CN" question={question} content="要修改哪一张？" disabled={false} onClose={() => undefined} onAnswer={onAnswer} />);
  fireEvent.click(screen.getByRole('button', { name: '修改右图' }));
  expect(onAnswer).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '发送回答' }));
  await waitFor(() => expect(onAnswer).toHaveBeenCalledWith('修改右图'));
  expect(screen.getByRole('button', { name: '修改右图' })).toHaveAttribute('aria-pressed', 'true');
});
it('allows custom answers, skips, and disables duplicate sends', async () => {
  let finish!: (value: boolean) => void;
  const onAnswer = vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve; }));
  render(<DrawingQuestionCard locale="zh-CN" question={question} content="要修改哪一张？" disabled={false} onClose={() => undefined} onAnswer={onAnswer} />);
  fireEvent.change(screen.getByRole('textbox', { name: '自行撰写回复' }), { target: { value: '合并两张' } });
  fireEvent.click(screen.getByRole('button', { name: '发送回答' }));
  expect(onAnswer).toHaveBeenCalledWith('合并两张');
  expect(screen.getByRole('button', { name: '跳过' })).toBeDisabled();
  finish(true);
  await waitFor(() => expect(screen.getByRole('button', { name: '跳过' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: '跳过' }));
  expect(onAnswer).toHaveBeenLastCalledWith('暂时跳过这个问题，请按合理默认继续。');
});
