import { expect, it } from 'vitest';
import { createUpdatePreparation } from './preparation';

it('waits for pending canvas saves and propagates failures before a restart', async () => {
  const preparation = createUpdatePreparation();
  let finish!: () => void;
  const unregister = preparation.register(async () => new Promise<void>((resolve) => { finish = resolve; }));
  let ready = false;
  const pending = preparation.flush().then(() => { ready = true; });
  await Promise.resolve();
  expect(ready).toBe(false);
  finish(); await pending;
  expect(ready).toBe(true);
  unregister();
  preparation.register(async () => { throw new Error('SAVE_FAILED'); });
  await expect(preparation.flush()).rejects.toThrow('SAVE_FAILED');
});
