import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';

import { finishInterruptedSignOut, leaveDeviceSession, SignOutCleanupError } from './auth';
import type { getSupabase } from './client';
import { beginDeviceLeaving, deviceLeavingState, endDeviceLeaving, isDeviceLeaving } from '@/core/device-leaving';
import { createMemoryLocalStore, setLocalStoreForTests, type LocalStore } from './local-store';
import { createPersistedStore } from './persisted-store';
import { KNOWLEDGE_STORAGE_KEY, readKnowledgeGraphState, writeKnowledgeGraphState } from '@/core/knowledge-graph-corner';
import { holdStorageKeys, isStorageKeyHeld } from '@/core/storage-hold';

import { recordOutboxKey, saveOutboxWeight } from './record-outbox';
import { getConfirmedStudioOwner, getHeldStudioOwnerCheck, setConfirmedStudioOwner, setStudioOwnerHeld } from './studio-owner-gate';
import { ensureStudioSignOutHookRegistered, setStudioSignOutLoaderForTests } from './studio-sign-out-hook';
import {
  confirmStudioOwner,
  isStudioCloudHydrated,
  setStudioSyncDriverForTests,
  StudioOwnerCheckStale,
  syncStudioWithCloud,
  writeStoredStudioOutbox,
} from './studio-sync';
import { ensureStudioSyncRegistered, studioSignOut, type StudioSignOutImpl } from './studio-sync-registry';
import {
  SIGN_OUT_CLEARED_KEYS,
  SIGN_OUT_PENDING_KEY,
  STUDIO_ORPHAN_PREFIX,
  STUDIO_OUTBOX_PREFIX,
  STUDIO_OWNER_KEY,
  STUDIO_STORE_KEYS,
} from './studio-storage-keys';

/**
 * P0 sign-out race, deterministic (Chloe): a write that started before 「退出登录」 and lands after the cleanup must
 * never bring an account key back, with the Studio chunk loaded (real clear) and not loaded (key sweep). The tracer
 * below plays the e2e storage-trace role: it counts every set of an account key after the cleanup finished. Target 0.
 */

/**
 * The slow write: a local-store call started while `mockGate.on` is set waits for `release()` before it reaches the
 * store (a write still on its way when the sign-out begins). Calls made later, the cleanup's included, run at once.
 */
const mockGate: { on: boolean; waiting: (() => void)[] } = { on: false, waiting: [] };
jest.mock('./local-store', () => {
  const actual = jest.requireActual<typeof import('./local-store')>('./local-store');
  return {
    ...actual,
    localStore: async () => {
      if (mockGate.on) await new Promise<void>((resolve) => mockGate.waiting.push(resolve));
      return actual.localStore();
    },
  };
});

const ALPHA = 'user-alpha';
const isAccountKey = (key: string) =>
  SIGN_OUT_CLEARED_KEYS.includes(key) || key.startsWith(STUDIO_OUTBOX_PREFIX) || key === SIGN_OUT_PENDING_KEY;

let ls: Map<string, string>;
let mem: LocalStore;
let cleanupDone = false;
let postCleanupWrites: string[] = [];
function release(): void {
  mockGate.on = false;
  for (const go of mockGate.waiting.splice(0)) go();
}

let holdOnOwnerSet = false;
function trace(key: string): void {
  if (cleanupDone && isAccountKey(key)) postCleanupWrites.push(key);
  if (holdOnOwnerSet && key === STUDIO_OWNER_KEY) mockGate.on = true;
}

function installStorage(): void {
  ls = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() {
        return ls.size;
      },
      key: (index: number) => [...ls.keys()][index] ?? null,
      getItem: (key: string) => ls.get(key) ?? null,
      setItem: (key: string, value: string) => {
        trace(key);
        ls.set(key, String(value));
      },
      removeItem: (key: string) => {
        ls.delete(key);
      },
    },
  });
  const inner = createMemoryLocalStore();
  mem = {
    getItem: (key) => inner.getItem(key),
    removeItem: (key) => inner.removeItem(key),
    getAllKeys: () => inner.getAllKeys(),
    async setItem(key, value) {
      trace(key);
      await inner.setItem(key, value);
    },
  };
  setLocalStoreForTests(mem);
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

async function stored(key: string): Promise<{ ls: string | null; store: string | null }> {
  return { ls: ls.get(key) ?? null, store: await mem.getItem(key) };
}

/** A Supabase stand-in for the sync: every query answers an empty list. */
function emptyClient(): ReturnType<typeof getSupabase> {
  const chain: unknown = new Proxy(function noop() {}, {
    get(_target, prop) {
      if (prop === 'then') return (resolve: (value: unknown) => unknown) => Promise.resolve(resolve({ data: [], error: null }));
      return () => chain;
    },
    apply: () => chain,
  });
  return { from: () => chain } as unknown as ReturnType<typeof getSupabase>;
}

let sessionGate: Promise<void> | null = null;

function useChunk(loaded: boolean): void {
  setStudioSignOutLoaderForTests(loaded ? async () => studioSignOut : () => new Promise<StudioSignOutImpl>(() => undefined));
}

async function signOutAlpha(): Promise<void> {
  await leaveDeviceSession(ALPHA, async () => undefined, { discardPending: true });
  cleanupDone = true;
}

beforeEach(async () => {
  installStorage();
  cleanupDone = false;
  postCleanupWrites = [];
  mockGate.on = false;
  mockGate.waiting = [];
  holdOnOwnerSet = false;
  // The gate is module state: a test with the Studio chunk not loaded leaves it as it was (main behaviour).
  setConfirmedStudioOwner(null);
  setStudioOwnerHeld(null);
  sessionGate = null;
  ensureStudioSyncRegistered();
  ensureStudioSignOutHookRegistered();
  setStudioSyncDriverForTests({
    isConfigured: () => true,
    isLocalMode: () => false,
    getSession: async () => {
      if (sessionGate) await sessionGate;
      return { userId: ALPHA, email: 'alpha@example.com' };
    },
    getClient: emptyClient,
  });
});

afterEach(async () => {
  release();
  await settle();
  endDeviceLeaving();
  setStudioSyncDriverForTests(null);
  setStudioSignOutLoaderForTests(null);
  setLocalStoreForTests(null);
});

describe('a write delayed until after the cleanup never lands', () => {
  for (const loaded of [true, false]) {
    const chunk = loaded ? 'Studio loaded' : 'Studio not loaded';

    test('persisted-store mirror write, ' + chunk, async () => {
      useChunk(loaded);
      const key = STUDIO_STORE_KEYS.bookkeeping;
      const store = createPersistedStore<{ note: string }>({ key, getDefault: () => ({ note: '' }), normalize: (v) => v as { note: string } });
      mockGate.on = true;
      store.write({ note: 'A 的账' });
      mockGate.on = false;
      expect(ls.get(key)).toContain('A 的账');

      await signOutAlpha();
      release();
      await settle();

      expect(await stored(key)).toEqual({ ls: null, store: null });
      expect(store.read()).toEqual({ note: '' });
      expect(postCleanupWrites).toEqual([]);
    });

    test('writeStoredOwner direct write, ' + chunk, async () => {
      useChunk(loaded);
      // The owner check claims the empty device: hold the owner write's local-store half once its localStorage half is in.
      holdOnOwnerSet = true;
      const sync = syncStudioWithCloud();
      for (let i = 0; i < 20 && mockGate.waiting.length === 0; i += 1) await settle();
      holdOnOwnerSet = false;
      mockGate.on = false;
      expect(ls.get(STUDIO_OWNER_KEY)).toBe(ALPHA);
      expect(mockGate.waiting.length).toBeGreaterThan(0);

      await signOutAlpha();
      release();
      await sync;
      await settle();

      expect(await stored(STUDIO_OWNER_KEY)).toEqual({ ls: null, store: null });
      expect(postCleanupWrites).toEqual([]);
    });

    test('owner check paused on a slow store, ' + chunk + ': the owner is never written back after the sign-out', async () => {
      useChunk(loaded);
      mockGate.on = true;
      const sync = syncStudioWithCloud();
      await settle();
      mockGate.on = false;
      expect(mockGate.waiting.length).toBeGreaterThan(0);
      expect(ls.get(STUDIO_OWNER_KEY)).toBeUndefined();

      await signOutAlpha();
      release();
      await sync;
      await settle();

      expect(await stored(STUDIO_OWNER_KEY)).toEqual({ ls: null, store: null });
      expect(getConfirmedStudioOwner()).toBeNull();
      expect(postCleanupWrites).toEqual([]);
    });
  }
});

test('epoch: a sync paused after it has the session, released after sign-out, does not write the owner back', async () => {
  useChunk(true);
  let open: () => void = () => undefined;
  sessionGate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const sync = syncStudioWithCloud();
  await settle();

  await signOutAlpha();
  expect(isDeviceLeaving()).toBe(false);
  open();
  await sync;
  await settle();

  expect(await stored(STUDIO_OWNER_KEY)).toEqual({ ls: null, store: null });
  expect(postCleanupWrites).toEqual([]);
});

describe('the signout-pending marker', () => {
  test('is written before auth.signOut() with the account id, writes are refused from then on, and it goes only after the cleanup', async () => {
    useChunk(true);
    const store = createPersistedStore<{ note: string }>({
      key: STUDIO_STORE_KEYS.habits,
      getDefault: () => ({ note: '' }),
      normalize: (v) => v as { note: string },
    });
    const seen: { marker: string | null; leaving: boolean; writeKept: boolean }[] = [];
    await leaveDeviceSession(
      ALPHA,
      async () => {
        store.write({ note: 'late' });
        seen.push({ marker: ls.get(SIGN_OUT_PENDING_KEY) ?? null, leaving: isDeviceLeaving(), writeKept: ls.has(STUDIO_STORE_KEYS.habits) });
      },
      { discardPending: true },
    );
    expect(seen).toEqual([{ marker: JSON.stringify({ userId: ALPHA }), leaving: true, writeKept: false }]);
    expect(await stored(SIGN_OUT_PENDING_KEY)).toEqual({ ls: null, store: null });
  });

  test('cleanup throws: sign-out rejects, stays leaving with the marker, and the next start finishes the cleanup', async () => {
    setStudioSignOutLoaderForTests(async () => ({
      ...studioSignOut,
      clear: async () => {
        throw new Error('storage broke');
      },
    }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (const key of SIGN_OUT_CLEARED_KEYS) ls.set(key, '{"made":"up A"}');
    ls.set(STUDIO_OUTBOX_PREFIX + ALPHA, '[{"kind":"upsert_tx"}]');

    await expect(leaveDeviceSession(ALPHA, async () => undefined, { discardPending: true })).rejects.toBeInstanceOf(SignOutCleanupError);
    expect(deviceLeavingState()).toBe('failed');
    expect(ls.get(SIGN_OUT_PENDING_KEY)).toBe(JSON.stringify({ userId: ALPHA }));

    // Next start: fresh process state, nothing registered yet that works; the marker alone drives the cleanup.
    endDeviceLeaving();
    useChunk(false);
    expect(await finishInterruptedSignOut()).toBe('cleaned');
    expect([...ls.keys()].filter(isAccountKey)).toEqual([]);
    expect([...(await mem.getAllKeys())].filter(isAccountKey)).toEqual([]);
  });

  test('no marker: the start-up check touches nothing (an expired session keeps its data; not a sign-out)', async () => {
    ls.set(STUDIO_OWNER_KEY, ALPHA);
    ls.set(STUDIO_STORE_KEYS.bookkeeping, '{"made":"up A"}');
    expect(await finishInterruptedSignOut()).toBe('none');
    expect(ls.get(STUDIO_OWNER_KEY)).toBe(ALPHA);
    expect(ls.get(STUDIO_STORE_KEYS.bookkeeping)).toBe('{"made":"up A"}');
  });
});

describe('the guard lives inside the write functions (Mason)', () => {
  test('record outbox: writeRecordOutbox itself refuses a set while the device is leaving, with account writes still open', async () => {
    // Only the device-leaving state is on here (no closeAccountWrites, no epoch bump): the refusal must come from
    // the write function, not from its callers.
    beginDeviceLeaving();
    await saveOutboxWeight(ALPHA, { id: 'w-1', weightKg: 70.1, recordedAt: '2026-12-06T08:00:00.000Z', tz: 'UTC', localDay: '2026-12-06', updatedAt: '2026-12-06T08:00:00.000Z' });
    expect(await mem.getItem(recordOutboxKey(ALPHA))).toBeNull();
    endDeviceLeaving();
    await saveOutboxWeight(ALPHA, { id: 'w-2', weightKg: 70.2, recordedAt: '2026-12-07T08:00:00.000Z', tz: 'UTC', localDay: '2026-12-07', updatedAt: '2026-12-07T08:00:00.000Z' });
    expect(await mem.getItem(recordOutboxKey(ALPHA))).toContain('w-2');
  });
});

describe('the checks inside the functions, without their callers (Mason)', () => {
  test('Studio outbox: writeStoredStudioOutbox itself refuses a set while the device is leaving', async () => {
    beginDeviceLeaving();
    await writeStoredStudioOutbox(ALPHA, [], [{ kind: 'upsert_tx', note: 'while leaving' }]);
    expect(await stored(STUDIO_OUTBOX_PREFIX + ALPHA)).toEqual({ ls: null, store: null });
    endDeviceLeaving();
    await writeStoredStudioOutbox(ALPHA, [], [{ kind: 'upsert_tx', note: 'after' }]);
    expect(ls.get(STUDIO_OUTBOX_PREFIX + ALPHA)).toContain('after');
  });

  test('owner check called after a sign-out began: throws at once, no orphan copy, no owner, stores untouched', async () => {
    useChunk(true);
    const key = STUDIO_STORE_KEYS.bookkeeping;
    ls.set(key, '{"made":"up, nobody owns it"}');
    beginDeviceLeaving();
    await expect(confirmStudioOwner(ALPHA)).rejects.toBeInstanceOf(StudioOwnerCheckStale);
    expect([...ls.keys()].filter((k) => k.startsWith(STUDIO_ORPHAN_PREFIX))).toEqual([]);
    expect([...(await mem.getAllKeys())].filter((k) => k.startsWith(STUDIO_ORPHAN_PREFIX))).toEqual([]);
    expect(ls.get(STUDIO_OWNER_KEY)).toBeUndefined();
    expect(ls.get(key)).toBe('{"made":"up, nobody owns it"}');
    expect(getConfirmedStudioOwner()).toBeNull();
  });
});

describe('the knowledge graph write asks the same check', () => {
  test('writeKnowledgeGraphState stores nothing while the device is leaving, and stores again after', () => {
    const state = readKnowledgeGraphState();
    beginDeviceLeaving();
    writeKnowledgeGraphState({ ...state, installedPackIds: ['while-leaving'] });
    expect(ls.get(KNOWLEDGE_STORAGE_KEY)).toBeUndefined();
    endDeviceLeaving();
    writeKnowledgeGraphState({ ...state, installedPackIds: ['after'] });
    expect(ls.get(KNOWLEDGE_STORAGE_KEY)).toContain('after');
  });
});

describe('the owner guard hold and the device-leaving state together (Chloe)', () => {
  for (const loaded of [true, false]) {
    const chunk = loaded ? 'Studio loaded' : 'Studio not loaded';
    test('a sign-out while A data is held in local mode, ' + chunk + ': writes dropped, the cleanup still clears, nothing lingers', async () => {
      useChunk(loaded);
      const key = STUDIO_STORE_KEYS.bookkeeping;
      ls.set(STUDIO_OWNER_KEY, ALPHA);
      ls.set(key, '{"note":"A 的账"}');
      setStudioSyncDriverForTests({ isConfigured: () => true, isLocalMode: () => true, getSession: async () => null, getClient: emptyClient });
      await syncStudioWithCloud();
      expect(getHeldStudioOwnerCheck()).not.toBeNull();
      expect(isStorageKeyHeld(key)).toBe(true);

      // Held: a write changes nothing. A slow one that started during the hold lands after the cleanup: dropped too.
      const store = createPersistedStore<{ note: string }>({ key, getDefault: () => ({ note: '' }), normalize: (v) => v as { note: string } });
      store.write({ note: '本地' });
      expect(ls.get(key)).toBe('{"note":"A 的账"}');
      mockGate.on = true;
      void saveOutboxWeight(ALPHA, { id: 'w-held', weightKg: 70, recordedAt: '2026-12-06T08:00:00.000Z', tz: 'UTC', localDay: '2026-12-06', updatedAt: '2026-12-06T08:00:00.000Z' });
      mockGate.on = false;

      await signOutAlpha();
      release();
      await settle();

      expect([...ls.keys()].filter(isAccountKey)).toEqual([]);
      expect([...(await mem.getAllKeys())].filter(isAccountKey)).toEqual([]);
      expect(await mem.getItem(recordOutboxKey(ALPHA))).toBeNull();
      expect(postCleanupWrites).toEqual([]);
      expect(isStorageKeyHeld(key)).toBe(false);
      expect(deviceLeavingState()).toBe('idle');

      // Nothing lingers: neither the hold nor the leave refuses the next account's writes.
      store.write({ note: 'B 的账' });
      expect(ls.get(key)).toContain('B 的账');
    });
  }

  afterEach(() => {
    holdStorageKeys(null);
  });
});

/**
 * Grok Ultra's question: same page, no reload, A signs out and then B (or A again) signs in. The owner gate's memory
 * (confirmed owner) and the sync's memory (hydrated account) must not outlive the sign-out, with or without the
 * Studio chunk counted as loaded by the sign-out hook; nothing of A may be shown or uploaded under B.
 */
describe('same page: A signs out, then B or A signs in', () => {
  const BETA = 'user-beta';
  let sessionUser = ALPHA;
  let cloud: Record<string, Record<string, unknown>[]> = {};
  let upserts: { user: string; table: string; payload: string }[] = [];
  const row = (id: string, note: string, user: string) => ({
    id, user_id: user, kind: 'expense', amount_cny: 12, category_id: 'food', account_id: 'cash', note,
    local_day: '2026-12-06', created_at: '2026-12-06T08:00:00.000Z', owner: 'me', ledger_id: 'ledger-daily',
  });

  function recordingClient(): ReturnType<typeof getSupabase> {
    const make = (table: string, upsertPayload: unknown | undefined): unknown =>
      new Proxy(function noop() {}, {
        get(_target, prop) {
          if (prop === 'then') {
            return (resolve: (value: unknown) => unknown) => {
              if (upsertPayload !== undefined) {
                upserts.push({ user: sessionUser, table, payload: JSON.stringify(upsertPayload) });
                return Promise.resolve(resolve({ data: null, error: null }));
              }
              const data = table === 'ledger_transactions' ? (cloud[sessionUser] ?? []) : [];
              return Promise.resolve(resolve({ data, error: null }));
            };
          }
          if (prop === 'upsert') return (payload: unknown) => make(table, payload);
          return () => make(table, upsertPayload);
        },
        apply: () => make(table, upsertPayload),
      });
    return { from: (table: string) => make(table, undefined) } as unknown as ReturnType<typeof getSupabase>;
  }

  beforeEach(() => {
    sessionUser = ALPHA;
    cloud = { [ALPHA]: [row('tx-a', 'A 的账', ALPHA)] };
    upserts = [];
    setStudioSyncDriverForTests({
      isConfigured: () => true,
      isLocalMode: () => false,
      getSession: async () => ({ userId: sessionUser, email: sessionUser + '@example.com' }),
      getClient: recordingClient,
    });
  });

  const bookkeeping = () => ls.get(STUDIO_STORE_KEYS.bookkeeping) ?? '';

  async function signOut(user: string): Promise<void> {
    await leaveDeviceSession(user, async () => undefined, { discardPending: true });
  }

  for (const loaded of [true, false]) {
    const chunk = loaded ? 'Studio loaded' : 'Studio not loaded';

    test('A signs out, the gate and the sync forget A, ' + chunk, async () => {
      useChunk(loaded);
      await syncStudioWithCloud();
      expect(getConfirmedStudioOwner()).toBe(ALPHA);
      expect(isStudioCloudHydrated()).toBe(true);
      expect(bookkeeping()).toContain('A 的账');

      await signOut(ALPHA);
      expect(getConfirmedStudioOwner()).toBeNull();
      expect(isStudioCloudHydrated()).toBe(false);
      expect(bookkeeping()).toBe('');
    });

    for (const bCloud of ['empty', 'with data'] as const) {
      test('then B signs in (cloud ' + bCloud + '), ' + chunk + ': nothing of A is shown or uploaded, B owns the device', async () => {
        useChunk(loaded);
        if (bCloud === 'with data') cloud[BETA] = [row('tx-b', 'B 的账', BETA)];
        await syncStudioWithCloud();
        await signOut(ALPHA);

        sessionUser = BETA;
        upserts = [];
        expect(getConfirmedStudioOwner()).not.toBe(BETA);
        await syncStudioWithCloud();

        expect(getConfirmedStudioOwner()).toBe(BETA);
        expect(ls.get(STUDIO_OWNER_KEY)).toBe(BETA);
        expect(bookkeeping()).not.toContain('A 的账');
        expect(upserts.filter((u) => u.payload.includes('A 的账') || u.payload.includes('tx-a'))).toEqual([]);
        if (bCloud === 'with data') {
          expect(bookkeeping()).toContain('B 的账');
          expect(upserts).toEqual([]);
        }
        expect(Object.keys(cloud)).not.toContain('undefined');
      });
    }

    test('then A signs back in, ' + chunk + ': the gate is closed until the owner check runs, then A data comes back', async () => {
      useChunk(loaded);
      await syncStudioWithCloud();
      await signOut(ALPHA);

      // Same page, A again: the gate must not be open from before the sign-out.
      expect(getConfirmedStudioOwner()).toBeNull();
      upserts = [];
      await syncStudioWithCloud();
      expect(getConfirmedStudioOwner()).toBe(ALPHA);
      expect(bookkeeping()).toContain('A 的账');
      expect(upserts.filter((u) => u.payload.includes('tx-a'))).toEqual([]);
    });
  }
});

describe('G1: a Studio outbox write paused at await localStore() does not come back after the sign-out cleanup', () => {
  for (const loaded of [true, false]) {
    const chunk = loaded ? 'Studio loaded' : 'Studio not loaded';
    test('writeStoredStudioOutbox held at localStore(), cleanup finishes, then released, ' + chunk, async () => {
      useChunk(loaded);
      const key = STUDIO_OUTBOX_PREFIX + ALPHA;
      // Put a queue on the device first, so the cleanup has something to drop.
      await writeStoredStudioOutbox(ALPHA, [], [{ kind: 'delete_tx', id: 'tx-before' }]);
      expect((await stored(key)).store).toContain('tx-before');

      mockGate.on = true;
      const late = writeStoredStudioOutbox(ALPHA, [], [{ kind: 'delete_tx', id: 'tx-late' }]);
      for (let i = 0; i < 20 && mockGate.waiting.length === 0; i += 1) await settle();
      mockGate.on = false;
      expect(mockGate.waiting.length).toBeGreaterThan(0);

      await signOutAlpha();
      expect(await stored(key)).toEqual({ ls: null, store: null });

      release();
      await late;
      await settle();

      expect((await stored(key)).store).toBeNull();
      expect(await stored(key)).toEqual({ ls: null, store: null });
      expect(postCleanupWrites).toEqual([]);
    });
  }
});
