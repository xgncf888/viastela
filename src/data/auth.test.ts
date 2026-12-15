import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';

import {
  clearLocalModeData,
  countSignOutPending,
  registerSignOutCleanup,
  registerSignOutPending,
  SIGN_OUT_FLUSH_TIMEOUT_MS,
  takeExplicitLeave,
  enterLocalMode,
  getAuthenticatedRemoteSession,
  hasStoredCloudSession,
  isLocalModeSelected,
  isLocalOnlySession,
  leaveDeviceSession,
  leaveLocalMode,
  requireRemoteUserId,
  signOut,
} from './auth';
import { accountWriteSignal } from './account-writes';
import { localListWeightRecords, localUpsertWeightRecord } from './local-db';
import { createMemoryLocalStore, setLocalStoreForTests } from './local-store';
import { clearQuoteCache, readCachedQuotes, writeCachedQuotes, cachedQuote } from './quoteCache';

declare const process: { cwd(): string; env: Record<string, string | undefined> };
declare function require(id: 'fs'): {
  readFileSync(file: string, encoding: 'utf8'): string;
  existsSync(file: string): boolean;
};
declare function require(id: 'path'): { join(...parts: string[]): string };

function installLocalStorage(): void {
  const store = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => (store.has(key) ? (store.get(key) ?? null) : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: localStorage });
}

beforeEach(() => {
  installLocalStorage();
  setLocalStoreForTests(createMemoryLocalStore());
});

afterEach(async () => {
  await signOut().catch(() => {});
  await clearQuoteCache();
  setLocalStoreForTests(null);
});

test('sign-out clears the current user cache even when auth.signOut throws', async () => {
  const quote = cachedQuote({
    symbol: 'AAA',
    price: 11,
    currency: 'USD',
    as_of: '2026-01-01T00:00:00.000Z',
    status: 'fresh',
    source: 'finnhub',
  });
  await writeCachedQuotes('user-a', [quote]);
  await writeCachedQuotes('user-b', [
    cachedQuote({
      symbol: 'BBB',
      price: 4,
      currency: 'USD',
      as_of: '2026-01-01T00:00:00.000Z',
      status: 'fresh',
      source: 'finnhub',
    }),
  ]);
  await expect(
    leaveDeviceSession('user-a', async () => {
      throw new Error('sign-out failed');
    }),
  ).rejects.toThrow('sign-out failed');
  await expect(readCachedQuotes('user-a')).resolves.toEqual([]);
  expect((await readCachedQuotes('user-b')).map((item) => item.symbol)).toEqual(['BBB']);
});

test('isLocalOnlySession distinguishes fake local session from real user session', () => {
  expect(isLocalOnlySession(null)).toBe(false);
  expect(
    isLocalOnlySession({
      userId: '00000000-0000-4000-8000-000000000001',
      email: 'local@device.offline',
    }),
  ).toBe(true);
  expect(
    isLocalOnlySession({
      userId: '11111111-1111-4111-8111-111111111111',
      email: 'yifeng@example.com',
    }),
  ).toBe(false);
});

test('local mode blocks getAuthenticatedRemoteSession and requireRemoteUserId', async () => {
  const localSess = enterLocalMode();
  expect(isLocalOnlySession(localSess)).toBe(true);
  await expect(getAuthenticatedRemoteSession()).resolves.toBeNull();
  await expect(requireRemoteUserId()).rejects.toThrow('Not signed in');
});

test('standalone, shell=native, and app: do not turn local mode on by themselves', () => {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: {
        search: '?shell=native',
        protocol: 'app:',
        hostname: 'appassets.androidplatform.net',
      },
      navigator: { standalone: true },
    },
  });
  expect(isLocalModeSelected()).toBe(false);
  expect(localStorage.getItem('viastela.local_mode')).toBeNull();
  expect(enterLocalMode()?.userId).toBe('00000000-0000-4000-8000-000000000001');
  expect(localStorage.getItem('viastela.local_mode')).toBe('1');
});

test('production builds ignore a stored local-mode flag', () => {
  const dev = globalThis as { __DEV__?: boolean };
  const previous = dev.__DEV__;
  dev.__DEV__ = false;
  try {
    localStorage.setItem('viastela.local_mode', '1');
    expect(isLocalModeSelected()).toBe(false);
    expect(enterLocalMode()).toBeNull();
  } finally {
    dev.__DEV__ = previous;
  }
});

test('real-session detection uses the configured client storage key', () => {
  const previous = process.env.EXPO_PUBLIC_SUPABASE_URL;
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co';
  try {
    const cloud = JSON.stringify({
      user: { id: '11111111-1111-4111-8111-111111111111', email: 'yifeng@example.com' },
    });
    localStorage.setItem('sb-127-auth-token', cloud);
    expect(hasStoredCloudSession()).toBe(false);
    localStorage.setItem('sb-projectref-auth-token', cloud);
    expect(hasStoredCloudSession()).toBe(true);
  } finally {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL;
    else process.env.EXPO_PUBLIC_SUPABASE_URL = previous;
  }
});

test('leaving local mode keeps records until an explicit clear', async () => {
  await localUpsertWeightRecord({
    id: 'w-local',
    weightKg: 70,
    recordedAt: '2026-11-04T08:00:00.000Z',
    tz: 'UTC',
    localDay: '2026-11-04',
    updatedAt: '2026-11-04T08:00:00.000Z',
  });
  enterLocalMode();
  localStorage.setItem('viastela.desktop.standalone.db.v1', '{"weight_records":[{"id":"legacy"}]}');
  await leaveLocalMode();
  expect(localStorage.getItem('viastela.local_mode')).toBeNull();
  expect(await localListWeightRecords({ fromDay: '2026-11-01', toDay: '2026-11-30' })).toHaveLength(1);
  expect(localStorage.getItem('viastela.desktop.standalone.db.v1')).toBe('{"weight_records":[{"id":"legacy"}]}');

  enterLocalMode();
  localStorage.setItem(
    'sb-127-auth-token',
    JSON.stringify({
      user: { id: '00000000-0000-4000-8000-000000000001', email: 'local@device.offline' },
    }),
  );
  await clearLocalModeData();
  expect(await localListWeightRecords({ fromDay: '2026-11-01', toDay: '2026-11-30' })).toEqual([]);
  expect(localStorage.getItem('viastela.desktop.standalone.db.v1')).toBeNull();
  expect(localStorage.getItem('viastela.local_mode')).toBeNull();
  expect(localStorage.getItem('sb-127-auth-token')).toBeNull();
});

test('auth does not ship a hardcoded local session key', () => {
  const fs = require('fs');
  const path = require('path');
  const auth = fs.readFileSync(path.join(process.cwd(), 'src/data/auth.ts'), 'utf8');
  expect(fs.existsSync(path.join(process.cwd(), 'public/pwa-head.js'))).toBe(false);
  expect(auth).not.toContain('sb-127-auth-token');
  expect(auth).not.toContain('navigator.standalone');
  expect(auth).toContain('hasStoredRemoteSession');
});

describe('leaveDeviceSession: push before sign-out, never clear unsynced data silently', () => {
  const calls: string[] = [];
  let unregister: (() => void) | null = null;
  registerSignOutCleanup(async (userId) => {
    calls.push(`cleanup:${userId ?? 'all'}`);
  });

  function queueSource(
    initial: number,
    flush: (userId: string, signal: AbortSignal) => Promise<number>,
    extra: { settle?: () => Promise<void>; discard?: boolean } = {},
  ) {
    let queued = initial;
    unregister = registerSignOutPending({
      pendingCount: async (userId) => {
        calls.push(`count:${userId ?? 'all'}`);
        return queued;
      },
      flush: async (userId, signal) => {
        calls.push(`flush:${userId}`);
        queued = await flush(userId, signal);
      },
      settle: extra.settle,
      discard: extra.discard
        ? async (userId) => {
            calls.push(`discard:${userId ?? 'all'}`);
            queued = 0;
          }
        : undefined,
    });
  }

  /** A push that hangs until its signal aborts, like a fetch with `.abortSignal()`. */
  function hangUntilAborted(seen: AbortSignal[], left: number) {
    return (_userId: string, signal: AbortSignal) =>
      new Promise<number>((resolve) => {
        seen.push(signal);
        signal.addEventListener('abort', () => resolve(left), { once: true });
      });
  }

  const authSignOut = async () => {
    calls.push('auth.signOut');
  };

  beforeEach(() => {
    calls.length = 0;
    takeExplicitLeave();
  });

  afterEach(() => {
    unregister?.();
    unregister = null;
    jest.useRealTimers();
  });

  test('pushes the queue before auth.signOut, then clears', async () => {
    queueSource(2, async () => 0);
    await expect(leaveDeviceSession('user-a', authSignOut)).resolves.toEqual({ status: 'signed-out' });
    expect(calls).toEqual(['flush:user-a', 'count:user-a', 'auth.signOut', 'cleanup:user-a']);
  });

  test('a failed push blocks: no auth.signOut, no clear, one attempt only, flag not left set', async () => {
    let attempts = 0;
    queueSource(3, async () => {
      attempts += 1;
      throw new Error('503');
    });
    await expect(leaveDeviceSession('user-a', authSignOut)).resolves.toEqual({ status: 'blocked', pending: 3 });
    expect(attempts).toBe(1);
    expect(calls).toEqual(['flush:user-a', 'count:user-a']);
    expect(takeExplicitLeave()).toBe(false);
  });

  test('a partial push blocks with the remaining count', async () => {
    queueSource(5, async () => 2);
    await expect(leaveDeviceSession('user-a', authSignOut)).resolves.toEqual({ status: 'blocked', pending: 2 });
    expect(calls).not.toContain('auth.signOut');
  });

  test('gives up on the push after 8 s and blocks instead of spinning', async () => {
    jest.useFakeTimers();
    const signals: AbortSignal[] = [];
    queueSource(1, hangUntilAborted(signals, 1));
    let settled: unknown = null;
    const leaving = leaveDeviceSession('user-a', authSignOut).then((result) => {
      settled = result;
    });
    await jest.advanceTimersByTimeAsync(SIGN_OUT_FLUSH_TIMEOUT_MS - 1);
    expect(settled).toBeNull();
    await jest.advanceTimersByTimeAsync(1);
    await leaving;
    expect(SIGN_OUT_FLUSH_TIMEOUT_MS).toBe(8_000);
    expect(settled).toEqual({ status: 'blocked', pending: 1 });
    expect(calls).toEqual(['flush:user-a', 'count:user-a']);
    // Timing out aborts the push (its requests), it does not just stop waiting for it.
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true);
  });

  test('「仍然退出」 after a timeout: abort in-flight writes, wait for them, drop the queue, then sign out', async () => {
    jest.useFakeTimers();
    const signals: AbortSignal[] = [];
    let settles = 0;
    queueSource(2, hangUntilAborted(signals, 2), {
      settle: async () => {
        settles += 1;
        calls.push('settle');
      },
      discard: true,
    });
    const first = leaveDeviceSession('user-a', authSignOut);
    await jest.advanceTimersByTimeAsync(SIGN_OUT_FLUSH_TIMEOUT_MS);
    await expect(first).resolves.toEqual({ status: 'blocked', pending: 2 });
    expect(signals[0].aborted).toBe(true);

    calls.length = 0;
    let writesOpenDuringSignOut: boolean | null = null;
    await expect(
      leaveDeviceSession(
        'user-a',
        async () => {
          writesOpenDuringSignOut = !accountWriteSignal().aborted;
          calls.push('auth.signOut');
        },
        { discardPending: true },
      ),
    ).resolves.toEqual({ status: 'signed-out' });
    expect(settles).toBe(1);
    expect(calls).toEqual(['settle', 'discard:user-a', 'auth.signOut', 'cleanup:user-a']);
    // Every account write is refused while signing out, and the switch reopens afterwards.
    expect(writesOpenDuringSignOut).toBe(false);
    expect(accountWriteSignal().aborted).toBe(false);
  });

  test('leaving aborts account writes still in flight (a background push) before auth.signOut', async () => {
    const inFlight = accountWriteSignal();
    queueSource(0, async () => 0);
    await expect(leaveDeviceSession('user-a', authSignOut)).resolves.toEqual({ status: 'signed-out' });
    expect(inFlight.aborted).toBe(true);
    expect(accountWriteSignal().aborted).toBe(false);
  });

  test('discardPending skips the push and signs out (「仍然退出」)', async () => {
    queueSource(4, async () => 0);
    await expect(leaveDeviceSession('user-a', authSignOut, { discardPending: true })).resolves.toEqual({
      status: 'signed-out',
    });
    expect(calls).toEqual(['auth.signOut', 'cleanup:user-a']);
  });

  test('with no live session nothing can be pushed, and the sources are asked with no user id', async () => {
    queueSource(1, async () => 0);
    await expect(leaveDeviceSession(null, authSignOut)).resolves.toEqual({ status: 'blocked', pending: 1 });
    expect(calls).toEqual(['count:all']);
    await expect(countSignOutPending(null)).resolves.toBe(1);
  });

  test('a thrown auth.signOut still clears and does not leave the explicit-leave flag set', async () => {
    await expect(
      leaveDeviceSession('user-a', async () => {
        throw new Error('sign-out failed');
      }),
    ).rejects.toThrow('sign-out failed');
    expect(calls).toEqual(['cleanup:user-a']);
    expect(takeExplicitLeave()).toBe(false);
  });

  test('an empty queue signs out right away', async () => {
    queueSource(0, async () => 0);
    await expect(leaveDeviceSession('user-a', authSignOut)).resolves.toEqual({ status: 'signed-out' });
    expect(calls).toEqual(['flush:user-a', 'count:user-a', 'auth.signOut', 'cleanup:user-a']);
  });
});

describe('countSignOutPending: a source that cannot count is unknown (1), never 0', () => {
  test('a source whose count rejects adds 1 to the others', async () => {
    const offs = [
      registerSignOutPending({
        pendingCount: async () => {
          throw new Error('storage down');
        },
        flush: async () => undefined,
      }),
      registerSignOutPending({ pendingCount: async () => 2, flush: async () => undefined }),
    ];
    try {
      await expect(countSignOutPending('user-a')).resolves.toBe(3);
      await expect(countSignOutPending(null)).resolves.toBe(3);
    } finally {
      for (const off of offs) off();
    }
  });

  test('a failing count blocks sign-out instead of looking safe', async () => {
    const off = registerSignOutPending({
      pendingCount: async () => {
        throw new Error('storage down');
      },
      flush: async () => undefined,
    });
    const authSignOut = jest.fn(async () => undefined);
    try {
      await expect(leaveDeviceSession('user-a', authSignOut)).resolves.toEqual({ status: 'blocked', pending: 1 });
      expect(authSignOut).not.toHaveBeenCalled();
    } finally {
      off();
    }
  });
});
