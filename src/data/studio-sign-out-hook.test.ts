import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';

import { clearLocalModeData, countSignOutPending, leaveDeviceSession, SignOutCleanupError } from './auth';
import { endDeviceLeaving } from '@/core/device-leaving';
import { createMemoryLocalStore, setLocalStoreForTests, type LocalStore } from './local-store';
import {
  ensureStudioSignOutHookRegistered,
  isStudioPendingUnknown,
  setStudioSignOutLoaderForTests,
} from './studio-sign-out-hook';
import { ACCOUNT_DATA_KEYS, SIGN_OUT_CLEARED_KEYS, STUDIO_OUTBOX_PREFIX } from './studio-storage-keys';
import { studioSignOut, type StudioSignOutImpl } from './studio-sync-registry';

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

/** Device preferences and the market quote cache: not account data, sign-out keeps them. */
const PRESERVED = [
  'viastela.locale.v1',
  'viastela.theme_mode.v4',
  'viastela.market.quotes.v1',
  'viastela.market.color_convention.v1',
  'viastela.market.refresh_sec.v1',
];
/** What a sign-out of user-alpha must leave: the preferences and the other account's unsynced queue. */
const LEFT_AFTER_ALPHA = [...PRESERVED, STUDIO_OUTBOX_PREFIX + 'user-beta'].sort();

async function seedStudioData(outbox: string | null = OPS): Promise<void> {
  for (const key of SIGN_OUT_CLEARED_KEYS) await store.setItem(key, '{"made":"up"}');
  if (outbox !== null) await store.setItem(STUDIO_OUTBOX_PREFIX + 'user-alpha', outbox);
  await store.setItem(STUDIO_OUTBOX_PREFIX + 'user-beta', OPS);
  for (const key of PRESERVED) await store.setItem(key, 'kept');
}

async function keysLeft(): Promise<string[]> {
  return [...(await store.getAllKeys())].sort();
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
    endDeviceLeaving();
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

  for (const stored of ['{}', 'null', '42', '"text"', '{"kind":"upsert_tx"}']) {
    test('a stored queue that is valid JSON but not a list (' + stored + ') is unknown: counts 1, flagged', async () => {
      setStudioSignOutLoaderForTests(async () => {
        throw new Error('Loading chunk failed');
      });
      await seedStudioData(stored);

      await expect(countSignOutPending('user-alpha')).resolves.toBe(1);
      expect(isStudioPendingUnknown()).toBe(true);
    });
  }

  test('a stored empty list is a real 0, not unknown', async () => {
    setStudioSignOutLoaderForTests(async () => {
      throw new Error('Loading chunk failed');
    });
    await seedStudioData('[]');

    await expect(countSignOutPending('user-alpha')).resolves.toBe(0);
    expect(isStudioPendingUnknown()).toBe(false);
  });

  test("without the chunk, a sign-out with nothing pending clears this account's outbox and data keys only: another account's outbox stays", async () => {
    setStudioSignOutLoaderForTests(async () => {
      throw new Error('Loading chunk failed');
    });
    await seedStudioData('[]');

    const result = await leaveDeviceSession('user-alpha', async () => undefined);

    expect(result).toEqual({ status: 'signed-out' });
    expect(await keysLeft()).toEqual(LEFT_AFTER_ALPHA);
    expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-beta')).toBe(OPS);
    for (const key of Object.values(ACCOUNT_DATA_KEYS)) expect(await store.getItem(key)).toBeNull();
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
    expect(await keysLeft()).toEqual(LEFT_AFTER_ALPHA);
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
    expect(await keysLeft()).toEqual(LEFT_AFTER_ALPHA);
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

    // The stub clear removes nothing: the key sweep did not stand in for it, and sign-out does not claim success
    // with the account's data still on the device (the cleanup is verified; device-leaving.ts).
    await expect(leaveDeviceSession('user-alpha', async () => undefined)).rejects.toBeInstanceOf(SignOutCleanupError);

    expect(clear).toHaveBeenCalledWith('user-alpha');
    expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe(OPS);
  });

  test('with the chunk loaded, a count that throws is unknown: 1, never 0', async () => {
    setStudioSignOutLoaderForTests(async () =>
      stubImpl({
        pendingCount: async () => {
          throw new Error('outbox unreadable');
        },
      }),
    );
    await Promise.resolve();

    await expect(countSignOutPending('user-alpha')).resolves.toBe(1);
    expect(isStudioPendingUnknown()).toBe(true);
  });

  describe('real Studio chunk loaded: an outbox that cannot be read is unknown, never 0 (only with a user id)', () => {
    /** A device store that is there but cannot be read at all. */
    function unreadableStore(): LocalStore {
      return {
        getItem: async () => {
          throw new Error('storage read failed');
        },
        setItem: async () => undefined,
        removeItem: async () => undefined,
        getAllKeys: async () => {
          throw new Error('storage read failed');
        },
      };
    }

    test('a single queue that cannot be read (broken JSON), user id: counts 1 and is flagged unknown', async () => {
      setStudioSignOutLoaderForTests(async () => studioSignOut);
      await seedStudioData('{not json');
      await Promise.resolve();

      await expect(countSignOutPending('user-alpha')).resolves.toBe(1);
      expect(isStudioPendingUnknown()).toBe(true);
      expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe('{not json');
    });

    test('a single queue that cannot be read (broken JSON), no user id: stays 0, not flagged, nothing deleted', async () => {
      setStudioSignOutLoaderForTests(async () => studioSignOut);
      await seedStudioData('{not json');
      await Promise.resolve();

      await expect(countSignOutPending(null)).resolves.toBe(0);
      expect(isStudioPendingUnknown()).toBe(false);
      expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe('{not json');
      expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-beta')).toBe(OPS);
    });

    test('the whole store cannot be read, user id: counts 1 and is flagged unknown', async () => {
      setStudioSignOutLoaderForTests(async () => studioSignOut);
      await Promise.resolve();
      setLocalStoreForTests(unreadableStore());

      await expect(countSignOutPending('user-alpha')).resolves.toBe(1);
      expect(isStudioPendingUnknown()).toBe(true);
    });

    test('the whole store cannot be read, no user id: stays 0, not flagged', async () => {
      setStudioSignOutLoaderForTests(async () => studioSignOut);
      await Promise.resolve();
      setLocalStoreForTests(unreadableStore());

      await expect(countSignOutPending(null)).resolves.toBe(0);
      expect(isStudioPendingUnknown()).toBe(false);
    });
  });

  test('no user id (expired session), chunk not loaded: no outbox is counted or deleted, the fixed keys still go', async () => {
    await seedStudioData();
    const authSignOut = jest.fn(async () => undefined);

    await expect(countSignOutPending(null)).resolves.toBe(0);
    await expect(leaveDeviceSession(null, authSignOut)).resolves.toEqual({ status: 'signed-out' });
    await leaveDeviceSession(null, authSignOut, { discardPending: true });

    expect(authSignOut).toHaveBeenCalledTimes(2);
    expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe(OPS);
    expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-beta')).toBe(OPS);
    expect((await keysLeft()).filter((key) => SIGN_OUT_CLEARED_KEYS.includes(key))).toEqual([]);
    for (const key of PRESERVED) expect(await store.getItem(key)).toBe('kept');
  });

  test('no user id (expired session), real Studio chunk loaded: same, no outbox deleted, fixed keys cleared', async () => {
    setStudioSignOutLoaderForTests(async () => studioSignOut);
    await seedStudioData();
    await Promise.resolve();
    const authSignOut = jest.fn(async () => undefined);

    await expect(countSignOutPending(null)).resolves.toBe(0);
    await expect(leaveDeviceSession(null, authSignOut)).resolves.toEqual({ status: 'signed-out' });
    await leaveDeviceSession(null, authSignOut, { discardPending: true });

    expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe(OPS);
    expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-beta')).toBe(OPS);
    expect((await keysLeft()).filter((key) => SIGN_OUT_CLEARED_KEYS.includes(key))).toEqual([]);
  });

  test('a current user id, real Studio chunk loaded: only that account\'s outbox is deleted (discard and clear)', async () => {
    setStudioSignOutLoaderForTests(async () => studioSignOut);
    await seedStudioData();
    await Promise.resolve();

    await leaveDeviceSession('user-alpha', async () => undefined, { discardPending: true });

    expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBeNull();
    expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-beta')).toBe(OPS);
  });

  test('local-mode 「清除」 (clearLocalModeData) runs the same cleanup: the Studio keys go before the chunk is in', async () => {
    await seedStudioData();

    await clearLocalModeData();

    const keys = [...(await store.getAllKeys())];
    expect(keys.filter((key) => SIGN_OUT_CLEARED_KEYS.includes(key) || key.startsWith(STUDIO_OUTBOX_PREFIX))).toEqual([]);
    for (const key of PRESERVED) expect(keys).toContain(key);
  });
  describe.each([
    ['chunk not loaded (count read from storage)', false],
    ['real Studio chunk loaded (countStudioOutboxOps)', true],
  ] as const)('an entry without a recognizable kind is data we cannot interpret: unknown, never silently deleted, %s', (_name, realChunk) => {
    async function prepare(outbox: string): Promise<void> {
      // Not loaded: a chunk that failed to download, so sign-out does not wait on it and the count comes from storage.
      setStudioSignOutLoaderForTests(
        realChunk
          ? async () => studioSignOut
          : async () => {
              throw new Error('Loading chunk failed');
            },
      );
      await seedStudioData(outbox);
      await Promise.resolve();
    }

    const KINDLESS = [
      '[{"id":"a"}]',
      '[{"kind":5}]',
      '[{"kind":null}]',
      '[{}]',
      '[null]',
      '["text"]',
      '[42]',
    ];
    for (const stored of KINDLESS) {
      test('user id, queue ' + stored + ': counts 1, flagged unknown, 「退出登录」 is blocked and nothing is deleted', async () => {
        await prepare(stored);
        const authSignOut = jest.fn(async () => undefined);

        await expect(countSignOutPending('user-alpha')).resolves.toBe(1);
        expect(isStudioPendingUnknown()).toBe(true);
        const result = await leaveDeviceSession('user-alpha', authSignOut);

        expect(result).toEqual({ status: 'blocked', pending: 1 });
        expect(isStudioPendingUnknown()).toBe(true);
        expect(authSignOut).not.toHaveBeenCalled();
        expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe(stored);
        expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-beta')).toBe(OPS);
        for (const key of SIGN_OUT_CLEARED_KEYS) expect(await store.getItem(key)).toBe('{"made":"up"}');
      });
    }

    test('user id, only kind-less entries (several): counts 1, never one per entry, and is flagged unknown', async () => {
      const allKindless = '[{"id":"a"},{"kind":5},null]';
      await prepare(allKindless);

      await expect(countSignOutPending('user-alpha')).resolves.toBe(1);
      expect(isStudioPendingUnknown()).toBe(true);
      expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe(allKindless);
    });

    test('no user id, only kind-less entries: 0 and not flagged', async () => {
      await prepare('[{"id":"a"},{"kind":5},null]');

      await expect(countSignOutPending(null)).resolves.toBe(0);
      expect(isStudioPendingUnknown()).toBe(false);
    });

    test('user id, 2 valid ops + 1 kind-less: N is at least the 2 valid ones AND the number is flagged unknown; blocked, nothing deleted', async () => {
      const mixed = '[{"kind":"upsert_tx"},{"id":"no-kind"},{"kind":"upsert_block"}]';
      await prepare(mixed);
      const authSignOut = jest.fn(async () => undefined);

      const n = await countSignOutPending('user-alpha');
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBe(3);
      expect(isStudioPendingUnknown()).toBe(true);
      // The real chunk would really push the 2 valid ops before blocking (no cloud in a unit test), so the
      // blocked result is checked on the not-loaded path only; the count and the flag are checked on both.
      if (!realChunk) {
        const result = await leaveDeviceSession('user-alpha', authSignOut);
        expect(result).toEqual({ status: 'blocked', pending: 3 });
        expect(isStudioPendingUnknown()).toBe(true);
        expect(authSignOut).not.toHaveBeenCalled();
      }
      expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe(mixed);
    });

    test('no user id, 2 valid ops + 1 kind-less: 0, not flagged, nothing deleted', async () => {
      const mixed = '[{"kind":"upsert_tx"},{"id":"no-kind"},{"kind":"upsert_block"}]';
      await prepare(mixed);

      await expect(countSignOutPending(null)).resolves.toBe(0);
      expect(isStudioPendingUnknown()).toBe(false);
      expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe(mixed);
    });

    test('the unknown flag is per count: a clean queue counted after a kind-less one clears it', async () => {
      await prepare('[{"id":"a"}]');
      await expect(countSignOutPending('user-alpha')).resolves.toBe(1);
      expect(isStudioPendingUnknown()).toBe(true);

      await store.setItem(STUDIO_OUTBOX_PREFIX + 'user-alpha', OPS);
      await expect(countSignOutPending('user-alpha')).resolves.toBe(2);
      expect(isStudioPendingUnknown()).toBe(false);
    });

    test('user id, 「仍然退出」 after the warning: only then is this account\'s queue deleted, the other account\'s stays', async () => {
      await prepare('[{"id":"a"}]');
      const authSignOut = jest.fn(async () => undefined);

      await expect(leaveDeviceSession('user-alpha', authSignOut)).resolves.toEqual({ status: 'blocked', pending: 1 });
      expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe('[{"id":"a"}]');
      await expect(leaveDeviceSession('user-alpha', authSignOut, { discardPending: true })).resolves.toEqual({ status: 'signed-out' });

      expect(authSignOut).toHaveBeenCalledTimes(1);
      expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBeNull();
      expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-beta')).toBe(OPS);
    });

    test('user id, only well-formed ops: still counted one by one, not unknown', async () => {
      await prepare(OPS);

      await expect(countSignOutPending('user-alpha')).resolves.toBe(2);
      expect(isStudioPendingUnknown()).toBe(false);
    });

    test('no user id: a kind-less queue is 0, not flagged, nothing deleted, sign-out goes through', async () => {
      await prepare('[{"id":"a"}]');
      const authSignOut = jest.fn(async () => undefined);

      await expect(countSignOutPending(null)).resolves.toBe(0);
      expect(isStudioPendingUnknown()).toBe(false);
      await expect(leaveDeviceSession(null, authSignOut)).resolves.toEqual({ status: 'signed-out' });
      await leaveDeviceSession(null, authSignOut, { discardPending: true });

      expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe('[{"id":"a"}]');
      expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-beta')).toBe(OPS);
    });
  });
});
