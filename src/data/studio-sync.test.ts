import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';

import {
  addLedgerTransaction,
  readBookkeepingState,
  removeLedgerTransaction,
} from './bookkeeping';
import type { getSupabase } from './client';
import { readPledgeVault, recordPledgeReward } from './life-gamification';
import { addOkrObjective, readOkrObjectives } from './life-milestones-okr';
import { createMemoryLocalStore, setLocalStoreForTests } from './local-store';
import {
  clearStudioOnSignOut,
  getStudioSyncStatus,
  readStudioOutbox,
  setStudioSyncDriverForTests,
  syncStudioWithCloud,
  waitForPendingStudioSync,
} from './studio-sync';
import { ensureStudioSyncRegistered } from './studio-sync-registry';
import { addTimeBlock, readTimeBlocks } from './time-block-tracker';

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
let activeSession: { userId: string; email: string } | null = {
  userId: 'user-alpha',
  email: 'alpha@example.com',
};

function createMockTableApi(table: string) {
  return {
    upsert: async (payload: Record<string, unknown>) => {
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
    },
    update: (patch: Record<string, unknown>) => {
      const filters: Record<string, unknown> = {};
      const builder = {
        eq: (col: string, val: unknown) => {
          filters[col] = val;
          return builder;
        },
        then: (resolve: (res: { error: unknown }) => unknown) => {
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
    activeSession = { userId: 'user-alpha', email: 'alpha@example.com' };
    for (const key of Object.keys(cloudTables)) {
      cloudTables[key] = [];
    }

    ensureStudioSyncRegistered();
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
});
