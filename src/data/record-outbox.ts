import {
  EMPTY_OUTBOX,
  outboxOpKeys,
  parseOutboxJson,
  parseOutboxStrict,
  removeOutboxItem,
  upsertOutboxItem,
  type OutboxSnapshot,
} from '@/core/record-outbox';
import type { StudyRecord } from '@/core/study';
import type { TrainingSet } from '@/core/training';
import type { WeightRecord } from '@/core/weight-stats';

import { accountWritesClosed } from './account-writes';
import { deviceWriteTicket, storageWriteRefused } from '@/core/device-leaving';
import { localStore } from './local-store';
import { createPersistedStoreBus, type PersistedStoreListener } from './persisted-store';

export type { OutboxSnapshot } from '@/core/record-outbox';

const PREFIX = 'viastela.record-outbox.v1.';
const bus = createPersistedStoreBus();
/** Bumped by `clearRecordOutbox`, so a read-modify-write that started before sign-out cannot write rows back. */
let clearEpoch = 0;

/** Fires after any outbox write or clear. The sign-out dialog uses it for a live count. */
export function subscribeRecordOutbox(listener: PersistedStoreListener): () => void {
  return bus.subscribe(listener);
}

export function recordOutboxKey(userId: string): string {
  if (userId.trim().length === 0) throw new Error('userId is required');
  return `${PREFIX}${userId}`;
}

export async function readRecordOutbox(userId: string): Promise<OutboxSnapshot> {
  if (userId.trim().length === 0) return EMPTY_OUTBOX;
  try {
    const store = await localStore();
    const raw = await store.getItem(recordOutboxKey(userId));
    return parseOutboxJson(raw);
  } catch {
    return EMPTY_OUTBOX;
  }
}

async function writeRecordOutbox(userId: string, snapshot: OutboxSnapshot): Promise<void> {
  if (userId.trim().length === 0) return;
  // The device is leaving this account: the queue is the cleanup's to drop, never to write (device-leaving.ts).
  const ticket = deviceWriteTicket();
  try {
    const store = await localStore();
    const isEmpty =
      snapshot.weights.length === 0 &&
      snapshot.trainingSets.length === 0 &&
      snapshot.studyRecords.length === 0;
    if (isEmpty) {
      await store.removeItem(recordOutboxKey(userId));
    } else if (!storageWriteRefused(recordOutboxKey(userId), ticket)) {
      await store.setItem(recordOutboxKey(userId), JSON.stringify(snapshot));
    }
  } catch {
    // Storage write failures must not crash the UI.
  }
  bus.emit();
}

async function mutateRecordOutbox(
  userId: string,
  next: (current: OutboxSnapshot) => OutboxSnapshot,
  admit: () => boolean = () => true,
): Promise<void> {
  const epoch = clearEpoch;
  if (!admit()) return;
  const current = await readRecordOutbox(userId);
  if (epoch !== clearEpoch || !admit()) return;
  await writeRecordOutbox(userId, next(current));
}

/**
 * A late enqueue is dropped, never written: once the device is leaving (`closeAccountWrites`), or when the
 * outbox was cleared since the save started (`startedAtEpoch`). That closes the orphan window after 「仍然退出」.
 */
function enqueueAllowed(startedAtEpoch: number | undefined): () => boolean {
  return () => !accountWritesClosed() && (startedAtEpoch === undefined || startedAtEpoch === clearEpoch);
}

/** What sign-out would drop from the outbox: the op keys it holds, plus how many queues could not be read. */
export type PendingRecordOps = { keys: Set<string>; unknown: number };

/**
 * Records that failed to save for a network reason and would be dropped by sign-out, as op keys: that account's
 * outbox. `null` (no user id, e.g. an expired session) is none: that sign-out deletes no outbox, so nothing is
 * lost and nobody is warned about changes that stay on the device for their account's next sign-in.
 * A queue that cannot be read (storage error, broken JSON, not a queue) adds 1 to `unknown`, never 0.
 */
export async function pendingRecordOps(userId: string | null): Promise<PendingRecordOps> {
  const pending: PendingRecordOps = { keys: new Set(), unknown: 0 };
  if (!userId) return pending;
  try {
    const store = await localStore();
    const storageKeys = [recordOutboxKey(userId)];
    for (const storageKey of storageKeys) {
      let snapshot: OutboxSnapshot | null;
      try {
        snapshot = parseOutboxStrict(await store.getItem(storageKey));
      } catch {
        snapshot = null;
      }
      if (snapshot) for (const key of outboxOpKeys(snapshot)) pending.keys.add(key);
      else pending.unknown += 1;
    }
  } catch {
    pending.unknown += 1;
  }
  return pending;
}

export async function saveOutboxWeight(userId: string, record: WeightRecord, startedAtEpoch?: number): Promise<void> {
  await mutateRecordOutbox(
    userId,
    (current) => ({
      ...current,
      weights: upsertOutboxItem(current.weights, record),
    }),
    enqueueAllowed(startedAtEpoch),
  );
}

export async function removeOutboxWeight(userId: string, id: string): Promise<void> {
  await mutateRecordOutbox(userId, (current) => ({
    ...current,
    weights: removeOutboxItem(current.weights, id),
  }));
}

export async function saveOutboxTrainingSet(userId: string, set: TrainingSet, startedAtEpoch?: number): Promise<void> {
  await mutateRecordOutbox(
    userId,
    (current) => ({
      ...current,
      trainingSets: upsertOutboxItem(current.trainingSets, set),
    }),
    enqueueAllowed(startedAtEpoch),
  );
}

export async function removeOutboxTrainingSet(userId: string, id: string): Promise<void> {
  await mutateRecordOutbox(userId, (current) => ({
    ...current,
    trainingSets: removeOutboxItem(current.trainingSets, id),
  }));
}

export async function saveOutboxStudyRecord(userId: string, record: StudyRecord, startedAtEpoch?: number): Promise<void> {
  await mutateRecordOutbox(
    userId,
    (current) => ({
      ...current,
      studyRecords: upsertOutboxItem(current.studyRecords, record),
    }),
    enqueueAllowed(startedAtEpoch),
  );
}

export async function removeOutboxStudyRecord(userId: string, id: string): Promise<void> {
  await mutateRecordOutbox(userId, (current) => ({
    ...current,
    studyRecords: removeOutboxItem(current.studyRecords, id),
  }));
}

/** Bumped by every clear; a push that started before a clear must stop. */
export function recordOutboxEpoch(): number {
  return clearEpoch;
}

/** Sign-out: drops this account's outbox only. With no user id sign-out calls nothing here (no outbox is deleted). */
export async function clearRecordOutbox(userId: string): Promise<void> {
  clearEpoch += 1;
  try {
    if (userId.trim().length === 0) return;
    const store = await localStore();
    await store.removeItem(recordOutboxKey(userId));
  } catch {
    // Ignore storage clear errors during sign-out.
  } finally {
    bus.emit();
  }
}

/** Every account's outbox. Only clearLocalModeData (dev-only) may call this. */
export async function clearAllRecordOutboxes(): Promise<void> {
  clearEpoch += 1;
  try {
    const store = await localStore();
    const keys = await store.getAllKeys();
    await Promise.all(keys.filter((key) => key.startsWith(PREFIX)).map((key) => store.removeItem(key)));
  } catch {
    // Ignore storage clear errors.
  } finally {
    bus.emit();
  }
}
