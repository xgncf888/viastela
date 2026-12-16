import { beforeEach, describe, expect, test } from '@jest/globals';

import { DEFAULT_COUPLE_CHAT_MESSAGES, type CoupleChatMessage } from '@/core/bookkeeping';
import { hasChatBeenCleared, KEEP_LATEST, mergeCapsules } from '@/core/studio-merge';
import { chatClearedNoteText } from '@/ui/chat-cleared-copy';

import {
  applyRemoteBookkeepingState,
  connectCoupleRealtimeRoom,
  ensureRecurringRulesApplied,
  importBatchCsvTransactions,
  importPartnerBookkeepingJson,
  readBookkeepingState,
  resetBookkeepingState,
  sendCoupleChatMessage,
  simulatePartnerLiveSyncEvent,
  writeBookkeepingState,
} from './bookkeeping';
import {
  addTimeCapsule,
  applyRemoteTimeCapsules,
  readTimeCapsules,
  resetTimeCapsules,
  writeTimeCapsules,
} from './life-gamification';
import { createMemoryLocalStore, setLocalStoreForTests } from './local-store';
import { forgetPersistedMemory } from './persisted-store';
import { STUDIO_STORE_KEYS } from './studio-storage-keys';
import { buildCurrentSettingsPayload } from './studio-sync';
import { ensureStudioSyncRegistered } from './studio-sync-registry';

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
  resetTimeCapsules();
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
const real = <T extends { id: string }>(list: readonly T[] | undefined): T[] =>
  (list ?? []).filter((m) => !m.id.startsWith('chat-seed-'));

/** What a reload does: the memory copy is dropped and the stored text is read again. */
function refresh() {
  forgetPersistedMemory();
  return readBookkeepingState();
}

describe('chat: KEEP_LATEST on the local write path', () => {
  test('65 stored messages on a device with a clean record: 60 stay, N = 5, and the same after a refresh', () => {
    writeBookkeepingState({ ...readBookkeepingState(), chatMessages: msgs(0, 60), chatClearedCount: 0 });
    writeBookkeepingState({ ...readBookkeepingState(), chatMessages: msgs(0, 65) });
    const state = readBookkeepingState();
    expect(real(state.chatMessages)).toHaveLength(KEEP_LATEST);
    expect(state.chatClearedCount).toBe(5);
    expect(real(state.chatMessages)[0]?.text).toBe('m5');

    const reloaded = refresh();
    expect(real(reloaded.chatMessages)).toHaveLength(KEEP_LATEST);
    expect(reloaded.chatClearedCount).toBe(5);
    expect(chatClearedNoteText(reloaded.chatClearedCount ?? null, 'zh')).toBe(
      '本设备已清理更早的 5 条消息，只保留最近 60 条。',
    );
    expect(chatClearedNoteText(5, 'en')).toBe('Cleared 5 older messages on this device. Only the latest 60 are kept.');
  });

  test('sending messages one by one past 60 counts up to N = 5 (empty device, seeds never counted)', () => {
    for (let i = 0; i < 65; i += 1) sendCoupleChatMessage({ sender: 'me', text: `hi ${i}` });
    const state = readBookkeepingState();
    expect(real(state.chatMessages)).toHaveLength(KEEP_LATEST);
    expect(state.chatClearedCount).toBe(5);
    expect(refresh().chatClearedCount).toBe(5);
  });

  test('exactly 60 messages: nothing cleared, no record of a clear', () => {
    for (let i = 0; i < 60; i += 1) sendCoupleChatMessage({ sender: 'me', text: `hi ${i}` });
    const state = readBookkeepingState();
    expect(real(state.chatMessages)).toHaveLength(60);
    expect(state.chatClearedCount ?? 0).toBe(0);
  });

  test('old data without the field: the first clear leaves the count unknown (null), not 5', () => {
    // Stored by a build from before the field existed: 65 messages, no count.
    localStorage.setItem(
      STUDIO_STORE_KEYS.bookkeeping,
      JSON.stringify({ ...readBookkeepingState(), chatMessages: msgs(0, 65) }),
    );
    expect(refresh().chatClearedCount).toBeUndefined();
    expect(real(readBookkeepingState().chatMessages)).toHaveLength(65);
    sendCoupleChatMessage({ sender: 'me', text: 'one more' });
    const state = refresh();
    expect(real(state.chatMessages)).toHaveLength(KEEP_LATEST);
    expect(state.chatClearedCount).toBeNull();
    expect(chatClearedNoteText(null, 'zh')).toBe('更早的消息已清理，只保留最近 60 条。');
  });

  test('a cloud write-back with 65 messages is cut to 60 and the stored count survives a state built without it', () => {
    writeBookkeepingState({ ...readBookkeepingState(), chatMessages: msgs(0, 60), chatClearedCount: 0 });
    writeBookkeepingState({ ...readBookkeepingState(), chatMessages: msgs(0, 62) });
    expect(readBookkeepingState().chatClearedCount).toBe(2);
    const { chatClearedCount: _drop, ...withoutCount } = readBookkeepingState();
    applyRemoteBookkeepingState({ ...withoutCount, chatMessages: msgs(2, 63) });
    const state = readBookkeepingState();
    expect(real(state.chatMessages)).toHaveLength(KEEP_LATEST);
    expect(state.chatClearedCount).toBe(3); // message 2 was on the device and is gone; 0 and 1 already were
  });

  test('the count is part of the same bookkeeping key (no new key) and is not in the synced fields', () => {
    writeBookkeepingState({ ...readBookkeepingState(), chatMessages: msgs(0, 60), chatClearedCount: 0 });
    writeBookkeepingState({ ...readBookkeepingState(), chatMessages: msgs(0, 61) });
    const raw = JSON.parse(localStorage.getItem(STUDIO_STORE_KEYS.bookkeeping) ?? '{}') as { chatClearedCount?: number };
    expect(raw.chatClearedCount).toBe(1);
  });

  test('a junk count in storage reads as nothing recorded', () => {
    localStorage.setItem(
      STUDIO_STORE_KEYS.bookkeeping,
      JSON.stringify({ ...readBookkeepingState(), chatClearedCount: 'many' }),
    );
    expect(refresh().chatClearedCount).toBeUndefined();
  });

  test('seed messages stay as default data and do not count toward 60 or N', () => {
    const cur = readBookkeepingState();
    writeBookkeepingState({ ...cur, chatMessages: [...DEFAULT_COUPLE_CHAT_MESSAGES, ...msgs(0, 60)], chatClearedCount: 0 });
    const state = readBookkeepingState();
    expect(state.chatMessages).toHaveLength(62);
    expect(state.chatClearedCount ?? 0).toBe(0);
  });
});

describe('chat: partner sync code merge', () => {
  test('merges by id and keeps the newest 60 with the count', () => {
    const cur = readBookkeepingState();
    writeBookkeepingState({ ...cur, chatMessages: msgs(0, 40), chatClearedCount: 0 });
    const out = importPartnerBookkeepingJson(JSON.stringify({ chatMessages: msgs(30, 65) }));
    expect(out.state.chatMessages).toHaveLength(KEEP_LATEST);
    expect(out.addedChatCount).toBe(25);
    expect(readBookkeepingState().chatClearedCount).toBe(5);
    const again = importPartnerBookkeepingJson(JSON.stringify({ chatMessages: msgs(30, 65) }));
    expect(again.addedChatCount).toBe(0);
    expect(readBookkeepingState().chatClearedCount).toBe(5);
  });
});

describe('capsules: KEEP_LATEST on the local write path', () => {
  function cap(i: number) {
    return {
      id: `cap-${BASE + i * 1000}-k3x9q0a7m2zb`,
      title: `c${i}`,
      recipientLabel: 'me',
      message: 'hi',
      createdDay: '2026-12-01',
      unlockDay: '2027-01-01',
      openedAt: null,
    };
  }
  const notSeed = <T extends { id: string }>(list: readonly T[]): T[] =>
    list.filter((c) => !c.id.startsWith('cap-2026-') && c.id !== 'cap-unlocked-milestone');

  test('65 capsules leave the newest 60; the two seed capsules stay and are not counted', () => {
    const seeds = readTimeCapsules();
    writeTimeCapsules([...Array.from({ length: 65 }, (_, i) => cap(64 - i)), ...seeds]);
    const list = readTimeCapsules();
    expect(notSeed(list)).toHaveLength(KEEP_LATEST);
    expect(list).toHaveLength(62);
    expect(notSeed(list)[0]?.title).toBe('c64');
    expect(notSeed(list).at(-1)?.title).toBe('c5');
  });

  test('a cloud write-back is cut the same way', () => {
    applyRemoteTimeCapsules(Array.from({ length: 61 }, (_, i) => cap(60 - i)));
    expect(readTimeCapsules()).toHaveLength(KEEP_LATEST);
  });

  test('adding one more to 60 drops the oldest', () => {
    writeTimeCapsules(Array.from({ length: 60 }, (_, i) => cap(59 - i)));
    const next = addTimeCapsule({ title: 't', message: 'hello', createdDay: '2026-12-16', unlockDay: '2027-01-01' });
    expect(next).toHaveLength(KEEP_LATEST);
    expect(next[0]?.title).toBe('t');
    expect(next.some((c) => c.title === 'c0')).toBe(false);
  });
});

describe('B1: what a write returns is what was stored (trimmed, count up to date)', () => {
  function stored() {
    return JSON.parse(localStorage.getItem(STUDIO_STORE_KEYS.bookkeeping) ?? '{}') as {
      chatMessages: { id: string }[];
      chatClearedCount?: number | null;
    };
  }

  test('70 old messages, no count: the first send returns 60 messages and N = null, same as storage', () => {
    localStorage.setItem(
      STUDIO_STORE_KEYS.bookkeeping,
      JSON.stringify({ ...readBookkeepingState(), chatMessages: msgs(0, 70) }),
    );
    forgetPersistedMemory();
    const returned = sendCoupleChatMessage({ sender: 'me', text: 'first' });
    expect(real(returned.chatMessages)).toHaveLength(KEEP_LATEST);
    expect(returned.chatClearedCount).toBeNull();
    expect(returned.chatMessages?.at(-1)?.text).toBe('first');
    expect(returned.chatMessages?.map((m) => m.id)).toEqual(stored().chatMessages.map((m) => m.id));
    expect(stored().chatClearedCount).toBeNull();
  });

  test('60 messages with N = 0, three sends in a row: each return shows the N that is stored (1, 2, 3)', () => {
    writeBookkeepingState({ ...readBookkeepingState(), chatMessages: msgs(0, 60), chatClearedCount: 0 });
    for (const expected of [1, 2, 3]) {
      const returned = sendCoupleChatMessage({ sender: 'me', text: `more ${expected}` });
      expect(returned.chatClearedCount).toBe(expected);
      expect(real(returned.chatMessages)).toHaveLength(KEEP_LATEST);
      expect(stored().chatClearedCount).toBe(expected);
    }
  });

  test('the live-sync simulation and the sync-code import also return the stored state', () => {
    writeBookkeepingState({ ...readBookkeepingState(), chatMessages: msgs(0, 60), chatClearedCount: 0 });
    const sim = simulatePartnerLiveSyncEvent('2026-12-16');
    expect(real(sim.state.chatMessages)).toHaveLength(KEEP_LATEST);
    expect(sim.state.chatClearedCount).toBe(1);
    expect(stored().chatClearedCount).toBe(1);
    const imported = importPartnerBookkeepingJson(JSON.stringify({ chatMessages: msgs(100, 102) }));
    expect(imported.state.chatClearedCount).toBe(3);
    expect(imported.state.chatMessages?.map((m) => m.id)).toEqual(stored().chatMessages.map((m) => m.id));
  });
});

describe('B2: N only counts messages the device already held', () => {
  test('the same sync code pasted three times leaves N unchanged', () => {
    writeBookkeepingState({ ...readBookkeepingState(), chatMessages: msgs(1000, 1060), chatClearedCount: 60 });
    const oldPartner = JSON.stringify({ chatMessages: msgs(0, 80) }); // all older than the local 60
    for (let i = 0; i < 3; i += 1) {
      const out = importPartnerBookkeepingJson(oldPartner);
      expect(out.state.chatClearedCount).toBe(60);
      expect(out.addedChatCount).toBe(0);
      expect(real(out.state.chatMessages)).toHaveLength(KEEP_LATEST);
    }
    expect(readBookkeepingState().chatClearedCount).toBe(60);
  });

  test('a code with 5 newer messages clears 5 the device held, once; pasting it again changes nothing', () => {
    writeBookkeepingState({ ...readBookkeepingState(), chatMessages: msgs(0, 60), chatClearedCount: 0 });
    const code = JSON.stringify({ chatMessages: msgs(60, 65) });
    expect(importPartnerBookkeepingJson(code).state.chatClearedCount).toBe(5);
    expect(importPartnerBookkeepingJson(code).state.chatClearedCount).toBe(5);
    expect(importPartnerBookkeepingJson(code).state.chatClearedCount).toBe(5);
  });

  test('old data without a count: a code whose messages are all cut on arrival does not turn N into null', () => {
    localStorage.setItem(
      STUDIO_STORE_KEYS.bookkeeping,
      JSON.stringify({ ...readBookkeepingState(), chatMessages: msgs(1000, 1060) }),
    );
    forgetPersistedMemory();
    const out = importPartnerBookkeepingJson(JSON.stringify({ chatMessages: msgs(0, 80) }));
    expect(out.state.chatClearedCount).toBeUndefined();
  });

  test('a new device pulling 65 messages from the cloud keeps 60 and N does not move', () => {
    const { chatClearedCount: _none, ...fresh } = readBookkeepingState();
    applyRemoteBookkeepingState({ ...fresh, chatMessages: msgs(0, 65) });
    const state = readBookkeepingState();
    expect(real(state.chatMessages)).toHaveLength(KEEP_LATEST);
    expect(hasChatBeenCleared(state.chatClearedCount)).toBe(false);
    expect(state.chatClearedCount ?? 0).toBe(0);
  });

  test('a device that already holds 60 and pulls a 65-message copy starting at 5: the 5 held ones cut at the old end count; the replaced 0..4 do not (③b)', () => {
    writeBookkeepingState({ ...readBookkeepingState(), chatMessages: msgs(0, 60), chatClearedCount: 0 });
    applyRemoteBookkeepingState({ ...readBookkeepingState(), chatMessages: msgs(5, 70) });
    // The copy is 5..69 (65 messages). 5..9 were on the device and are cut; 60..69 are new and 0..4 are simply replaced.
    expect(readBookkeepingState().chatClearedCount).toBe(5);
  });
});

describe('the cleared count stays on this device', () => {
  const BROADCAST_ROOM = 'LOVE-88';

  test('a partner broadcast carries 30 messages, not 60, and never chatClearedCount', async () => {
    writeBookkeepingState({ ...readBookkeepingState(), chatMessages: msgs(0, 60), chatClearedCount: 3 });
    const received: Record<string, unknown>[] = [];
    const listener = new BroadcastChannel(`viastela_couple_${BROADCAST_ROOM}`);
    listener.onmessage = (ev: MessageEvent) => {
      received.push(ev.data as Record<string, unknown>);
    };
    const dispose = connectCoupleRealtimeRoom(BROADCAST_ROOM, () => {});
    try {
      sendCoupleChatMessage({ sender: 'me', text: 'ping' });
      for (let i = 0; i < 50 && received.length === 0; i += 1) await new Promise((r) => setTimeout(r, 20));
      expect(received).toHaveLength(1);
      const payload = received[0]!;
      expect((payload.chatMessages as unknown[]).length).toBe(30);
      expect(Object.keys(payload)).not.toContain('chatClearedCount');
      expect(JSON.stringify(payload)).not.toContain('chatClearedCount');
    } finally {
      dispose();
      listener.close();
    }
  });

  test('the settings payload that goes to the cloud has no chatClearedCount', () => {
    ensureStudioSyncRegistered();
    writeBookkeepingState({ ...readBookkeepingState(), chatMessages: msgs(0, 60), chatClearedCount: 3 });
    const payload = buildCurrentSettingsPayload();
    expect(payload).not.toBeNull();
    expect(JSON.stringify(payload)).not.toContain('chatClearedCount');
    expect(payload?.chatMessages).toHaveLength(60);
  });
});

describe('capsule order uses the millisecond stamp inside the id', () => {
  test('same day: the id with the later stamp is newer even when it sorts lower as a string', () => {
    const early = { id: 'cap-9999999999-aaa', createdDay: '2026-12-01' }; // stamp 9,999,999,999 ms (1970), larger as a string
    const late = { id: 'cap-1766000000000-aaa', createdDay: '2026-12-01' };
    const out = mergeCapsules([early], [late]);
    expect(out.items.map((c) => c.id)).toEqual([late.id, early.id]);
  });
});

describe('old data over 60: CSV import and recurring rules return what was stored', () => {
  const CSV = '2026-11-03,日常家庭账本,expense,我,咖啡茶饮,微信支付,-26.00,Peets手冲咖啡';

  function stored() {
    return JSON.parse(localStorage.getItem(STUDIO_STORE_KEYS.bookkeeping) ?? '{}') as Record<string, unknown>;
  }

  /** Data written by a build from before the 60 limit: COUNT messages, with or without a recorded count. */
  function seedOldData(count: number, cleared?: number) {
    const base = readBookkeepingState();
    const data: Record<string, unknown> = { ...base, chatMessages: msgs(0, count) };
    delete data.chatClearedCount;
    if (cleared !== undefined) data.chatClearedCount = cleared;
    localStorage.setItem(STUDIO_STORE_KEYS.bookkeeping, JSON.stringify(data));
    forgetPersistedMemory();
    expect(real(readBookkeepingState().chatMessages)).toHaveLength(count);
  }

  test('CSV import on 70 old messages with no count: returns 60 messages and N = null, same as storage', () => {
    seedOldData(70);
    const { state, importedCount } = importBatchCsvTransactions(CSV, '2026-11-03');
    expect(importedCount).toBe(1);
    expect(real(state.chatMessages)).toHaveLength(KEEP_LATEST);
    expect(state.chatClearedCount).toBeNull();
    expect(state).toEqual(stored());
    expect(state).toEqual(refresh());
  });

  test('CSV import on 70 old messages with N = 2: the 10 held messages cut are counted, N = 12', () => {
    seedOldData(70, 2);
    const { state } = importBatchCsvTransactions(CSV, '2026-11-03');
    expect(real(state.chatMessages)).toHaveLength(KEEP_LATEST);
    expect(state.chatClearedCount).toBe(12);
    expect(state).toEqual(stored());
  });

  test('CSV import that adds nothing returns the stored state unchanged', () => {
    seedOldData(70);
    const { state, importedCount } = importBatchCsvTransactions('nothing,here', '2026-11-03');
    expect(importedCount).toBe(0);
    expect(real(state.chatMessages)).toHaveLength(70);
  });

  test('recurring rules on 70 old messages with no count: returns 60 messages and N = null, same as storage', () => {
    seedOldData(70);
    const { state, materializedCount } = ensureRecurringRulesApplied('2026-11-06');
    expect(materializedCount).toBeGreaterThan(0);
    expect(real(state.chatMessages)).toHaveLength(KEEP_LATEST);
    expect(state.chatClearedCount).toBeNull();
    expect(state).toEqual(stored());
    expect(state).toEqual(refresh());
  });

  test('recurring rules on 70 old messages with N = 2: the 10 held messages cut are counted, N = 12', () => {
    seedOldData(70, 2);
    const { state, materializedCount } = ensureRecurringRulesApplied('2026-11-06');
    expect(materializedCount).toBeGreaterThan(0);
    expect(state.chatClearedCount).toBe(12);
    expect(state).toEqual(stored());
  });

  test('recurring rules with nothing due return the current state unchanged', () => {
    seedOldData(70);
    ensureRecurringRulesApplied('2026-11-06');
    const again = ensureRecurringRulesApplied('2026-11-06');
    expect(again.materializedCount).toBe(0);
    expect(again.state).toEqual(readBookkeepingState());
  });
});
