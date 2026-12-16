/**
 * The one place that trims and merges couple-chat messages and time capsules ("keep the latest 60").
 * Pure TypeScript, no React / Expo / Supabase. Every local write and every cloud write-back goes through here
 * (src/data/bookkeeping.ts, src/data/life-gamification.ts, and the partner sync-code merge in core/bookkeeping-merge.ts).
 *
 * Rules
 * - Two lists merge by id: union, one entry per id; on the same id the FIRST list (local) wins.
 * - Order is deterministic: chats by `createdAt` then `id` (string compare); capsules by `createdDay`, then the
 *   millisecond stamp inside the id (old `cap-<ms>-<3 chars>` and new `cap-<ms>-<12+ chars>` alike), then `id`.
 * - More than KEEP_LATEST entries: only the newest KEEP_LATEST stay.
 * - Seed data never takes part: `chat-seed-*`, `cap-2026-yearend` and `cap-unlocked-milestone` are not merged with
 *   incoming data, are not counted toward the 60, and are not counted in the cleared number N. A seed that is already
 *   in the local list is carried along untouched; a seed in the incoming list is ignored.
 * - Capsules (③a): the oldest by creation time go first. "Opened capsules go first" needs `openedAt` to be written
 *   by the cloud write-back, so it arrives with ③b; until then this file only looks at creation time.
 * - The trim-only helpers (`trimChats`, `trimCapsules`) never reorder or dedupe: they drop the oldest and keep the
 *   survivors in their stored order, so a plain local write does not shuffle a list.
 */

import { clientIdTimestamp } from './client-id';

/** How many chat messages / capsules one device keeps. The only place this number is written. */
export const KEEP_LATEST = 60;

const CHAT_SEED_PREFIX = 'chat-seed-';
const SEED_CAPSULE_IDS: ReadonlySet<string> = new Set(['cap-2026-yearend', 'cap-unlocked-milestone']);

export type ChatLike = { id: string; createdAt: string };
export type CapsuleLike = { id: string; createdDay: string };

export function isSeedChatId(id: string): boolean {
  return id.startsWith(CHAT_SEED_PREFIX);
}

export function isSeedCapsuleId(id: string): boolean {
  return SEED_CAPSULE_IDS.has(id);
}

function hasId(item: unknown): item is { id: string } {
  return typeof item === 'object' && item !== null && typeof (item as { id?: unknown }).id === 'string';
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The `<ms>` in `<prefix>-<ms>-<rest>` (old and new id formats alike); 0 when the id has none. */
function idStamp(id: string): number {
  return clientIdTimestamp(id) ?? 0;
}

/** Oldest first. */
function compareChats(a: ChatLike, b: ChatLike): number {
  return byString(str(a.createdAt), str(b.createdAt)) || byString(a.id, b.id);
}

/** Oldest first. */
function compareCapsules(a: CapsuleLike, b: CapsuleLike): number {
  return (
    byString(str(a.createdDay), str(b.createdDay)) || idStamp(a.id) - idStamp(b.id) || byString(a.id, b.id)
  );
}

/** `dropped` = how many were cut; `droppedIds` = which ones (the cleared count only counts those the device already held). */
type Trimmed<T> = { items: T[]; dropped: number; droppedIds: string[] };

/** Drops the oldest non-seed entries beyond `keep`; survivors and seeds stay where they were. */
function trimOldest<T extends { id: string }>(
  items: readonly T[],
  isSeed: (id: string) => boolean,
  compare: (a: T, b: T) => number,
  keep: number,
): Trimmed<T> {
  const realIndexes: number[] = [];
  items.forEach((item, index) => {
    if (hasId(item) && !isSeed(item.id)) realIndexes.push(index);
  });
  const excess = realIndexes.length - keep;
  if (excess <= 0) return { items: [...items], dropped: 0, droppedIds: [] };
  const oldestFirst = [...realIndexes].sort((i, j) => compare(items[i]!, items[j]!) || i - j);
  const cut = new Set(oldestFirst.slice(0, excess));
  return {
    items: items.filter((_, index) => !cut.has(index)),
    dropped: excess,
    droppedIds: [...cut].map((index) => items[index]!.id),
  };
}

/** Local write: keep the newest KEEP_LATEST chat messages (seeds excluded), stored order unchanged. */
export function trimChats<T extends ChatLike>(items: readonly T[]): Trimmed<T> {
  return trimOldest(items, isSeedChatId, compareChats, KEEP_LATEST);
}

/** Local write: keep the newest KEEP_LATEST capsules (seeds excluded), stored order unchanged. */
export function trimCapsules<T extends CapsuleLike>(items: readonly T[]): Trimmed<T> {
  return trimOldest(items, isSeedCapsuleId, compareCapsules, KEEP_LATEST);
}

function mergeById<T extends { id: string }>(
  local: readonly T[],
  incoming: readonly T[],
  isSeed: (id: string) => boolean,
): { seeds: T[]; real: T[] } {
  const seen = new Set<string>();
  const seeds: T[] = [];
  const real: T[] = [];
  for (const item of local) {
    if (!hasId(item) || seen.has(item.id)) continue;
    seen.add(item.id);
    (isSeed(item.id) ? seeds : real).push(item);
  }
  for (const item of incoming) {
    if (!hasId(item) || isSeed(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    real.push(item);
  }
  return { seeds, real };
}

/** Chats: local seeds first, then the merged messages oldest first (the order the chat shows them). */
export function mergeChats<T extends ChatLike>(local: readonly T[], incoming: readonly T[]): Trimmed<T> {
  const { seeds, real } = mergeById(local, incoming, isSeedChatId);
  real.sort(compareChats);
  const trimmed = trimOldest(real, isSeedChatId, compareChats, KEEP_LATEST);
  return { items: [...seeds, ...trimmed.items], dropped: trimmed.dropped, droppedIds: trimmed.droppedIds };
}

/** Capsules: merged capsules newest first (the order they are stored in), then the local seeds. */
export function mergeCapsules<T extends CapsuleLike>(local: readonly T[], incoming: readonly T[]): Trimmed<T> {
  const { seeds, real } = mergeById(local, incoming, isSeedCapsuleId);
  real.sort(compareCapsules);
  const trimmed = trimOldest(real, isSeedCapsuleId, compareCapsules, KEEP_LATEST);
  return { items: [...trimmed.items.reverse(), ...seeds], dropped: trimmed.dropped, droppedIds: trimmed.droppedIds };
}

/**
 * How many chat messages THIS device has cleared so far, kept next to the chat list (local only, never synced).
 * - a number: cleared that many, counted by this device;
 * - null: something was cleared but the number is not known;
 * - undefined: nothing recorded. Data written before this field existed looks like this: "unknown", never 0.
 */
export type ChatClearedCount = number | null | undefined;

/** True once a clear is on record (with or without a number). Drives the cleared note in the chat list. */
export function hasChatBeenCleared(count: ChatClearedCount): boolean {
  return count === null || (typeof count === 'number' && count > 0);
}

/**
 * How many of the dropped messages the device already held before this operation. Only these count toward the cleared
 * number N: a message that arrived and was cut in the same operation (an older part of a pasted sync code, or a first
 * cloud pull) was never on this device, so it neither raises N nor turns it into "unknown".
 */
export function countHeldDropped(heldBefore: readonly { id: string }[] | undefined, droppedIds: readonly string[]): number {
  const held = new Set((heldBefore ?? []).filter(hasId).map((m) => m.id));
  return droppedIds.reduce((n, id) => (held.has(id) ? n + 1 : n), 0);
}

/**
 * The count after a write that cleared `dropped` non-seed messages the device already held (see countHeldDropped).
 * `hadNoHistory`: before this write the device held no real message, so every message it ever had is in the list and
 * "nothing recorded" can safely start from 0. With older history and no record, the count stays unknown (null once a clear
 * happens), never 0.
 */
export function nextChatClearedCount(prev: ChatClearedCount, dropped: number, hadNoHistory: boolean): ChatClearedCount {
  const base = prev === undefined && hadNoHistory ? 0 : prev;
  if (dropped <= 0) return base;
  if (typeof base === 'number') return base + dropped;
  return null;
}

export type ChatStateLike<M extends ChatLike> = { chatMessages?: M[]; chatClearedCount?: ChatClearedCount };

/**
 * The single "write chats" step for a bookkeeping state: trims `next.chatMessages` to KEEP_LATEST and updates the
 * cleared count. `prevMessages` is what the device held before this write. Returns `next` itself when nothing changed.
 */
export function keepLatestChats<M extends ChatLike, S extends ChatStateLike<M>>(
  prevMessages: readonly { id: string }[] | undefined,
  next: S,
): S {
  const messages = next.chatMessages;
  if (!Array.isArray(messages)) return next;
  const { items, dropped, droppedIds } = trimChats(messages);
  const cleared = countHeldDropped(prevMessages, droppedIds);
  const hadNoHistory = !(prevMessages ?? []).some((m) => hasId(m) && !isSeedChatId(m.id));
  const hasReal = items.some((m) => hasId(m) && !isSeedChatId(m.id));
  const count = nextChatClearedCount(next.chatClearedCount, cleared, hadNoHistory && hasReal);
  if (dropped === 0 && count === next.chatClearedCount) return next;
  const out: S = { ...next, chatMessages: items };
  if (count === undefined) delete out.chatClearedCount;
  else out.chatClearedCount = count;
  return out;
}
