import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useStreamedText } from './use-streamed-text';

it('smooths received bursts across frames, drains the final tail and never replays history', () => {
  const frames = new Map<number, FrameRequestCallback>(); let id = 0;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.set(++id, callback); return id; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((key) => { frames.delete(key); });
  const view = renderHook(({ text, key, live }) => useStreamedText(text, key, live), { initialProps: { text: '已生成', key: 'a', live: true } });
  view.rerender({ text: '已生成海报，保留标题与蓝色构图。', key: 'a', live: true });
  expect(view.result.current).toBe('已生成');
  const tick = () => { const pending = [...frames.values()]; frames.clear(); act(() => { pending.forEach((callback) => callback(performance.now() + 16)); }); };
  tick(); expect(view.result.current.length).toBeGreaterThan(3); expect(view.result.current).not.toBe('已生成海报，保留标题与蓝色构图。');
  view.rerender({ text: '已生成海报，保留标题与蓝色构图。', key: 'a', live: false });
  for (let index = 0; index < 40; index++) tick();
  expect(view.result.current).toBe('已生成海报，保留标题与蓝色构图。');
  view.rerender({ text: '另一轮历史全文', key: 'b', live: false }); expect(view.result.current).toBe('另一轮历史全文');
  view.unmount(); expect(frames.size).toBe(0); vi.restoreAllMocks();
});
