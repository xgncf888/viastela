import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';

import { addLedgerTransaction, readBookkeepingState } from './bookkeeping';
import { clearLocalModeData } from './auth';
import type { getSupabase } from './client';
import { addOkrObjective, readOkrObjectives } from './life-milestones-okr';
import { createMemoryLocalStore, setLocalStoreForTests, type LocalStore } from './local-store';
import { settlePersistedMirrorWrites } from './persisted-store';
import {
  getConfirmedStudioOwner,
  getFailedStudioOwnerCheck,
  getHeldStudioOwnerCheck,
  retryStudioOwnerCheck,
  subscribeStudioOwnerGate,
} from './studio-owner-gate';
import {
  clearStudioOnSignOut,
  confirmLocalStudioOwner,
  confirmStudioOwner,
  countStudioOutboxOps,
  setStudioQuarantineTimeoutForTests,
  setStudioSyncDriverForTests,
  studioResetterKeys,
  syncStudioWithCloud,
  waitForPendingStudioSync,
} from './studio-sync';
import { ensureStudioSyncRegistered } from './studio-sync-registry';
import {
  isStudioOrphanKey,
  SIGN_OUT_CLEARED_KEYS,
  STUDIO_LOCAL_OWNER,
  STUDIO_ORPHAN_PREFIX,
  STUDIO_OWNER_KEY,
  STUDIO_QUARANTINE_KEYS,
  STUDIO_RESET_KEYS,
  STUDIO_STORE_KEYS,
} from './studio-storage-keys';
import { addTimeBlock, readTimeBlocks } from './time-block-tracker';

/**
 * The sign-in owner guard (studio-sync.ts confirmStudioOwner + studio-owner-gate.ts): account B never sees or pushes
 * local Studio data that is account A's (owner = A: reset) or nobody's (no owner: quarantined, never deleted).
 */

type Row = Record<string, unknown>;
const cloud: Record<string, Row[]> = {};
const pushed: { table: string; body: string }[] = [];
let session: { userId: string; email: string } | null = null;
let sessionDelay: Promise<void> | null = null;
let storage: Map<string, string>;
let memoryStore: LocalStore;
/** Keys whose localStorage.setItem throws (simulates a full disk for the quarantine copy). */
let failingSetItem: (key: string) => boolean = () => false;

const A = { userId: 'user-a', email: 'a@example.com' };
const B = { userId: 'user-b', email: 'b@example.com' };
const C = { userId: 'user-c', email: 'c@example.com' };
const A_NOTE = 'A的私密账单';
const A_BLOCK = 'A的私密时间块';

function tableApi(table: string) {
  const write = (payload: unknown) => {
    pushed.push({ table, body: JSON.stringify(payload) });
    const list = cloud[table] ?? (cloud[table] = []);
    for (const row of Array.isArray(payload) ? payload : [payload]) list.push(row as Row);
    return { abortSignal: () => Promise.resolve({ error: null }), then: (r: (v: unknown) => unknown) => Promise.resolve(r({ error: null })) };
  };
  const query = {
    is: () => query,
    order: () => query,
    limit: () => query,
    eq: () => query,
    then: (resolve: (res: { data: Row[]; error: null }) => unknown) =>
      Promise.resolve(resolve({ data: (cloud[table] ?? []).filter((r) => r.user_id === session?.userId), error: null })),
  };
  return { upsert: write, insert: write, update: (patch: unknown) => {
    const b = { eq: () => b, abortSignal: () => b, then: (r: (v: unknown) => unknown) => { pushed.push({ table, body: JSON.stringify(patch) }); return Promise.resolve(r({ error: null })); } };
    return b;
  }, select: () => query };
}

let localMode = false;

function installDriver(): void {
  setStudioSyncDriverForTests({
    isConfigured: () => true,
    isLocalMode: () => localMode,
    getSession: async () => {
      if (sessionDelay) await sessionDelay;
      return session;
    },
    getClient: () => ({ from: (table: string) => tableApi(table) }) as unknown as ReturnType<typeof getSupabase>,
  });
}

/** Writes Studio data the way local mode does: no session, nothing queued. */
async function writeLocalStudioData(note = A_NOTE, block = A_BLOCK): Promise<void> {
  const saved = session;
  session = null;
  addLedgerTransaction({ kind: 'expense', amountCny: 42, categoryId: 'coffee', accountId: 'wechat', note, localDay: '2026-12-15' });
  addTimeBlock({ localDay: '2026-12-15', startMinute: 600, endMinute: 660, category: 'deep-work', title: block, goalId: null });
  addOkrObjective({ title: note + ' OKR', category: 'career', krTitle: 'kr', targetValue: 1, unit: '个' });
  await waitForPendingStudioSync();
  session = saved;
}

function orphanKeys(): string[] {
  return [...storage.keys()].filter(isStudioOrphanKey).sort();
}

function pushedContains(text: string): boolean {
  return pushed.some((p) => p.body.includes(text));
}

function visibleContains(text: string): boolean {
  return (
    JSON.stringify(readBookkeepingState()).includes(text) ||
    JSON.stringify(readTimeBlocks()).includes(text) ||
    JSON.stringify(readOkrObjectives()).includes(text)
  );
}

describe('sign-in Studio owner guard', () => {
  beforeEach(async () => {
    storage = new Map<string, string>();
    failingSetItem = () => false;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        get length() {
          return storage.size;
        },
        key: (index: number) => [...storage.keys()][index] ?? null,
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          if (failingSetItem(key)) throw new Error('QuotaExceededError');
          storage.set(key, String(value));
        },
        removeItem: (key: string) => {
          storage.delete(key);
        },
      },
    });
    memoryStore = createMemoryLocalStore();
    setLocalStoreForTests(memoryStore);
    for (const key of Object.keys(cloud)) delete cloud[key];
    pushed.length = 0;
    session = null;
    sessionDelay = null;
    localMode = false;
    setStudioQuarantineTimeoutForTests(null);
    ensureStudioSyncRegistered();
    installDriver();
    await clearStudioOnSignOut();
    storage.clear();
  });

  afterEach(async () => {
    setStudioSyncDriverForTests(null);
    setLocalStoreForTests(null);
  });

  test('owner = A, B signs in: the existing reset path, B never sees or pushes A data, nothing quarantined', async () => {
    await writeLocalStudioData();
    storage.set(STUDIO_OWNER_KEY, A.userId);
    expect(visibleContains(A_NOTE)).toBe(true);

    session = B;
    await syncStudioWithCloud();

    expect(visibleContains(A_NOTE)).toBe(false);
    expect(visibleContains(A_BLOCK)).toBe(false);
    expect(pushedContains(A_NOTE)).toBe(false);
    expect(pushedContains(A_BLOCK)).toBe(false);
    expect(orphanKeys()).toEqual([]);
    expect(storage.get(STUDIO_OWNER_KEY)).toBe(B.userId);
    expect(getConfirmedStudioOwner()).toBe(B.userId);
  });

  test('no owner + Studio data, B signs in: quarantined byte for byte, not shown, not pushed, owner = B', async () => {
    await writeLocalStudioData();
    expect(storage.has(STUDIO_OWNER_KEY)).toBe(false);
    const before = new Map(STUDIO_QUARANTINE_KEYS.filter((k) => storage.has(k)).map((k) => [k, storage.get(k) as string]));
    expect(before.has(STUDIO_STORE_KEYS.bookkeeping)).toBe(true);
    expect(before.has(STUDIO_STORE_KEYS.timeBlocks)).toBe(true);

    session = B;
    await syncStudioWithCloud();

    expect(visibleContains(A_NOTE)).toBe(false);
    expect(visibleContains(A_BLOCK)).toBe(false);
    expect(pushedContains(A_NOTE)).toBe(false);
    expect(pushedContains(A_BLOCK)).toBe(false);
    expect(storage.get(STUDIO_OWNER_KEY)).toBe(B.userId);

    const orphans = orphanKeys();
    const held = [...before.keys()].filter((k) => orphans.some((o) => o.endsWith(':' + k)));
    // Every store that held data has exactly one copy, and it is the original bytes.
    expect(held).toContain(STUDIO_STORE_KEYS.bookkeeping);
    expect(held).toContain(STUDIO_STORE_KEYS.timeBlocks);
    expect(held).toContain(STUDIO_STORE_KEYS.okrs);
    for (const key of held) {
      const orphan = orphans.find((o) => o.endsWith(':' + key)) as string;
      expect(orphan.startsWith(STUDIO_ORPHAN_PREFIX)).toBe(true);
      expect(storage.get(orphan)).toBe(before.get(key));
      expect(await memoryStore.getItem(orphan)).toBe(before.get(key));
    }
    // One login stamp for the whole quarantine.
    expect(new Set(orphans.map((o) => o.split(':')[1])).size).toBe(1);
    // The active stores no longer hold it.
    for (const key of STUDIO_QUARANTINE_KEYS) expect(storage.get(key) ?? '').not.toContain(A_NOTE);
  });

  test('quarantined data is not counted at sign-out, survives sign-out, and only clearLocalModeData removes it', async () => {
    await writeLocalStudioData();
    session = B;
    await syncStudioWithCloud();
    const orphans = orphanKeys();
    const snapshot = orphans.map((k) => storage.get(k));
    expect(orphans.length).toBeGreaterThan(0);

    expect(await countStudioOutboxOps(B.userId)).toBe(0);
    for (const key of orphans) expect(SIGN_OUT_CLEARED_KEYS).not.toContain(key);
    await clearStudioOnSignOut(B.userId);
    expect(orphanKeys()).toEqual(orphans);
    expect(orphanKeys().map((k) => storage.get(k))).toEqual(snapshot);

    await clearLocalModeData();
    expect(orphanKeys()).toEqual([]);
    expect((await memoryStore.getAllKeys()).filter(isStudioOrphanKey)).toEqual([]);
  });

  test('two quarantines never overwrite each other, even in the same millisecond', async () => {
    const realNow = Date.now;
    Date.now = () => 1_800_000_000_000;
    try {
      await writeLocalStudioData('第一份无主账单', '第一份无主时间块');
      const first = storage.get(STUDIO_STORE_KEYS.bookkeeping) as string;
      session = B;
      await syncStudioWithCloud();
      await clearStudioOnSignOut(B.userId);
      storage.delete(STUDIO_OWNER_KEY);

      session = null;
      await writeLocalStudioData('第二份无主账单', '第二份无主时间块');
      const second = storage.get(STUDIO_STORE_KEYS.bookkeeping) as string;
      session = C;
      await syncStudioWithCloud();

      const ledgerCopies = orphanKeys().filter((k) => k.endsWith(':' + STUDIO_STORE_KEYS.bookkeeping));
      expect(ledgerCopies).toHaveLength(2);
      expect(new Set(ledgerCopies).size).toBe(2);
      expect(ledgerCopies.map((k) => storage.get(k)).sort()).toEqual([first, second].sort());
      expect(visibleContains('第一份无主账单') || visibleContains('第二份无主账单')).toBe(false);
    } finally {
      Date.now = realNow;
    }
  });

  test('no owner and only reset defaults: nothing to quarantine, owner = B', async () => {
    await clearStudioOnSignOut();
    // The race residue: stores rewritten with their reset defaults after the clear.
    const { resetBookkeepingState } = await import('./bookkeeping');
    resetBookkeepingState();
    expect(storage.has(STUDIO_STORE_KEYS.bookkeeping)).toBe(true);
    session = B;
    expect(await confirmStudioOwner(B.userId)).toBe('claimed');
    expect(orphanKeys()).toEqual([]);
  });

  test('a quarantine copy that cannot be written leaves the stores as they are and keeps the gate closed', async () => {
    await writeLocalStudioData();
    const before = storage.get(STUDIO_STORE_KEYS.bookkeeping);
    failingSetItem = (key) => isStudioOrphanKey(key);
    session = B;
    await syncStudioWithCloud();
    expect(storage.get(STUDIO_STORE_KEYS.bookkeeping)).toBe(before);
    expect(storage.has(STUDIO_OWNER_KEY)).toBe(false);
    expect(getConfirmedStudioOwner()).toBeNull();
    expect(getFailedStudioOwnerCheck()).toBe(B.userId);
    expect(orphanKeys()).toEqual([]);
    expect(pushedContains(A_NOTE)).toBe(false);

    // 「重试」 with the disk writable again: the same check runs and now quarantines.
    failingSetItem = () => false;
    retryStudioOwnerCheck();
    expect(getFailedStudioOwnerCheck()).toBeNull();
    await syncStudioWithCloud();
    expect(getConfirmedStudioOwner()).toBe(B.userId);
    expect(visibleContains(A_NOTE)).toBe(false);
    expect(orphanKeys().map((k) => storage.get(k))).toContain(before);
    expect(pushedContains(A_NOTE)).toBe(false);
  });

  test('a quarantine copy that times out is the same: stores unchanged, gate closed, failure recorded, nothing pushed', async () => {
    await writeLocalStudioData();
    const before = new Map(STUDIO_QUARANTINE_KEYS.filter((k) => storage.has(k)).map((k) => [k, storage.get(k) as string]));
    const hang = new Promise<void>(() => undefined);
    const realSet = memoryStore.setItem.bind(memoryStore);
    memoryStore.setItem = (key: string, value: string) => (isStudioOrphanKey(key) ? hang : realSet(key, value));
    setStudioQuarantineTimeoutForTests(50);
    session = B;
    await syncStudioWithCloud();
    for (const [key, raw] of before) expect(storage.get(key)).toBe(raw);
    expect(storage.has(STUDIO_OWNER_KEY)).toBe(false);
    expect(getConfirmedStudioOwner()).toBeNull();
    expect(getFailedStudioOwnerCheck()).toBe(B.userId);
    expect(pushedContains(A_NOTE)).toBe(false);
  });

  test('one list: the reset empties exactly the stores the quarantine covers (wearable and market in neither)', () => {
    expect([...studioResetterKeys()].sort()).toEqual([...STUDIO_QUARANTINE_KEYS].sort());
    expect([...STUDIO_RESET_KEYS].sort()).toEqual([...STUDIO_QUARANTINE_KEYS].sort());
    for (const key of STUDIO_RESET_KEYS) expect(key).not.toMatch(/wearable|market/i);
  });

  test('local mode, no owner and nothing stored: owner = local, gate confirmed for local', async () => {
    localMode = true;
    session = null;
    await syncStudioWithCloud();
    expect(storage.get(STUDIO_OWNER_KEY)).toBe(STUDIO_LOCAL_OWNER);
    expect(getConfirmedStudioOwner()).toBe(STUDIO_LOCAL_OWNER);
    expect(pushed).toEqual([]);
  });

  test('owner = local, B signs in with an empty cloud: the local records stay and are uploaded, owner = B', async () => {
    localMode = true;
    await syncStudioWithCloud();
    await writeLocalStudioData('本地模式账单', '本地模式时间块');
    expect(storage.get(STUDIO_OWNER_KEY)).toBe(STUDIO_LOCAL_OWNER);

    localMode = false;
    session = B;
    expect(await confirmStudioOwner(B.userId)).toBe('local');
    await syncStudioWithCloud();
    expect(visibleContains('本地模式账单')).toBe(true);
    expect(pushedContains('本地模式账单')).toBe(true);
    expect(orphanKeys()).toEqual([]);
    expect(storage.get(STUDIO_OWNER_KEY)).toBe(B.userId);
  });

  test('local mode over owner = A (session expired): held. Stores byte for byte, owner A, no orphans, not shown, not pushed, not written', async () => {
    session = A;
    await syncStudioWithCloud();
    await writeLocalStudioData();
    expect(storage.get(STUDIO_OWNER_KEY)).toBe(A.userId);
    const before = new Map([...storage.entries()].filter(([k]) => (STUDIO_RESET_KEYS as readonly string[]).includes(k)));
    expect(before.size).toBeGreaterThan(0);
    const pushedBefore = pushed.length;
    // A's session is gone (expired); the device starts in local mode.
    session = null;
    localMode = true;
    const writes: string[] = [];
    const realSet = memoryStore.setItem.bind(memoryStore);
    memoryStore.setItem = (key: string, value: string) => {
      writes.push(key);
      return realSet(key, value);
    };
    expect(await confirmLocalStudioOwner()).toBe('held');
    await syncStudioWithCloud();
    // The local session's gate key is 'local': never confirmed while held, so Studio stays closed.
    expect(getConfirmedStudioOwner()).not.toBe(STUDIO_LOCAL_OWNER);
    expect(getHeldStudioOwnerCheck()).toBe(STUDIO_LOCAL_OWNER);

    // Studio writes while held (nothing in the UI can make them, the stores refuse them anyway).
    addLedgerTransaction({ kind: 'expense', amountCny: 9, categoryId: 'coffee', accountId: 'wechat', note: '本地模式写入', localDay: '2026-12-16' });
    addTimeBlock({ localDay: '2026-12-16', startMinute: 60, endMinute: 90, category: 'deep-work', title: '本地模式时间块', goalId: null });
    await waitForPendingStudioSync();
    await settlePersistedMirrorWrites();

    for (const [key, raw] of before) expect(storage.get(key)).toBe(raw);
    expect(storage.get(STUDIO_OWNER_KEY)).toBe(A.userId);
    expect(orphanKeys()).toEqual([]);
    expect(writes.filter((k) => (STUDIO_RESET_KEYS as readonly string[]).includes(k) || k === STUDIO_OWNER_KEY)).toEqual([]);
    expect(pushed.length).toBe(pushedBefore);
    expect(visibleContains('本地模式写入')).toBe(false);

    // A signs in again: the owner matches, the data is A's as before.
    localMode = false;
    session = A;
    expect(await confirmStudioOwner(A.userId)).toBe('same');
    expect(getConfirmedStudioOwner()).toBe(A.userId);
    expect(getHeldStudioOwnerCheck()).toBeNull();
    for (const [key, raw] of before) expect(storage.get(key)).toBe(raw);
    expect(visibleContains(A_NOTE)).toBe(true);
    expect(visibleContains(A_BLOCK)).toBe(true);
    // And it is usable again: a new record is written as usual.
    addLedgerTransaction({ kind: 'expense', amountCny: 12, categoryId: 'coffee', accountId: 'wechat', note: 'A回来后的账单', localDay: '2026-12-16' });
    expect(visibleContains('A回来后的账单')).toBe(true);
    expect(storage.get(STUDIO_STORE_KEYS.bookkeeping)).toContain('A回来后的账单');
  });

  test('held, then B signs in instead: the existing reset, A data never shown or pushed to B', async () => {
    await writeLocalStudioData();
    storage.set(STUDIO_OWNER_KEY, A.userId);
    localMode = true;
    expect(await confirmLocalStudioOwner()).toBe('held');
    localMode = false;
    session = B;
    await syncStudioWithCloud();
    expect(visibleContains(A_NOTE)).toBe(false);
    expect(pushedContains(A_NOTE)).toBe(false);
    expect(storage.get(STUDIO_OWNER_KEY)).toBe(B.userId);
    for (const key of STUDIO_RESET_KEYS) expect(storage.get(key) ?? '').not.toContain(A_NOTE);
  });

  test('order: interrupted sign-out (owner gone, A data left), then local mode, then B signs in: A data never reaches B', async () => {
    session = A;
    await syncStudioWithCloud();
    await writeLocalStudioData();
    // The interrupted sign-out: the owner key went, A's stores did not.
    storage.delete(STUDIO_OWNER_KEY);
    await memoryStore.removeItem(STUDIO_OWNER_KEY);
    session = null;

    localMode = true;
    await syncStudioWithCloud();
    expect(storage.get(STUDIO_OWNER_KEY)).toBe(STUDIO_LOCAL_OWNER);
    expect(visibleContains(A_NOTE)).toBe(false);

    localMode = false;
    session = B;
    await syncStudioWithCloud();
    expect(visibleContains(A_NOTE)).toBe(false);
    expect(visibleContains(A_BLOCK)).toBe(false);
    expect(pushedContains(A_NOTE)).toBe(false);
    expect(pushedContains(A_BLOCK)).toBe(false);
    expect(orphanKeys().some((k) => (storage.get(k) ?? '').includes(A_NOTE))).toBe(true);
    expect(storage.get(STUDIO_OWNER_KEY)).toBe(B.userId);
  });

  test('local mode starting with ownerless data: quarantined (not shown, not deleted), owner = local', async () => {
    await writeLocalStudioData();
    const ledgerRaw = storage.get(STUDIO_STORE_KEYS.bookkeeping);
    localMode = true;
    await syncStudioWithCloud();
    expect(visibleContains(A_NOTE)).toBe(false);
    expect(orphanKeys().map((k) => storage.get(k))).toContain(ledgerRaw);
    expect(storage.get(STUDIO_OWNER_KEY)).toBe(STUDIO_LOCAL_OWNER);
    expect(pushed).toEqual([]);
  });

  test('no session and not local mode: the data stays, nothing quarantined, no owner written', async () => {
    await writeLocalStudioData();
    session = null;
    await syncStudioWithCloud();
    expect(visibleContains(A_NOTE)).toBe(true);
    expect(orphanKeys()).toEqual([]);
    expect(storage.has(STUDIO_OWNER_KEY)).toBe(false);
  });

  test('gate: the owner is confirmed only after the check, and A data is already gone when it opens', async () => {
    await writeLocalStudioData();
    storage.set(STUDIO_OWNER_KEY, A.userId);
    let release: () => void = () => undefined;
    sessionDelay = new Promise<void>((resolve) => {
      release = resolve;
    });
    const seenAtOpen: boolean[] = [];
    const stop = subscribeStudioOwnerGate(() => {
      if (getConfirmedStudioOwner() === B.userId) seenAtOpen.push(visibleContains(A_NOTE));
    });
    session = B;
    const running = syncStudioWithCloud();
    await new Promise((resolve) => setTimeout(resolve, 30));
    // Held: not confirmed, so lazy-studio renders no Studio data.
    expect(getConfirmedStudioOwner()).toBeNull();
    release();
    await running;
    stop();
    expect(getConfirmedStudioOwner()).toBe(B.userId);
    expect(seenAtOpen).toEqual([false]);
  });

  test('sign-out closes the gate again', async () => {
    session = B;
    await syncStudioWithCloud();
    expect(getConfirmedStudioOwner()).toBe(B.userId);
    await clearStudioOnSignOut(B.userId);
    expect(getConfirmedStudioOwner()).toBeNull();
  });
});
