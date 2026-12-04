import { expect, it, vi } from 'vitest';
import { createProviderQueue, withDeadline } from './execution-policy';

it('aborts a non-cooperative stage at its deadline without aborting the parent task', async () => {
  const parent = new AbortController();
  let child: AbortSignal | undefined;
  await expect(withDeadline(parent.signal, 10, 'TEST_TIMEOUT', async (signal) => { child = signal; return new Promise(() => undefined); })).rejects.toThrow('TEST_TIMEOUT');
  expect(child?.aborted).toBe(true);
  expect(parent.signal.aborted).toBe(false);
});

it('limits concurrent image requests and removes cancelled queued work before execution', async () => {
  const queue = createProviderQueue(1);
  let release!: () => void;
  const first = queue(undefined, () => new Promise<void>((resolve) => { release = resolve; }));
  await vi.waitFor(() => expect(release).toBeDefined());
  const controller = new AbortController();
  const cancelledWork = vi.fn();
  const second = queue(controller.signal, cancelledWork);
  const rejected = expect(second).rejects.toMatchObject({ name: 'AbortError' });
  const thirdWork = vi.fn(async () => 'third');
  const third = queue(undefined, thirdWork);
  controller.abort();
  await rejected;
  expect(thirdWork).not.toHaveBeenCalled();
  release();
  await first;
  await expect(third).resolves.toBe('third');
  expect(cancelledWork).not.toHaveBeenCalled();
});
