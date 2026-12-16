import { beforeEach, describe, expect, test } from '@jest/globals';

import { CAPSULE_MAX, CHAT_MAX, countCodePoints } from '@/core/input-limits';

import { readBookkeepingState, resetBookkeepingState, sendCoupleChatMessage, writeBookkeepingState } from './bookkeeping';
import { addTimeCapsule, readTimeCapsules, resetTimeCapsules, writeTimeCapsules } from './life-gamification';
import { createMemoryLocalStore, setLocalStoreForTests } from './local-store';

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

function lastChat() {
  const list = readBookkeepingState().chatMessages ?? [];
  return list[list.length - 1];
}

describe('sendCoupleChatMessage second check', () => {
  test('a message within the limit is stored as typed', () => {
    sendCoupleChatMessage({ sender: 'me', text: '  你好 😀  ' });
    expect(lastChat()?.text).toBe('你好 😀');
  });

  test('an over-long message is cut to 500 code points', () => {
    const text = '字'.repeat(CHAT_MAX + 80);
    sendCoupleChatMessage({ sender: 'me', text });
    const stored = lastChat()?.text ?? '';
    expect(countCodePoints(stored)).toBe(CHAT_MAX);
    expect(text.startsWith(stored)).toBe(true);
  });

  test('an emoji at position 499 fits, a second one is cut', () => {
    const base = 'a'.repeat(CHAT_MAX - 1);
    sendCoupleChatMessage({ sender: 'me', text: base + '😀😀' });
    const stored = lastChat()?.text ?? '';
    expect(stored).toBe(base + '😀');
    expect(countCodePoints(stored)).toBe(CHAT_MAX);
  });

  test('a blank message after trimming is still refused', () => {
    const before = (readBookkeepingState().chatMessages ?? []).length;
    sendCoupleChatMessage({ sender: 'me', text: '   ' });
    expect((readBookkeepingState().chatMessages ?? []).length).toBe(before);
  });

  test('an older over-long message already stored is not cut', () => {
    const old = 'x'.repeat(CHAT_MAX + 300);
    const cur = readBookkeepingState();
    writeBookkeepingState({
      ...cur,
      chatMessages: [
        ...(cur.chatMessages ?? []),
        { id: 'chat-old', sender: 'me', senderName: '我', text: old, createdAt: '2026-01-01T00:00:00.000Z' },
      ],
    });
    sendCoupleChatMessage({ sender: 'me', text: 'new' });
    const list = readBookkeepingState().chatMessages ?? [];
    expect(list.find((m) => m.id === 'chat-old')?.text).toBe(old);
    expect(list[list.length - 1]?.text).toBe('new');
  });
});

describe('addTimeCapsule second check', () => {
  const base = { title: '写给明年', createdDay: '2026-12-16', unlockDay: '2027-12-16' };

  test('a letter within the limit is stored as typed', () => {
    addTimeCapsule({ ...base, message: '  明年见 😀 ' });
    expect(readTimeCapsules()[0]?.message).toBe('明年见 😀');
  });

  test('an over-long letter is cut to 2000 code points', () => {
    const message = '信'.repeat(CAPSULE_MAX + 50);
    addTimeCapsule({ ...base, message });
    const stored = readTimeCapsules()[0]?.message ?? '';
    expect(countCodePoints(stored)).toBe(CAPSULE_MAX);
    expect(message.startsWith(stored)).toBe(true);
  });

  test('an emoji at position 1999 fits, a second one is cut', () => {
    const head = 'a'.repeat(CAPSULE_MAX - 1);
    addTimeCapsule({ ...base, message: head + '😀😀' });
    expect(readTimeCapsules()[0]?.message).toBe(head + '😀');
  });

  test('an older over-long capsule already stored is not cut', () => {
    const old = 'y'.repeat(CAPSULE_MAX + 500);
    writeTimeCapsules([
      {
        id: 'cap-old',
        title: '旧',
        recipientLabel: '我',
        message: old,
        createdDay: '2026-01-01',
        unlockDay: '2027-01-01',
        openedAt: null,
      },
    ]);
    addTimeCapsule({ ...base, message: 'new letter' });
    const list = readTimeCapsules();
    expect(list.find((c) => c.id === 'cap-old')?.message).toBe(old);
    expect(list[0]?.message).toBe('new letter');
  });
});
