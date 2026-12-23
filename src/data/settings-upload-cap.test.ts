import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';

import { DEFAULT_COUPLE_CHAT_MESSAGES, type CoupleChatMessage } from '@/core/bookkeeping';
import { KEEP_LATEST } from '@/core/studio-merge';

import { readBookkeepingState, writeBookkeepingState } from './bookkeeping';
import type { getSupabase } from './client';
import { createMemoryLocalStore, setLocalStoreForTests } from './local-store';
import { forgetPersistedMemory } from './persisted-store';
import { clearStudioOnSignOut, setStudioSyncDriverForTests, waitForPendingStudioSync } from './studio-sync';
import { ensureStudioSyncRegistered } from './studio-sync-registry';
import { STUDIO_STORE_KEYS } from './studio-storage-keys';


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


/**
 * Settings upload cap (studio-sync.ts, upsert_settings): the uploaded chat_messages are cut with a positional
 * slice(-KEEP_LATEST). Unlike the local trim (trimChats), that slice does not leave seed chats (chat-seed-*) out of
 * the count. These tests record exactly which ids the upload sends. Made-up data only.
 */
describe('settings upload: chat_messages cap', () => {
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
    sentPayloads.length = 0;
    for (const key of Object.keys(cloudTables)) cloudTables[key] = [];

    ensureStudioSyncRegistered();
    setStudioSyncDriverForTests({
      isConfigured: () => true,
      isLocalMode: () => false,
      getSession: async () => ({ userId: 'user-alpha', email: 'alpha@example.com' }),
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

  const BASE = Date.UTC(2026, 11, 1);
  const seeds: CoupleChatMessage[] = DEFAULT_COUPLE_CHAT_MESSAGES.map((m) => ({ ...m }));
  function msg(i: number): CoupleChatMessage {
    return {
      id: 'chat-' + (BASE + i * 1000) + '-k3x9q0a7m2z' + (i % 10),
      sender: 'me',
      senderName: '我',
      text: 'm' + i,
      createdAt: new Date(BASE + i * 1000).toISOString(),
    };
  }
  const msgs = (from: number, to: number) => Array.from({ length: to - from }, (_, k) => msg(from + k));
  const ids = (list: readonly { id: string }[] | undefined) => (list ?? []).map((m) => m.id);

  /** Old data as stored on the device: seeds first, then chats real messages in time order. */
  function seedStored(chats: CoupleChatMessage[]) {
    const data: Record<string, unknown> = { ...readBookkeepingState(), chatMessages: [...seeds, ...chats] };
    delete data.chatClearedCount;
    localStorage.setItem(STUDIO_STORE_KEYS.bookkeeping, JSON.stringify(data));
    forgetPersistedMemory();
  }

  /** Queues the current settings and waits until the upload has left the client. */
  async function uploadSettings(): Promise<{ id: string }[]> {
    writeBookkeepingState(readBookkeepingState());
    await new Promise((resolve) => setTimeout(resolve, 0));
    await waitForPendingStudioSync();
    const uploads = sentPayloads.filter(
      (p): p is { chat_messages: { id: string }[] } =>
        typeof p === 'object' && p !== null && Array.isArray((p as { chat_messages?: unknown }).chat_messages),
    );
    expect(uploads.length).toBeGreaterThanOrEqual(1);
    return uploads[uploads.length - 1]!.chat_messages;
  }

  test('the cap is 60', () => {
    expect(KEEP_LATEST).toBe(60);
  });

  test('70 real chats plus 2 seeds: local keeps seeds + newest 60; the upload sends exactly the newest 60 real chats and drops both seeds', async () => {
    seedStored(msgs(0, 70));
    const uploaded = await uploadSettings();
    const stored = ids(readBookkeepingState().chatMessages);
    // Local trim excludes seeds: 2 seeds + newest 60 real chats (10..69) stay on the device.
    expect(stored).toEqual([...ids(seeds), ...ids(msgs(10, 70))]);
    // Upload cuts by position: slice(-60) of [seed-1, seed-2, chat 10..69] keeps only the 60 real chats.
    expect(ids(uploaded)).toEqual(ids(msgs(10, 70)));
    expect(ids(uploaded)).toHaveLength(60);
    for (const seed of ids(seeds)) expect(ids(uploaded)).not.toContain(seed);
  });

  test('40 real chats plus 2 seeds (42 stored, under the cap): the upload sends the seeds and all 40 chats', async () => {
    seedStored(msgs(0, 40));
    const uploaded = await uploadSettings();
    expect(ids(readBookkeepingState().chatMessages)).toEqual([...ids(seeds), ...ids(msgs(0, 40))]);
    expect(ids(uploaded)).toEqual([...ids(seeds), ...ids(msgs(0, 40))]);
  });

  test('58 real chats plus 2 seeds (60 stored, at the cap): the upload still sends the seeds and all 58 chats', async () => {
    seedStored(msgs(0, 58));
    const uploaded = await uploadSettings();
    expect(ids(uploaded)).toEqual([...ids(seeds), ...ids(msgs(0, 58))]);
    expect(ids(uploaded)).toHaveLength(60);
  });

  test('59 real chats plus 2 seeds (61 stored, one over the cap): the upload drops only the first seed', async () => {
    seedStored(msgs(0, 59));
    const uploaded = await uploadSettings();
    expect(ids(readBookkeepingState().chatMessages)).toEqual([...ids(seeds), ...ids(msgs(0, 59))]);
    expect(ids(uploaded)).toEqual([ids(seeds)[1], ...ids(msgs(0, 59))]);
    expect(ids(uploaded)).toHaveLength(60);
  });
});
