import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';

import { clearLocalModeData, leaveDeviceSession } from './auth';
import { createMemoryLocalStore, setLocalStoreForTests, type LocalStore } from './local-store';
import {
  ensureStudioSignOutHookRegistered,
  isStudioPendingUnknown,
  setStudioSignOutLoaderForTests,
} from './studio-sign-out-hook';
import { STUDIO_FIXED_KEYS, STUDIO_OUTBOX_PREFIX } from './studio-storage-keys';
import type { StudioSignOutImpl } from './studio-sync-registry';

/** Studio's chunk is on demand; sign-out must stay safe when it is late or never arrives. */

let store: LocalStore;

const OPS = JSON.stringify([{ kind: 'upsert_tx' }, { kind: 'upsert_block' }]);

function stubImpl(overrides: Partial<StudioSignOutImpl> = {}): StudioSignOutImpl {
  return {
    pendingCount: async () => 0,
    flush: async () => undefined,
    settle: async () => undefined,
    discard: async () => undefined,
    subscribe: () => () => undefined,
    clear: async () => undefined,
    ...overrides,
  };
}

async function seedStudioData(outbox = OPS): Promise<void> {
  for (const key of STUDIO_FIXED_KEYS) await store.setItem(key, '{"made":"up"}');
  await store.setItem(STUDIO_OUTBOX_PREFIX + 'user-alpha', outbox);
  await store.setItem(STUDIO_OUTBOX_PREFIX + 'user-beta', OPS);
  await store.setItem('viastela.locale.v1', 'en');
}

describe('Studio sign-out hook (chunk not loaded)', () => {
  beforeEach(() => {
    store = createMemoryLocalStore();
    setLocalStoreForTests(store);
    // Registration starts a load; never let that be the real Studio import in a unit test.
    setStudioSignOutLoaderForTests(() => new Promise<StudioSignOutImpl>(() => undefined));
    ensureStudioSignOutHookRegistered();
  });
  afterEach(() => {
    jest.useRealTimers();
    setStudioSignOutLoaderForTests(null);
    setLocalStoreForTests(null);
  });

  test('a chunk that fails to load: the queue is still counted from storage, sign-out is blocked and nothing is cleared', async () => {
    setStudioSignOutLoaderForTests(async () => {
      throw new Error('Loading chunk failed');
    });
    await seedStudioData();
    const authSignOut = jest.fn(async () => undefined);

    const result = await leaveDeviceSession('user-alpha', authSignOut);

    expect(result).toEqual({ status: 'blocked', pending: 2 });
    expect(isStudioPendingUnknown()).toBe(false);
    expect(authSignOut).not.toHaveBeenCalled();
    expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe(OPS);
  });

  test('a queue that cannot be read is unknown, never 0: blocked, flagged, nothing cleared', async () => {
    setStudioSignOutLoaderForTests(async () => {
      throw new Error('Loading chunk failed');
    });
    await seedStudioData('{not json');
    const authSignOut = jest.fn(async () => undefined);

    const result = await leaveDeviceSession('user-alpha', authSignOut);

    expect(result.status).toBe('blocked');
    expect(result.status === 'blocked' && result.pending).toBeGreaterThanOrEqual(1);
    expect(isStudioPendingUnknown()).toBe(true);
    expect(authSignOut).not.toHaveBeenCalled();
  });

  test('「仍然退出」 without the chunk drops the outbox and clears every Studio key, and only those', async () => {
    setStudioSignOutLoaderForTests(async () => {
      throw new Error('Loading chunk failed');
    });
    await seedStudioData();
    const authSignOut = jest.fn(async () => undefined);

    const result = await leaveDeviceSession('user-alpha', authSignOut, { discardPending: true });

    expect(result).toEqual({ status: 'signed-out' });
    expect(authSignOut).toHaveBeenCalledTimes(1);
    expect([...(await store.getAllKeys())]).toEqual(['viastela.locale.v1']);
  });

  test('a chunk that never answers: N still comes from storage within the sign-out budget, and the keys go before it loads', async () => {
    jest.useFakeTimers();
    setStudioSignOutLoaderForTests(() => new Promise<StudioSignOutImpl>(() => undefined));
    await seedStudioData();
    const authSignOut = jest.fn(async () => undefined);

    const blocked = leaveDeviceSession('user-alpha', authSignOut);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(await blocked).toEqual({ status: 'blocked', pending: 2 });
    expect(authSignOut).not.toHaveBeenCalled();

    const left = leaveDeviceSession('user-alpha', authSignOut, { discardPending: true });
    await jest.advanceTimersByTimeAsync(30_000);
    expect(await left).toEqual({ status: 'signed-out' });
    expect([...(await store.getAllKeys())]).toEqual(['viastela.locale.v1']);
  });

  test('a chunk that is still downloading when sign-out starts is waited for (within the budget) and its real push and count are used', async () => {
    jest.useFakeTimers();
    const flush = jest.fn(async () => undefined);
    setStudioSignOutLoaderForTests(
      () => new Promise<StudioSignOutImpl>((resolve) => setTimeout(() => resolve(stubImpl({ flush, pendingCount: async () => 3 })), 2_000)),
    );
    await seedStudioData();
    const authSignOut = jest.fn(async () => undefined);

    const pending = leaveDeviceSession('user-alpha', authSignOut);
    await jest.advanceTimersByTimeAsync(30_000);
    const result = await pending;

    expect(flush).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ status: 'blocked', pending: 3 });
    expect(isStudioPendingUnknown()).toBe(false);
  });

  test('a chunk that arrives after the push budget is not used for that push', async () => {
    jest.useFakeTimers();
    const flush = jest.fn(async () => undefined);
    setStudioSignOutLoaderForTests(
      () => new Promise<StudioSignOutImpl>((resolve) => setTimeout(() => resolve(stubImpl({ flush })), 20_000)),
    );

    const pending = leaveDeviceSession('user-alpha', async () => undefined);
    await jest.advanceTimersByTimeAsync(60_000);
    await pending;

    expect(flush).not.toHaveBeenCalled();
  });

  test('with the chunk loaded, clear is the real implementation, not the key sweep', async () => {
    const clear = jest.fn(async (_userId: string | null) => undefined);
    setStudioSignOutLoaderForTests(async () => stubImpl({ clear }));
    await seedStudioData();
    await Promise.resolve();

    await leaveDeviceSession('user-alpha', async () => undefined);

    expect(clear).toHaveBeenCalledWith('user-alpha');
    expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe(OPS);
  });

  test('local-mode 「清除」 (clearLocalModeData) runs the same cleanup: the Studio keys go before the chunk is in', async () => {
    await seedStudioData();

    await clearLocalModeData();

    const keys = [...(await store.getAllKeys())];
    expect(keys.filter((key) => STUDIO_FIXED_KEYS.includes(key) || key.startsWith(STUDIO_OUTBOX_PREFIX))).toEqual([]);
    expect(keys).toContain('viastela.locale.v1');
  });
});
