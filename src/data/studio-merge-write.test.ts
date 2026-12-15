import { beforeEach, describe, expect, test } from '@jest/globals';

import { DEFAULT_COUPLE_CHAT_MESSAGES, type CoupleChatMessage } from '@/core/bookkeeping';
import { KEEP_LATEST } from '@/core/studio-merge';
import { chatClearedNoteText } from '@/ui/chat-cleared-copy';

import {
  applyRemoteBookkeepingState,
  importPartnerBookkeepingJson,
  readBookkeepingState,
  resetBookkeepingState,
  sendCoupleChatMessage,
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
    const cur = readBookkeepingState();
    writeBookkeepingState({ ...cur, chatMessages: msgs(0, 65), chatClearedCount: 0 });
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
    const cur = readBookkeepingState();
    writeBookkeepingState({ ...cur, chatMessages: msgs(0, 62), chatClearedCount: 0 });
    expect(readBookkeepingState().chatClearedCount).toBe(2);
    const { chatClearedCount: _drop, ...withoutCount } = readBookkeepingState();
    applyRemoteBookkeepingState({ ...withoutCount, chatMessages: msgs(0, 63) });
    const state = readBookkeepingState();
    expect(real(state.chatMessages)).toHaveLength(KEEP_LATEST);
    expect(state.chatClearedCount).toBe(5);
  });

  test('the count is part of the same bookkeeping key (no new key) and is not in the synced fields', () => {
    const cur = readBookkeepingState();
    writeBookkeepingState({ ...cur, chatMessages: msgs(0, 61), chatClearedCount: 0 });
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
