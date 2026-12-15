import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';

import { buildDefaultKnowledgeState, readKnowledgeGraphState, writeKnowledgeGraphState } from '@/core/knowledge-graph-corner';

import {
  addLedgerTransaction,
  readBookkeepingState,
  removeLedgerTransaction,
} from './bookkeeping';
import { leaveDeviceSession } from './auth';
import type { getSupabase } from './client';
import { readPledgeVault, recordPledgeReward } from './life-gamification';
import { addOkrObjective, readOkrObjectives } from './life-milestones-okr';
import { createMemoryLocalStore, setLocalStoreForTests } from './local-store';
import {
  clearStudioOnSignOut,
  countStudioOutboxOps,
  discardStudioOutbox,
  flushStudioOutbox,
  getStudioSyncStatus,
  readStudioOutbox,
  setStudioSyncDriverForTests,
  syncStudioWithCloud,
  waitForPendingStudioSync,
} from './studio-sync';
import { isStudioPendingUnknown, setStudioPendingUnknown } from './studio-pending-unknown';
import { ensureStudioSignOutHookRegistered, setStudioSignOutLoaderForTests } from './studio-sign-out-hook';
import { ensureStudioSyncRegistered, studioSignOut } from './studio-sync-registry';
import { ACCOUNT_DATA_KEYS, SIGN_OUT_CLEARED_KEYS, STUDIO_OUTBOX_PREFIX } from './studio-storage-keys';
import { addTimeBlock, readActiveTimer, readTimeBlocks, writeActiveTimer } from './time-block-tracker';
import { readTimePricingConfig, writeTimePricingConfig } from './time-pricing';

type RowMap = Record<string, Record<string, unknown>[]>;

const cloudTables: RowMap = {
  ledger_transactions: [],
  ledger_settings: [],
  time_blocks: [],
  mastery_goals: [],
  life_milestones: [],
  okr_objectives: [],
  habit_checkins: [],
};

let networkOffline = false;
/** When set, every upsert waits on it, to hold a push in flight. */
let upsertGate: Promise<void> | null = null;
let activeSession: { userId: string; email: string } | null = {
  userId: 'user-alpha',
  email: 'alpha@example.com',
};

/** Every write request that actually left the client (a fetch with an already-aborted signal never does). */
const sentWrites: { table: string; at: number }[] = [];
/** The payload of every upsert that left the client, to prove what was (not) in a request. */
const sentPayloads: unknown[] = [];
let writeClock = 0;

const ABORTED = { error: { code: '', message: 'AbortError: signal is aborted without reason' } };

function abortedPromise(signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (!signal) return;
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

function createMockTableApi(table: string) {
  return {
    // Like postgrest-js: a thenable builder; `.abortSignal()` cancels it client-side. An aborted request
    // resolves with an AbortError and is never applied (it had not reached the server).
    upsert: (payload: Record<string, unknown>) => {
      let signal: AbortSignal | undefined;
      const run = async () => {
        if (signal?.aborted) return ABORTED;
        writeClock += 1;
        sentWrites.push({ table, at: writeClock });
        sentPayloads.push(payload);
        if (upsertGate) await Promise.race([upsertGate, abortedPromise(signal)]);
        if (signal?.aborted) return ABORTED;
        if (networkOffline) {
          return { error: { code: 'NETWORK_OFFLINE', message: 'Network offline' } };
        }
        const list = cloudTables[table] ?? [];
        const matchKey = table === 'ledger_settings' ? 'user_id' : 'id';
        const idx = list.findIndex(
          (r) => r.user_id === payload.user_id && r[matchKey] === payload[matchKey],
        );
        if (idx >= 0) list[idx] = { ...list[idx], ...payload };
        else list.push({ ...payload });
        cloudTables[table] = list;
        return { error: null };
      };
      const builder = {
        abortSignal: (value: AbortSignal) => {
          signal = value;
          return builder;
        },
        then: (resolve: (res: { error: unknown }) => unknown, reject?: (reason: unknown) => unknown) =>
          run().then(resolve, reject),
      };
      return builder;
    },
    update: (patch: Record<string, unknown>) => {
      const filters: Record<string, unknown> = {};
      let signal: AbortSignal | undefined;
      const builder = {
        eq: (col: string, val: unknown) => {
          filters[col] = val;
          return builder;
        },
        abortSignal: (value: AbortSignal) => {
          signal = value;
          return builder;
        },
        then: (resolve: (res: { error: unknown }) => unknown) => {
          if (signal?.aborted) return Promise.resolve(resolve(ABORTED));
          writeClock += 1;
          sentWrites.push({ table, at: writeClock });
          if (networkOffline) {
            return Promise.resolve(
              resolve({ error: { code: 'NETWORK_OFFLINE', message: 'Network offline' } }),
            );
          }
          const list = cloudTables[table] ?? [];
          cloudTables[table] = list.map((row) =>
            row.user_id === filters.user_id && row.id === filters.id ? { ...row, ...patch } : row,
          );
          return Promise.resolve(resolve({ error: null }));
        },
      };
      return builder;
    },
    select: () => {
      let filterUser: string | null = null;
      const query = {
        is: (_col: string, _val: unknown) => query,
        order: (_col: string, _opts?: unknown) => query,
        limit: (_count: number) => query,
        eq: (col: string, val: string) => {
          if (col === 'user_id') filterUser = val;
          return query;
        },
        maybeSingle: async () => {
          if (networkOffline) {
            return { data: null, error: { code: 'NETWORK_OFFLINE', message: 'offline' } };
          }
          const list = (cloudTables[table] ?? []).filter(
            (r) => (!filterUser || r.user_id === filterUser) && !r.deleted_at,
          );
          return { data: list[0] ?? null, error: null };
        },
        then: (
          resolve: (res: { data: Record<string, unknown>[] | null; error: unknown }) => unknown,
        ) => {
          if (networkOffline) {
            return Promise.resolve(
              resolve({ data: null, error: { code: 'NETWORK_OFFLINE', message: 'offline' } }),
            );
          }
          const uid = activeSession?.userId;
          const list = (cloudTables[table] ?? []).filter(
            (r) => (!uid || r.user_id === uid) && !r.deleted_at,
          );
          return Promise.resolve(resolve({ data: list, error: null }));
        },
      };
      return query;
    },
  };
}

describe('studio-sync bidirectional cloud sync & offline outbox', () => {
  beforeEach(async () => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        get length() {
          return store.size;
        },
        key: (index: number) => [...store.keys()][index] ?? null,
        getItem: (key: string) => (store.has(key) ? (store.get(key) ?? null) : null),
        setItem: (key: string, value: string) => {
          store.set(key, String(value));
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      },
    });
    setLocalStoreForTests(createMemoryLocalStore());

    networkOffline = false;
    upsertGate = null;
    sentWrites.length = 0;
    sentPayloads.length = 0;
    activeSession = { userId: 'user-alpha', email: 'alpha@example.com' };
    for (const key of Object.keys(cloudTables)) {
      cloudTables[key] = [];
    }

    ensureStudioSyncRegistered();
    // Sign-out reaches Studio through the first-screen hook; here the "chunk" is already in.
    setStudioSignOutLoaderForTests(async () => studioSignOut);
    ensureStudioSignOutHookRegistered();
    setStudioSyncDriverForTests({
      isConfigured: () => true,
      isLocalMode: () => false,
      getSession: async () => activeSession,
      getClient: () =>
        ({
          from: (table: string) => createMockTableApi(table),
        }) as unknown as ReturnType<typeof getSupabase>,
    });
    await clearStudioOnSignOut();
  });

  afterEach(async () => {
    setStudioSyncDriverForTests(null);
    await clearStudioOnSignOut();
    setLocalStoreForTests(null);
  });

  test('queues offline mutations in persistent outbox, flushes on reconnect, and hydrates a second device', async () => {
    networkOffline = true;

    const { added } = addLedgerTransaction({
      kind: 'expense',
      amountCny: 28.5,
      categoryId: 'coffee',
      accountId: 'wechat',
      note: '离线手冲咖啡',
      localDay: '2026-11-29',
    });
    recordPledgeReward('记账奖励', '2026-11-29', 10);
    addTimeBlock({
      localDay: '2026-11-29',
      startMinute: 600,
      endMinute: 645,
      category: 'deep-work',
      title: '离线架构演练',
      goalId: null,
    });
    addOkrObjective({
      title: 'Q4 全栈多端同步交付',
      category: 'career',
      krTitle: '完成 7 张云表端到端验证',
      targetValue: 7,
      unit: '张',
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    await waitForPendingStudioSync();

    const queued = await readStudioOutbox('user-alpha');
    expect(queued.length).toBeGreaterThanOrEqual(4);
    expect(getStudioSyncStatus().mode).toBe('offline-queued');
    expect(cloudTables.ledger_transactions).toHaveLength(0);

    // Reconnect and flush outbox to cloud
    networkOffline = false;
    await syncStudioWithCloud();

    expect(await readStudioOutbox('user-alpha')).toEqual([]);
    expect(getStudioSyncStatus().mode).toBe('synced');
    expect(cloudTables.ledger_transactions).toHaveLength(1);
    expect(cloudTables.ledger_transactions[0]?.id).toBe(added.id);
    expect(cloudTables.time_blocks).toHaveLength(1);
    expect(cloudTables.okr_objectives).toHaveLength(1);
    expect(cloudTables.ledger_settings).toHaveLength(1);

    // Simulate Device B: wipe local stores cleanly, then pull from cloud for the same user
    await clearStudioOnSignOut('user-alpha');
    expect(readBookkeepingState().transactions.some((tx) => tx.id === added.id)).toBe(false);
    expect(readTimeBlocks()).toHaveLength(0);
    expect(readPledgeVault().wishBalanceCny).toBe(0);

    await syncStudioWithCloud();

    const syncedTxs = readBookkeepingState().transactions;
    expect(syncedTxs.some((tx) => tx.id === added.id && tx.note === '离线手冲咖啡')).toBe(true);
    expect(readPledgeVault().wishBalanceCny).toBe(10);
    expect(readTimeBlocks().some((b) => b.title === '离线架构演练' && b.durationMinutes === 45)).toBe(
      true,
    );
    expect(readOkrObjectives().some((o) => o.title === 'Q4 全栈多端同步交付')).toBe(true);
  });

  test('soft-deletes removed ledger transactions and isolates local mirrors on sign-out', async () => {
    const { added } = addLedgerTransaction({
      kind: 'expense',
      amountCny: 66,
      categoryId: 'dining',
      accountId: 'alipay',
      note: '工作午餐',
      localDay: '2026-11-29',
    });
    await waitForPendingStudioSync();
    expect(cloudTables.ledger_transactions).toHaveLength(1);

    removeLedgerTransaction(added.id);
    await waitForPendingStudioSync();
    expect(cloudTables.ledger_transactions[0]?.deleted_at).toBeTruthy();

    // Sign out clears local data so User Beta sees clean local stores
    await clearStudioOnSignOut('user-alpha');
    activeSession = { userId: 'user-beta', email: 'beta@example.com' };
    await syncStudioWithCloud();
    expect(readBookkeepingState().transactions.some((tx) => tx.note === '工作午餐')).toBe(false);
  });

  test('sign-out pushes the Studio outbox first and refuses to wipe it while the push fails', async () => {
    networkOffline = true;
    addLedgerTransaction({
      kind: 'expense',
      amountCny: 18,
      categoryId: 'coffee',
      accountId: 'wechat',
      note: '测试拿铁',
      localDay: '2026-12-06',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    await waitForPendingStudioSync();
    const queued = (await readStudioOutbox('user-alpha')).length;
    expect(queued).toBeGreaterThan(0);

    const signOutCalls: number[] = [];
    const authSignOut = async () => {
      signOutCalls.push(cloudTables.ledger_transactions.length);
    };

    // 503: blocked, nothing cleared, the same count the dialog shows.
    await expect(leaveDeviceSession('user-alpha', authSignOut)).resolves.toEqual({
      status: 'blocked',
      pending: queued,
    });
    expect(signOutCalls).toEqual([]);
    expect(await readStudioOutbox('user-alpha')).toHaveLength(queued);
    expect(readBookkeepingState().transactions.some((tx) => tx.note === '测试拿铁')).toBe(true);

    // Another account on this device sees an empty queue: the outbox stays keyed by user id.
    await expect(countStudioOutboxOps('user-beta')).resolves.toBe(0);
    // No user id (expired session): sign-out drops no queue, so there is nothing to warn about.
    await expect(countStudioOutboxOps(null)).resolves.toBe(0);

    // Network back: the push lands before auth.signOut runs, then the device is cleared.
    networkOffline = false;
    await expect(leaveDeviceSession('user-alpha', authSignOut)).resolves.toEqual({ status: 'signed-out' });
    expect(signOutCalls).toEqual([1]);
    expect(cloudTables.ledger_transactions[0]?.note).toBe('测试拿铁');
    expect(await readStudioOutbox('user-alpha')).toEqual([]);
    expect(readBookkeepingState().transactions.some((tx) => tx.note === '测试拿铁')).toBe(false);
  });

  test('「仍然退出」 drops the queue, and a push still in flight cannot write it back', async () => {
    networkOffline = true;
    addLedgerTransaction({
      kind: 'expense',
      amountCny: 9,
      categoryId: 'coffee',
      accountId: 'wechat',
      note: '丢弃测试',
      localDay: '2026-12-06',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    await waitForPendingStudioSync();
    expect((await readStudioOutbox('user-alpha')).length).toBeGreaterThan(0);

    let release: () => void = () => {};
    upsertGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inFlight = flushStudioOutbox('user-alpha');

    await expect(leaveDeviceSession('user-alpha', async () => {}, { discardPending: true })).resolves.toEqual({
      status: 'signed-out',
    });
    expect(await readStudioOutbox('user-alpha')).toEqual([]);

    const sentBeforeRelease = sentWrites.length;
    release();
    upsertGate = null;
    await inFlight;
    expect(await readStudioOutbox('user-alpha')).toEqual([]);
    expect(readBookkeepingState().transactions.some((tx) => tx.note === '丢弃测试')).toBe(false);
    // The held request was aborted before sign-out: it never lands, and nothing more is sent after release.
    expect(sentWrites.length).toBe(sentBeforeRelease);
    expect(cloudTables.ledger_transactions.some((row) => row.note === '丢弃测试')).toBe(false);

    activeSession = { userId: 'user-beta', email: 'beta@example.com' };
    await syncStudioWithCloud();
    expect(readBookkeepingState().transactions.some((tx) => tx.note === '丢弃测试')).toBe(false);
  });

  async function queueOffline(notes: string[]): Promise<number> {
    networkOffline = true;
    for (const note of notes) {
      addLedgerTransaction({
        kind: 'expense',
        amountCny: 9,
        categoryId: 'coffee',
        accountId: 'wechat',
        note,
        localDay: '2026-12-06',
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    await waitForPendingStudioSync();
    networkOffline = false;
    sentWrites.length = 0;
    return (await readStudioOutbox('user-alpha')).length;
  }

  test('expired session: sign-out keeps A\'s and B\'s queues; B signs in and pushes only B\'s; A signs in later and pushes A\'s', async () => {
    const queuedA = await queueOffline(['A 的未同步账']);
    expect(queuedA).toBeGreaterThanOrEqual(1);
    const rawA = localStorage.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha') ?? '';
    expect(rawA).toContain('A 的未同步账');
    // B's earlier unsynced changes sit on the same device (made up from A's by swapping owner and note).
    const rawB = rawA.replaceAll('user-alpha', 'user-beta').replaceAll('A 的未同步账', 'B 的未同步账');
    localStorage.setItem(STUDIO_OUTBOX_PREFIX + 'user-beta', rawB);

    // The session has expired: no user id at sign-out. Nothing is counted as lost, nothing is deleted.
    activeSession = null;
    await expect(leaveDeviceSession(null, async () => undefined)).resolves.toEqual({ status: 'signed-out' });
    expect(localStorage.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe(rawA);
    expect(localStorage.getItem(STUDIO_OUTBOX_PREFIX + 'user-beta')).toBe(rawB);

    // B signs in and syncs: only B's queue goes out, A's is not read, not sent and not changed.
    activeSession = { userId: 'user-beta', email: 'beta@example.com' };
    sentWrites.length = 0;
    await syncStudioWithCloud();
    const ledgerNotes = () => cloudTables.ledger_transactions.map((row) => String(row.user_id) + ':' + String(row.note));
    expect(ledgerNotes()).toEqual(['user-beta:B 的未同步账']);
    expect(await readStudioOutbox('user-beta')).toEqual([]);
    expect(localStorage.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe(rawA);

    // B leaves normally; only B's (empty) queue is touched. A signs in again: A's queue pushes and empties.
    await expect(leaveDeviceSession('user-beta', async () => undefined)).resolves.toEqual({ status: 'signed-out' });
    expect(localStorage.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe(rawA);
    activeSession = { userId: 'user-alpha', email: 'alpha@example.com' };
    await syncStudioWithCloud();
    expect(ledgerNotes().sort()).toEqual(['user-alpha:A 的未同步账', 'user-beta:B 的未同步账']);
    expect(await readStudioOutbox('user-alpha')).toEqual([]);
  });

  test('an aborted push cancels the request in flight and sends no further op; unsent ops stay queued', async () => {
    const queued = await queueOffline(['中止一', '中止二', '中止三']);
    expect(queued).toBeGreaterThanOrEqual(3);
    let release: () => void = () => {};
    upsertGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const controller = new AbortController();
    const pushing = flushStudioOutbox('user-alpha', controller.signal);
    while (sentWrites.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
    controller.abort();
    release();
    upsertGate = null;
    await pushing;
    expect(sentWrites).toHaveLength(1);
    expect(cloudTables.ledger_transactions).toEqual([]);
    expect(await readStudioOutbox('user-alpha')).toHaveLength(queued);
  });

  test('dropping the queue mid-push (epoch) stops before the next op and never writes the queue back', async () => {
    const queued = await queueOffline(['纪元一', '纪元二']);
    expect(queued).toBeGreaterThanOrEqual(2);
    let release: () => void = () => {};
    upsertGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pushing = flushStudioOutbox('user-alpha');
    while (sentWrites.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
    await discardStudioOutbox('user-alpha');
    release();
    upsertGate = null;
    await pushing;
    // Only the request already on the wire went out (the server got it before the drop: counts as synced).
    expect(sentWrites).toHaveLength(1);
    expect(await readStudioOutbox('user-alpha')).toEqual([]);
  });

  describe('entries without a string kind (unrecognized): every site of the push path keeps them in the same key, never pushes them, never counts them as synced', () => {
    const KEY = STUDIO_OUTBOX_PREFIX + 'user-alpha';
    /** Odd on purpose: objects without a string kind, a wrong-typed kind, nesting, and non-objects. */
    const UNKNOWNS: unknown[] = [
      { id: 'no-kind', note: 'UNKNOWN-MARKER-7' },
      { kind: 5, nested: { list: [1, { deep: null }, 'x'] } },
      null,
      42,
      'plain text',
      [],
    ];

    /** Queues real ops offline, then rewrites the stored queue with the unrecognized entries interleaved among them. */
    async function seedMixed(): Promise<{ valid: unknown[]; mixedRaw: string }> {
      await queueOffline(['混合一', '混合二']);
      const valid = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown[];
      expect(valid.length).toBeGreaterThanOrEqual(2);
      // [U0, v0, U1, U2, v1, ...rest of the valid ones, U3, U4, U5]: not a block, so the move to the front is real.
      const mixed = [UNKNOWNS[0], valid[0], UNKNOWNS[1], UNKNOWNS[2], valid[1], ...valid.slice(2), UNKNOWNS[3], UNKNOWNS[4], UNKNOWNS[5]];
      const mixedRaw = JSON.stringify(mixed);
      localStorage.setItem(KEY, mixedRaw);
      return { valid, mixedRaw };
    }

    const stored = (): unknown => JSON.parse(localStorage.getItem(KEY) ?? 'null');
    const asyncStored = async (): Promise<string | null> => (await (await import('./local-store')).localStore()).getItem(KEY);

    test('readStudioOutbox (the ops the push sends) returns the recognized ones only and writes nothing', async () => {
      const { valid, mixedRaw } = await seedMixed();

      expect(await readStudioOutbox('user-alpha')).toEqual(valid);
      expect(localStorage.getItem(KEY)).toBe(mixedRaw);
    });

    test('a queue of only unrecognized entries: no request is sent and the stored queue is untouched', async () => {
      const raw = JSON.stringify(UNKNOWNS);
      localStorage.setItem(KEY, raw);
      sentWrites.length = 0;

      await expect(flushStudioOutbox('user-alpha')).resolves.toEqual([]);

      expect(sentWrites).toHaveLength(0);
      expect(sentPayloads).toHaveLength(0);
      expect(localStorage.getItem(KEY)).toBe(raw);
    });

    test('a push that fails (offline) writes back the unrecognized entries as a block at the front, unchanged, then the valid ops', async () => {
      const { valid } = await seedMixed();
      networkOffline = true;

      const remaining = await flushStudioOutbox('user-alpha');

      // The return value and the status are about ops only: nothing unrecognized is "remaining to push" or "synced".
      expect(remaining).toEqual(valid);
      expect(localStorage.getItem(KEY)).toBe(JSON.stringify([...UNKNOWNS, ...valid]));
      expect(await asyncStored()).toBe(JSON.stringify([...UNKNOWNS, ...valid]));
      expect(JSON.stringify(sentPayloads)).not.toContain('UNKNOWN-MARKER-7');
    });

    test('a push that succeeds with unrecognized entries left writes back only them and keeps the key', async () => {
      const { valid } = await seedMixed();
      networkOffline = false;
      sentWrites.length = 0;

      await expect(flushStudioOutbox('user-alpha')).resolves.toEqual([]);

      expect(sentWrites).toHaveLength(valid.length);
      expect(localStorage.getItem(KEY)).toBe(JSON.stringify(UNKNOWNS));
      expect(await asyncStored()).toBe(JSON.stringify(UNKNOWNS));
    });

    test('unrecognized entries are never in a request payload, and not counted as pushed', async () => {
      const { valid } = await seedMixed();
      networkOffline = false;
      sentWrites.length = 0;
      sentPayloads.length = 0;

      await flushStudioOutbox('user-alpha');

      expect(sentPayloads).toHaveLength(valid.length);
      const sent = JSON.stringify(sentPayloads);
      expect(sent).not.toContain('UNKNOWN-MARKER-7');
      expect(sent).not.toContain('plain text');
      expect(sent).not.toContain('"deep"');
    });

    test('a push that succeeds with only valid ops removes the key (the queue is truly empty)', async () => {
      await queueOffline(['只有有效的']);
      networkOffline = false;

      await expect(flushStudioOutbox('user-alpha')).resolves.toEqual([]);

      expect(localStorage.getItem(KEY)).toBeNull();
      expect(await asyncStored()).toBeNull();
    });

    test('enqueue (a new edit made offline) keeps the unrecognized entries unchanged at the front', async () => {
      const { valid } = await seedMixed();
      networkOffline = true;

      addLedgerTransaction({
        kind: 'expense',
        amountCny: 3,
        categoryId: 'coffee',
        accountId: 'wechat',
        note: '新增一笔',
        localDay: '2026-12-06',
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      await waitForPendingStudioSync();

      const after = stored() as unknown[];
      expect(after.slice(0, UNKNOWNS.length)).toEqual(UNKNOWNS);
      expect(JSON.stringify(after.slice(0, UNKNOWNS.length))).toBe(JSON.stringify(UNKNOWNS));
      expect(after.slice(UNKNOWNS.length)).toEqual([...valid, expect.objectContaining({ kind: 'upsert_tx' })]);
    });

    test('enqueue while online pushes the valid ops plus the new edit, and the unrecognized entries stay alone in the key', async () => {
      const { valid } = await seedMixed();
      networkOffline = false;
      sentWrites.length = 0;
      sentPayloads.length = 0;

      addLedgerTransaction({
        kind: 'expense',
        amountCny: 4,
        categoryId: 'coffee',
        accountId: 'wechat',
        note: '在线新增',
        localDay: '2026-12-06',
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      await waitForPendingStudioSync();

      expect(sentWrites).toHaveLength(valid.length + 1);
      expect(JSON.stringify(sentPayloads)).not.toContain('UNKNOWN-MARKER-7');
      expect(localStorage.getItem(KEY)).toBe(JSON.stringify(UNKNOWNS));
    });

    test('full sync that seeds an empty cloud from local data keeps the unrecognized entries too', async () => {
      await queueOffline(['种子账']);
      // The cloud is empty and nothing valid is queued; only unrecognized entries are stored.
      localStorage.setItem(KEY, JSON.stringify(UNKNOWNS));
      sentWrites.length = 0;

      await syncStudioWithCloud();

      expect(cloudTables.ledger_transactions.length).toBeGreaterThanOrEqual(1);
      expect(localStorage.getItem(KEY)).toBe(JSON.stringify(UNKNOWNS));
      expect(JSON.stringify(sentPayloads)).not.toContain('UNKNOWN-MARKER-7');
    });

    test('countStudioOutboxOps: valid ops keep their count, unrecognized ones add 1 and flag unknown; null user id is 0; it writes nothing', async () => {
      const { valid, mixedRaw } = await seedMixed();

      setStudioPendingUnknown(false);
      await expect(countStudioOutboxOps('user-alpha')).resolves.toBe(valid.length + 1);
      expect(isStudioPendingUnknown()).toBe(true);
      expect(localStorage.getItem(KEY)).toBe(mixedRaw);

      setStudioPendingUnknown(false);
      await expect(countStudioOutboxOps(null)).resolves.toBe(0);
      expect(isStudioPendingUnknown()).toBe(false);

      localStorage.setItem(KEY, JSON.stringify([UNKNOWNS[0], { kind: 5 }]));
      await expect(countStudioOutboxOps('user-alpha')).resolves.toBe(1);
      expect(isStudioPendingUnknown()).toBe(true);

      setStudioPendingUnknown(false);
      localStorage.setItem(KEY, JSON.stringify(valid));
      await expect(countStudioOutboxOps('user-alpha')).resolves.toBe(valid.length);
      expect(isStudioPendingUnknown()).toBe(false);
    });
  });
});

describe('real Studio clear (chunk loaded): the running timer and the other account data go too', () => {
  const PRESERVED = ['viastela.locale.v1', 'viastela.theme_mode.v4', 'viastela.market.quotes.v1'];
  const OPS = JSON.stringify([{ kind: 'upsert_tx' }]);
  let store = createMemoryLocalStore();

  beforeEach(() => {
    store = createMemoryLocalStore();
    setLocalStoreForTests(store);
    ensureStudioSyncRegistered();
  });
  afterEach(() => {
    setLocalStoreForTests(null);
  });

  test('a running timer, time pricing and the knowledge graph are reset in memory; the stored keys and only this account\'s outbox are removed', async () => {
    writeActiveTimer({ ...readActiveTimer(), isRunning: true, startedAtMs: 1_000, title: 'A 的计时' });
    writeTimePricingConfig({ monthlyNetIncomeCny: 12_345 });
    const graph = buildDefaultKnowledgeState();
    writeKnowledgeGraphState({ ...graph, installedPackIds: ['pack-of-a'] });
    for (const key of Object.values(ACCOUNT_DATA_KEYS)) await store.setItem(key, '{"made":"up"}');
    await store.setItem(STUDIO_OUTBOX_PREFIX + 'user-alpha', OPS);
    await store.setItem(STUDIO_OUTBOX_PREFIX + 'user-beta', OPS);
    for (const key of PRESERVED) await store.setItem(key, 'kept');
    await new Promise((resolve) => setTimeout(resolve, 0));

    await clearStudioOnSignOut('user-alpha');
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(readActiveTimer().isRunning).toBe(false);
    expect(readActiveTimer().title).not.toBe('A 的计时');
    expect(readTimePricingConfig().monthlyNetIncomeCny).not.toBe(12_345);
    expect(readKnowledgeGraphState().installedPackIds).not.toContain('pack-of-a');
    const keys = [...(await store.getAllKeys())];
    expect(keys.filter((key) => SIGN_OUT_CLEARED_KEYS.includes(key))).toEqual([]);
    expect(keys).not.toContain(STUDIO_OUTBOX_PREFIX + 'user-alpha');
    expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-beta')).toBe(OPS);
    for (const key of PRESERVED) expect(await store.getItem(key)).toBe('kept');
  });

  test('with no user id (expired session) no outbox goes, but the fixed keys still do', async () => {
    for (const key of SIGN_OUT_CLEARED_KEYS) await store.setItem(key, '{"made":"up"}');
    await store.setItem(STUDIO_OUTBOX_PREFIX + 'user-alpha', OPS);
    await store.setItem(STUDIO_OUTBOX_PREFIX + 'user-beta', OPS);

    await clearStudioOnSignOut(null);

    const keys = [...(await store.getAllKeys())];
    expect(keys.filter((key) => key.startsWith(STUDIO_OUTBOX_PREFIX)).sort()).toEqual([
      STUDIO_OUTBOX_PREFIX + 'user-alpha',
      STUDIO_OUTBOX_PREFIX + 'user-beta',
    ]);
    expect(keys.filter((key) => SIGN_OUT_CLEARED_KEYS.includes(key))).toEqual([]);
  });

  test('「仍然退出」 with no user id (discard null) drops no outbox; with a user id only that account\'s', async () => {
    await store.setItem(STUDIO_OUTBOX_PREFIX + 'user-alpha', OPS);
    await store.setItem(STUDIO_OUTBOX_PREFIX + 'user-beta', OPS);

    await discardStudioOutbox(null);
    expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBe(OPS);
    expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-beta')).toBe(OPS);

    await discardStudioOutbox('user-alpha');
    expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-alpha')).toBeNull();
    expect(await store.getItem(STUDIO_OUTBOX_PREFIX + 'user-beta')).toBe(OPS);
  });

  test('a slow local store (delayed mirror writes) does not bring A\'s keys back after the sign-out clear completes', async () => {
    const inner = createMemoryLocalStore();
    const slow = {
      ...inner,
      // Mirror writes land late, the way an async native store can.
      setItem: async (key: string, value: string) => {
        await new Promise((resolve) => setTimeout(resolve, 40));
        await inner.setItem(key, value);
      },
    };
    setLocalStoreForTests(slow);
    addLedgerTransaction({ kind: 'expense', amountCny: 12, categoryId: 'coffee', accountId: 'wechat', note: '慢存储 A 的账', localDay: '2026-11-29' });
    await inner.setItem(STUDIO_OUTBOX_PREFIX + 'user-alpha', OPS);

    await clearStudioOnSignOut('user-alpha');
    await new Promise((resolve) => setTimeout(resolve, 150));

    const keys = [...(await inner.getAllKeys())];
    expect(keys.filter((key) => SIGN_OUT_CLEARED_KEYS.includes(key))).toEqual([]);
    expect(keys).not.toContain(STUDIO_OUTBOX_PREFIX + 'user-alpha');
    expect(readBookkeepingState().transactions.some((tx) => tx.note === '慢存储 A 的账')).toBe(false);
  });
});
