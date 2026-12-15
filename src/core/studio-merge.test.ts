import { describe, expect, test } from '@jest/globals';

import {
  countHeldDropped,
  hasChatBeenCleared,
  isSeedCapsuleId,
  isSeedChatId,
  keepLatestChats,
  KEEP_LATEST,
  mergeCapsules,
  mergeChats,
  nextChatClearedCount,
  trimCapsules,
  trimChats,
} from './studio-merge';

type Chat = { id: string; createdAt: string; text?: string };
type State = { chatMessages?: Chat[]; chatClearedCount?: number | null };
type Cap = { id: string; createdDay: string; title?: string };

const BASE = Date.UTC(2026, 11, 1);
function chat(i: number, id = `chat-${BASE + i * 1000}-${i}`): Chat {
  return { id, createdAt: new Date(BASE + i * 1000).toISOString() };
}
function chats(from: number, to: number): Chat[] {
  const out: Chat[] = [];
  for (let i = from; i < to; i += 1) out.push(chat(i));
  return out;
}
function cap(i: number, id = `cap-${BASE + i * 1000}-k3x9q0a7m2z${i % 10}`): Cap {
  return { id, createdDay: '2026-12-01' };
}
const ids = (list: readonly { id: string }[]) => list.map((x) => x.id);

const SEED_CHATS: Chat[] = [
  { id: 'chat-seed-1', createdAt: '2026-11-01T18:25:00.000Z' },
  { id: 'chat-seed-2', createdAt: '2026-11-02T20:10:00.000Z' },
];
const SEED_CAPS: Cap[] = [
  { id: 'cap-2026-yearend', createdDay: '2026-01-01' },
  { id: 'cap-unlocked-milestone', createdDay: '2026-01-01' },
];

describe('KEEP_LATEST', () => {
  test('is 60', () => expect(KEEP_LATEST).toBe(60));
});

describe('mergeChats', () => {
  test('union without duplicates; the local copy wins on the same id', () => {
    const local = [{ ...chat(1), text: 'local' }, chat(2)];
    const incoming = [{ ...chat(1), text: 'incoming' }, chat(3)];
    const { items, dropped } = mergeChats(local, incoming);
    expect(ids(items)).toEqual([chat(1).id, chat(2).id, chat(3).id]);
    expect(items[0]?.text).toBe('local');
    expect(dropped).toBe(0);
  });

  test('the order is the same whichever way the input is shuffled', () => {
    const all = chats(0, 20);
    const shuffled = [...all].reverse();
    const odd = all.filter((_, i) => i % 2 === 1);
    const even = all.filter((_, i) => i % 2 === 0);
    const expected = ids(all);
    expect(ids(mergeChats(shuffled, []).items)).toEqual(expected);
    expect(ids(mergeChats(odd, even).items)).toEqual(expected);
    expect(ids(mergeChats(even, odd).items)).toEqual(expected);
  });

  test('the same createdAt falls back to comparing ids as strings', () => {
    const at = '2026-12-01T00:00:00.000Z';
    const a = { id: 'chat-1766000000000-aaa', createdAt: at };
    const b = { id: 'chat-1766000000000-bbb', createdAt: at };
    const c = { id: 'chat-1766000000000-ccc', createdAt: at };
    expect(ids(mergeChats([c, a], [b]).items)).toEqual([a.id, b.id, c.id]);
    expect(ids(mergeChats([b], [c, a]).items)).toEqual([a.id, b.id, c.id]);
  });

  test('old and new id formats mix: nothing is rewritten, nothing is lost', () => {
    const oldFormat = { id: `chat-${BASE + 1000}-7`, createdAt: new Date(BASE + 1000).toISOString() };
    const system = { id: `chat-sys-${BASE + 2000}`, createdAt: new Date(BASE + 2000).toISOString() };
    const newFormat = { id: `chat-${BASE + 3000}-k3x9q0a7m2zb`, createdAt: new Date(BASE + 3000).toISOString() };
    const { items } = mergeChats([newFormat, oldFormat], [system]);
    expect(ids(items)).toEqual([oldFormat.id, system.id, newFormat.id]);
  });

  test('exactly 60 stay; the 61st drops the oldest one', () => {
    const sixty = mergeChats(chats(0, 60), []);
    expect(sixty.items).toHaveLength(60);
    expect(sixty.dropped).toBe(0);
    const sixtyOne = mergeChats(chats(0, 61), []);
    expect(sixtyOne.items).toHaveLength(60);
    expect(sixtyOne.dropped).toBe(1);
    expect(ids(sixtyOne.items)[0]).toBe(chat(1).id);
    expect(ids(sixtyOne.items).at(-1)).toBe(chat(60).id);
  });

  test('65 from two sides leave the newest 60', () => {
    const { items, dropped } = mergeChats(chats(0, 40), chats(30, 65));
    expect(ids(items)).toEqual(ids(chats(5, 65)));
    expect(dropped).toBe(5);
  });

  test('seeds do not take part: carried along from local, ignored from incoming, never counted', () => {
    const local = [...SEED_CHATS, ...chats(0, 60)];
    const { items, dropped } = mergeChats(local, [...SEED_CHATS, { id: 'chat-seed-9', createdAt: '2020-01-01' }, chat(60)]);
    expect(items.filter((m) => isSeedChatId(m.id))).toEqual(SEED_CHATS);
    expect(items.filter((m) => !isSeedChatId(m.id))).toHaveLength(60);
    expect(dropped).toBe(1);
    expect(ids(items).includes('chat-seed-9')).toBe(false);
  });

  test('it is idempotent', () => {
    const once = mergeChats([...SEED_CHATS, ...chats(0, 50)], chats(40, 70));
    const twice = mergeChats(once.items, chats(40, 70));
    expect(twice.items).toEqual(once.items);
    expect(twice.dropped).toBe(0);
    expect(mergeChats(twice.items, []).items).toEqual(once.items);
  });

  test('entries without an id are skipped', () => {
    const junk = [null, 5, { createdAt: 'x' }, chat(1)] as unknown as Chat[];
    expect(ids(mergeChats([], junk).items)).toEqual([chat(1).id]);
  });
});

describe('mergeCapsules', () => {
  test('newest first, deterministic, old and new id formats together', () => {
    const oldFormat: Cap = { id: `cap-${BASE + 1000}-ab1`, createdDay: '2026-12-01' };
    const newFormat: Cap = { id: `cap-${BASE + 2000}-k3x9q0a7m2zb`, createdDay: '2026-12-01' };
    const earlier: Cap = { id: `cap-${BASE - 86_400_000}-zz9`, createdDay: '2026-11-30' };
    const a = mergeCapsules([oldFormat, earlier], [newFormat]);
    const b = mergeCapsules([newFormat], [earlier, oldFormat]);
    expect(ids(a.items)).toEqual([newFormat.id, oldFormat.id, earlier.id]);
    expect(ids(b.items)).toEqual(ids(a.items));
  });

  test('same day and same millisecond: ids compared as strings, newest-first means the larger id first', () => {
    const x: Cap = { id: 'cap-1766000000000-aaa', createdDay: '2026-12-01' };
    const y: Cap = { id: 'cap-1766000000000-bbb', createdDay: '2026-12-01' };
    expect(ids(mergeCapsules([x], [y]).items)).toEqual([y.id, x.id]);
    expect(ids(mergeCapsules([y], [x]).items)).toEqual([y.id, x.id]);
  });

  test('60 stay, 61 keep the newest 60 by creation time (opened or not)', () => {
    const list = Array.from({ length: 61 }, (_, i) => ({ ...cap(i), openedAt: i === 0 ? null : '2026-12-02' }));
    expect(mergeCapsules(list, []).items).toHaveLength(60);
    const sixty = mergeCapsules(list.slice(1), []);
    expect(sixty.dropped).toBe(0);
    const out = mergeCapsules(list, []);
    expect(out.dropped).toBe(1);
    expect(ids(out.items)).not.toContain(cap(0).id);
    expect(ids(out.items)[0]).toBe(cap(60).id);
  });

  test('seed capsules are carried, not merged, not counted', () => {
    const local = [...Array.from({ length: 60 }, (_, i) => cap(59 - i)), ...SEED_CAPS];
    const out = mergeCapsules(local, [...SEED_CAPS, cap(60)]);
    expect(out.items.filter((c) => isSeedCapsuleId(c.id))).toEqual(SEED_CAPS);
    expect(out.items).toHaveLength(62);
    expect(out.dropped).toBe(1);
    expect(ids(out.items).slice(-2)).toEqual(SEED_CAPS.map((c) => c.id));
  });

  test('idempotent', () => {
    const once = mergeCapsules([...Array.from({ length: 30 }, (_, i) => cap(i)), ...SEED_CAPS], Array.from({ length: 50 }, (_, i) => cap(i + 20)));
    expect(mergeCapsules(once.items, []).items).toEqual(once.items);
    expect(mergeCapsules(once.items, once.items).items).toEqual(once.items);
  });
});

describe('trimChats / trimCapsules (local write)', () => {
  test('60 are untouched; 61 drop the oldest and keep the stored order of the rest', () => {
    const list = chats(0, 61).reverse(); // stored newest first on purpose: order must not change
    const out = trimChats(list);
    expect(out.dropped).toBe(1);
    expect(ids(out.items)).toEqual(ids(list.filter((m) => m.id !== chat(0).id)));
    expect(trimChats(chats(0, 60)).dropped).toBe(0);
  });

  test('seeds stay in place and are not counted', () => {
    const out = trimChats([...SEED_CHATS, ...chats(0, 62)]);
    expect(out.dropped).toBe(2);
    expect(ids(out.items).slice(0, 2)).toEqual(['chat-seed-1', 'chat-seed-2']);
    expect(out.items).toHaveLength(62);
    expect(trimChats([...SEED_CHATS, ...chats(0, 60)]).dropped).toBe(0);
  });

  test('capsules: the oldest by creation time go, the stored order stays', () => {
    const list = [...Array.from({ length: 62 }, (_, i) => cap(61 - i)), ...SEED_CAPS];
    const out = trimCapsules(list);
    expect(out.dropped).toBe(2);
    expect(ids(out.items)).toEqual(ids(list).filter((id) => id !== cap(0).id && id !== cap(1).id));
  });
});

describe('the cleared count', () => {
  test('known counts add up', () => {
    expect(nextChatClearedCount(3, 2, false)).toBe(5);
    expect(nextChatClearedCount(0, 0, false)).toBe(0);
  });
  test('unknown stays unknown, never 0: old data with a clear becomes "cleared, count unknown"', () => {
    expect(nextChatClearedCount(undefined, 5, false)).toBeNull();
    expect(nextChatClearedCount(null, 5, false)).toBeNull();
    expect(nextChatClearedCount(undefined, 0, false)).toBeUndefined();
  });
  test('a device that held nothing before starts from 0', () => {
    expect(nextChatClearedCount(undefined, 5, true)).toBe(5);
  });
  test('the note shows only after a real clear', () => {
    expect(hasChatBeenCleared(undefined)).toBe(false);
    expect(hasChatBeenCleared(0)).toBe(false);
    expect(hasChatBeenCleared(1)).toBe(true);
    expect(hasChatBeenCleared(null)).toBe(true);
  });
});

describe('keepLatestChats', () => {
  test('65 into an empty device (a first cloud pull): 60 stay, none of the cut ones were held, so N does not move', () => {
    const out = keepLatestChats<Chat, State>([], { chatMessages: chats(0, 65) });
    expect(out.chatMessages).toHaveLength(60);
    expect(out.chatClearedCount).toBe(0);
    expect(hasChatBeenCleared(out.chatClearedCount)).toBe(false);
  });
  test('only the cut messages the device held before count: 60 held, 63 written -> 3', () => {
    const before = chats(0, 60);
    const out = keepLatestChats<Chat, State>(before, { chatMessages: chats(0, 63), chatClearedCount: 0 });
    expect(out.chatClearedCount).toBe(3);
  });
  test('a cut message that was never held neither counts nor makes N unknown', () => {
    const before = chats(10, 70);
    const out = keepLatestChats<Chat, State>(before, { chatMessages: [...chats(0, 10), ...before] });
    expect(out.chatMessages).toHaveLength(60);
    expect(out.chatClearedCount).toBeUndefined();
  });
  test('countHeldDropped counts ids that were in the list before', () => {
    expect(countHeldDropped([{ id: 'a' }, { id: 'b' }], ['a', 'x', 'b'])).toBe(2);
    expect(countHeldDropped(undefined, ['a'])).toBe(0);
  });
  test('the ms stamp in the id is compared before the id string (capsules, same day)', () => {
    const early = { id: 'cap-9999999999-aaa', createdDay: '2026-12-01' };
    const late = { id: 'cap-1766000000000-aaa', createdDay: '2026-12-01' };
    expect(ids(mergeCapsules([early], [late]).items)).toEqual([late.id, early.id]);
    const many = [early, ...Array.from({ length: 60 }, (_, i) => ({ id: `cap-${1766000000000 + i}-bb${i}`, createdDay: '2026-12-01' }))];
    expect(ids(trimCapsules(many).items)).not.toContain(early.id);
  });
  test('old data (65, no record): 60 stay and the count is unknown, not 5', () => {
    const before = chats(0, 65);
    const out = keepLatestChats<Chat, State>(before, { chatMessages: before });
    expect(out.chatMessages).toHaveLength(60);
    expect(out.chatClearedCount).toBeNull();
  });
  test('a write that clears nothing returns the same object', () => {
    const next = { chatMessages: chats(0, 10), chatClearedCount: 4 };
    expect(keepLatestChats<Chat, State>(next.chatMessages, next)).toBe(next);
  });
  test('first message on an empty device starts the record at 0', () => {
    const out = keepLatestChats<Chat, State>([...SEED_CHATS], { chatMessages: [...SEED_CHATS, chat(1)] });
    expect(out.chatClearedCount).toBe(0);
    expect(hasChatBeenCleared(out.chatClearedCount)).toBe(false);
  });
});
