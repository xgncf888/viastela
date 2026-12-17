import { beforeEach, describe, expect, test } from '@jest/globals';

import type { BookkeepingState, CoupleChatMessage, LedgerTransaction } from '@/core/bookkeeping';
import { KEEP_LATEST } from '@/core/studio-merge';

import {
  addLedgerTransaction,
  connectCoupleRealtimeRoom,
  readBookkeepingState,
  removeLedgerTransaction,
  resetBookkeepingState,
  updateLedgerTransaction,
} from './bookkeeping';
import { createMemoryLocalStore, setLocalStoreForTests } from './local-store';
import { forgetPersistedMemory } from './persisted-store';
import { STUDIO_STORE_KEYS } from './studio-storage-keys';

beforeEach(() => {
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
  resetBookkeepingState();
});

const BASE = Date.UTC(2026, 11, 1);
function msg(i: number): CoupleChatMessage {
  return {
    id: `chat-${BASE + i * 1000}-k3x9q0a7m2z${i % 10}`,
    sender: 'me',
    senderName: '我',
    text: `m${i}`,
    createdAt: new Date(BASE + i * 1000).toISOString(),
  };
}
function msgs(from: number, to: number): CoupleChatMessage[] {
  const out: CoupleChatMessage[] = [];
  for (let i = from; i < to; i += 1) out.push(msg(i));
  return out;
}
function tx(i: number): LedgerTransaction {
  return {
    id: `tx-old-${i}`,
    kind: 'expense',
    amountCny: 10 + i,
    categoryId: 'dining',
    accountId: 'wechat',
    note: `t${i}`,
    localDay: '2026-12-01',
    createdAt: new Date(BASE + i * 1000).toISOString(),
    owner: 'me',
    ledgerId: 'ledger-daily',
  };
}
function txs(count: number): LedgerTransaction[] {
  return Array.from({ length: count }, (_, i) => tx(i));
}
const real = <T extends { id: string }>(list: readonly T[] | undefined): T[] =>
  (list ?? []).filter((m) => !m.id.startsWith('chat-seed-'));
const ids = (list: readonly { id: string }[] | undefined) => (list ?? []).map((x) => x.id);

type Stored = BookkeepingState;
function stored(): Stored {
  return JSON.parse(localStorage.getItem(STUDIO_STORE_KEYS.bookkeeping) ?? '{}') as Stored;
}
function refresh() {
  forgetPersistedMemory();
  return readBookkeepingState();
}

/**
 * Data as a build from before the 60 limit left it: `chats` messages and `txCount` transactions.
 * `cleared`: a recorded N; undefined = no count field (old data, N unknown).
 */
function seedOldData(chats: number, txCount = 5, cleared?: number | null, newestFirst = false) {
  const base = readBookkeepingState();
  const chatMessages = newestFirst ? msgs(0, chats).reverse() : msgs(0, chats);
  const data: Record<string, unknown> = { ...base, chatMessages, transactions: txs(txCount) };
  delete data.chatClearedCount;
  if (cleared !== undefined) data.chatClearedCount = cleared;
  localStorage.setItem(STUDIO_STORE_KEYS.bookkeeping, JSON.stringify(data));
  forgetPersistedMemory();
  expect(real(readBookkeepingState().chatMessages)).toHaveLength(chats);
  expect(readBookkeepingState().transactions).toHaveLength(txCount);
}

const ADD = {
  kind: 'expense' as const,
  amountCny: 26,
  categoryId: 'dining' as const,
  accountId: 'wechat' as const,
  note: '咖啡',
  localDay: '2026-12-16',
};

type Op = 'add' | 'update' | 'remove';
const OPS: Op[] = ['add', 'update', 'remove'];

/** Runs one ledger operation and returns the state it handed back. */
function run(op: Op): BookkeepingState {
  if (op === 'add') return addLedgerTransaction(ADD).state;
  if (op === 'update') return updateLedgerTransaction('tx-old-1', { note: '改过', amountCny: 99 });
  return removeLedgerTransaction('tx-old-1');
}
const txDelta: Record<Op, number> = { add: 1, update: 0, remove: -1 };

/** Ethan's rule: ledger transactions are never dropped by the trim; only the intended change applies. */
function expectTransactions(op: Op, before: readonly LedgerTransaction[], after: readonly LedgerTransaction[]) {
  expect(after).toHaveLength(before.length + txDelta[op]);
  const beforeIds = new Set(ids(before));
  if (op === 'add') {
    expect(after).toHaveLength(before.length + 1);
    expect(ids(after).slice(1)).toEqual(ids(before));
    expect(after[0]?.note).toBe('咖啡');
  } else if (op === 'update') {
    expect(ids(after)).toEqual(ids(before));
    expect(after.find((t) => t.id === 'tx-old-1')?.note).toBe('改过');
    expect(after.find((t) => t.id === 'tx-old-1')?.amountCny).toBe(99);
  } else {
    expect(beforeIds.has('tx-old-1')).toBe(true);
    expect(ids(after)).toEqual(ids(before).filter((id) => id !== 'tx-old-1'));
  }
}

describe.each(OPS)('ledger %s on old data with more than 60 chats trims chats only', (op) => {
  test.each([61, 70])('%i old chats, no count: returns 60 chats and N = null, same as storage', (chats) => {
    seedOldData(chats);
    const before = readBookkeepingState().transactions;
    const returned = run(op);
    expect(real(returned.chatMessages)).toHaveLength(KEEP_LATEST);
    expect(ids(returned.chatMessages)).toEqual(ids(msgs(chats - KEEP_LATEST, chats)));
    expect(returned.chatClearedCount).toBeNull();
    expectTransactions(op, before, returned.transactions);
    expect(returned).toEqual(stored());
    expect(returned).toEqual(refresh());
  });

  test('70 old chats with N = 2: the 10 held messages cut are counted, N = 12', () => {
    seedOldData(70, 5, 2);
    const before = readBookkeepingState().transactions;
    const returned = run(op);
    expect(real(returned.chatMessages)).toHaveLength(KEEP_LATEST);
    expect(returned.chatClearedCount).toBe(12);
    expectTransactions(op, before, returned.transactions);
    expect(returned).toEqual(stored());
  });

  test('70 old chats with N already unknown (null): N stays null, never a number', () => {
    seedOldData(70, 5, null);
    const returned = run(op);
    expect(real(returned.chatMessages)).toHaveLength(KEEP_LATEST);
    expect(returned.chatClearedCount).toBeNull();
    expect(returned).toEqual(stored());
  });

  test.each([2000, 5000])('%i transactions and 70 old chats: every transaction survives except the intended change', (n) => {
    seedOldData(70, n);
    const before = readBookkeepingState().transactions;
    const returned = run(op);
    expect(real(returned.chatMessages)).toHaveLength(KEEP_LATEST);
    expectTransactions(op, before, returned.transactions);
    expect(ids(stored().transactions)).toEqual(ids(returned.transactions));
    expect(stored().transactions).toHaveLength(n + txDelta[op]);
  });

  test('a second operation after the trim changes nothing about chats or N', () => {
    seedOldData(70, 5, 2);
    run(op);
    const chatsAfter = ids(readBookkeepingState().chatMessages);
    const txAfter = readBookkeepingState().transactions.length;
    const again = op === 'remove' ? removeLedgerTransaction('tx-old-2') : run(op);
    expect(ids(again.chatMessages)).toEqual(chatsAfter);
    expect(again.chatClearedCount).toBe(12);
    expect(again.transactions).toHaveLength(txAfter + (op === 'update' ? 0 : txDelta[op]));
    expect(again).toEqual(stored());
  });
});

describe.each(OPS)('ledger %s when nothing needs trimming: unchanged behaviour', (op) => {
  test.each([10, 60])('%i chats with N = 0: chats, N and the stored text are exactly as before the fix', (chats) => {
    seedOldData(chats, 5, 0);
    const cur = readBookkeepingState();
    const returned = run(op);
    expect(ids(returned.chatMessages)).toEqual(ids(cur.chatMessages));
    expect(returned.chatClearedCount).toBe(0);
    expectTransactions(op, cur.transactions, returned.transactions);
    expect(returned).toEqual(stored());
    // Nothing but transactions changed.
    expect({ ...returned, transactions: [] }).toEqual({ ...cur, transactions: [] });
  });

  test('60 chats on old data without a count: no count field appears', () => {
    seedOldData(60, 5);
    const returned = run(op);
    expect(real(returned.chatMessages)).toHaveLength(60);
    expect(returned.chatClearedCount).toBeUndefined();
    expect('chatClearedCount' in stored()).toBe(false);
  });
});

describe('partner broadcast carries the stored state after trimming', () => {
  const ROOM = 'LOVE-88';
  async function capture(action: () => void) {
    const received: { transactions?: { id: string }[]; chatMessages?: { id: string }[] }[] = [];
    const listener = new BroadcastChannel(`viastela_couple_${ROOM}`);
    listener.onmessage = (ev: MessageEvent) => {
      received.push(ev.data as (typeof received)[number]);
    };
    const dispose = connectCoupleRealtimeRoom(ROOM, () => {});
    try {
      action();
      for (let i = 0; i < 50 && received.length === 0; i += 1) await new Promise((r) => setTimeout(r, 20));
      return received;
    } finally {
      dispose();
      listener.close();
    }
  }

  test.each(['add', 'update'] as const)('%s: broadcast transactions match storage, count unchanged', async (op) => {
    seedOldData(70, 5);
    const before = readBookkeepingState().transactions;
    let returned: BookkeepingState | undefined;
    const received = await capture(() => {
      returned = run(op);
    });
    expect(received).toHaveLength(1);
    expect(ids(received[0]!.transactions)).toEqual(ids(stored().transactions));
    expect(received[0]!.transactions).toHaveLength(before.length + txDelta[op]);
    expect(real(returned?.chatMessages)).toHaveLength(KEEP_LATEST);
  });

  test.each(['add', 'update'] as const)(
    '%s: 70 old chats stored newest first: the broadcast carries the last 30 stored chats, not the tail of the untrimmed list',
    async (op) => {
      seedOldData(70, 5, undefined, true);
      const received = await capture(() => {
        run(op);
      });
      expect(received).toHaveLength(1);
      const storedChats = stored().chatMessages ?? [];
      expect(real(storedChats)).toHaveLength(KEEP_LATEST);
      expect(ids(received[0]!.chatMessages)).toEqual(ids(storedChats.slice(-30)));
      // The tail of the untrimmed newest-first list would be the 30 oldest (m29..m0), so this tells the two apart.
      expect(ids(received[0]!.chatMessages)).not.toEqual(ids(msgs(0, 70).reverse().slice(-30)));
    },
  );
});
